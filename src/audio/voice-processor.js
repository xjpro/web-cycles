// AudioWorklet FM voice processor for web:cycles.
//
// One instance = one polyphony slot. It is idle until it receives a "trigger"
// message carrying every sound parameter for a single note. It then synthesizes
// a mono voice (FM engine -> mod/pitch/amp envelopes -> overdrive) until the amp
// envelope completes, posts "done", and outputs silence. All six Model:Cycles
// machines are emulated here. The math is tuned by ear, not a clone of Elektron
// DSP, but each machine's parameters behave as the manual describes.

const TWO_PI = Math.PI * 2;

// --- helpers -------------------------------------------------------------
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
// map 0..127 -> 0..1
function n127(v) {
  return clamp(v / 127, 0, 1);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
// soft clip / drive
function shape(x, drive) {
  if (drive <= 0.0001) return x;
  const k = 1 + drive * 24;
  return Math.tanh(x * k) / Math.tanh(k > 8 ? 8 : k);
}

const WAVES = { tri: 0, sine: 1, sqr: 2, saw: 3, env: 4, ramp: 5, rnd: 6 };
function lfoSample(waveId, phase, rndState) {
  // phase in 0..1
  switch (waveId) {
    case WAVES.sine:
      return Math.sin(phase * TWO_PI);
    case WAVES.sqr:
      return phase < 0.5 ? 1 : -1;
    case WAVES.saw:
      return 1 - 2 * phase; // falls
    case WAVES.ramp:
      return 2 * phase - 1; // rises
    case WAVES.env:
      // one-shot exponential decay (sawtooth-ish with exp curve)
      return Math.exp(-3 * phase) * 2 - 1;
    case WAVES.rnd:
      return rndState.value;
    case WAVES.tri:
    default:
      return phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase;
  }
}

class VoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.reset();
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === "trigger") this.trigger(d);
      else if (d.type === "release") this.release();
      else if (d.type === "kill") this.hardStop();
    };
  }

  reset() {
    this.p = {}; // params
    this.t = 0; // seconds since trigger
    this.phaseC = 0; // carrier phase (radians)
    this.phaseM1 = 0;
    this.phaseM2 = 0;
    this.fbState = 0;
    this.ampVal = 0;
    this.released = false;
    this.releaseAt = Infinity;
    this.lfoPhase = 0;
    this.rnd = { value: 0, lastCycle: -1 };
    // one-pole low-pass state (chord filter contour)
    this.lp = 0;
    // chord operator phases
    this.chordPh = [0, 0, 0, 0];
    this.noiseSeed = 22222;
  }

  noise() {
    // fast LCG white noise, symmetric in [-1, 1). `& 0xffffffff` would produce a
    // SIGNED int32 in JS (=> [-2,0) after scaling, a DC offset); `>>> 0` keeps it
    // unsigned.
    this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) >>> 0;
    return this.noiseSeed / 0x80000000 - 1;
  }

  trigger(d) {
    this.reset();
    this.p = d;
    this.active = true;
    this.t = 0;
    this.ampVal = 0;
    // Sample-accurate scheduled start. Envelopes stay at 0 until this time.
    this.startTime = d.when && d.when > currentTime ? d.when : 0;

    const sr = sampleRate;
    const dec = n127(d.decay);
    // Decay time: exponential 6ms .. ~9s
    this.decaySec = 0.006 * Math.pow(2, dec * 10.5);
    // Attack: very short; punch shortens further and adds a transient
    this.attackSec = d.gate ? 0.004 : lerp(0.0018, 0.001, d.punch ? 1 : 0);
    this.gate = !!d.gate;
    this.noteLen = d.noteLenSec > 0 ? d.noteLenSec : 0.05;

    // Contour = modulation envelope depth & its own decay
    this.contour = n127(d.contour);
    this.modEnvSec = lerp(0.01, this.decaySec, 0.6);

    // Sweep = pitch sweep (depth+time) for most machines
    this.sweep = n127(d.sweep);

    // LFO
    this.lfoDepth = (d.lfoDepth || 0) / 64; // -1..~1
    this.lfoHz = d.lfoHz || 0;
    this.lfoWave = WAVES[d.lfoWave] ?? WAVES.tri;
    this.lfoDest = d.lfoDest || "none";
    this.lfoPhase = d.lfoRst ? (d.lfoStartPhase || 0) : (d.lfoFreePhase || 0);
    this.lfoFade = (d.lfoFade || 0) / 64;

    // overdrive amount from volume(>60) + punch
    const vol = d.volume;
    this.drive = clamp((vol - 60) / 67, 0, 1) * 0.9 + (d.punch ? 0.35 : 0);
    // output level from volume (0..60 scales level, >60 mostly adds drive)
    this.outLevel = (Math.min(vol, 60) / 60) * (d.level / 127) * (d.velocity ?? 1);
    if (d.punch) this.outLevel *= 1.18;

    this.baseFreq = d.freq;
    this.setupMachine(d);
    this.port.postMessage({ type: "started", id: d.id });
  }

  setupMachine(d) {
    const m = d.machine;
    const color = n127(d.color);
    const shp = n127(d.shape);
    this.m = { color, shp };
    // Pitch sweep default direction: upward start dropping to base (kick/perc/snare)
    this.sweepDepth = this.sweep * 4; // up to 4 octaves
    this.sweepTime = lerp(0.005, 0.35, this.sweep);
    switch (m) {
      case "kick":
        this.ratioM = 0.5;
        this.modIndex = shp * 9;
        this.feedback = shp * 0.7;
        this.squareBlend = color; // color = soft square-like modulation
        this.noiseAmt = 0;
        break;
      case "snare":
        this.ratioM = 1.0 + color * 5.5; // inharmonicity
        this.modIndex = shp * 12;
        this.feedback = shp * 0.9;
        this.noiseAmt = 0.35 + shp * 0.4;
        this.squareBlend = 0;
        break;
      case "metal":
        // Tune offset A/B -> two detuned inharmonic modulators
        this.ratioM = 1.4 + color * 6.7; // tune offset A
        this.ratio2 = 2.1 + this.sweep * 7.3; // sweep = tune offset B
        this.modIndex = shp * 10;
        this.feedback = shp * 1.1;
        this.noiseAmt = 0.12;
        this.squareBlend = 0;
        this.metal = true;
        this.sweepDepth = 0; // sweep repurposed as tune, no pitch sweep
        break;
      case "perc":
        this.ratioM = 1.0 + color * 7.0; // inharmonicity
        this.modIndex = shp * 9;
        this.feedback = 0;
        this.noiseAmt = 0.1 + color * 0.15;
        this.squareBlend = 0;
        break;
      case "tone":
        // color = modulator ratio (musical), sweep = feedback
        this.ratioM = this.quantizeRatio(color);
        this.modIndex = shp * 8;
        this.feedback = this.sweep * 1.8;
        this.noiseAmt = 0;
        this.squareBlend = 0;
        this.sweepDepth = 0; // sweep is feedback here
        break;
      case "chord":
        this.setupChord(d, color, shp);
        this.sweepDepth = 0;
        break;
    }
  }

  quantizeRatio(color) {
    // map 0..1 to a set of musical FM ratios
    const ratios = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7];
    return ratios[Math.min(ratios.length - 1, Math.floor(color * ratios.length))];
  }

  setupChord(d, color, shp) {
    // Shape selects a chord/unison table; encode a few common ones by index.
    const tables = [
      [0, 0.04, 0, 0.08], // unison detune-ish
      [0, 3, 7, 12], // minor
      [0, 4, 7, 12], // major
      [0, 2, 7, 12], // sus2
      [0, 5, 7, 12], // sus4
      [0, 3, 7, 10], // m7
      [0, 4, 7, 11], // M7
      [0, 4, 7, 10], // 7
      [0, 3, 6, 9], // dim7
      [0, 7, 12, 19], // fifths
    ];
    const idx = Math.min(tables.length - 1, Math.floor(shp * tables.length));
    this.chordIntervals = tables[idx];
    this.chordDetune = color * 0.06; // color -> detune/interval mix
    this.chordSweep = this.sweep; // wavetable sweep amount
    this.chordFilter = true;
    this.modIndex = 0;
    this.feedback = 0;
    this.noiseAmt = 0;
    this.squareBlend = 0;
  }

  release() {
    this.released = true;
    // start amp release now if in gate mode
    if (this.gate) this.releaseAt = this.t;
  }
  hardStop() {
    this.active = false;
    this.port.postMessage({ type: "done", id: this.p.id });
  }

  ampEnvelope(dt) {
    // returns current amplitude 0..1
    const t = this.t;
    let target;
    if (this.gate) {
      // hold until noteLen (or an explicit release / note-off), then decay
      if (this.released && this.releaseAt < Infinity && t >= this.releaseAt) {
        const dt2 = t - this.releaseAt;
        target = Math.exp(-dt2 / (this.decaySec * 0.5));
      } else if (t < this.attackSec) {
        target = t / this.attackSec;
      } else if (t < this.attackSec + this.noteLen) {
        target = 1;
      } else {
        const dt2 = t - (this.attackSec + this.noteLen);
        target = Math.exp(-dt2 / (this.decaySec * 0.5));
      }
    } else {
      if (t < this.attackSec) {
        target = t / this.attackSec;
      } else {
        const dt2 = t - this.attackSec;
        target = Math.exp(-dt2 / (this.decaySec * 0.5));
      }
    }
    // smooth to avoid clicks
    this.ampVal = target;
    return this.ampVal;
  }

  // apply LFO to a destination, returning modulation offset in the param's units
  computeLfo(dt) {
    if (this.lfoDest === "none" || this.lfoHz <= 0) return 0;
    this.lfoPhase += this.lfoHz * dt;
    if (this.lfoWave === WAVES.rnd) {
      const cyc = Math.floor(this.lfoPhase);
      if (cyc !== this.rnd.lastCycle) {
        this.rnd.lastCycle = cyc;
        this.rnd.value = this.noise();
      }
    }
    let ph = this.lfoPhase % 1;
    if (ph < 0) ph += 1;
    let v = lfoSample(this.lfoWave, ph, this.rnd);
    // FADE: positive => fade the modulation fully out; negative => fade fully in.
    if (this.lfoFade > 0) {
      const fadeTime = 0.05 + this.lfoFade * 4;
      v *= Math.max(0, 1 - this.t / fadeTime);
    } else if (this.lfoFade < 0) {
      const fadeTime = 0.05 - this.lfoFade * 4;
      v *= Math.min(1, this.t / fadeTime);
    }
    return v * this.lfoDepth;
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    if (!this.active) {
      if (out) out.fill(0);
      return true;
    }
    const sr = sampleRate;
    const dt = 1 / sr;

    for (let i = 0; i < out.length; i++) {
      // Hold silent until the scheduled start time is reached.
      if (this.startTime > 0 && currentTime + i / sr < this.startTime) {
        out[i] = 0;
        continue;
      }
      const lfo = this.computeLfo(dt);
      let sample = this.renderMachine(dt, lfo);
      const amp = this.ampEnvelope(dt);
      let volMod = 1;
      if (this.lfoDest === "volume") volMod = clamp(1 + lfo, 0, 2);
      sample *= amp * this.outLevel * volMod;
      sample = shape(sample, this.drive);
      out[i] = sample;
      this.t += dt;
    }

    // termination: amp fully decayed. A released (note-off) gate voice must free
    // promptly rather than hold for the whole note length (INF => ~999s leak).
    const t = this.t;
    let fullDecay;
    if (this.gate) {
      const relStart =
        this.released && this.releaseAt < Infinity
          ? this.releaseAt
          : this.attackSec + this.noteLen;
      fullDecay = relStart + this.decaySec * 4.2;
    } else {
      fullDecay = this.attackSec + this.decaySec * 4.2;
    }
    if (t > fullDecay && this.ampEnvelope(dt) < 0.0006) {
      this.active = false;
      this.port.postMessage({ type: "done", id: this.p.id });
    }
    return true;
  }

  renderMachine(dt, lfo) {
    if (this.p.machine === "chord") return this.renderChord(dt, lfo);

    // pitch (with sweep + lfo pitch mod)
    let freq = this.baseFreq;
    if (this.sweepDepth > 0) {
      const s = Math.exp(-this.t / (this.sweepTime + 0.0001));
      freq *= Math.pow(2, this.sweepDepth * s);
    }
    if (this.lfoDest === "pitch") freq *= Math.pow(2, lfo);
    if (this.lfoDest === "fineTune") freq *= Math.pow(2, lfo * 0.08);

    // modulation envelope (contour)
    const modEnv = Math.exp(-this.t / (this.modEnvSec + 0.0001));
    let index = this.modIndex * lerp(1, modEnv, this.contour);
    if (this.lfoDest === "shape") index *= clamp(1 + lfo, 0, 3);

    // modulator(s)
    const wM1 = TWO_PI * freq * this.ratioM;
    this.phaseM1 += wM1 * dt;
    let mod = Math.sin(this.phaseM1 + this.feedback * this.fbState);

    if (this.squareBlend > 0) {
      // blend a soft square for "square-like modulation" (kick color)
      const sq = Math.tanh(Math.sin(this.phaseM1) * 4);
      mod = lerp(mod, sq, this.squareBlend);
    }
    if (this.ratio2) {
      const wM2 = TWO_PI * freq * this.ratio2;
      this.phaseM2 += wM2 * dt;
      mod = (mod + Math.sin(this.phaseM2)) * 0.6;
    }
    this.fbState = mod;

    // carrier
    this.phaseC += TWO_PI * freq * dt;
    let carrier = Math.sin(this.phaseC + index * mod);

    if (this.noiseAmt > 0) {
      const nz = this.noise();
      carrier = lerp(carrier, carrier * (0.5 + nz), this.noiseAmt * 0.8) + nz * this.noiseAmt * 0.3;
    }
    // keep phases bounded
    if (this.phaseC > TWO_PI) this.phaseC -= TWO_PI;
    if (this.phaseM1 > TWO_PI) this.phaseM1 -= TWO_PI;
    if (this.phaseM2 > TWO_PI) this.phaseM2 -= TWO_PI;
    return carrier;
  }

  renderChord(dt, lfo) {
    let freq = this.baseFreq;
    if (this.lfoDest === "pitch") freq *= Math.pow(2, lfo);
    // sum operators as individual voices
    let sum = 0;
    const intervals = this.chordIntervals;
    for (let k = 0; k < 4; k++) {
      const semis = intervals[k] + (k === 0 ? 0 : this.chordDetune * k);
      const f = freq * Math.pow(2, semis / 12);
      this.chordPh[k] += TWO_PI * f * dt;
      if (this.chordPh[k] > TWO_PI) this.chordPh[k] -= TWO_PI;
      // wavetable sweep: morph sine->saw as chordSweep rises
      const s = Math.sin(this.chordPh[k]);
      const ph = this.chordPh[k] / TWO_PI;
      const saw = 2 * ph - 1;
      sum += lerp(s, saw, this.chordSweep) * 0.25;
    }
    // filter cutoff envelope depth = contour
    const env = Math.exp(-this.t / (this.decaySec * 0.6 + 0.0001));
    const cutoff = lerp(0.06, 1, lerp(1, env, this.contour));
    const a = clamp(cutoff, 0.02, 1);
    this.lp += a * (sum - this.lp);
    return this.lp;
  }
}

registerProcessor("voice-processor", VoiceProcessor);
