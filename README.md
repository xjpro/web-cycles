# web:cycles

A browser recreation of the **Elektron Model:Cycles** — the 6‑track FM groovebox —
built with the Web Audio API, TypeScript and Vite. It mirrors the hardware's layout
and workflow so you can try the instrument before buying one.

> The sound engine is a Web Audio **FM approximation** of Elektron's six machines.
> It's not a bit‑exact clone of their proprietary DSP, but every parameter's range
> and behavior follows the official manual.

## Features

- **6 tracks**, each running one of **6 FM machines** — Kick, Snare, Metal, Perc,
  Tone, Chord — assignable to any track and lockable per step.
- **Full parameter set:** Pitch, Decay, the four machine params (Color / Shape /
  Sweep / Contour), Delay & Reverb sends, LFO Speed, Volume+Dist, Swing, Chance,
  plus Punch, Gate, Level and Pan.
- **Per‑track LFO** (7 waveforms, multiplier, destination, depth) with reset / fade
  / start‑phase setup.
- **Elektron sequencer:** up to 64 steps / 4 pages, grid + live recording,
  **parameter locks**, **preset locks**, **machine locks**, **conditional trigs**
  (FILL, PRE, NEI, 1ST, probability, A:B ratios), micro‑timing nudge,
  retrig / trig‑repeat, per‑track length & scale, swing, chance, fill mode,
  pattern chains, and copy/paste/clear.
- **Send FX:** tempo‑synced delay (time + feedback) and reverb (size incl. INF + tone).
- **96 patterns** (6 banks × 16), chromatic keyboard mode, tap tempo, metronome,
  and automatic save to your browser (localStorage).
- **MIDI‑ready** architecture (standalone today; Web MIDI can be layered in later).

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173 and click **Power on** (browsers require a click before
audio can start). Build a static bundle with `npm run build`.

## Controls

Click **Keys & help** in the app for the full list. Essentials:

| Input | Action |
| --- | --- |
| **Space** | Play / pause · **Esc** stop |
| **Tab** | Grid record (hold the REC button for live record) |
| **Shift** | FUNC (secondary functions + coarse knob steps) |
| **1–6** | Play / select tracks T1–T6 |
| **Q…I / A…K** | Trig steps 1–16 (place trigs in REC, else play chromatically) |
| **↑ ↓ ← →** | LEVEL/DATA encoder |
| Drag a knob | Set a parameter |
| Hold a trig + turn a knob | Parameter‑lock that step (in REC mode) |

## Tech

Vanilla TypeScript + Vite. Synthesis runs in an `AudioWorklet`; the sequencer uses
lookahead scheduling on the AudioContext clock. No runtime dependencies.
See [CLAUDE.md](CLAUDE.md) for the architecture.
