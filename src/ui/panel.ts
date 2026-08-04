import { KNOB_GRID, TRACK_PARAMS, paramDef, machineDef } from "../spec.ts";
import { Store } from "../state/store.ts";
import { Knob } from "./knob.ts";

export interface PanelHandlers {
  onButton: (id: string) => void;
  onButtonDown: (id: string) => void;
  onButtonUp: (id: string) => void;
  onTrigDown: (i: number) => void;
  onTrigUp: (i: number) => void;
  onPadDown: (i: number) => void;
  onPadUp: (i: number) => void;
  onKnob: (id: string, value: number, big: boolean) => void;
  onKnobStart: (id: string) => void;
  onKnobEnd: (id: string) => void;
  onEncoder: (dir: number, big: boolean) => void;
  onEncoderClick: () => void;
  isBig: () => boolean;
}

// Simple line-art glyphs mirroring the hardware's button icons.
const ICONS: Record<string, string> = {
  machines: svg(`<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>`, true),
  punch: svg(`<path d="M1 8h3l1.5-4 2.5 8 1.5-6 1.5 3H15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>`),
  gate: svg(`<path d="M1 12h3.5V5h7v7H15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`),
  lfo: svg(`<path d="M1 8q3.2-6 6.4 0t6.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`),
  back: svg(`<path d="M6.5 3 2.5 7l4 4M2.7 7H10a3.3 3.3 0 0 1 3.3 3.3V13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`),
  settings: svg(`<path d="M3 2.5h8l2 2v9H3z" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="5" y="2.5" width="4.5" height="3.2" fill="currentColor"/><rect x="5" y="9" width="6" height="3.2" fill="none" stroke="currentColor" stroke-width="1"/>`),
  tempo: svg(`<path d="M8 2.3 3 13.7h10z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.4 9.5 11 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`),
  record: `<span class="glyph">&#9679;</span>`,
  play: `<span class="glyph">&#9654;</span>`,
  stop: `<span class="glyph">&#9632;</span>`,
  power: svg(`<path d="M8 2v6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.5 4.5a5 5 0 1 0 7 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`),
};
function svg(inner: string, fill = false): string {
  return `<svg viewBox="0 0 16 16" ${fill ? 'fill="currentColor"' : ""} aria-hidden="true">${inner}</svg>`;
}

const ICON_COL = [
  { id: "machines", name: "MACHINE", sub: "PRESET MENU" },
  { id: "punch", name: "PUNCH", sub: "QUANTIZE" },
  { id: "gate", name: "GATE", sub: "CLICK" },
  { id: "lfo", name: "LFO", sub: "LFO SETUP" },
];
const NAV_ROW = [
  { id: "back", name: "BACK", sub: "PAD MENU" },
  { id: "settings", name: "SETTINGS", sub: "TEMP SAVE" },
  { id: "tempo", name: "TEMPO", sub: "TAP BPM" },
];
const TRANSPORT = [
  { id: "record", name: "REC", sub: "COPY" },
  { id: "play", name: "PLAY", sub: "CLEAR" },
  { id: "stop", name: "STOP", sub: "PASTE" },
];
const MOD_GRID = [
  { id: "func", name: "FUNC", sub: "" },
  { id: "retrig", name: "RETRIG", sub: "RETRIG MENU" },
  { id: "pattern", name: "PATTERN", sub: "RELOAD PTN" },
  { id: "track", name: "TRACK", sub: "CTRL ALL · TRK MENU" },
];
const FX_KNOBS = [
  { id: "mainVolume", label: "MAIN VOLUME", sub: "", min: 0, max: 127 },
  { id: "reverbSize", label: "REVERB SIZE", sub: "REV TONE", min: 1, max: 128 },
  { id: "delayTime", label: "DELAY TIME", sub: "DEL FEEDBACK", min: 1, max: 128 },
];

export class Panel {
  knobs = new Map<string, Knob>();
  private knobWrap = new Map<string, HTMLElement>();
  private trigEls: HTMLElement[] = [];
  private padEls: HTMLElement[] = [];
  private btnEls = new Map<string, HTMLElement>();
  private pageLeds: HTMLElement[] = [];
  private encoderEl!: HTMLElement;
  screenEl!: HTMLElement;

  constructor(private root: HTMLElement, private store: Store, private h: PanelHandlers) {}

