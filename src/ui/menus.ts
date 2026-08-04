import { AudioEngine } from "../audio/engine.ts";
import { Sequencer } from "../sequencer/sequencer.ts";
import {
  LFO_WAVES,
  MACHINES,
  MOD_DESTS,
  RETRIG_RATES,
  SCALE_LABELS,
  TIME_SIG,
  TRIG_CONDITIONS,
  clamp,
  multLabel,
  noteName,
} from "../spec.ts";
import { Store } from "../state/store.ts";
import { makePreset } from "../state/defaults.ts";
import type { LfoWave, MachineId, ModDest, Step } from "../types.ts";

export interface MenuItem {
  label: string;
  value: () => string;
  adjust?: (dir: number, big: boolean) => void;
  enter?: () => void;
}

export interface Menu {
  id: string;
  title: string;
  mode: "nav" | "edit";
  items: MenuItem[];
  hint?: string;
}

export interface MenuCtx {
  store: Store;
  seq: Sequencer;
  engine: AudioEngine;
  heldSteps: () => Step[];
  open: (id: string) => void;
  close: () => void;
}

const num = (v: number) => `${Math.round(v)}`;

function adjNum(
  get: () => number,
  set: (v: number) => void,
  min: number,
  max: number,
  bigStep = 8,
) {
  return (dir: number, big: boolean) => {
    const step = big ? bigStep : 1;
    set(clamp(get() + dir * step, min, max));
  };
}

