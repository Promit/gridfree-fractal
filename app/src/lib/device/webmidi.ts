// Web MIDI transport for Browser Direct: ForgeFX's Transport over the browser's MIDIInput/MIDIOutput,
// so ForgeFX's in-page runtime drives the unit as its Node MIDI transport does
// (vendor/ForgeFX/server/src/transport/midi.ts): SysEx frames only, and requests serialized and completed
// by the same RequestQueue. Port pairing follows that file's pairMidiOutput; Axis's Browser Direct
// (vendor/Axis/src/lib/direct/webmidi.ts, MIT) is the model for the Web MIDI side.
import type { RequestOpts, Transport } from 'forgefx-server/runtime';

type Runtime = typeof import('forgefx-server/runtime');

/** Port names that look like a Fractal unit (as in ForgeFX's MIDI transport). */
export const FRACTAL_RE = /fractal|axe[ -]?fx|fm[ -]?3|fm[ -]?9|ax8|am[ -]?4|vp4/i;

export interface PortPair {
  input: MIDIInput;
  output: MIDIOutput;
  label: string;
  fractal: boolean;
}

/** The output port that goes with an input port: "FM9 MIDI In" → "FM9 MIDI Out", else the same stem, else the only one. */
export function pairOutput(inputName: string, outputs: string[]): string | null {
  if (!outputs.length) return null;
  const swap = inputName.replace(/\bInput\b/gi, 'Output').replace(/\bIn\b/gi, 'Out').replace(/\bRX\b/gi, 'TX');
  if (swap !== inputName && outputs.includes(swap)) return swap;
  if (outputs.includes(inputName)) return inputName; // Windows often names both endpoints the same
  const stem = (s: string) =>
    s
      .replace(/\b(midi|usb)\b/gi, '')
      .replace(/\b(in|out|input|output|rx|tx)\b/gi, '')
      .replace(/\s+\d+:\d+$/, '') // ALSA sequencer id (Linux)
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  const byStem = outputs.find((o) => stem(o) === stem(inputName));
  if (byStem) return byStem;
  return outputs.length === 1 ? outputs[0] : null;
}

/** What to call a unit in the source menu, from its input port's name: "FM9 MIDI In" → "FM9". The words
 *  that only say it's a MIDI input go, so does Linux's sequencer id; a name made only of those stays whole. */
export function unitName(inputName: string): string {
  const name = inputName
    .replace(/\b(midi|usb|in|input|rx)\b/gi, '')
    .replace(/\s+\d+:\d+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return name || inputName;
}

/** Every input with an output to go with it, Fractal-looking ones first. */
export function pairPorts(access: MIDIAccess): PortPair[] {
  const outs = [...access.outputs.values()];
  const names = outs.map((o) => o.name ?? '');
  const pairs: PortPair[] = [];
  for (const input of access.inputs.values()) {
    const name = input.name ?? '';
    const outName = pairOutput(name, names);
    const output = outName === null ? undefined : outs.find((o) => o.name === outName);
    if (output) pairs.push({ input, output, label: name, fractal: FRACTAL_RE.test(name) || FRACTAL_RE.test(output.name ?? '') });
  }
  return pairs.sort((a, b) => Number(b.fractal) - Number(a.fractal));
}

export class WebMidiTransport implements Transport {
  readonly kind = 'midi' as const;
  readonly label: string;
  /** A non-Fractal port is taken to be a generic interface into 5-pin DIN: a slow link. */
  readonly slow: boolean;
  #in: MIDIInput;
  #out: MIDIOutput;
  #open = false;
  #handlers = new Set<(frame: number[]) => void>();
  #queue: InstanceType<Runtime['RequestQueue']>;

  constructor(rt: Runtime, pair: PortPair) {
    this.#in = pair.input;
    this.#out = pair.output;
    const outName = pair.output.name ?? '';
    this.label = outName && outName !== pair.label ? `${pair.label} ⇄ ${outName}` : pair.label;
    this.slow = !pair.fractal;
    this.#queue = new rt.RequestQueue({ send: (b) => this.send(b), onFrame: (h) => this.onFrame(h) }, { tag: 'webmidi' });
  }

  get isOpen() {
    return this.#open;
  }

  #onMessage = (e: MIDIMessageEvent) => {
    const d = e.data;
    if (!d || d[0] !== 0xf0) return; // SysEx only, like the Node transport
    const frame = Array.from(d);
    for (const h of this.#handlers) h(frame);
  };

  async open() {
    if (this.#open) return;
    try {
      await this.#in.open();
      await this.#out.open();
    } catch (e) {
      // Windows MIDI ports are exclusive: ForgeFX, the official editor or a DAW may hold this one
      throw new Error(`Couldn't open ${this.label}: ${(e as Error).message || e}. If ForgeFX or the official editor is running, close it first.`);
    }
    this.#in.addEventListener('midimessage', this.#onMessage);
    this.#open = true;
  }

  async close() {
    this.#open = false;
    this.#in.removeEventListener('midimessage', this.#onMessage);
    this.#handlers.clear();
    await this.#in.close().catch(() => {});
    await this.#out.close().catch(() => {});
  }

  send(bytes: readonly number[]) {
    if (!this.#open) throw new Error('Web MIDI port not open');
    this.#out.send([...bytes]);
  }

  onFrame(handler: (frame: number[]) => void) {
    this.#handlers.add(handler);
    return () => void this.#handlers.delete(handler);
  }

  request(bytes: readonly number[], opts: RequestOpts = {}) {
    return this.#queue.request(bytes, opts);
  }

  sendQueued(bytes: readonly number[], settleMs = 20) {
    return this.#queue.sendQueued(bytes, settleMs);
  }
}