  build() {
    this.root.innerHTML = `
      <div class="appbar">
        <span class="app-name"><b>web</b>:cycles</span>
        <span class="spacer"></span>
        <button class="tb-btn" id="btn-help">Keys &amp; help</button>
      </div>
      <div class="device">
        <div class="wordmark">elektron</div>
        <div class="hw-main">
          <div class="col-left">
            <div class="top-left">
              <div class="enc-block">
                <div class="encoder" id="encoder" title="LEVEL / DATA"></div>
                <div class="enc-lbl">LEVEL / DATA<small>TRIG / PAN</small></div>
              </div>
              <div class="screen-block">
                <div class="screen" id="screen"></div>
                <div class="model-name">Model:Cycles</div>
              </div>
            </div>
            <div class="left-btns">
              <div class="btn-row3" id="nav-row"></div>
              <div class="btn-row3 transport" id="transport"></div>
              <div class="mod-grid" id="mod-grid"></div>
            </div>
          </div>
          <div class="col-icons" id="icon-col"></div>
          <div class="col-knobs"><div class="knob-grid" id="knobs"></div></div>
          <div class="col-fx" id="fxknobs"></div>
        </div>
        <div class="hw-bottom">
          <div class="pads-area">
            <div class="pad-row" id="pads"></div>
            <div class="page-block">
              <div class="page-leds" id="pageleds">
                <span><i></i><em>1:4</em></span><span><i></i><em>2:4</em></span>
                <span><i></i><em>3:4</em></span><span><i></i><em>4:4</em></span>
              </div>
              <div class="mbtn grey page-btn" data-id="page">PAGE<small>FILL · SCALE</small></div>
            </div>
          </div>
          <div class="trig-grid" id="trigs"></div>
        </div>
      </div>
      <div class="hint" id="hint"></div>`;

    this.screenEl = q(this.root, "#screen");
    this.encoderEl = q(this.root, "#encoder");
    this.buildEncoder();
    this.buildIconCol();
    this.buildRow("#nav-row", NAV_ROW, "nav");
    this.buildRow("#transport", TRANSPORT, "red");
    this.buildModGrid();
    this.bindButton(q(this.root, ".page-btn"), "page");
    this.btnEls.set("page", q(this.root, ".page-btn"));
    this.buildKnobs();
    this.buildFxKnobs();
    this.buildPads();
    this.buildTrigs();
    this.pageLeds = Array.from(q(this.root, "#pageleds").querySelectorAll("i")) as HTMLElement[];

    q(this.root, "#btn-help").addEventListener("click", () =>
      document.getElementById("help-overlay")?.classList.remove("hidden"),
    );
  }

  private buildEncoder() {
    let prev = 0;
    const knob = new Knob(this.encoderEl, {
      min: -100000,
      max: 100000,
      onChange: (v, big) => {
        const dir = Math.sign(v - prev);
        prev = v;
        if (dir !== 0) this.h.onEncoder(dir, big);
      },
      isBig: this.h.isBig,
    });
    knob.setValue(0);
    this.encoderEl.addEventListener("click", (e) => {
      if ((e as any).detail === 0) return;
      this.h.onEncoderClick();
    });
  }

  private makeButton(id: string, cls: string, inner: string): HTMLElement {
    const el = document.createElement("div");
    el.className = `mbtn ${cls}`;
    el.dataset.id = id;
    el.innerHTML = inner;
    this.bindButton(el, id);
    this.btnEls.set(id, el);
    return el;
  }

  private buildIconCol() {
    const wrap = q(this.root, "#icon-col");
    for (const b of ICON_COL) {
      const item = document.createElement("div");
      item.className = "icon-item";
      const btn = this.makeButton(b.id, "icon", ICONS[b.id]);
      const cap = document.createElement("div");
      cap.className = "icon-cap";
      cap.innerHTML = `${b.name}<small>${b.sub}</small>`;
      item.append(btn, cap);
      wrap.appendChild(item);
    }
  }

  private buildRow(sel: string, defs: { id: string; name: string; sub: string }[], variant: string) {
    const wrap = q(this.root, sel);
    for (const b of defs) {
      const item = document.createElement("div");
      item.className = "small-item";
      const btn = this.makeButton(b.id, variant, ICONS[b.id] ?? b.name);
      const cap = document.createElement("div");
      cap.className = "small-cap";
      cap.innerHTML = `<b>${b.name}</b><small>${b.sub}</small>`;
      item.append(btn, cap);
      wrap.appendChild(item);
    }
  }

