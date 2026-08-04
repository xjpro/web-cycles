import { AudioEngine } from "../audio/engine.ts";
import { Sequencer } from "../sequencer/sequencer.ts";
import { clamp, paramDef } from "../spec.ts";
import { Store, StoreEvent } from "../state/store.ts";
import type { Step, TrackParamId } from "../types.ts";
import { buildMenu, Menu, MenuCtx } from "./menus.ts";
import { Panel } from "./panel.ts";
import { FocusParam, Screen } from "./screen.ts";

const FX_KNOB_IDS = new Set(["mainVolume", "reverbSize", "delayTime"]);

export class Controller {
  private menu: Menu | null = null;
  private menuSel = 0;
  private focus: FocusParam | null = null;
  private ctx: MenuCtx;

  // hold detection
  private holdTimers = new Map<string, number>();
  private suppressClick = new Set<string>();
  private pageHolding = false;

  // trig editing
  private trigEdited = new Map<number, boolean>();
  private trigDownAt = new Map<number, number>();
  private triggeredPads = new Set<number>();

  private tapTimes: number[] = [];
  private clip: { type: string; data: any } | null = null;
  private mainVol = 100;

  constructor(
    private store: Store,
    private engine: AudioEngine,
    private seq: Sequencer,
    private panel: Panel,
    private screen: Screen,
  ) {
    this.ctx = {
      store,
      seq,
      engine,
      heldSteps: () => this.heldSteps(),
      open: (id) => this.openMenu(id),
      close: () => this.closeMenu(),
    };
  }

  handlers() {
    return {
      onButton: (id: string) => this.onButton(id),
      onButtonDown: (id: string) => this.onButtonDown(id),
      onButtonUp: (id: string) => this.onButtonUp(id),
      onTrigDown: (i: number) => this.onTrigDown(i),
      onTrigUp: (i: number) => this.onTrigUp(i),
      onPadDown: (i: number) => this.onPadDown(i),
      onPadUp: (i: number) => this.onPadUp(i),
      onKnob: (id: string, v: number, big: boolean) => this.onKnob(id, v, big),
      onKnobStart: (_id: string) => {},
      onKnobEnd: (_id: string) => {},
      onEncoder: (dir: number, big: boolean) => this.onEncoder(dir, big),
      onEncoderClick: () => this.onEncoderClick(),
      isBig: () => this.store.ui.funcHeld,
    };
  }

  init() {
    this.store.subscribe((ev: StoreEvent) => this.onEvent(ev));
    this.engine.setMasterVolume(this.mainVol);
    this.panel.setMainVolume(this.mainVol);
    this.render();
  }

  private onEvent(ev: StoreEvent) {
    if (ev === "menu" && this.menu) this.render();
    else this.render();
  }

  render() {
    if (this.menu) this.screen.renderMenu(this.menu, this.menuSel);
    else this.screen.renderHome(this.focus);
    this.panel.refresh();
  }

  // -------- rAF tick (playhead + meter + pad blink) --------
  private lastStep = new Array(6).fill(-1);
  private meterData = new Uint8Array(1024);
  tick() {
    const active = this.store.ui.activeTrack;
    const ps = this.seq.visualStep(active);
    this.panel.refreshTrigs(ps);
    if (this.engine.isReady) {
      this.engine.analyserNode.getByteFrequencyData(this.meterData);
      this.screen.updateMeter(this.meterData);
    }
    if (this.store.ui.playing) {
      for (let i = 0; i < 6; i++) {
        const s = this.seq.visualStep(i);
        if (s !== this.lastStep[i]) {
          this.lastStep[i] = s;
          const t = this.store.trackSeq(i);
          if (!t.mute && t.steps[s]?.on) {
            this.panel.padTrigger(i, true);
            window.setTimeout(() => this.panel.padTrigger(i, false), 70);
          }
        }
      }
    }
  }

  // -------- menus --------
  private openMenu(id: string) {
    const m = buildMenu(id, this.ctx);
    if (!m) return;
    this.menu = m;
    this.menuSel = 0;
    this.store.ui.menu = id;
    this.render();
  }
  private toggleMenu(id: string) {
    if (this.menu && this.menu.id === id) this.closeMenu();
    else this.openMenu(id);
  }
  private closeMenu() {
    this.menu = null;
    this.store.ui.menu = null;
    this.render();
  }