export function buildMenu(id: string, ctx: MenuCtx): Menu | null {
  const { store, seq } = ctx;
  const pat = () => store.currentPattern;
  const trk = () => store.activeTrackSeq;
  const preset = () => store.activePreset;
  const emit = () => store.emit("menu");
  const heldOrNull = () => ctx.heldSteps();

  switch (id) {
    case "tempo":
      return {
        id,
        title: "TEMPO",
        mode: "edit",
        hint: "turn LEVEL/DATA — FUNC+TEMPO taps",
        items: [
          {
            label: "BPM",
            value: () => pat().bpm.toFixed(0),
            adjust: adjNum(
              () => pat().bpm,
              (v) => {
                pat().bpm = v;
                seq.applyFx();
                emit();
              },
              30,
              300,
              10,
            ),
          },
        ],
      };

    case "machines":
      return {
        id,
        title: "MACHINE",
        mode: "nav",
        hint: "select — assigns to active track (or held trig)",
        items: MACHINES.map((m) => ({
          label: (preset().machine === m.id ? "▸ " : "  ") + m.label,
          value: () => "",
          enter: () => assignMachine(ctx, m.id),
          adjust: () => assignMachine(ctx, m.id),
        })),
      };

    case "preset":
      return buildPresetMenu(ctx);

    case "quantize":
      return {
        id,
        title: "QUANTIZE",
        mode: "edit",
        items: [
          {
            label: "APPLY (ALL)",
            value: () => "▸",
            enter: () => {
              for (const t of store.currentPattern.tracks)
                for (const s of t.steps) s.nudge = 0;
              store.flash("QUANTIZED");
              store.emit("pattern");
            },
          },
          {
            label: "APPLY (TRACK)",
            value: () => "▸",
            enter: () => {
              for (const s of store.activeTrackSeq.steps) s.nudge = 0;
              store.flash("TRACK QUANTIZED");
              store.emit("pattern");
            },
          },
          {
            label: "LIVE-REC",
            value: () => (store.project.quantizeLiveRec ? "ON" : "OFF"),
            adjust: () => {
              store.project.quantizeLiveRec = !store.project.quantizeLiveRec;
              emit();
            },
          },
        ],
      };

    case "click":
      return {
        id,
        title: "CLICK",
        mode: "edit",
        items: [
          {
            label: "ACTIVE",
            value: () => (store.project.click.on ? "ON" : "OFF"),
            adjust: () => {
              store.project.click.on = !store.project.click.on;
              emit();
            },
          },
          {
            label: "PREROLL",
            value: () => (store.project.click.pre ? "ON" : "OFF"),
            adjust: () => {
              store.project.click.pre = !store.project.click.pre;
              emit();
            },
          },
          {
            label: "SIG",
            value: () => TIME_SIG[store.project.click.sig],
            adjust: adjNum(
              () => store.project.click.sig,
              (v) => {
                store.project.click.sig = v;
                emit();
              },
              0,
              TIME_SIG.length - 1,
              1,
            ),
          },
          {
            label: "VOL",
            value: () => num(store.project.click.vol),
            adjust: adjNum(
              () => store.project.click.vol,
              (v) => {
                store.project.click.vol = v;
                emit();
              },
              0,
              127,
            ),
          },
        ],
      };

    case "lfo":
      return {
        id,
        title: "LFO",
        mode: "edit",
        items: [
          {
            label: "WAV",
            value: () => LFO_WAVES.find((w) => w.id === preset().lfo.wave)!.label,
            adjust: (dir) => cycleWave(ctx, dir),
          },
          {
            label: "MUL",
            value: () => multLabel(preset().lfo.mult),
            adjust: adjNum(
              () => preset().lfo.mult,
              (v) => setLfo(ctx, "mult", v),
              0,
              11,
              1,
            ),
          },
          {
            label: "DST",
            value: () => MOD_DESTS.find((d) => d.id === preset().lfo.dest)!.label,
            adjust: (dir) => cycleDest(ctx, "dest", dir),
          },
          {
            label: "DEP",
            value: () => num(preset().lfo.depth),
            adjust: adjNum(
              () => preset().lfo.depth,
              (v) => setLfo(ctx, "depth", v),
              -64,
              63,
            ),
          },
        ],
      };

    case "lfosetup":
      return {
        id,
        title: "LFO SETUP",
        mode: "edit",
        items: [
          {
            label: "SPD",
            value: () => num(preset().lfo.speed),
            adjust: adjNum(() => preset().lfo.speed, (v) => setLfo(ctx, "speed", v), -64, 63),
          },
          {
            label: "RST",
            value: () => (preset().lfo.rst ? "ON" : "OFF"),
            adjust: () => setLfo(ctx, "rst", !preset().lfo.rst),
          },
          {
            label: "FDE",
            value: () => num(preset().lfo.fade),
            adjust: adjNum(() => preset().lfo.fade, (v) => setLfo(ctx, "fade", v), -64, 63),
          },
          {
            label: "SPH",
            value: () => num(preset().lfo.sph),
            adjust: adjNum(() => preset().lfo.sph, (v) => setLfo(ctx, "sph", v), 0, 127),
          },
        ],
      };

    case "tracksetup":
      return {
        id,
        title: `TRACK ${store.ui.activeTrack + 1} SETUP`,
        mode: "edit",
        items: [
          {
            label: "KBT",
            value: () => num(trk().kbt),
            adjust: adjNum(() => trk().kbt, (v) => ((trk().kbt = v), emit()), -60, 60),
          },
          {
            label: "MOUT",
            value: () => (trk().midiOut ? "ON" : "OFF"),
            adjust: () => ((trk().midiOut = !trk().midiOut), emit()),
          },
          {
            label: "PAD NOTE",
            value: () => noteName(trk().padNote),
            adjust: adjNum(() => trk().padNote, (v) => ((trk().padNote = v), emit()), 0, 127),
          },
          {
            label: "MIDI CH",
            value: () => num(trk().midiChannel),
            adjust: adjNum(
              () => trk().midiChannel,
              (v) => ((trk().midiChannel = v), emit()),
              1,
              16,
            ),
          },
        ],
      };

    case "retrigsetup":
      return {
        id,
        title: "RETRIG SETUP",
        mode: "edit",
        items: retrigItems(ctx, null),
      };

    case "trigrepeat": {
      const steps = heldOrNull();
      if (steps.length === 0)
        return { id, title: "TRIG REPEAT", mode: "edit", hint: "hold a trig first", items: [] };
      return { id, title: "TRIG REPEAT", mode: "edit", items: retrigItems(ctx, steps) };
    }

    case "trignote": {
      const steps = heldOrNull();
      if (steps.length === 0)
        return { id, title: "TRIG NOTE", mode: "edit", hint: "hold a trig first", items: [] };
      const s = steps[0];
      return {
        id,
        title: "TRIG NOTE",
        mode: "edit",
        items: [
          {
            label: "NOTE",
            value: () => noteName(s.note ?? trk().padNote),
            adjust: (dir, big) => {
              const base = s.note ?? trk().padNote;
              for (const st of steps) st.note = clamp(base + dir * (big ? 12 : 1), 0, 127);
              emit();
            },
          },
          {
            label: "VEL",
            value: () => num(s.velocity ?? 100),
            adjust: (dir, big) => {
              const base = s.velocity ?? 100;
              for (const st of steps) st.velocity = clamp(base + dir * (big ? 8 : 1), 0, 127);
              emit();
            },
          },
          {
            label: "LEN",
            value: () => (s.length === -1 ? "INF" : `${(s.length ?? 1).toFixed(2)}`),
            adjust: (dir, big) => {
              const base = s.length ?? 1;
              let v = base + dir * (big ? 1 : 0.25);
              if (v > 128) v = -1;
              if (v < 0.125 && v > 0) v = 0.125;
              for (const st of steps) st.length = v;
              emit();
            },
          },
        ],
      };
    }

    case "trigcond": {
      const steps = heldOrNull();
      if (steps.length === 0)
        return { id, title: "TRIG COND", mode: "edit", hint: "hold a trig first", items: [] };
      const s = steps[0];
      return {
        id,
        title: "TRIG CONDITION",
        mode: "edit",
        items: [
          {
            label: "COND",
            value: () => TRIG_CONDITIONS.find((c) => c.kind === s.cond.kind)!.label,
            adjust: (dir) => {
              const i = TRIG_CONDITIONS.findIndex((c) => c.kind === s.cond.kind);
              const ni = clamp(i + dir, 0, TRIG_CONDITIONS.length - 1);
              for (const st of steps) st.cond.kind = TRIG_CONDITIONS[ni].kind;
              emit();
            },
          },
          {
            label: "PROB %",
            value: () => (s.cond.kind === "prob" ? num(s.cond.prob) : "--"),
            adjust: adjNum(
              () => s.cond.prob,
              (v) => (steps.forEach((st) => (st.cond.prob = v)), emit()),
              1,
              100,
              5,
            ),
          },
          {
            label: "A (ratio)",
            value: () => (s.cond.kind === "ratio" ? num(s.cond.a) : "--"),
            adjust: adjNum(() => s.cond.a, (v) => (steps.forEach((st) => (st.cond.a = v)), emit()), 1, 8, 1),
          },
          {
            label: "B (ratio)",
            value: () => (s.cond.kind === "ratio" ? num(s.cond.b) : "--"),
            adjust: adjNum(() => s.cond.b, (v) => (steps.forEach((st) => (st.cond.b = v)), emit()), 1, 8, 1),
          },
        ],
      };
    }

    case "scale":
      return {
        id,
        title: "SCALE",
        mode: "edit",
        items: [
          {
            label: "MODE",
            value: () => (pat().scaleMode === "pattern" ? "PATTERN" : "TRACK"),
            adjust: () => {
              pat().scaleMode = pat().scaleMode === "pattern" ? "track" : "pattern";
              emit();
            },
          },
          {
            label: "LEN",
            value: () =>
              num(pat().scaleMode === "pattern" ? pat().patternLength : trk().length),
            adjust: adjNum(
              () => (pat().scaleMode === "pattern" ? pat().patternLength : trk().length),
              (v) => {
                if (pat().scaleMode === "pattern") pat().patternLength = v;
                else trk().length = v;
                emit();
              },
              1,
              64,
              4,
            ),
          },
          {
            label: "SCL",
            value: () =>
              SCALE_LABELS[pat().scaleMode === "pattern" ? pat().patternScale : trk().scale],
            adjust: adjNum(
              () => (pat().scaleMode === "pattern" ? pat().patternScale : trk().scale),
              (v) => {
                if (pat().scaleMode === "pattern") pat().patternScale = v;
                else trk().scale = v;
                emit();
              },
              0,
              SCALE_LABELS.length - 1,
              1,
            ),
          },
          {
            label: "CHG",
            value: () => (pat().chg === 0 ? "OFF" : num(pat().chg)),
            adjust: adjNum(() => pat().chg, (v) => ((pat().chg = v), emit()), 0, 64, 4),
          },
        ],
      };

    case "padmenu":
      return {
        id,
        title: "PAD / VEL",
        mode: "edit",
        items: [
          {
            label: "FIX",
            value: () => (preset().vel.fix === 0 ? "OFF" : num(preset().vel.fix)),
            adjust: adjNum(() => preset().vel.fix, (v) => ((preset().vel.fix = v), emit()), 0, 127),
          },
          {
            label: "VDEP",
            value: () => num(preset().vel.vdep),
            adjust: adjNum(() => preset().vel.vdep, (v) => ((preset().vel.vdep = v), emit()), 0, 127),
          },
          {
            label: "DST",
            value: () => MOD_DESTS.find((d) => d.id === preset().vel.dest)!.label,
            adjust: (dir) => cycleDest(ctx, "veldest", dir),
          },
          {
            label: "DDEP",
            value: () => num(preset().vel.ddep),
            adjust: adjNum(() => preset().vel.ddep, (v) => ((preset().vel.ddep = v), emit()), -64, 63),
          },
        ],
      };

    case "config":
      return {
        id,
        title: "CONFIG",
        mode: "nav",
        items: [
          { label: "SAVE PATTERN", value: () => "", enter: () => ctx.store.flash("PATTERN SAVED") },
          { label: "RELOAD PATTERN", value: () => "", enter: () => ctx.store.flash("RELOADED") },
          { label: "CLEAR PATTERN", value: () => "", enter: () => clearPattern(ctx) },
          { label: "RENAME PATTERN", value: () => pat().name, enter: () => renamePattern(ctx) },
          { label: "NEW PROJECT", value: () => "", enter: () => ctx.store.flash("SETTINGS > NEW") },
        ],
      };
  }
  return null;
}

