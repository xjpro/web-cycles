import { AudioEngine, VoiceParams } from "../audio/engine.ts";
import {
  MULT_VALUES,
  RETRIG_RATES,
  SCALE_VALUES,
  TICKS_PER_STEP,
  clamp,
  midiToFreq,
} from "../spec.ts";
import { Store } from "../state/store.ts";
import type {
  LfoState,
  ModDest,
  Preset,
  Step,
  TrackSeq,
  TrigCondition,
} from "../types.ts";

const LOOKAHEAD = 0.12; // seconds scheduled ahead
const TICK_MS = 20; // scheduler wakeup interval

interface DueEvent {
  time: number;
  track: number;
  step: number;
}

export class Sequencer {
  private timer: number | undefined;
  private loopStartTime = 0; // ctx time of current master-loop start
  private masterStepDur = 0.125;
  private masterLen = 16;
  private loopCount = 0;
  private trackStepDur: number[] = new Array(6).fill(0.125);
  private trackLen: number[] = new Array(6).fill(16);
  private tracks = Array.from({ length: 6 }, () => ({
    stepIndex: 0,
    nextTime: 0,
    lastCond: null as boolean | null,
  }));
  private queued: { bank: number; pat: number } | null = null;
  private rndSeed = 12345;
  private pauseSnap: { loopCount: number; steps: number[]; conds: (boolean | null)[] } | null = null;
  private clickTime = 0;
  private clickBeat = 0;

  constructor(private store: Store, private engine: AudioEngine) {}

  // --- transport -----------------------------------------------------
  async start(fromStart = true) {
    await this.engine.resume();
    const now = this.engine.currentTime + 0.06;
    if (fromStart || !this.pauseSnap) {
      this.beginLoop(now, 0, true);
    } else {
      // Resume from pause: restore each track's position and the loop count so
      // playback continues rather than restarting from step 0.
      this.beginLoop(now, this.pauseSnap.loopCount, false);
      this.loopStartTime = now - this.pauseSnap.steps[0] * this.masterStepDur;
      for (let i = 0; i < 6; i++) {
        this.tracks[i].stepIndex = this.pauseSnap.steps[i];
        this.tracks[i].lastCond = this.pauseSnap.conds[i];
        this.tracks[i].nextTime = now;
      }
      this.pauseSnap = null;
    }
    this.store.ui.playing = true;
    this.store.ui.paused = false;
    this.applyFx();
    this.store.emit("transport");
    this.scheduleLoop();
  }

  stop() {
    this.store.ui.playing = false;
    this.store.ui.paused = false;
    this.store.ui.playstep = -1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.engine.panic();
    this.store.emit("transport");
  }

  pause() {
    // Snapshot the playhead so start(false) resumes in place.
    this.pauseSnap = {
      loopCount: this.loopCount,
      steps: this.tracks.map((t) => t.stepIndex),
      conds: this.tracks.map((t) => t.lastCond),
    };
    this.store.ui.playing = false;
    this.store.ui.paused = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.store.emit("transport");
  }

  toggle() {
    if (this.store.ui.playing) this.pause();
    else this.start(!this.store.ui.paused);
  }

  private beginLoop(startTime: number, loopCount: number, resetCond: boolean) {
    const p = this.store.currentPattern;
    const baseSixteenth = 60 / p.bpm / 4;
    this.loopStartTime = startTime;
    this.loopCount = loopCount;
    this.masterLen = p.chg > 0 ? p.chg : p.patternLength;
    this.masterStepDur = baseSixteenth / SCALE_VALUES[p.patternScale];
    this.clickTime = startTime;
    this.clickBeat = 0;
    for (let i = 0; i < 6; i++) {
      const t = this.store.trackTiming(i);
      this.trackLen[i] = t.length;
      this.trackStepDur[i] = baseSixteenth / SCALE_VALUES[t.scale];
      this.tracks[i].stepIndex = 0;
      this.tracks[i].nextTime = startTime;
      // PRE/NEI reference the most-recent conditional across loops; only wipe the
      // history when the pattern actually changes (or on a fresh start).
      if (resetCond) this.tracks[i].lastCond = null;
    }
  }

  private get masterBoundaryTime(): number {
    return this.loopStartTime + this.masterLen * this.masterStepDur;
  }

