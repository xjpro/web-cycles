import "./style.css";
import { AudioEngine } from "./audio/engine.ts";
import { Sequencer } from "./sequencer/sequencer.ts";
import { Store } from "./state/store.ts";
import { loadActive, makeAutosave, saveActive } from "./state/persistence.ts";
import { makeProject } from "./state/defaults.ts";
import { Panel, PanelHandlers } from "./ui/panel.ts";
import { Screen } from "./ui/screen.ts";
import { Controller } from "./ui/controller.ts";
import { attachKeyboard } from "./ui/keyboard.ts";

const root = document.getElementById("app")!;

// --- state ---
const project = loadActive() ?? makeProject();
const store = new Store(project);
const engine = new AudioEngine();
const seq = new Sequencer(store, engine);

// --- panel (deferred handlers -> controller) ---
let controller: Controller;
const H = () => controller.handlers();
const handlers: PanelHandlers = {
  onButton: (id) => H().onButton(id),
  onButtonDown: (id) => H().onButtonDown(id),
  onButtonUp: (id) => H().onButtonUp(id),
  onTrigDown: (i) => H().onTrigDown(i),
  onTrigUp: (i) => H().onTrigUp(i),
  onPadDown: (i) => H().onPadDown(i),
  onPadUp: (i) => H().onPadUp(i),
  onKnob: (id, v, b) => H().onKnob(id, v, b),
  onKnobStart: (id) => H().onKnobStart(id),
  onKnobEnd: (id) => H().onKnobEnd(id),
  onEncoder: (d, b) => H().onEncoder(d, b),
  onEncoderClick: () => H().onEncoderClick(),
  isBig: () => H().isBig(),
};

const panel = new Panel(root, store, handlers);
panel.build();
const screen = new Screen(panel.screenEl, store);
controller = new Controller(store, engine, seq, panel, screen);
controller.init();

// Dev-only inspection hook (harmless in production; aids debugging/verification).
(window as any).__wc = { store, engine, seq, controller };

attachKeyboard(controller, openHelp);
buildHelpOverlay();
buildPowerGate();

// --- autosave ---
const autosave = makeAutosave(700);
store.subscribe(() => autosave(store.project));
window.addEventListener("beforeunload", () => saveActive(store.project));

// --- render loop ---
function frame() {
  controller.tick();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// -------------------------------------------------------------------------

async function powerOn() {
  const gate = document.getElementById("power-gate");
  try {
    await engine.init();
    engine.setMasterVolume(100);
    seq.applyFx();
  } catch (e) {
    console.error("audio init failed", e);
  }
  gate?.remove();
  controller.render();
}

function buildPowerGate() {
  const gate = document.createElement("div");
  gate.className = "overlay start-gate";
  gate.id = "power-gate";
  gate.innerHTML = `<div class="card start-gate">
      <div class="brand" style="font-size:26px"><b>web</b>:cycles</div>
      <p style="color:var(--ink-dim);max-width:420px;margin:14px auto 0">
        A browser recreation of the Elektron Model:Cycles FM groovebox.
        Audio starts on your first click.
      </p>
      <button id="power-btn">◗ Power on</button>
    </div>`;
  document.body.appendChild(gate);
  const go = () => powerOn();
  gate.querySelector("#power-btn")!.addEventListener("click", go);
}

function openHelp() {
  document.getElementById("help-overlay")?.classList.remove("hidden");
}

function buildHelpOverlay() {
  const rows: [string, string][] = [
    ["Space", "Play / pause"],
    ["Esc", "Stop"],
    ["Tab", "Toggle grid record — hold REC button (mouse) for live record"],
    ["Shift", "FUNC (hold) — secondary functions + coarse knob steps"],
    ["1 – 6", "Play / select tracks T1–T6"],
    ["Q W E R T Y U I", "Trig steps 1–8 (place trigs in REC, else play chromatically)"],
    ["A S D F G H J K", "Trig steps 9–16"],
    ["↑ ↓ ← →", "LEVEL/DATA encoder (Shift = coarse)"],
    ["?", "This help"],
  ];
  const mouse: [string, string][] = [
    ["Drag a knob", "Set a parameter (double-click bipolar knob = center)"],
    ["Click a pad", "Play a machine + make its track active"],
    ["REC then click trigs", "Sequence: click steps on the grid"],
    ["Hold a trig + turn a knob", "Parameter lock that step (in REC mode)"],
    ["PATTERN then a trig", "Switch pattern · PATTERN then a pad = bank"],
    ["TRACK then a pad", "Select a track without triggering it"],
    ["FUNC then a pad", "Mute / unmute that track"],
    ["MACHINE / LFO / SCALE …", "Open menus — turn LEVEL/DATA to edit, BACK to close"],
  ];
  const table = (list: [string, string][]) =>
    list.map(([k, v]) => `<kbd>${k}</kbd><span>${v}</span>`).join("");
  const el = document.createElement("div");
  el.className = "overlay hidden";
  el.id = "help-overlay";
  el.innerHTML = `<div class="card">
      <button class="close" id="help-close">×</button>
      <h2>web:cycles — controls</h2>
      <p style="color:var(--ink-dim);margin-top:0">A faithful, MIDI-ready recreation of the Model:Cycles. Sound is a Web Audio FM approximation of Elektron's engines; every parameter behaves per the manual.</p>
      <h3>Keyboard</h3>
      <div class="kbd-table">${table(rows)}</div>
      <h3>Mouse</h3>
      <div class="kbd-table">${table(mouse)}</div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener("click", (e) => {
    if (e.target === el) el.classList.add("hidden");
  });
  el.querySelector("#help-close")!.addEventListener("click", () => el.classList.add("hidden"));
}