// --- helpers ---------------------------------------------------------------

function assignMachine(ctx: MenuCtx, m: MachineId) {
  const held = ctx.heldSteps();
  if (held.length > 0) {
    for (const s of held) s.machineLock = m;
    ctx.store.flash(`M-LOCK ${m.toUpperCase()}`);
  } else {
    ctx.store.activePreset.machine = m;
    ctx.store.activePreset.name = m.toUpperCase();
  }
  ctx.store.markUsed();
  ctx.store.emit("menu");
}

function cycleWave(ctx: MenuCtx, dir: number) {
  const lfo = ctx.store.activePreset.lfo;
  const i = LFO_WAVES.findIndex((w) => w.id === lfo.wave);
  const ni = clamp(i + dir, 0, LFO_WAVES.length - 1);
  lfo.wave = LFO_WAVES[ni].id as LfoWave;
  ctx.store.emit("menu");
}

function cycleDest(ctx: MenuCtx, which: "dest" | "veldest", dir: number) {
  const p = ctx.store.activePreset;
  const cur = which === "dest" ? p.lfo.dest : p.vel.dest;
  const i = MOD_DESTS.findIndex((d) => d.id === cur);
  const ni = clamp(i + dir, 0, MOD_DESTS.length - 1);
  const val = MOD_DESTS[ni].id as ModDest;
  if (which === "dest") p.lfo.dest = val;
  else p.vel.dest = val;
  ctx.store.emit("menu");
}

