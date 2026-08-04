// ---------------------------------------------------------------------------
// Core data model for the web:cycles engine.
//
// The hierarchy mirrors the hardware:
//   Project -> 6 Banks (A-F) x 16 Patterns -> 6 Tracks -> 64 Steps
// A Track carries a "preset" (the machine + all sound parameters) plus its
// sequencer data. Steps carry note trigs and parameter locks.
// ---------------------------------------------------------------------------

export type MachineId = "kick" | "snare" | "metal" | "perc" | "tone" | "chord";

/** The 12 continuous track parameters exposed on the knob grid. */
export type TrackParamId =
  | "pitch"
  | "decay"
  | "color"
  | "shape"
  | "sweep"
  | "contour"
  | "delaySend"
  | "reverbSend"
  | "lfoSpeed"
  | "volume"
  | "swing"
  | "chance";

/** Parameters that can be parameter-locked on a step. */
export type LockableParamId =
  | TrackParamId
  | "punch"
  | "gate"
  | "pan"
  | "level"
  | "note"
  | "velocity"
  | "length"
  | "lfoWave"
  | "lfoMult"
  | "lfoDest"
  | "lfoDepth";

export type LfoWave = "tri" | "sine" | "sqr" | "saw" | "env" | "ramp" | "rnd";

/** LFO / velocity modulation destinations (Appendix B). */
export type ModDest =
  | "none"
  | "pitch"
  | "fineTune"
  | "decay"
  | "color"
  | "shape"
  | "sweep"
  | "contour"
  | "delaySend"
  | "reverbSend"
  | "volume"
  | "pan"
  | "punch"
  | "gate";

export interface LfoState {
  speed: number; // -64..63 (also mirrored by the lfoSpeed track param)
  mult: number; // index into MULT_VALUES
  dest: ModDest;
  depth: number; // -64..63
  wave: LfoWave;
  // LFO SETUP
  rst: boolean; // reset phase on trig
  fade: number; // -64..63
  sph: number; // 0..127 start phase
}

export interface VelState {
  fix: number; // 0 = OFF (dynamic), else fixed velocity 1..127
  vdep: number; // 0..127 velocity->volume depth
  dest: ModDest; // velocity modulation destination
  ddep: number; // -64..63
}

/** A track preset: the machine plus every sound parameter. */
export interface Preset {
  name: string;
  machine: MachineId;
  params: Record<TrackParamId, number>;
  punch: boolean;
  gate: boolean;
  level: number; // 0..127
  pan: number; // -64..63
  lfo: LfoState;
  vel: VelState;
}

export type TrigConditionKind =
  | "none"
  | "fill"
  | "notfill"
  | "pre"
  | "notpre"
  | "nei"
  | "notnei"
  | "first"
  | "notfirst"
  | "prob" // X% probability
  | "ratio"; // A:B

export interface TrigCondition {
  kind: TrigConditionKind;
  prob: number; // for "prob" (1..100)
  a: number; // for "ratio"
  b: number; // for "ratio"
}

export interface RetrigState {
  on: boolean;
  rate: number; // index into RETRIG_RATES
  length: number; // fraction of a step (as a multiplier), see spec
  fade: number; // -128..127
}

export interface Step {
  on: boolean; // note trig present
  lock: boolean; // lock trig (no note, only p-locks) — derived when !on but has locks
  /** Parameter locks: paramId -> value. Presence means "locked on this step". */
  plocks: Partial<Record<LockableParamId, number>>;
  note: number | null; // null => use track default padNote; else MIDI note
  velocity: number | null; // null => pattern default
  length: number | null; // null => default; in 1/16 steps, INF encoded as -1
  nudge: number; // micro timing, -23..23 (ticks within a step)
  retrig: RetrigState;
  cond: TrigCondition;
  presetLock: number | null; // index into pattern.lockedPresets or null
  machineLock: MachineId | null;
}

export type ScaleMode = "pattern" | "track";

export interface TrackSeq {
  preset: Preset;
  steps: Step[]; // always length 64; only first `length` used
  length: number; // 1..64
  scale: number; // index into SCALE_VALUES
  mute: boolean;
  midiChannel: number; // 1..16
  midiOut: boolean; // MOUT
  kbt: number; // keyboard transpose -60..60
  padNote: number; // default MIDI note for pad/trig
  retrigDefault: RetrigState; // RETRIG SETUP: default retrig for held-retrig play
}

export interface FxState {
  delayTime: number; // 1..128
  delayFeedback: number; // 0..198
  reverbSize: number; // 1..127, 128 => INF
  reverbTone: number; // -64..63
}

export interface Pattern {
  name: string;
  tracks: TrackSeq[]; // 6
  scaleMode: ScaleMode;
  patternLength: number; // used when scaleMode === "pattern"
  patternScale: number; // used when scaleMode === "pattern"
  chg: number; // change length, 0 => OFF (default)
  bpm: number;
  fx: FxState;
  swing: number; // 50..80 master swing baseline (per-track swing param refines)
  lockedPresets: Preset[]; // up to 64, referenced by presetLock indices
  kbTranspose: number; // pattern keyboard transpose
  used: boolean; // whether the pattern contains data (for pattern-select LEDs)
}

export interface ClickState {
  on: boolean;
  pre: boolean; // preroll
  sig: number; // time signature index
  vol: number; // 0..127
}

export interface Project {
  name: string;
  banks: Pattern[][]; // [6][16]
  currentBank: number; // 0..5
  currentPattern: number; // 0..15
  click: ClickState;
  quantizeLiveRec: boolean;
  padFixVelocityGlobal: boolean;
}
