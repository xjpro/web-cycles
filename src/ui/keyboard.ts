import type { Controller } from "./controller.ts";

// Trig steps 1..16 across two QWERTY rows.
const TRIG_KEYS = [
  "q", "w", "e", "r", "t", "y", "u", "i", // 1..8
  "a", "s", "d", "f", "g", "h", "j", "k", // 9..16
];
// Pads / tracks 1..6.
const PAD_KEYS = ["1", "2", "3", "4", "5", "6"];

export function attachKeyboard(ctl: Controller, openHelp: () => void) {
  const api = ctl.api();
  const downKeys = new Set<string>();

  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.key === "Shift") {
      api.setFunc(true);
      return;
    }
    if (e.repeat) return;
    if (downKeys.has(k)) return;
    downKeys.add(k);

    switch (e.key) {
      case " ":
        e.preventDefault();
        api.button("play");
        return;
      case "Escape":
        api.button("stop");
        return;
      case "Tab":
        e.preventDefault();
        api.button("record");
        return;
      case "ArrowUp":
      case "ArrowRight":
        e.preventDefault();
        api.encoder(1, e.shiftKey);
        return;
      case "ArrowDown":
      case "ArrowLeft":
        e.preventDefault();
        api.encoder(-1, e.shiftKey);
        return;
      case "?":
        openHelp();
        return;
    }

    const padIdx = PAD_KEYS.indexOf(k);
    if (padIdx >= 0) {
      api.padDown(padIdx);
      return;
    }
    const trigIdx = TRIG_KEYS.indexOf(k);
    if (trigIdx >= 0) {
      api.trigDown(trigIdx);
      return;
    }
    // menu / button shortcuts
    const map: Record<string, string> = {
      m: "machines",
      l: "lfo",
      p: "punch",
      // note: single-letter menu keys overlap trig keys; only used when not a trig
    };
    if (map[k] && !TRIG_KEYS.includes(k)) api.button(map[k]);
  });

  window.addEventListener("keyup", (e) => {
    const k = e.key.toLowerCase();
    if (e.key === "Shift") {
      api.setFunc(false);
      return;
    }
    downKeys.delete(k);
    const padIdx = PAD_KEYS.indexOf(k);
    if (padIdx >= 0) {
      api.padUp(padIdx);
      return;
    }
    const trigIdx = TRIG_KEYS.indexOf(k);
    if (trigIdx >= 0) api.trigUp(trigIdx);
  });

  // On focus loss the matching keyup never arrives, so release everything that
  // is currently held — otherwise a phantom held trig/pad lingers.
  window.addEventListener("blur", () => {
    api.setFunc(false);
    for (const k of downKeys) {
      const padIdx = PAD_KEYS.indexOf(k);
      if (padIdx >= 0) {
        api.padUp(padIdx);
        continue;
      }
      const trigIdx = TRIG_KEYS.indexOf(k);
      if (trigIdx >= 0) api.trigUp(trigIdx);
    }
    downKeys.clear();
  });
}
