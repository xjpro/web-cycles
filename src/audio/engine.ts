import { delayTimeSeconds } from "../spec.ts";
import type { FxState, MachineId, LfoWave, ModDest } from "../types.ts";
import workletUrl from "./voice-processor.js?url";

export interface VoiceParams {
  trackIndex: number;
  when?: number; // AudioContext time to start; 0/undefined => immediate
  freq: number;
  machine: MachineId;
  color: number;
  shape: number;
  sweep: number;
  contour: number;
  decay: number;
  gate: boolean;
  noteLenSec: number;
  volume: number;
  level: number;
  punch: boolean;
  pan: number; // -64..63
  velocity: number; // 0..1
  delaySend: number; // 0..127
  reverbSend: number; // 0..127
  // LFO (already resolved for synthesis destinations)
  lfoHz: number;
  lfoDepth: number; // -64..63
  lfoWave: LfoWave;
  lfoDest: ModDest;
  lfoRst: boolean;
  lfoStartPhase: number; // 0..1
  lfoFreePhase: number; // 0..1
  lfoFade: number; // -64..63
}

interface Voice {
  node: AudioWorkletNode;
  panner: StereoPannerNode;
  dry: GainNode;
  toDelay: GainNode;
  toReverb: GainNode;
  busy: boolean;
  id: number;
  startedAt: number;
  trackIndex: number;
}

const POOL_SIZE = 24;

export class AudioEngine {
  ctx!: AudioContext;
  private master!: GainNode;
  private limiter!: DynamicsCompressorNode;
  private analyser!: AnalyserNode;
  private voices: Voice[] = [];
  private nextId = 1;
  private ready = false;

  // FX graph
  private delayL!: DelayNode;
  private delayR!: DelayNode;
  private delayFb!: GainNode;
  private delayInput!: GainNode;
  private delayTone!: BiquadFilterNode;
  private reverbInput!: GainNode;
  private reverb!: ConvolverNode;
  private reverbTone!: BiquadFilterNode;
  private reverbReturn!: GainNode;
  private curFx: FxState | null = null;
  private irTimer: number | undefined;

  // Per-track LFO free-run phase clocks (for rst=off continuity)
  private lfoClockStart = 0;

