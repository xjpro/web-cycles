import { MACHINES, TRACK_PARAMS, paramDef } from "../spec.ts";
import { Store } from "../state/store.ts";
import type { Menu } from "./menus.ts";
import type { TrackParamId } from "../types.ts";

export interface FocusParam {
  id: TrackParamId | "level" | "pan";
  label: string;
  value: string;
  t: number; // normalized 0..1 for the bar
}

export class Screen {
  private bars: HTMLElement | null = null;

  constructor(private el: HTMLElement, private store: Store) {}

  private flash(): string {
    const ui = this.store.ui;
    if (ui.message && performance.now() < ui.messageUntil) {
      return `<div class="scr-flash">${esc(ui.message)}</div>`;
    }
    return "";
  }

  private head(): string {
    const s = this.store;
    const ui = s.ui;
    const bank = String.fromCharCode(65 + s.project.currentBank);
    const pat = s.project.currentPattern + 1;
    const machine = s.activePreset.machine.toUpperCase();
    let mode = "";
    if (ui.recording) mode = "REC";
    else if (ui.liveRec) mode = "LIVE";
    else if (ui.playing) mode = "PLAY";
    else if (ui.paused) mode = "PAUSE";
    else mode = "STOP";
    return `<div class="scr-head"><span>T${ui.activeTrack + 1} ${machine}</span><span>${bank}${pat} · ${Math.round(
      s.currentPattern.bpm,
    )}bpm · ${mode}</span></div>`;
  }

  renderMenu(menu: Menu, sel: number) {
    const rows = menu.items
      .map(
        (it, i) =>
          `<div class="scr-row ${i === sel ? "sel" : ""}"><span>${esc(it.label)}</span><span>${esc(
            it.value(),
          )}</span></div>`,
      )
      .join("");
    const hint = menu.hint ? `<div class="scr-head" style="border:none;margin-top:8px;opacity:.7"><span>${esc(menu.hint)}</span></div>` : "";
    this.el.innerHTML =
      this.head() +
      `<div class="scr-title">${esc(menu.title)}</div>` +
      `<div class="scr-body">${rows || '<div class="scr-row"><span>—</span><span></span></div>'}</div>` +
      hint +
      this.flash();
  }

  private lcdTop(): string {
    const s = this.store;
    const bank = String.fromCharCode(65 + s.project.currentBank);
    const pat = String(s.project.currentPattern + 1).padStart(2, "0");
    return `<div class="lcd-top"><span class="lcd-pat">${bank}${pat}</span><span class="lcd-trk">TR${
      s.ui.activeTrack + 1
    }</span></div>`;
  }

  renderHome(focus: FocusParam | null) {
    const s = this.store;
    const preset = s.activePreset;
    const held = s.ui.heldTrigs.size > 0;
    const flags = [
      preset.punch ? "PUNCH" : "",
      preset.gate ? "GATE" : "",
      s.ui.fill || s.ui.fillLatched ? "FILL" : "",
      s.activeTrackSeq.mute ? "MUTE" : "",
      held ? "P-LOCK" : "",
    ]
      .filter(Boolean)
      .join("  ");

    let body: string;
    if (focus) {
      const barW = Math.round(focus.t * 100);
      body =
        `<div style="display:flex;justify-content:space-between"><span>${esc(focus.label)}</span><span>${esc(
          focus.value,
        )}</span></div>` +
        `<div style="height:8px;background:#8a9679;border-radius:4px;margin:8px 0;overflow:hidden"><div style="height:100%;width:${barW}%;background:#2b3421"></div></div>`;
    } else {
      // parameter overview grid
      const rows = ["pitch", "decay", "color", "shape", "sweep", "contour"]
        .map((id) => {
          const pd = paramDef(id as TrackParamId);
          const v = preset.params[id as TrackParamId];
          const disp = pd.format ? pd.format(v, preset.machine).split(" · ")[0] : `${Math.round(v)}`;
          return `<div class="scr-row"><span>${pd.label}</span><span>${esc(disp)}</span></div>`;
        })
        .join("");
      body = rows;
    }

    this.el.innerHTML =
      this.lcdTop() +
      this.head() +
      `<div class="scr-title">${esc(preset.name || preset.machine.toUpperCase())}</div>` +
      `<div class="scr-body">${body}</div>` +
      `<div class="scr-head" style="border:none;margin-top:8px"><span>${esc(flags)}</span><span>LVL ${Math.round(
        preset.level,
      )}</span></div>` +
      `<div class="scr-bars" id="scr-bars"></div>` +
      this.flash();
    this.bars = this.el.querySelector("#scr-bars");
    if (this.bars) {
      this.bars.innerHTML = Array.from({ length: 24 }, () => "<i></i>").join("");
    }
  }

  /** Fast meter update (called from rAF), avoids full re-render. */
  updateMeter(data: Uint8Array) {
    if (!this.bars) return;
    const kids = this.bars.children;
    const n = kids.length;
    for (let i = 0; i < n; i++) {
      const idx = Math.floor((i / n) * data.length);
      const v = data[idx] / 255;
      (kids[i] as HTMLElement).style.height = `${Math.max(2, v * 26)}px`;
    }
  }
}

export { MACHINES, TRACK_PARAMS };

function esc(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
}