function setLfo(ctx: MenuCtx, key: string, val: any) {
  (ctx.store.activePreset.lfo as any)[key] = val;
  ctx.store.emit("menu");
}

function retrigItems(ctx: MenuCtx, steps: Step[] | null): MenuItem[] {
  const store = ctx.store;
  const get = () => (steps && steps[0] ? steps[0].retrig : store.activeTrackSeq.retrigDefault);
  const apply = (fn: (r: any) => void) => {
    if (steps && steps.length) steps.forEach((s) => fn(s.retrig));
    else fn(store.activeTrackSeq.retrigDefault);
    store.emit("menu");
  };
  const items: MenuItem[] = [];
  if (steps) {
    items.push({
      label: "ON",
      value: () => (get().on ? "ON" : "OFF"),
      adjust: () => apply((r) => (r.on = !r.on)),
    });
  }
  items.push(
    {
      label: "RTE",
      value: () => RETRIG_RATES[get().rate].label,
      adjust: (dir) => apply((r) => (r.rate = clamp(r.rate + dir, 0, RETRIG_RATES.length - 1))),
    },
    {
      label: "LEN",
      value: () => `${get().length.toFixed(2)}`,
      adjust: (dir, big) => apply((r) => (r.length = clamp(r.length + dir * (big ? 1 : 0.25), 0.125, 16))),
    },
    {
      label: "FDE",
      value: () => num(get().fade),
      adjust: (dir, big) => apply((r) => (r.fade = clamp(r.fade + dir * (big ? 16 : 4), -128, 127))),
    },
  );
  return items;
}