  async init(): Promise<void> {
    if (this.ready) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: "interactive" });
    await this.ctx.audioWorklet.addModule(workletUrl);

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.15;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;

    this.master.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.buildFx();
    this.buildVoices();
    this.lfoClockStart = this.ctx.currentTime;
    this.ready = true;
  }

  get isReady() {
    return this.ready;
  }
  get analyserNode() {
    return this.analyser;
  }

  async resume() {
    if (this.ctx && this.ctx.state !== "running") await this.ctx.resume();
  }

  setMasterVolume(v: number) {
    // v 0..127
    if (this.master) this.master.gain.value = (v / 127) * 1.1;
  }

  // --- FX --------------------------------------------------------------
  private buildFx() {
    const c = this.ctx;
    // Delay: stereo cross-feedback
    this.delayInput = c.createGain();
    this.delayL = c.createDelay(4);
    this.delayR = c.createDelay(4);
    this.delayFb = c.createGain();
    this.delayTone = c.createBiquadFilter();
    this.delayTone.type = "highpass";
    this.delayTone.frequency.value = 200;

    const merger = c.createChannelMerger(2);
    // True ping-pong with a SINGLE feedback path so loop gain == delayFb (stable
    // for gain < 1). input -> L -> R; R feeds back (through the tone filter) into L.
    this.delayInput.connect(this.delayL);
    this.delayL.connect(this.delayR);
    this.delayL.connect(merger, 0, 0);
    this.delayR.connect(merger, 0, 1);
    this.delayR.connect(this.delayTone);
    this.delayTone.connect(this.delayFb);
    this.delayFb.connect(this.delayL);
    merger.connect(this.master);

    // Reverb: convolver with generated IR + damping tone filter
    this.reverbInput = c.createGain();
    this.reverbTone = c.createBiquadFilter();
    this.reverbTone.type = "lowpass";
    this.reverbTone.frequency.value = 8000;
    this.reverb = c.createConvolver();
    this.reverbReturn = c.createGain();
    this.reverbInput.connect(this.reverbTone);
    this.reverbTone.connect(this.reverb);
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.master);
    this.generateReverbIR(60, 0);
  }

  private generateReverbIR(size: number, tone: number) {
    const c = this.ctx;
    const sizeN = size >= 128 ? 1.4 : size / 127; // INF -> long
    const seconds = 0.2 + sizeN * 6;
    const rate = c.sampleRate;
    const len = Math.max(1, Math.floor(seconds * rate));
    const ir = c.createBuffer(2, len, rate);
    // tone: positive dampens lows, negative dampens highs -> shape decay curve
    const decayPow = 2 + sizeN * 5;
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decayPow);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    this.reverb.buffer = ir;
    // tone filter
    if (tone >= 0) {
      this.reverbTone.type = "highpass";
      this.reverbTone.frequency.value = 80 + (tone / 63) * 1200;
    } else {
      this.reverbTone.type = "lowpass";
      this.reverbTone.frequency.value = 12000 + (tone / 64) * 10000;
    }
  }

  updateFx(fx: FxState) {
    if (!this.ready) return;
    const prev = this.curFx;
    // Feedback (0..198) mapped strictly below unity so the single-path ping-pong
    // loop always decays (higher settings give long, swelling but stable tails).
    this.delayFb.gain.value = Math.min(fx.delayFeedback / 150, 0.95);
    if (
      !prev ||
      prev.reverbSize !== fx.reverbSize ||
      prev.reverbTone !== fx.reverbTone
    ) {
      // debounce IR regeneration
      if (this.irTimer) clearTimeout(this.irTimer);
      this.irTimer = window.setTimeout(
        () => this.generateReverbIR(fx.reverbSize, fx.reverbTone),
        60,
      );
    }
    this.curFx = { ...fx };
  }

  setDelayTime(fx: FxState, bpm: number) {
    if (!this.ready) return;
    const sec = delayTimeSeconds(fx.delayTime, bpm);
    this.delayL.delayTime.setTargetAtTime(sec, this.ctx.currentTime, 0.02);
    this.delayR.delayTime.setTargetAtTime(sec * 1.0, this.ctx.currentTime, 0.02);
  }

  /** Current free-running LFO phase (0..1) for a given rate, for rst=off. */
  lfoFreePhase(hz: number): number {
    if (!this.ready || hz <= 0) return 0;
    const elapsed = this.ctx.currentTime - this.lfoClockStart;
    return (elapsed * hz) % 1;
  }

  get currentTime(): number {
    return this.ready ? this.ctx.currentTime : 0;
  }

  // --- Voices ----------------------------------------------------------
  private buildVoices() {
    for (let i = 0; i < POOL_SIZE; i++) {
      const node = new AudioWorkletNode(this.ctx, "voice-processor", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      const panner = this.ctx.createStereoPanner();
      const dry = this.ctx.createGain();
      const toDelay = this.ctx.createGain();
      const toReverb = this.ctx.createGain();
      toDelay.gain.value = 0;
      toReverb.gain.value = 0;
      node.connect(panner);
      panner.connect(dry);
      panner.connect(toDelay);
      panner.connect(toReverb);
      dry.connect(this.master);
      toDelay.connect(this.delayInput);
      toReverb.connect(this.reverbInput);

      const voice: Voice = {
        node,
        panner,
        dry,
        toDelay,
        toReverb,
        busy: false,
        id: 0,
        startedAt: 0,
        trackIndex: -1,
      };
      node.port.onmessage = (e) => {
        const d = e.data;
        if (d.type === "done" && d.id === voice.id) voice.busy = false;
      };
      this.voices.push(voice);
    }
  }

  private allocVoice(trackIndex: number): Voice {
    // prefer an idle voice
    let v = this.voices.find((x) => !x.busy);
    if (!v) {
      // steal the oldest voice on the same track first, else oldest overall
      const sameTrack = this.voices
        .filter((x) => x.trackIndex === trackIndex)
        .sort((a, b) => a.startedAt - b.startedAt)[0];
      v = sameTrack ?? this.voices.slice().sort((a, b) => a.startedAt - b.startedAt)[0];
      v.node.port.postMessage({ type: "kill" });
    }
    return v;
  }

  trigger(p: VoiceParams): void {
    if (!this.ready) return;
    const v = this.allocVoice(p.trackIndex);
    v.busy = true;
    v.id = this.nextId++;
    v.startedAt = this.ctx.currentTime;
    v.trackIndex = p.trackIndex;

    v.panner.pan.value = Math.max(-1, Math.min(1, p.pan / 64));
    v.dry.gain.value = 1;
    v.toDelay.gain.value = p.delaySend > 0 ? p.delaySend / 127 : 0;
    v.toReverb.gain.value = p.reverbSend > 0 ? p.reverbSend / 127 : 0;

    v.node.port.postMessage({
      type: "trigger",
      id: v.id,
      when: p.when ?? 0,
      freq: p.freq,
      machine: p.machine,
      color: p.color,
      shape: p.shape,
      sweep: p.sweep,
      contour: p.contour,
      decay: p.decay,
      gate: p.gate,
      noteLenSec: p.noteLenSec,
      volume: p.volume,
      level: p.level,
      punch: p.punch,
      velocity: p.velocity,
      lfoHz: p.lfoHz,
      lfoDepth: p.lfoDepth,
      lfoWave: p.lfoWave,
      lfoDest: p.lfoDest,
      lfoRst: p.lfoRst,
      lfoStartPhase: p.lfoStartPhase,
      lfoFreePhase: p.lfoFreePhase,
      lfoFade: p.lfoFade,
    });
  }

  /** Release any gated voices on a track (note-off). */
  releaseTrack(trackIndex: number) {
    for (const v of this.voices) {
      if (v.busy && v.trackIndex === trackIndex) {
        v.node.port.postMessage({ type: "release" });
      }
    }
  }

  /** Stop all voices (transport stop). */
  panic() {
    for (const v of this.voices) {
      v.node.port.postMessage({ type: "kill" });
      v.busy = false;
    }
  }
}