  // --- scheduling ----------------------------------------------------
  private scheduleLoop = () => {
    if (!this.store.ui.playing) return;
    const now = this.engine.currentTime;
    const horizon = now + LOOKAHEAD;

    // Gather + process events, crossing loop/pattern boundaries PROACTIVELY so
    // the next loop's downbeat is scheduled ahead of time (not in the past).
    // Events are processed segment-by-segment against the pattern that is current
    // for that segment, before crossing changes store.currentPattern.
    let guard = 0;
    while (guard++ < 64) {
      const boundary = this.masterBoundaryTime;
      const h = Math.min(horizon, boundary);
      const events: DueEvent[] = [];
      for (let i = 0; i < 6; i++) {
        const tk = this.tracks[i];
        while (tk.nextTime < h) {
          events.push({ time: tk.nextTime, track: i, step: tk.stepIndex });
          tk.stepIndex = (tk.stepIndex + 1) % this.trackLen[i];
          tk.nextTime += this.trackStepDur[i];
        }
      }
      // Order for PRE/NEI correctness: by time, then track index.
      events.sort((a, b) => a.time - b.time || a.track - b.track);
      for (const ev of events) this.processStep(ev.track, ev.step, ev.time);

      if (boundary <= horizon + 1e-9) this.crossBoundary(boundary);
      else break;
    }

    this.scheduleClicks(now, horizon);
    this.timer = window.setTimeout(this.scheduleLoop, TICK_MS);
  };

  private scheduleClicks(now: number, horizon: number) {
    const c = this.store.project.click;
    if (!c.on) return;
    const beatDur = this.masterStepDur * 4; // quarter note
    const beatsPerBar = c.sig + 1;
    if (this.clickTime < now - beatDur) {
      this.clickTime = now;
      this.clickBeat = 0;
    }
    while (this.clickTime < horizon) {
      this.triggerClick(this.clickTime, this.clickBeat % beatsPerBar === 0, c.vol);
      this.clickTime += beatDur;
      this.clickBeat++;
    }
  }

  private triggerClick(when: number, accent: boolean, vol: number) {
    const level = (vol / 127) * (accent ? 55 : 38);
    this.engine.trigger({
      trackIndex: 99,
      when,
      freq: accent ? 2000 : 1400,
      machine: "perc",
      color: 8,
      shape: 0,
      sweep: 0,
      contour: 0,
      decay: 6,
      gate: false,
      noteLenSec: 0.02,
      volume: level,
      level: 100,
      punch: false,
      pan: 0,
      velocity: 1,
      delaySend: 0,
      reverbSend: 0,
      lfoHz: 0,
      lfoDepth: 0,
      lfoWave: "tri",
      lfoDest: "none",
      lfoRst: true,
      lfoStartPhase: 0,
      lfoFreePhase: 0,
      lfoFade: 0,
    });
  }

  private crossBoundary(boundaryTime: number) {
    // Advance chain / apply queued pattern at the loop boundary. A one-pattern
    // "chain" is treated as no chain (so loopCount keeps counting for 1ST/A:B).
    let switched = false;
    if (this.store.ui.chain && this.store.ui.chain.length > 1) {
      this.store.ui.chainPos = (this.store.ui.chainPos + 1) % this.store.ui.chain.length;
      const g = this.store.ui.chain[this.store.ui.chainPos];
      this.store.project.currentBank = Math.floor(g / 16);
      this.store.project.currentPattern = g % 16;
      switched = true;
    } else if (this.queued) {
      this.store.project.currentBank = this.queued.bank;
      this.store.project.currentPattern = this.queued.pat;
      this.queued = null;
      switched = true;
    }
    this.beginLoop(boundaryTime, switched ? 0 : this.loopCount + 1, switched);
    this.applyFx();
    if (switched) this.store.emit("pattern");
  }

  /** Queue a pattern to start at the next loop boundary (or immediately if stopped). */
  queuePattern(bank: number, pat: number) {
    if (!this.store.ui.playing) {
      this.store.project.currentBank = bank;
      this.store.project.currentPattern = pat;
      this.store.emit("pattern");
      return;
    }
    this.queued = { bank, pat };
    this.store.flash(`CUE ${String.fromCharCode(65 + bank)}${pat + 1}`);
  }