function buildPresetMenu(ctx: MenuCtx): Menu {
  const items: MenuItem[] = MACHINES.map((m) => ({
    label: `INIT ${m.label}`,
    value: () => "",
    enter: () => {
      const p = makePreset(m.id, m.label.toUpperCase());
      const held = ctx.heldSteps();
      if (held.length) {
        // Preset lock: store the preset in the pattern's lock pool (cap 64) and
        // point the held steps at it.
        const lp = ctx.store.currentPattern.lockedPresets;
        let idx = lp.findIndex((x) => x.machine === p.machine && x.name === p.name);
        if (idx < 0) {
          if (lp.length >= 64) {
            ctx.store.flash("PRESET LOCKS FULL");
            return;
          }
          lp.push(p);
          idx = lp.length - 1;
        }
        for (const s of held) {
          s.presetLock = idx;
          if (!s.on) s.lock = true;
        }
        ctx.store.flash(`P-LOCK ${m.label}`);
      } else {
        ctx.store.activeTrackSeq.preset = p;
        ctx.store.flash(`LOADED ${m.label}`);
      }
      ctx.store.markUsed();
      ctx.store.emit("menu");
    },
  }));
  return {
    id: "preset",
    title: "PRESET",
    mode: "nav",
    hint: "load to track — or hold a trig to preset-lock",
    items,
  };
}

function clearPattern(ctx: MenuCtx) {
  const p = ctx.store.currentPattern;
  for (const t of p.tracks) {
    for (const s of t.steps) {
      s.on = false;
      s.plocks = {};
      s.note = null;
      s.presetLock = null;
      s.machineLock = null;
      s.cond = { kind: "none", prob: 100, a: 1, b: 2 };
    }
  }
  ctx.store.flash("PATTERN CLEARED");
  ctx.store.emit("pattern");
}

function renamePattern(ctx: MenuCtx) {
  const name = prompt("Pattern name:", ctx.store.currentPattern.name);
  if (name != null) {
    ctx.store.currentPattern.name = name.slice(0, 12).toUpperCase();
    ctx.store.emit("menu");
  }
}
