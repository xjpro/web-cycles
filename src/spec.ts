import type {
  LfoWave,
  MachineId,
  ModDest,
  TrackParamId,
  TrigConditionKind,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** MIDI note number -> name, using C3 = 60 convention (Elektron-style). */
export function noteName(midi: number): string {
  const n = Math.max(0, Math.min(127, Math.round(midi)));
  const name = NOTE_NAMES[n % 12];
  const octave = Math.floor(n / 12) - 2; // 60 -> C3
  return `${name}${octave}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export const DEFAULT_NOTE = 60; // C3

// ---------------------------------------------------------------------------
// Machines
// ---------------------------------------------------------------------------

export interface MachineDef {
  id: MachineId;
  label: string;
  blurb: string;
  /** Meaning of the four machine parameters, straight from the manual (p.35-36). */
  paramLabels: { color: string; shape: string; sweep: string; contour: string };
}

export const MACHINES: MachineDef[] = [
  {
    id: "kick",
    label: "Kick",
    blurb: "A solid all-round kick, inspired by classics and shaped for the future.",
    paramLabels: {
      color: "Soft square-like modulation",
      shape: "Triangle-like modulation and feedback",
      sweep: "Pitch sweep depth and time",
      contour: "Modulation envelope depth",
    },
  },
  {
    id: "snare",
    label: "Snare",
    blurb: "A shape-shifting snare, from alien sidesticks to a hefty punch.",
    paramLabels: {
      color: "Inharmonicity amount",
      shape: "Modulation amount and feedback",
      sweep: "Pitch sweep depth and time",
      contour: "Modulation envelope depth",
    },
  },
  {
    id: "metal",
    label: "Metal",
    blurb: "A sweetspot-laden metallic voice for all your cymbal needs.",
    paramLabels: {
      color: "Tune offset A",
      shape: "Modulation amount and feedback",
      sweep: "Tune offset B",
      contour: "Modulation envelope depth",
    },
  },
  {
    id: "perc",
    label: "Perc",
    blurb: "A percussion voice, from toms to the sound of hitting a signpost.",
    paramLabels: {
      color: "Inharmonicity amount",
      shape: "Modulation amount",
      sweep: "Pitch sweep",
      contour: "Modulation envelope depth",
    },
  },
  {
    id: "tone",
    label: "Tone",
    blurb: "A simple but powerful, highly dynamic 2-OP voice. Great for bass.",
    paramLabels: {
      color: "Modulator ratio",
      shape: "Modulation amount",
      sweep: "Feedback amount",
      contour: "Modulation envelope depth",
    },
  },
  {
    id: "chord",
    label: "Chord",
    blurb: "A chord and unison cluster using the 4 FM operators as individual voices.",
    paramLabels: {
      color: "Interval mix / osc balance (unison: detune)",
      shape: "Unison / chord",
      sweep: "Wavetable sweep",
      contour: "Filter cutoff envelope depth",
    },
  },
];

export function machineDef(id: MachineId): MachineDef {
  return MACHINES.find((m) => m.id === id)!;
}

// ---------------------------------------------------------------------------
// Track parameters
// ---------------------------------------------------------------------------

export interface ParamDef {
  id: TrackParamId;
  label: string;
  min: number;
  max: number;
  default: number;
  bipolar?: boolean;
  /** Custom display formatter. */
  format?: (v: number, machine: MachineId) => string;
}

function pct(v: number): string {
  return `${Math.round(v)}`;
}

export const TRACK_PARAMS: ParamDef[] = [
  {
    id: "pitch",
    label: "Pitch",
    min: -24,
    max: 24,
    default: 0,
    bipolar: true,
    format: (v) => (v > 0 ? `+${v}` : `${v}`),
  },
  { id: "decay", label: "Decay", min: 0, max: 127, default: 64 },
  {
    id: "color",
    label: "Color",
    min: 0,
    max: 127,
    default: 64,
    format: (v, m) => `${Math.round(v)}`.padStart(1) + ` · ${machineDef(m).paramLabels.color}`,
  },
  {
    id: "shape",
    label: "Shape",
    min: 0,
    max: 127,
    default: 32,
    format: (v, m) => `${Math.round(v)} · ${machineDef(m).paramLabels.shape}`,
  },
  {
    id: "sweep",
    label: "Sweep",
    min: 0,
    max: 127,
    default: 0,
    format: (v, m) => `${Math.round(v)} · ${machineDef(m).paramLabels.sweep}`,
  },
  {
    id: "contour",
    label: "Contour",
    min: 0,
    max: 127,
    default: 0,
    format: (v, m) => `${Math.round(v)} · ${machineDef(m).paramLabels.contour}`,
  },
  {
    id: "delaySend",
    label: "Delay Send",
    min: 0,
    max: 127,
    default: 0,
    format: (v) => (v <= 0 ? "OFF" : `${Math.round(v)}`),
  },
  {
    id: "reverbSend",
    label: "Reverb Send",
    min: 0,
    max: 127,
    default: 0,
    format: (v) => (v <= 0 ? "OFF" : `${Math.round(v)}`),
  },
  {
    id: "lfoSpeed",
    label: "LFO Speed",
    min: -64,
    max: 63,
    default: 32,
    bipolar: true,
    format: (v) => `${Math.round(v)}`,
  },
  {
    id: "volume",
    label: "Volume + Dist",
    min: 0,
    max: 127,
    default: 60,
  },
  {
    id: "swing",
    label: "Swing",
    min: 50,
    max: 80,
    default: 50,
    format: (v) => `${pct(v)}%`,
  },
  {
    id: "chance",
    label: "Chance",
    min: 0,
    max: 100,
    default: 100,
    format: (v) => `${pct(v)}%`,
  },
];

export function paramDef(id: TrackParamId): ParamDef {
  return TRACK_PARAMS.find((p) => p.id === id)!;
}

/** Default parameter values for a fresh preset. */
export function defaultParams(): Record<TrackParamId, number> {
  const out = {} as Record<TrackParamId, number>;
  for (const p of TRACK_PARAMS) out[p.id] = p.default;
  return out;
}

// The 4x3 knob-grid layout as it appears on the hardware panel.
export const KNOB_GRID: TrackParamId[][] = [
  ["pitch", "decay", "color", "shape"],
  ["sweep", "contour", "delaySend", "reverbSend"],
  ["lfoSpeed", "volume", "swing", "chance"],
];

// ---------------------------------------------------------------------------
// LFO
// ---------------------------------------------------------------------------

export const LFO_WAVES: { id: LfoWave; label: string }[] = [
  { id: "tri", label: "TRI" },
  { id: "sine", label: "SINE" },
  { id: "sqr", label: "SQR" },
  { id: "saw", label: "SAW" },
  { id: "env", label: "ENV" },
  { id: "ramp", label: "RAMP" },
  { id: "rnd", label: "RND" },
];

// Multiplier values; index used by LfoState.mult. "x" prefix => tempo-synced.
export const MULT_VALUES = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
export function multLabel(i: number): string {
  return `x${MULT_VALUES[i]}`;
}

export const MOD_DESTS: { id: ModDest; label: string }[] = [
  { id: "none", label: "NONE" },
  { id: "pitch", label: "PITCH" },
  { id: "fineTune", label: "FTUN" },
  { id: "decay", label: "DECAY" },
  { id: "color", label: "COLOR" },
  { id: "shape", label: "SHAPE" },
  { id: "sweep", label: "SWEEP" },
  { id: "contour", label: "CONTR" },
  { id: "delaySend", label: "DEL" },
  { id: "reverbSend", label: "REV" },
  { id: "volume", label: "VOL" },
  { id: "pan", label: "PAN" },
  { id: "punch", label: "PUNCH" },
  { id: "gate", label: "GATE" },
];

// ---------------------------------------------------------------------------
// Sequencer
// ---------------------------------------------------------------------------

// Scale multipliers (SCALE menu).
export const SCALE_VALUES = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2];
export const SCALE_LABELS = ["1/8", "1/4", "1/2", "3/4", "1X", "3/2", "2X"];
export const DEFAULT_SCALE_INDEX = 4; // 1X

// Retrig rates as trigs-per-step multipliers relative to 1/16.
// 1/16 nominal = 1 trig per step.
export const RETRIG_RATES = [
  { label: "1/1", perStep: 1 / 16 },
  { label: "1/2", perStep: 1 / 8 },
  { label: "1/3", perStep: 1 / 6 },
  { label: "1/4", perStep: 1 / 4 },
  { label: "1/5", perStep: 5 / 16 },
  { label: "1/6", perStep: 1 / 3 },
  { label: "1/8", perStep: 1 / 2 },
  { label: "1/10", perStep: 5 / 8 },
  { label: "1/12", perStep: 2 / 3 },
  { label: "1/16", perStep: 1 }, // one retrig per step
  { label: "1/20", perStep: 5 / 4 },
  { label: "1/24", perStep: 4 / 3 },
  { label: "1/32", perStep: 2 }, // two per step
  { label: "1/40", perStep: 5 / 2 },
  { label: "1/48", perStep: 8 / 3 },
  { label: "1/64", perStep: 4 },
  { label: "1/80", perStep: 5 },
];
export const DEFAULT_RETRIG_RATE = 12; // 1/32

// Delay time (128th notes) -> beat fraction. Value 1..128.
export function delayTimeSeconds(value: number, bpm: number): number {
  const beatSec = 60 / bpm;
  // 1 sixteenth = beat/4; a value of 32 == 1/4 note per the manual table.
  // The units are 128th notes, so seconds = (value/128) * whole-note.
  const wholeNote = beatSec * 4;
  return Math.max(0.001, (value / 128) * wholeNote);
}

export const TRIG_CONDITIONS: { kind: TrigConditionKind; label: string }[] = [
  { kind: "none", label: "--" },
  { kind: "fill", label: "FILL" },
  { kind: "notfill", label: "FILL̄" },
  { kind: "pre", label: "PRE" },
  { kind: "notpre", label: "PRĒ" },
  { kind: "nei", label: "NEI" },
  { kind: "notnei", label: "NEĪ" },
  { kind: "first", label: "1ST" },
  { kind: "notfirst", label: "1ST̄" },
  { kind: "prob", label: "%" },
  { kind: "ratio", label: "A:B" },
];

export const TIME_SIG = ["1/4", "2/4", "3/4", "4/4", "5/4", "6/4", "7/4", "8/4"];

// Ticks-per-step used by the sequencer's internal timing grid (for nudge).
export const TICKS_PER_STEP = 24;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