  private processStep(trackIndex: number, stepIndex: number, time: number) {
    const seq = this.store.trackSeq(trackIndex);
    if (seq.mute) return;
    const step = seq.steps[stepIndex];
    if (!step.on) return;
    if (!this.evalCondition(trackIndex, step.cond)) return;

    // Track CHANCE (unless a conditional lock overrides it).
    const chance = this.effective(seq, step, "chance");
    if (step.cond.kind === "none" && chance < 100) {
      if (this.rand() * 100 >= chance) return;
    }

    this.scheduleTrig(trackIndex, step, time);
  }

  private scheduleTrig(trackIndex: number, step: Step, baseTime: number) {
    const seq = this.store.trackSeq(trackIndex);
    // swing + nudge offsets
    const swing = this.effective(seq, step, "swing");
    const stepDur = this.trackStepDur[trackIndex];
    let time = baseTime;
    // swing delays odd steps within the 16th grid
    const gridStep = Math.round((baseTime - this.loopStartTime) / stepDur);
    if (gridStep % 2 === 1) time += ((swing - 50) / 100) * stepDur;
    time += (step.nudge / TICKS_PER_STEP) * stepDur;

    if (step.retrig.on) {
      this.scheduleRetrig(trackIndex, step, time, stepDur);
    } else {
      const vp = this.resolveVoice(trackIndex, step, time);
      this.engine.trigger(vp);
    }
  }

  private scheduleRetrig(trackIndex: number, step: Step, time: number, stepDur: number) {
    const rate = RETRIG_RATES[step.retrig.rate].perStep; // retrigs per step
    const interval = stepDur / rate;
    const lenSteps = step.retrig.length; // in steps
    const total = Math.max(1, Math.floor(lenSteps * rate));
    for (let k = 0; k < total; k++) {
      const t = time + k * interval;
      // velocity fade curve
      let vscale = 1;
      const fade = step.retrig.fade / 128; // -1..~1
      const frac = total > 1 ? k / (total - 1) : 0;
      if (fade < 0) vscale = 1 + fade * frac; // fade out
      else if (fade > 0) vscale = 1 - fade + fade * frac; // fade in
      const vp = this.resolveVoice(trackIndex, step, t);
      vp.velocity *= clamp(vscale, 0, 1);
      this.engine.trigger(vp);
    }
  }

  // --- conditions ----------------------------------------------------
  private evalCondition(trackIndex: number, cond: TrigCondition): boolean {
    const fill = this.store.ui.fill || this.store.ui.fillLatched;
    const tk = this.tracks[trackIndex];
    let result: boolean;
    switch (cond.kind) {
      case "none":
        return true;
      case "fill":
        result = fill;
        break;
      case "notfill":
        result = !fill;
        break;
      case "first":
        result = this.loopCount === 0;
        break;
      case "notfirst":
        result = this.loopCount !== 0;
        break;
      case "prob":
        result = this.rand() * 100 < cond.prob;
        break;
      case "ratio":
        result = this.loopCount % cond.b === cond.a - 1;
        break;
      case "pre":
        return tk.lastCond === true; // does not update lastCond
      case "notpre":
        return tk.lastCond === false;
      case "nei": {
        if (trackIndex === 0) return false; // track 1 has no upper neighbour
        return this.tracks[trackIndex - 1].lastCond === true;
      }
      case "notnei": {
        if (trackIndex === 0) return true;
        return this.tracks[trackIndex - 1].lastCond === false;
      }
      default:
        return true;
    }
    tk.lastCond = result;
    return result;
  }

  private rand(): number {
    // deterministic-ish PRNG; reseeded per session
    this.rndSeed = (this.rndSeed * 1103515245 + 12345) & 0x7fffffff;
    return this.rndSeed / 0x7fffffff;
  }

  // --- parameter resolution -----------------------------------------
  /** Effective value of a lockable numeric param for a step. */
  private effective(seq: TrackSeq, step: Step, key: any): number {
    const locked = (step.plocks as any)[key];
    if (locked !== undefined) return locked;
    const preset = this.presetFor(seq, step);
    if (key in preset.params) return (preset.params as any)[key];
    return (preset as any)[key];
  }

  private presetFor(seq: TrackSeq, step: Step): Preset {
    if (step.presetLock !== null) {
      const lp = this.store.currentPattern.lockedPresets[step.presetLock];
      if (lp) return lp;
    }
    return seq.preset;
  }