  // -------- buttons --------
  private onButtonDown(id: string) {
    if (id === "record") {
      this.holdTimers.set(
        "record",
        window.setTimeout(() => {
          this.toggleLiveRec();
          this.suppressClick.add("record");
        }, 320),
      );
    } else if (id === "page") {
      this.holdTimers.set(
        "page",
        window.setTimeout(() => {
          if (!this.store.ui.recording && !this.store.ui.funcHeld) {
            this.store.ui.fill = true;
            this.pageHolding = true;
            this.suppressClick.add("page");
            this.render();
          }
        }, 200),
      );
    }
  }
  private onButtonUp(id: string) {
    const t = this.holdTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.holdTimers.delete(id);
    }
    if (id === "page" && this.pageHolding) {
      this.pageHolding = false;
      this.store.ui.fill = false;
      this.render();
    }
  }

  private consumeFunc(): boolean {
    if (this.store.ui.funcHeld) {
      this.store.ui.funcHeld = false;
      return true;
    }
    return false;
  }

  private onButton(id: string) {
    if (this.suppressClick.has(id)) {
      this.suppressClick.delete(id);
      return;
    }
    const ui = this.store.ui;
    const func = ui.funcHeld;
    switch (id) {
      case "func":
        ui.funcHeld = !ui.funcHeld;
        break;
      case "track":
        if (func) (this.consumeFunc(), this.openMenu("tracksetup"));
        else ui.trackHeld = !ui.trackHeld;
        break;
      case "pattern":
        if (func) (this.consumeFunc(), this.store.flash("PATTERN RELOADED"));
        else {
          ui.patternHeld = !ui.patternHeld;
          if (ui.patternHeld) ui.chain = null; // start a fresh chain selection
        }
        break;
      case "retrig":
        if (func) (this.consumeFunc(), this.openMenu("retrigsetup"));
        else ui.retrigHeld = !ui.retrigHeld;
        break;
      case "tempo":
        if (func) (this.consumeFunc(), this.tapTempo());
        else this.toggleMenu("tempo");
        break;
      case "machines":
        if (func) (this.consumeFunc(), this.toggleMenu("preset"));
        else this.toggleMenu("machines");
        break;
      case "punch":
        if (func) (this.consumeFunc(), this.toggleMenu("quantize"));
        else this.togglePunch();
        break;
      case "gate":
        if (func) (this.consumeFunc(), this.toggleMenu("click"));
        else this.toggleGate();
        break;
      case "lfo":
        if (func) (this.consumeFunc(), this.toggleMenu("lfosetup"));
        else this.toggleMenu("lfo");
        break;
      case "settings":
        if (func) (this.consumeFunc(), this.store.flash("PATTERN SAVED"));
        else this.toggleMenu("config");
        break;
      case "back":
        if (func) (this.consumeFunc(), this.toggleMenu("padmenu"));
        else this.menu ? this.closeMenu() : (this.focus = null);
        break;
      case "record":
        if (func) (this.consumeFunc(), this.copy());
        else this.toggleGridRec();
        break;
      case "play":
        if (func) (this.consumeFunc(), this.clear());
        else this.seq.toggle();
        break;
      case "stop":
        if (func) (this.consumeFunc(), this.paste());
        else this.seq.stop();
        break;
      case "page":
        this.handlePage();
        break;
    }
    this.render();
  }

  private togglePunch() {
    const held = this.heldSteps();
    if (held.length) {
      const on = !held[0].plocks.punch;
      held.forEach((s) => ((s.plocks.punch = on ? 1 : 0), (s.lock = !s.on ? true : s.lock)));
    } else if (this.store.ui.trackHeld) {
      const v = !this.store.activePreset.punch;
      this.store.currentPattern.tracks.forEach((t) => (t.preset.punch = v));
    } else {
      this.store.activePreset.punch = !this.store.activePreset.punch;
    }
    this.store.markUsed();
  }
  private toggleGate() {
    const held = this.heldSteps();
    if (held.length) {
      const on = !held[0].plocks.gate;
      held.forEach((s) => ((s.plocks.gate = on ? 1 : 0), (s.lock = !s.on ? true : s.lock)));
    } else if (this.store.ui.trackHeld) {
      const v = !this.store.activePreset.gate;
      this.store.currentPattern.tracks.forEach((t) => (t.preset.gate = v));
    } else {
      this.store.activePreset.gate = !this.store.activePreset.gate;
    }
    this.store.markUsed();
  }

  private toggleGridRec() {
    const ui = this.store.ui;
    ui.recording = !ui.recording;
    if (ui.recording) ui.liveRec = false;
    ui.heldTrigs.clear();
    this.store.emit("transport");
  }
  private async toggleLiveRec() {
    const ui = this.store.ui;
    ui.liveRec = !ui.liveRec;
    ui.recording = false;
    if (ui.liveRec && !ui.playing) await this.seq.start(true);
    this.render();
  }

  private handlePage() {
    const ui = this.store.ui;
    if (ui.funcHeld) {
      this.consumeFunc();
      this.toggleMenu("scale");
    } else if (ui.recording) {
      const timing = this.store.trackTiming(ui.activeTrack);
      const pages = Math.ceil(timing.length / 16);
      ui.currentPage = (ui.currentPage + 1) % Math.max(1, pages);
    } else {
      ui.fillLatched = !ui.fillLatched;
    }
  }

  private tapTempo() {
    const now = performance.now();
    this.tapTimes.push(now);
    this.tapTimes = this.tapTimes.filter((t) => now - t < 2500);
    if (this.tapTimes.length >= 2) {
      const spans = [];
      for (let i = 1; i < this.tapTimes.length; i++) spans.push(this.tapTimes[i] - this.tapTimes[i - 1]);
      const avg = spans.reduce((a, b) => a + b, 0) / spans.length;
      const bpm = clamp(Math.round(60000 / avg), 30, 300);
      this.store.currentPattern.bpm = bpm;
      this.seq.applyFx();
      this.store.flash(`${bpm} BPM`);
    }
  }

  // -------- trigs --------
  private onTrigDown(i: number) {
    const ui = this.store.ui;
    if (ui.patternHeld) {
      // Build a chain: PATTERN + successive trigs append patterns; a single pick
      // just switches. PATTERN stays armed so more can be added (click PATTERN to end).
      const g = this.store.project.currentBank * 16 + i;
      if (!ui.chain) {
        ui.chain = [];
        ui.chainPos = 0;
      }
      ui.chain.push(g);
      if (ui.chain.length === 1) this.seq.queuePattern(this.store.project.currentBank, i);
      else this.store.flash(`CHAIN ${ui.chain.length}`);
      this.render();
      return;
    }
    if (ui.recording) {
      ui.heldTrigs.add(i);
      this.trigEdited.set(i, false);
      this.trigDownAt.set(i, performance.now());
      this.render();
    } else {
      // chromatic play: TRIG 9 (index 8) = root
      const seqTrk = this.store.activeTrackSeq;
      const note = clamp(seqTrk.padNote + (i - 8), 0, 127);
      this.seq.playNote(ui.activeTrack, note, 100);
    }
  }
  private onTrigUp(i: number) {
    const ui = this.store.ui;
    if (!ui.recording) {
      this.seq.releaseNote(ui.activeTrack);
      return;
    }
    if (!ui.heldTrigs.has(i)) return;
    const edited = this.trigEdited.get(i);
    const dt = performance.now() - (this.trigDownAt.get(i) ?? 0);
    ui.heldTrigs.delete(i);
    if (!edited && dt < 400) {
      const gi = ui.currentPage * 16 + i;
      const step = this.store.step(ui.activeTrack, gi);
      if (ui.funcHeld) {
        step.lock = !step.lock; // toggle lock trig
        if (!step.lock && !step.on) step.plocks = {};
      } else {
        step.on = !step.on;
        if (step.on) {
          step.lock = false;
          this.store.markUsed();
        }
      }
    }
    this.render();
  }

  // -------- pads --------
  private onPadDown(i: number) {
    const ui = this.store.ui;
    if (ui.patternHeld) {
      this.store.project.currentBank = i;
      this.store.flash(`BANK ${String.fromCharCode(65 + i)}`);
      this.render();
      return;
    }
    if (ui.funcHeld) {
      // Do not consume FUNC here: a held FUNC (Shift) can mute several tracks.
      this.store.trackSeq(i).mute = !this.store.trackSeq(i).mute;
      this.render();
      return;
    }
    if (ui.trackHeld) {
      ui.trackHeld = false;
      ui.activeTrack = i;
      this.rebuildMenuIfOpen();
      this.render();
      return;
    }
    if (ui.retrigHeld) {
      ui.retrigHeld = false;
      ui.activeTrack = i;
      this.seq.playRetrig(i, null, 100);
      this.rebuildMenuIfOpen();
      this.render();
      return;
    }
    ui.activeTrack = i;
    this.seq.playNote(i, null, 100);
    this.triggeredPads.add(i);
    this.rebuildMenuIfOpen();
    this.render();
  }
  private onPadUp(i: number) {
    if (this.triggeredPads.has(i)) {
      this.triggeredPads.delete(i);
      this.seq.releaseNote(i);
    }
  }

  // -------- encoder (LEVEL/DATA) --------
  private onEncoder(dir: number, big: boolean) {
    if (this.menu) {
      if (this.menu.mode === "edit") {
        this.menu.items[this.menuSel]?.adjust?.(dir, big);
      } else {
        this.menuSel = clamp(this.menuSel + dir, 0, this.menu.items.length - 1);
      }
      this.render();
      return;
    }
    const preset = this.store.activePreset;
    const step = big ? 8 : 1;
    if (this.store.ui.funcHeld) {
      preset.pan = clamp(preset.pan + dir * step, -64, 63);
      this.setFocus("pan", "PAN", `${preset.pan}`, (preset.pan + 64) / 127);
    } else {
      preset.level = clamp(preset.level + dir * step, 0, 127);
      this.setFocus("level", "LEVEL", `${preset.level}`, preset.level / 127);
    }
    this.render();
  }
  private onEncoderClick() {
    if (this.menu) {
      this.menu.items[this.menuSel]?.enter?.();
      this.render();
    }
  }

  // -------- knobs --------
  private onKnob(id: string, value: number, _big: boolean) {
    if (FX_KNOB_IDS.has(id)) {
      this.onFxKnob(id, value);
      return;
    }
    const pid = id as TrackParamId;
    const pd = paramDef(pid);
    const held = this.heldSteps();
    if (held.length) {
      if (pid === "swing") {
        // Hold a trig + turn SWING = micro-timing nudge (per the manual), not a
        // swing p-lock. Map the 50..80 knob range onto -23..+23 ticks.
        const nudge = clamp(Math.round(((value - 50) / 30) * 46 - 23), -23, 23);
        for (const s of held) s.nudge = nudge;
        this.store.ui.heldTrigs.forEach((i) => this.trigEdited.set(i, true));
        this.store.markUsed();
        this.setFocus("swing", "NUDGE", `${nudge > 0 ? "+" : ""}${nudge}`, (nudge + 23) / 46);
        this.render();
        return;
      }
      for (const s of held) {
        s.plocks[pid] = value;
        if (!s.on) s.lock = true;
      }
      this.store.ui.heldTrigs.forEach((i) => this.trigEdited.set(i, true));
      this.store.markUsed();
    } else if (this.store.ui.trackHeld) {
      for (const t of this.store.currentPattern.tracks) {
        t.preset.params[pid] = value;
        if (pid === "lfoSpeed") t.preset.lfo.speed = value;
      }
    } else {
      this.store.activePreset.params[pid] = value;
      if (pid === "lfoSpeed") this.store.activePreset.lfo.speed = value;
      if (this.store.ui.liveRec && this.store.ui.playing) this.recordAutomation(pid, value);
    }
    const disp = pd.format ? pd.format(value, this.store.activePreset.machine).split(" · ")[0] : `${Math.round(value)}`;
    this.setFocus(pid, pd.label, disp, (value - pd.min) / (pd.max - pd.min));
    this.render();
  }

  private onFxKnob(id: string, value: number) {
    const fx = this.store.currentPattern.fx;
    const func = this.store.ui.funcHeld;
    if (id === "mainVolume") {
      this.mainVol = value;
      this.engine.setMasterVolume(value);
      this.setFocus("level", "MAIN VOL", `${value}`, value / 127);
    } else if (id === "reverbSize") {
      if (func) {
        // In FUNC mode the dial is pinned to reverbSize each event, so the sign of
        // (value - reverbSize) is this drag's direction.
        const dir = Math.sign(value - fx.reverbSize);
        if (dir !== 0) fx.reverbTone = clamp(fx.reverbTone + dir * 2, -64, 63);
        this.setFocus("level", "REV TONE", `${fx.reverbTone}`, (fx.reverbTone + 64) / 127);
        this.panel.knobs.get("reverbSize")?.setValue(fx.reverbSize);
      } else {
        fx.reverbSize = value;
        this.setFocus("level", "REVERB SIZE", value >= 128 ? "INF" : `${value}`, value / 128);
      }
      this.engine.updateFx(fx);
    } else if (id === "delayTime") {
      if (func) {
        const dir = Math.sign(value - fx.delayTime);
        if (dir !== 0) fx.delayFeedback = clamp(fx.delayFeedback + dir * 3, 0, 198);
        this.setFocus("level", "DELAY FDBK", `${fx.delayFeedback}`, fx.delayFeedback / 198);
        this.panel.knobs.get("delayTime")?.setValue(fx.delayTime);
      } else {
        fx.delayTime = value;
        this.setFocus("level", "DELAY TIME", `${value}`, value / 128);
      }
      this.engine.updateFx(fx);
      this.engine.setDelayTime(fx, this.store.currentPattern.bpm);
    }
    this.render();
  }

  private recordAutomation(pid: TrackParamId, value: number) {
    const s = this.seq.visualStep(this.store.ui.activeTrack);
    if (s < 0) return;
    const step = this.store.step(this.store.ui.activeTrack, s);
    step.plocks[pid] = value;
    if (!step.on) step.lock = true;
    this.store.markUsed();
  }

  // -------- copy / paste / clear --------
  private copy() {
    const ui = this.store.ui;
    const held = [...ui.heldTrigs];
    if (held.length) {
      this.clip = {
        type: "trigs",
        data: held.map((i) => clone(this.store.step(ui.activeTrack, ui.currentPage * 16 + i))),
      };
      this.store.flash(`COPIED ${held.length} TRIG`);
    } else if (ui.recording) {
      this.clip = { type: "track", data: clone(this.store.activeTrackSeq.steps) };
      this.store.flash("COPIED TRACK");
    } else {
      this.clip = { type: "pattern", data: clone(this.store.currentPattern) };
      this.store.flash("COPIED PATTERN");
    }
  }
  private paste() {
    if (!this.clip) return;
    const ui = this.store.ui;
    if (this.clip.type === "trigs") {
      const targets = [...ui.heldTrigs];
      const base = targets.length ? targets[0] : 0;
      (this.clip.data as Step[]).forEach((s, k) => {
        const gi = ui.currentPage * 16 + ((base + k) % 16);
        this.store.activeTrackSeq.steps[gi] = clone(s);
      });
      this.store.flash("PASTED TRIGS");
    } else if (this.clip.type === "track") {
      this.store.activeTrackSeq.steps = clone(this.clip.data);
      this.store.flash("PASTED TRACK");
    } else if (this.clip.type === "pattern") {
      const p = clone(this.clip.data);
      const bank = this.store.project.currentBank;
      const pat = this.store.project.currentPattern;
      this.store.project.banks[bank][pat] = p;
      this.store.flash("PASTED PATTERN");
    }
    this.store.markUsed();
    this.store.emit("pattern");
  }
  private clear() {
    const ui = this.store.ui;
    const held = [...ui.heldTrigs];
    if (held.length) {
      held.forEach((i) => {
        const s = this.store.step(ui.activeTrack, ui.currentPage * 16 + i);
        reset(s);
      });
      this.store.flash("CLEARED TRIGS");
    } else if (ui.recording) {
      this.store.activeTrackSeq.steps.forEach(reset);
      this.store.flash("CLEARED TRACK");
    } else {
      this.store.currentPattern.tracks.forEach((t) => t.steps.forEach(reset));
      this.store.flash("CLEARED PATTERN");
    }
    this.store.emit("pattern");
  }

  // -------- helpers --------
  private heldSteps(): Step[] {
    const ui = this.store.ui;
    if (!ui.recording) return [];
    return [...ui.heldTrigs].map((i) => this.store.step(ui.activeTrack, ui.currentPage * 16 + i));
  }
  private setFocus(id: any, label: string, value: string, t: number) {
    this.focus = { id, label, value, t: clamp(t, 0, 1) };
  }
  private rebuildMenuIfOpen() {
    if (this.menu) this.openMenu(this.menu.id);
  }

  // exposed for keyboard module
  api() {
    return {
      button: (id: string) => this.onButton(id),
      trigDown: (i: number) => this.onTrigDown(i),
      trigUp: (i: number) => this.onTrigUp(i),
      padDown: (i: number) => this.onPadDown(i),
      padUp: (i: number) => this.onPadUp(i),
      setFunc: (v: boolean) => {
        this.store.ui.funcHeld = v;
        this.render();
      },
      encoder: (dir: number, big: boolean) => this.onEncoder(dir, big),
      selectTrack: (i: number) => {
        this.store.ui.activeTrack = i;
        this.rebuildMenuIfOpen();
        this.render();
      },
    };
  }
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}
function reset(s: Step) {
  s.on = false;
  s.lock = false;
  s.plocks = {};
  s.note = null;
  s.velocity = null;
  s.length = null;
  s.nudge = 0;
  s.presetLock = null;
  s.machineLock = null;
  s.cond = { kind: "none", prob: 100, a: 1, b: 2 };
}
