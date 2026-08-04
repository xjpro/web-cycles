import type { Pattern, Preset, Project, Step, TrackSeq } from "../types.ts";
import { makeProject } from "./defaults.ts";

export type StoreEvent =
  | "state" // generic: something changed, re-render panel
  | "screen" // LCD content should refresh
  | "transport" // play/stop/record changed
  | "pattern" // pattern/bank switched or edited
  | "params" // a track parameter changed
  | "menu"; // menu opened/closed/navigated

export type Listener = (ev: StoreEvent) => void;

export interface UiState {
  activeTrack: number; // 0..5
  playing: boolean;
  paused: boolean;
  recording: boolean; // GRID RECORDING
  liveRec: boolean; // LIVE RECORDING
  // Modifier keys currently held
  funcHeld: boolean;
  trackHeld: boolean;
  patternHeld: boolean;
  retrigHeld: boolean;
  pageHeld: boolean;
  // Sequencer view
  currentPage: number; // 0..3
  playstep: number; // global step index currently sounding (-1 when stopped)
  // Held trig keys (0..15 within current page) for editing/p-lock
  heldTrigs: Set<number>;
  // Fill mode
  fill: boolean;
  fillLatched: boolean;
  // Menus
  menu: string | null;
  menuSel: number;
  // Chain
  chain: number[] | null; // list of global pattern indices (bank*16+pat)
  chainPos: number;
  // Transient status message
  message: string;
  messageUntil: number;
  // pending bank select (when PATTERN+T pressed, waiting for pattern)
  pendingBank: number | null;
  // control-all snapshot active
  controlAll: boolean;
}

export class Store {
  project: Project;
  ui: UiState;
  private listeners = new Set<Listener>();

  constructor(project?: Project) {
    this.project = project ?? makeProject();
    this.ui = {
      activeTrack: 0,
      playing: false,
      paused: false,
      recording: false,
      liveRec: false,
      funcHeld: false,
      trackHeld: false,
      patternHeld: false,
      retrigHeld: false,
      pageHeld: false,
      currentPage: 0,
      playstep: -1,
      heldTrigs: new Set(),
      fill: false,
      fillLatched: false,
      menu: null,
      menuSel: 0,
      chain: null,
      chainPos: 0,
      message: "",
      messageUntil: 0,
      pendingBank: null,
      controlAll: false,
    };
  }

  // --- pub/sub ---
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(ev: StoreEvent = "state") {
    for (const l of this.listeners) l(ev);
  }

  // --- convenience accessors ---
  get currentPattern(): Pattern {
    return this.project.banks[this.project.currentBank][this.project.currentPattern];
  }
  patternAt(bank: number, pat: number): Pattern {
    return this.project.banks[bank][pat];
  }
  get activeTrackSeq(): TrackSeq {
    return this.currentPattern.tracks[this.ui.activeTrack];
  }
  get activePreset(): Preset {
    return this.activeTrackSeq.preset;
  }
  trackSeq(i: number): TrackSeq {
    return this.currentPattern.tracks[i];
  }

  /** Effective length/scale for a track, honouring pattern vs track mode. */
  trackTiming(i: number): { length: number; scale: number } {
    const p = this.currentPattern;
    if (p.scaleMode === "pattern") {
      return { length: p.patternLength, scale: p.patternScale };
    }
    const t = p.tracks[i];
    return { length: t.length, scale: t.scale };
  }

  step(trackIndex: number, globalStep: number): Step {
    return this.currentPattern.tracks[trackIndex].steps[globalStep];
  }

  markUsed() {
    this.currentPattern.used = true;
  }

  flash(msg: string, ms = 1400) {
    this.ui.message = msg;
    this.ui.messageUntil = performance.now() + ms;
    this.emit("screen");
  }
}