  /** Build VoiceParams for a step (or a live note when step is a synthetic one). */
  resolveVoice(trackIndex: number, step: Step, when: number): VoiceParams {
    const seq = this.store.trackSeq(trackIndex);
    const preset = this.presetFor(seq, step);
    const machine = step.machineLock ?? preset.machine;
    const P = <T extends string>(k: T): number => {
      const locked = (step.plocks as any)[k];
      if (locked !== undefined) return locked;
      if (k in preset.params) return (preset.params as any)[k];
      return (preset as any)[k];
    };

    const pattern = this.store.currentPattern;
    const transpose = pattern.kbTranspose + seq.kbt;
    const note = clamp((step.note ?? seq.padNote) + transpose, 0, 127);

    // velocity
    const vel = preset.vel;
    let velocity = step.velocity ?? 100;
    if (this.store.project.padFixVelocityGlobal && vel.fix > 0) velocity = vel.fix;
    else if (vel.fix > 0) velocity = vel.fix;
    const velNorm = velocity / 127;
    // velocity -> volume depth
    const volDepth = vel.vdep / 127;
    const velVolMul = 1 - volDepth + volDepth * velNorm;

    // note length in seconds
    const lenSteps = step.length ?? 1;
    const noteLenSec =
      lenSteps < 0 ? 999 : (lenSteps / 1) * this.trackStepDur[trackIndex];

    // LFO
    const lfo = preset.lfo;
    const lfoHz = this.lfoHz(lfo, pattern.bpm);
    const lfoStatic = this.staticMod(lfo, this.engine);

    // gather base params, applying static LFO + velocity mod for non-continuous dests
    const applyMods = (key: ModDest, base: number): number => {
      let v = base;
      if (lfo.dest === key && !CONTINUOUS.has(key)) v += lfoStatic * modRange(key);
      if (vel.dest === key) v += (vel.ddep / 64) * velNorm * modRange(key);
      return v;
    };

    const color = applyMods("color", P("color"));
    const shape = P("shape");
    const sweep = applyMods("sweep", P("sweep"));
    const contour = applyMods("contour", P("contour"));
    const decay = applyMods("decay", P("decay"));
    const pitch = applyMods("pitch", P("pitch"));
    let delaySend = applyMods("delaySend", P("delaySend"));
    let reverbSend = applyMods("reverbSend", P("reverbSend"));
    let pan = applyMods("pan", (preset as any).pan);
    const volume = P("volume") * velVolMul;

    const punchLock = (step.plocks as any).punch;
    const gateLock = (step.plocks as any).gate;
    const punch = punchLock !== undefined ? !!punchLock : preset.punch;
    const gate = gateLock !== undefined ? !!gateLock : preset.gate;

    const freq = midiToFreq(note) * Math.pow(2, pitch / 12);

    return {
      trackIndex,
      when,
      freq,
      machine,
      color: clamp(color, 0, 127),
      shape: clamp(shape, 0, 127),
      sweep: clamp(sweep, 0, 127),
      contour: clamp(contour, 0, 127),
      decay: clamp(decay, 0, 127),
      gate,
      noteLenSec,
      volume: clamp(volume, 0, 127),
      level: (step.plocks as any).level ?? preset.level,
      punch,
      pan: clamp(pan, -64, 63),
      velocity: velNorm,
      delaySend: clamp(delaySend, 0, 127),
      reverbSend: clamp(reverbSend, 0, 127),
      lfoHz,
      lfoDepth: lfo.depth,
      lfoWave: lfo.wave,
      lfoDest: lfo.dest,
      lfoRst: lfo.rst,
      lfoStartPhase: lfo.sph / 128,
      lfoFreePhase: this.engine.lfoFreePhase(lfoHz),
      lfoFade: lfo.fade,
    };
  }

  private lfoHz(lfo: LfoState, bpm: number): number {
    const cyclesPerWhole = (lfo.speed * MULT_VALUES[lfo.mult]) / 128;
    const wholeNoteSec = (60 / bpm) * 4;
    const hz = cyclesPerWhole / wholeNoteSec;
    return clamp(hz, -400, 400);
  }

  private staticMod(lfo: LfoState, engine: AudioEngine): number {
    if (lfo.dest === "none" || lfo.depth === 0) return 0;
    const hz = this.lfoHz(lfo, this.store.currentPattern.bpm);
    const phase = lfo.rst ? lfo.sph / 128 : engine.lfoFreePhase(hz);
    const v = waveValue(lfo.wave, ((phase % 1) + 1) % 1);
    return v * (lfo.depth / 64);
  }