  private buildModGrid() {
    const wrap = q(this.root, "#mod-grid");
    for (const b of MOD_GRID) {
      const btn = this.makeButton(b.id, "grey wide", `${b.name}${b.sub ? `<small>${b.sub}</small>` : ""}`);
      wrap.appendChild(btn);
    }
  }

  private bindButton(el: HTMLElement, id: string) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.h.onButtonDown(id);
    });
    el.addEventListener("pointerup", () => this.h.onButtonUp(id));
    el.addEventListener("pointerleave", () => this.h.onButtonUp(id));
    el.addEventListener("click", () => this.h.onButton(id));
  }

  private buildKnobs() {
    const wrap = q(this.root, "#knobs");
    for (const row of KNOB_GRID) {
      for (const id of row) {
        const pd = paramDef(id);
        const el = document.createElement("div");
        el.className = "knob";
        el.dataset.id = id;
        const sub = id === "swing" ? "NUDGE" : id === "chance" ? "COND" : "";
        el.innerHTML = `<div class="dial"><span class="led"></span></div>
          <div class="k-label">${pd.label}${sub ? `<u>${sub}</u>` : ""}</div>
          <div class="k-val">0</div>`;
        const dial = el.querySelector(".dial") as HTMLElement;
        const knob = new Knob(dial, {
          min: pd.min,
          max: pd.max,
          bipolar: pd.bipolar,
          onChange: (v, big) => this.h.onKnob(id, v, big),
          onStart: () => this.h.onKnobStart(id),
          onEnd: () => this.h.onKnobEnd(id),
          isBig: this.h.isBig,
        });
        this.knobs.set(id, knob);
        this.knobWrap.set(id, el);
        wrap.appendChild(el);
      }
    }
  }

  private buildFxKnobs() {
    const wrap = q(this.root, "#fxknobs");
    for (const f of FX_KNOBS) {
      const el = document.createElement("div");
      el.className = `knob fx ${f.id === "mainVolume" ? "master" : ""}`;
      el.dataset.id = f.id;
      const power = f.id === "mainVolume" ? `<span class="power">${ICONS.power}</span>` : "";
      el.innerHTML = `${power}<div class="dial"></div>
        <div class="k-label">${f.label}${f.sub ? `<u>${f.sub}</u>` : ""}</div>`;
      const dial = el.querySelector(".dial") as HTMLElement;
      const knob = new Knob(dial, {
        min: f.min,
        max: f.max,
        onChange: (v, big) => this.h.onKnob(f.id, v, big),
        isBig: this.h.isBig,
      });
      this.knobs.set(f.id, knob);
      wrap.appendChild(el);
    }
  }

  private buildPads() {
    const wrap = q(this.root, "#pads");
    for (let i = 0; i < 6; i++) {
      const el = document.createElement("div");
      el.className = "pad";
      el.dataset.i = String(i);
      el.innerHTML = `<div class="pad-chip">T${i + 1}<span class="pad-dot"></span></div>
        <div class="pad-machine"></div>
        <div class="pad-sub">BANK ${String.fromCharCode(65 + i)} / MUTE</div>`;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.h.onPadDown(i);
      });
      el.addEventListener("pointerup", () => this.h.onPadUp(i));
      el.addEventListener("pointerleave", () => this.h.onPadUp(i));
      wrap.appendChild(el);
      this.padEls.push(el);
    }
  }

  private buildTrigs() {
    const wrap = q(this.root, "#trigs");
    for (let i = 0; i < 16; i++) {
      const el = document.createElement("div");
      el.className = "trig" + (i % 4 === 0 ? " accent" : "");
      el.dataset.i = String(i);
      el.innerHTML = `<span class="lbl">${i + 1}</span><span class="cond-dot"></span>`;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.h.onTrigDown(i);
      });
      el.addEventListener("pointerup", () => this.h.onTrigUp(i));
      el.addEventListener("pointerleave", () => this.h.onTrigUp(i));
      wrap.appendChild(el);
      this.trigEls.push(el);
    }
  }

  // ---- refresh -------------------------------------------------------
  refresh() {
    this.refreshKnobs();
    this.refreshPads();
    this.refreshButtons();
    this.refreshTrigs();
    this.refreshHint();
  }

  refreshKnobs() {
    const s = this.store;
    const preset = s.activePreset;
    const held = [...s.ui.heldTrigs];
    const heldStep = held.length ? s.step(s.ui.activeTrack, this.globalStep(held[0])) : null;
    for (const pd of TRACK_PARAMS) {
      const knob = this.knobs.get(pd.id)!;
      const locked = heldStep && heldStep.plocks[pd.id] !== undefined;
      const value = locked ? (heldStep!.plocks[pd.id] as number) : preset.params[pd.id];
      knob.setValue(value);
      const el = this.knobWrap.get(pd.id);
      if (el) {
        el.classList.toggle("locked", !!locked);
        const valEl = el.querySelector(".k-val") as HTMLElement;
        const disp = pd.format ? pd.format(value, preset.machine).split(" · ")[0] : `${Math.round(value)}`;
        valEl.textContent = disp;
      }
    }
    const fx = s.currentPattern.fx;
    this.knobs.get("reverbSize")?.setValue(fx.reverbSize);
    this.knobs.get("delayTime")?.setValue(fx.delayTime);
  }

  setMainVolume(v: number) {
    this.knobs.get("mainVolume")?.setValue(v);
  }

  refreshPads() {
    const s = this.store;
    for (let i = 0; i < 6; i++) {
      const el = this.padEls[i];
      const t = s.trackSeq(i);
      el.classList.toggle("active", i === s.ui.activeTrack);
      el.classList.toggle("muted", t.mute);
      (el.querySelector(".pad-machine") as HTMLElement).textContent = machineDef(t.preset.machine).label;
    }
  }

  padTrigger(i: number, on: boolean) {
    this.padEls[i]?.classList.toggle("trigging", on);
  }

  refreshButtons() {
    const ui = this.store.ui;
    const set = (id: string, on: boolean, cls = "active") => {
      const el = this.btnEls.get(id);
      if (el) el.classList.toggle(cls, on);
    };
    set("func", ui.funcHeld);
    set("track", ui.trackHeld);
    set("pattern", ui.patternHeld);
    set("retrig", ui.retrigHeld);
    set("record", ui.recording);
    set("play", ui.playing);
    set("page", ui.fill || ui.fillLatched);
    const p = this.store.activePreset;
    this.btnEls.get("punch")?.classList.toggle("on", p.punch);
    this.btnEls.get("gate")?.classList.toggle("on", p.gate);
    this.btnEls.get("record")?.classList.toggle("on", ui.liveRec);
  }

  globalStep(pageStep: number): number {
    return this.store.ui.currentPage * 16 + pageStep;
  }

  refreshTrigs(playStep = -1) {
    const s = this.store;
    const track = s.activeTrackSeq;
    const timing = s.trackTiming(s.ui.activeTrack);
    for (let i = 0; i < 16; i++) {
      const gi = this.globalStep(i);
      const el = this.trigEls[i];
      const active = gi < timing.length;
      const step = track.steps[gi];
      el.classList.toggle("on", !!step?.on && active);
      el.classList.toggle("lock", !step?.on && this.hasLocks(step) && active);
      el.classList.toggle("held", s.ui.heldTrigs.has(i));
      el.classList.toggle("play", playStep === gi && active);
      el.classList.toggle("dim", !active);
      const cond = el.querySelector(".cond-dot") as HTMLElement;
      cond.textContent = step && step.on && step.cond.kind !== "none" ? "◆" : "";
    }
    const pages = Math.ceil(timing.length / 16);
    const playPage = playStep >= 0 ? Math.floor(playStep / 16) : -1;
    for (let p = 0; p < 4; p++) {
      const led = this.pageLeds[p];
      led.classList.toggle("on", p < pages && p === s.ui.currentPage);
      led.classList.toggle("play", p === playPage);
    }
  }

  private hasLocks(step: any): boolean {
    if (!step) return false;
    return (
      Object.keys(step.plocks).length > 0 || step.presetLock !== null || step.machineLock !== null
    );
  }

  private refreshHint() {
    const ui = this.store.ui;
    let hint = "Click pads to play · drag knobs to shape sound · REC then click trigs to sequence";
    if (ui.recording) hint = "GRID REC: click trigs to place notes · hold a trig + turn a knob to p-lock";
    else if (ui.patternHeld) hint = "PATTERN held: click a trig 1–16 to switch/chain pattern · click a pad for bank";
    else if (ui.trackHeld) hint = "TRACK held: click a pad to select track (no trigger)";
    else if (ui.funcHeld) hint = "FUNC held: buttons use their secondary (small) function";
    (q(this.root, "#hint") as HTMLElement).textContent = hint;
  }
}

function q(root: ParentNode, sel: string): HTMLElement {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el as HTMLElement;
}
