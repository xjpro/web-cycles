import type { Pattern, Project, Step, TrackSeq } from "../types.ts";
import { makePattern, makeProject } from "./defaults.ts";

const KEY_ACTIVE = "webcycles.active";
const KEY_PROJECTS = "webcycles.projects"; // name -> compact project

// ---------------------------------------------------------------------------
// A full project is 6*16*6*64 = 36,864 Step objects (~8 MB stringified), which
// blows past the ~5 MB localStorage quota. We persist a COMPACT form instead:
// only patterns that contain data, and within them only non-default steps.
// ---------------------------------------------------------------------------

const SCHEMA = 1;

function isDefaultStep(s: Step): boolean {
  return (
    !s.on &&
    !s.lock &&
    s.note === null &&
    s.velocity === null &&
    s.length === null &&
    s.nudge === 0 &&
    !s.retrig.on &&
    s.cond.kind === "none" &&
    s.presetLock === null &&
    s.machineLock === null &&
    Object.keys(s.plocks).length === 0
  );
}

function compactTrack(t: TrackSeq) {
  const steps: [number, Step][] = [];
  t.steps.forEach((s, i) => {
    if (!isDefaultStep(s)) steps.push([i, s]);
  });
  return {
    preset: t.preset,
    length: t.length,
    scale: t.scale,
    mute: t.mute,
    midiChannel: t.midiChannel,
    midiOut: t.midiOut,
    kbt: t.kbt,
    padNote: t.padNote,
    retrigDefault: t.retrigDefault,
    steps,
  };
}

function compact(project: Project) {
  const pats: any[] = [];
  project.banks.forEach((bank, bi) =>
    bank.forEach((p, pi) => {
      if (!p.used) return;
      pats.push({
        bi,
        pi,
        name: p.name,
        scaleMode: p.scaleMode,
        patternLength: p.patternLength,
        patternScale: p.patternScale,
        chg: p.chg,
        bpm: p.bpm,
        fx: p.fx,
        swing: p.swing,
        kbTranspose: p.kbTranspose,
        lockedPresets: p.lockedPresets,
        tracks: p.tracks.map(compactTrack),
      });
    }),
  );
  return {
    v: SCHEMA,
    name: project.name,
    currentBank: project.currentBank,
    currentPattern: project.currentPattern,
    click: project.click,
    quantizeLiveRec: project.quantizeLiveRec,
    padFixVelocityGlobal: project.padFixVelocityGlobal,
    pats,
  };
}

function expand(saved: any): Project | null {
  if (!saved || saved.v !== SCHEMA || !Array.isArray(saved.pats)) return null;
  const project = makeProject(saved.name || "web:cycles", false); // blank, no demo
  project.currentBank = clampInt(saved.currentBank, 0, 5);
  project.currentPattern = clampInt(saved.currentPattern, 0, 15);
  if (saved.click) project.click = saved.click;
  if (typeof saved.quantizeLiveRec === "boolean") project.quantizeLiveRec = saved.quantizeLiveRec;
  if (typeof saved.padFixVelocityGlobal === "boolean")
    project.padFixVelocityGlobal = saved.padFixVelocityGlobal;

  for (const cp of saved.pats) {
    if (cp.bi < 0 || cp.bi > 5 || cp.pi < 0 || cp.pi > 15) continue;
    const pat: Pattern = makePattern(cp.name);
    Object.assign(pat, {
      name: cp.name,
      scaleMode: cp.scaleMode,
      patternLength: cp.patternLength,
      patternScale: cp.patternScale,
      chg: cp.chg,
      bpm: cp.bpm,
      fx: cp.fx,
      swing: cp.swing,
      kbTranspose: cp.kbTranspose ?? 0,
      lockedPresets: cp.lockedPresets ?? [],
      used: true,
    });
    (cp.tracks ?? []).forEach((ct: any, ti: number) => {
      const t = pat.tracks[ti];
      if (!t) return;
      Object.assign(t, {
        preset: ct.preset ?? t.preset,
        length: ct.length ?? t.length,
        scale: ct.scale ?? t.scale,
        mute: !!ct.mute,
        midiChannel: ct.midiChannel ?? t.midiChannel,
        midiOut: !!ct.midiOut,
        kbt: ct.kbt ?? 0,
        padNote: ct.padNote ?? t.padNote,
        retrigDefault: ct.retrigDefault ?? t.retrigDefault,
      });
      for (const [idx, step] of ct.steps ?? []) {
        if (idx >= 0 && idx < 64) t.steps[idx] = step;
      }
    });
    project.banks[cp.bi][cp.pi] = pat;
  }
  return project;
}

function clampInt(v: any, lo: number, hi: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

/** Persist the current working state (the active project). Returns success. */
export function saveActive(project: Project): boolean {
  try {
    localStorage.setItem(KEY_ACTIVE, JSON.stringify(compact(project)));
    return true;
  } catch (e) {
    console.warn("saveActive failed (storage quota?)", e);
    return false;
  }
}

export function loadActive(): Project | null {
  try {
    const raw = localStorage.getItem(KEY_ACTIVE);
    if (!raw) return null;
    return expand(JSON.parse(raw));
  } catch (e) {
    console.warn("loadActive failed", e);
    return null;
  }
}

export function listProjects(): string[] {
  try {
    const raw = localStorage.getItem(KEY_PROJECTS);
    return raw ? Object.keys(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveProjectAs(name: string, project: Project): boolean {
  try {
    const map = readProjects();
    map[name] = compact({ ...project, name });
    localStorage.setItem(KEY_PROJECTS, JSON.stringify(map));
    return true;
  } catch (e) {
    console.warn("saveProjectAs failed", e);
    return false;
  }
}

export function loadProject(name: string): Project | null {
  const map = readProjects();
  return map[name] ? expand(map[name]) : null;
}

function readProjects(): Record<string, any> {
  try {
    const raw = localStorage.getItem(KEY_PROJECTS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Debounced autosave helper. */
export function makeAutosave(delay = 800): (project: Project) => void {
  let timer: number | undefined;
  return (project: Project) => {
    if (timer) clearTimeout(timer);
    timer = window.setTimeout(() => saveActive(project), delay);
  };
}