  // --- live play -----------------------------------------------------
  /** Play a note now (pad/keyboard). Optionally record it in LIVE mode. */
  playNote(trackIndex: number, note: number | null, velocity = 100) {
    const seq = this.store.trackSeq(trackIndex);
    const synthetic: Step = {
      ...seq.steps[0],
      on: true,
      plocks: {},
      note,
      velocity,
      length: null,
      nudge: 0,
      retrig: seq.steps[0].retrig,
      cond: { kind: "none", prob: 100, a: 1, b: 2 },
      presetLock: null,
      machineLock: null,
    };
    const vp = this.resolveVoice(trackIndex, synthetic, 0);
    this.engine.trigger(vp);

    if (this.store.ui.liveRec && this.store.ui.playing) {
      this.recordLive(trackIndex, note, velocity);
    }
  }

  releaseNote(trackIndex: number) {
    this.engine.releaseTrack(trackIndex);
  }

  /** Play a live retrig roll (hold RETRIG + pad) using the track's default retrig. */
  playRetrig(trackIndex: number, note: number | null, velocity = 100) {
    const seq = this.store.trackSeq(trackIndex);
    const r = seq.retrigDefault;
    const stepDur =
      this.trackStepDur[trackIndex] ||
      60 / this.store.currentPattern.bpm / 4 / SCALE_VALUES[this.store.trackTiming(trackIndex).scale];
    const synthetic: Step = {
      ...seq.steps[0],
      on: true,
      plocks: {},
      note,
      velocity,
      length: null,
      nudge: 0,
      retrig: { on: true, rate: r.rate, length: r.length, fade: r.fade },
      cond: { kind: "none", prob: 100, a: 1, b: 2 },
      presetLock: null,
      machineLock: null,
    };
    const when = this.engine.currentTime + 0.02;
    this.scheduleRetrig(trackIndex, synthetic, when, stepDur);
  }

  private recordLive(trackIndex: number, note: number | null, velocity: number) {
    const now = this.engine.currentTime;
    const dur = this.trackStepDur[trackIndex];
    let pos = (now - this.loopStartTime) / dur;
    const len = this.trackLen[trackIndex];
    let stepIndex: number;
    let nudge = 0;
    if (this.store.project.quantizeLiveRec) {
      stepIndex = Math.round(pos) % len;
    } else {
      stepIndex = Math.floor(pos) % len;
      nudge = Math.round((pos - Math.floor(pos)) * TICKS_PER_STEP);
    }
    if (stepIndex < 0) stepIndex += len;
    const step = this.store.trackSeq(trackIndex).steps[stepIndex];
    step.on = true;
    step.note = note;
    step.velocity = velocity;
    step.nudge = nudge;
    this.store.markUsed();
    this.store.emit("pattern");
  }

  // --- fx ------------------------------------------------------------
  applyFx() {
    const p = this.store.currentPattern;
    this.engine.updateFx(p.fx);
    this.engine.setDelayTime(p.fx, p.bpm);
  }

  /** Current visual step index for a track (for the playhead), or -1 if stopped. */
  visualStep(trackIndex: number): number {
    if (!this.store.ui.playing) return -1;
    const now = this.engine.currentTime;
    const dur = this.trackStepDur[trackIndex];
    const len = this.trackLen[trackIndex];
    let s = Math.floor((now - this.loopStartTime) / dur) % len;
    if (s < 0) s += len;
    return s;
  }
}

// Destinations the worklet modulates continuously; the rest are sampled at trig.
const CONTINUOUS = new Set<ModDest>(["pitch", "fineTune", "shape", "volume"]);

function modRange(dest: ModDest): number {
  switch (dest) {
    case "pitch":
      return 24;
    case "pan":
      return 64;
    default:
      return 127;
  }
}

function waveValue(wave: string, phase: number): number {
  switch (wave) {
    case "rnd":
      return Math.random() * 2 - 1; // per-trig sample, matching the worklet's RND
    case "sine":
      return Math.sin(phase * Math.PI * 2);
    case "sqr":
      return phase < 0.5 ? 1 : -1;
    case "saw":
      return 1 - 2 * phase;
    case "ramp":
      return 2 * phase - 1;
    case "env":
      return Math.exp(-3 * phase) * 2 - 1;
    case "tri":
    default:
      return phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase;
  }
}
