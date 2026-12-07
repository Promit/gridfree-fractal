// Web Serial transport for Browser Direct. An FM3 doesn't show up as a MIDI device: over USB it is a serial
// port (USB CDC) carrying the same gen-3 SysEx as the FM9's MIDI ports, as a raw byte stream. This follows
// ForgeFX's Node serial transport (vendor/ForgeFX/server/src/transport/serial.ts): 115200 baud, frames cut
// from the stream at F0…F7, requests serialized and completed by ForgeFX's RequestQueue, and a partial frame
// left over from an earlier exchange dropped before each request.
import type { RequestOpts, Transport } from 'forgefx-server/runtime';

type Runtime = typeof import('forgefx-server/runtime');

/** Fractal Audio's USB vendor id, the same on every unit. */
export const FRACTAL_VID = 0x2466;
const MODELS: Record<number, string> = { 0x8003: 'Axe-Fx II', 0x8010: 'Axe-Fx III', 0x8011: 'FM3', 0x8012: 'FM9' };

/** What to call a Fractal serial port in the source menu: its model, from the USB product id. */
export const serialName = (info: SerialPortInfo) => MODELS[info.usbProductId ?? -1] ?? 'Fractal unit';

/** Cuts SysEx frames out of a byte stream that arrives in arbitrary chunks. Bytes outside a frame are
 *  dropped, and an F0 in the middle of a frame starts over, as ForgeFX's serial transport does. */
export class SysexFramer {
  #rx: number[] = [];
  #onFrame: (frame: number[]) => void;

  constructor(onFrame: (frame: number[]) => void) {
    this.#onFrame = onFrame;
  }

  push(bytes: Iterable<number>) {
    for (const b of bytes) {
      if (b === 0xf0) this.#rx = [b];
      else if (this.#rx.length) {
        this.#rx.push(b);
        if (b === 0xf7) {
          const frame = this.#rx;
          this.#rx = [];
          this.#onFrame(frame);
        }
      }
    }
  }

  /** Forget a partial frame. */
  reset() {
    this.#rx = [];
  }
}

export class WebSerialTransport implements Transport {
  readonly kind = 'serial' as const;
  readonly slow = false; // USB CDC is a fast link
  readonly label: string;
  #port: SerialPort;
  #open = false;
  #reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  #writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  #reading: Promise<void> = Promise.resolve();
  #handlers = new Set<(frame: number[]) => void>();
  #framer = new SysexFramer((frame) => {
    for (const h of this.#handlers) h(frame);
  });
  #queue: InstanceType<Runtime['RequestQueue']>;

  constructor(rt: Runtime, port: SerialPort, label: string) {
    this.#port = port;
    this.label = label;
    this.#queue = new rt.RequestQueue(
      { send: (b) => this.send(b), onFrame: (h) => this.onFrame(h) },
      { tag: 'webserial', beforeRequest: () => this.#framer.reset() }
    );
  }

  get isOpen() {
    return this.#open;
  }

  async open() {
    if (this.#open) return;
    try {
      await this.#port.open({ baudRate: 115200 });
    } catch (e) {
      // like a MIDI port on Windows, a serial port has one owner: ForgeFX or the official editor may hold it
      throw new Error(`Couldn't open ${this.label}: ${(e as Error).message || e}. If ForgeFX or the official editor is running, close it first.`);
    }
    this.#reader = this.#port.readable!.getReader();
    this.#writer = this.#port.writable!.getWriter();
    this.#open = true;
    this.#reading = this.#read(this.#reader);
  }

  async #read(reader: ReadableStreamDefaultReader<Uint8Array>) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) this.#framer.push(value);
      }
    } catch {
      // the unit was unplugged or the port closed: requests in flight time out in the queue
    } finally {
      this.#open = false;
    }
  }

  async close() {
    this.#open = false;
    this.#handlers.clear();
    await this.#reader?.cancel().catch(() => {});
    await this.#reading;
    this.#reader?.releaseLock();
    await this.#writer?.close().catch(() => {});
    this.#writer?.releaseLock();
    this.#reader = this.#writer = null;
    await this.#port.close().catch(() => {});
  }

  send(bytes: readonly number[]) {
    if (!this.#open || !this.#writer) throw new Error('Serial port not open');
    // the queue decides when an exchange is over; a failed write shows up as a request that times out
    this.#writer.write(new Uint8Array(bytes)).catch(() => {});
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
