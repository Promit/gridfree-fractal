// The part of the Web Serial API (Chrome and Edge) that webserial.ts and direct.ts use. TypeScript's DOM
// library doesn't carry it yet; these shapes follow https://wicg.github.io/serial/.
interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPort extends EventTarget {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  getInfo(): SerialPortInfo;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

interface Serial extends EventTarget {
  onconnect: ((ev: Event) => unknown) | null;
  ondisconnect: ((ev: Event) => unknown) | null;
  getPorts(): Promise<SerialPort[]>;
  requestPort(options?: { filters?: SerialPortFilter[] }): Promise<SerialPort>;
}

interface Navigator {
  readonly serial: Serial;
}
