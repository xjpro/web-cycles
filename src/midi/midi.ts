// Web MIDI extension point.
//
// The instrument is standalone today, but the engine and sequencer already speak
// in notes/velocity/CC-like values, so wiring real MIDI later is additive. When
// enabled, an implementation would:
//   - request navigator.requestMIDIAccess()
//   - map incoming Note On/Off to sequencer.playNote()/releaseNote() on the
//     active (or channel-mapped) track
//   - map incoming CC (Appendix A) to track params
//   - on each scheduled trig, if track.midiOut, send Note On/Off + CC out
//
// Keeping this behind an interface means none of the core modules depend on the
// Web MIDI API existing.

export interface MidiBridge {
  enabled: boolean;
  init(): Promise<void>;
  dispose(): void;
}

export const NullMidi: MidiBridge = {
  enabled: false,
  async init() {
    /* standalone build: no external MIDI */
  },
  dispose() {},
};

export function isMidiSupported(): boolean {
  return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;
}
