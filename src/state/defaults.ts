import {
  DEFAULT_NOTE,
  DEFAULT_RETRIG_RATE,
  DEFAULT_SCALE_INDEX,
  defaultParams,
} from "../spec.ts";
import type {
  MachineId,
  Pattern,
  Preset,
  Project,
  Step,
  TrackSeq,
} from "../types.ts";

export function makeStep(): Step {
  return {
    on: false,
    lock: false,
    plocks: {},
    note: null,
    velocity: null,
    length: null,
    nudge: 0,
    retrig: { on: false, rate: DEFAULT_RETRIG_RATE, length: 1, fade: -64 },
    cond: { kind: "none", prob: 100, a: 1, b: 2 },
    presetLock: null,
    machineLock: null,
  };
}

export function makePreset(machine: MachineId, name = "INIT"): Preset {
  return {
    name,
    machine,
    params: defaultParams(),
    punch: false,
    gate: false,
    level: 100,
    pan: 0,
    lfo: {
      speed: 32,
      mult: 3, // x8
      dest: "none",
      depth: 0,
      wave: "tri",
      rst: true,
      fade: 0,
      sph: 0,
    },
    vel: { fix: 0, vdep: 0, dest: "none", ddep: 0 },
  };
}

const DEFAULT_MACHINES: MachineId[] = [
  "kick",
  "snare",
  "metal",
  "perc",
  "tone",
  "chord",
];

export function makeTrack(index: number): TrackSeq {
  return {
    preset: makePreset(DEFAULT_MACHINES[index] ?? "tone"),
    steps: Array.from({ length: 64 }, makeStep),
    length: 16,
    scale: DEFAULT_SCALE_INDEX,
    mute: false,
    midiChannel: index + 1,
    midiOut: false,
    kbt: 0,
    padNote: DEFAULT_NOTE,
    retrigDefault: { on: true, rate: DEFAULT_RETRIG_RATE, length: 1, fade: -64 },
  };
}

export function makePattern(name = "INIT"): Pattern {
  return {
    name,
    tracks: Array.from({ length: 6 }, (_, i) => makeTrack(i)),
    scaleMode: "pattern",
    patternLength: 16,
    patternScale: DEFAULT_SCALE_INDEX,
    chg: 0,
    bpm: 120,
    fx: { delayTime: 32, delayFeedback: 40, reverbSize: 60, reverbTone: 0 },
    swing: 50,
    lockedPresets: [],
    kbTranspose: 0,
    used: false,
  };
}

export function makeProject(name = "web:cycles", seed = true): Project {
  const banks: Pattern[][] = Array.from({ length: 6 }, () =>
    Array.from({ length: 16 }, () => makePattern()),
  );
  if (seed) seedDemo(banks[0][0]);
  return {
    name,
    banks,
    currentBank: 0,
    currentPattern: 0,
    click: { on: false, pre: false, sig: 3, vol: 64 },
    quantizeLiveRec: true,
    padFixVelocityGlobal: false,
  };
}

/** A simple, instantly-playable starter groove in bank A / pattern 1. */
function seedDemo(pat: Pattern): void {
  pat.name = "DEMO";
  pat.bpm = 120;
  pat.used = true;
  const on = (track: number, steps: number[], patch?: (s: ReturnType<typeof makeStep>) => void) => {
    for (const i of steps) {
      const s = pat.tracks[track].steps[i];
      s.on = true;
      patch?.(s);
    }
  };
  // T1 Kick — four on the floor
  pat.tracks[0].preset.params.decay = 52;
  pat.tracks[0].preset.params.sweep = 40;
  on(0, [0, 4, 8, 12]);
  // T2 Snare — backbeat
  pat.tracks[1].preset.params.decay = 46;
  pat.tracks[1].preset.params.color = 30;
  pat.tracks[1].preset.params.reverbSend = 40;
  on(1, [4, 12]);
  // T3 Metal — offbeat hats
  pat.tracks[2].preset.params.decay = 22;
  pat.tracks[2].preset.params.pitch = 12;
  pat.tracks[2].preset.params.color = 90;
  on(2, [2, 6, 10, 14], (s) => (s.velocity = 80));
  // T5 Tone — bassline
  pat.tracks[4].preset.params.decay = 40;
  pat.tracks[4].preset.params.color = 12;
  pat.tracks[4].preset.params.volume = 64;
  pat.tracks[4].padNote = 36; // C2
  on(4, [0, 3, 6, 8, 11, 14], (s) => (s.note = 36));
  pat.tracks[4].steps[6].note = 39;
  pat.tracks[4].steps[11].note = 43;
  pat.tracks[4].steps[14].note = 34;
  // gentle send fx
  pat.fx.delayFeedback = 45;
  pat.fx.reverbSize = 70;
}
