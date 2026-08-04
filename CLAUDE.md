# web:cycles

A browser recreation of the **Elektron Model:Cycles** FM groovebox. Single-page
app, TypeScript + Vite, no framework. Sound is a Web Audio FM approximation of
Elektron's six machines; every parameter's range/behavior follows the official
manual (`Model-Cycles-User-Manual_ENG_OS1.13`).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build to dist/
```

Audio starts on the first user gesture (the "Power on" gate) — Web Audio requires
a user activation to create/resume the `AudioContext`.

## Architecture

```
src/
  spec.ts              Single source of truth: machines + their 4 param meanings,
                       the 12 track params (ranges/defaults/formatters), LFO/FX
                       tables, scale/retrig/condition tables, note helpers.
  types.ts             Data model: Project → 6 banks × 16 Patterns → 6 Tracks → 64 Steps.
  state/
    defaults.ts        Factory builders + seedDemo() (bank A / pattern 1 starter groove).
    store.ts           Central mutable state + transient UI flags + pub/sub (emit/subscribe).
    persistence.ts     localStorage save/load + debounced autosave.
  audio/
    voice-processor.js AudioWorklet: per-voice FM synthesis for all 6 machines
                       (carrier + modulators w/ feedback, noise, pitch/mod/amp
                       envelopes, overdrive, scheduled-start gate). Tuned by ear.
    engine.ts          AudioContext, master + limiter, delay/reverb send buses,
                       24-voice pool + allocation/stealing, trigger(VoiceParams).
  sequencer/
    sequencer.ts       Lookahead scheduler (per-track clocks + master boundary),
                       swing/nudge/retrig/chance, conditional-lock evaluation,
                       p-lock/preset-lock/machine-lock resolution → VoiceParams,
                       live play/record, pattern change/chains.
  midi/midi.ts         MIDI-ready extension point (standalone today; NullMidi).
  ui/
    knob.ts            Draggable knob/encoder (drag + wheel; FUNC = coarse).
    panel.ts           Builds the whole device DOM; refresh methods; owns Knob instances.
    screen.ts          LCD renderer (home overview / menus / meter bars).
    menus.ts           Data-driven menus (MACHINE/LFO/SCALE/TRIG NOTE/COND/… ).
    controller.ts      Interaction brain: buttons, modifiers/arms, p-lock holds,
                       copy/paste/clear, tap tempo, menu nav, FX knob secondaries.
    keyboard.ts        Computer-keyboard mapping (see the in-app "Keys & help").
  main.ts              Bootstrap: wires store/engine/seq/panel/screen/controller,
                       power gate, help overlay, autosave, rAF loop.
```

## Key conventions & gotchas

- **Web-adapted "hold" combos:** hardware press-and-hold combos become click-to-**arm**
  modifiers (FUNC/TRACK/PATTERN/RETRIG) that auto-disarm after a consuming action.
  P-locks keep the true hold gesture: hold a trig (pointer down) + turn a knob.
- **Scheduling** uses the AudioContext clock. Voices are scheduled ahead via a
  `when` time; the worklet holds silent until then (sample-accurate start).
- **`spec.ts` is authoritative** — add/space params there, not inline.
- `store.emit(ev)` drives re-render; the rAF `controller.tick()` handles the
  fast path (playhead, meter, pad blink) without full re-renders.
- Dev inspection hook: `window.__wc = { store, engine, seq, controller }`.

## Fidelity note

The FM engine approximates each machine's character and honors every parameter's
documented behavior; it is not a bit-exact clone of Elektron's proprietary DSP.
