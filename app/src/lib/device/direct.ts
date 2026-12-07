// Browser Direct: ForgeFX itself, running in this page, talking to the unit over USB. No ForgeFX server is
// involved: ForgeFX's browser build (its device registry, gen-3 drivers and request router, the same code
// its server runs) answers the same API calls in the page, and its events arrive by subscription instead of
// SSE. A unit is reached over Web MIDI when it shows up as a MIDI device (the FM9, the Axe-Fx III), or over
// Web Serial when it shows up as a serial port (the FM3); both carry the same SysEx. The runtime is loaded
// on first connect, so the editor doesn't carry it until it's needed.
import { sha256 } from 'js-sha256';
import type { Conn, ConnInfo, RegistryDeps, Transport } from 'forgefx-server/runtime';
import { ForgeFxDevice, type ForgeFxLink } from './device';
import { pairPorts, unitName, WebMidiTransport } from './webmidi';
import { FRACTAL_VID, serialName, WebSerialTransport } from './webserial';

const hasNavigator = typeof navigator !== 'undefined';
/** This browser has Web MIDI (Chrome, Edge, Firefox). */
export const midiSupported = __WITH_DIRECT__ && hasNavigator && 'requestMIDIAccess' in navigator;
/** This browser has Web Serial (Chrome, Edge). */
export const serialSupported = __WITH_DIRECT__ && hasNavigator && 'serial' in navigator;
/** This build carries ForgeFX's browser runtime, and this browser can reach a unit over USB one way or the other. */
export const directSupported = midiSupported || serialSupported;

/** A Fractal unit seen over USB: an id for the source menu ("midi:…" or "serial:…"), and what it's called. */
export interface UsbUnit {
  id: string;
  name: string;
}

// One MIDIAccess for the page: asking again would only hand back the same ports.
let access: MIDIAccess | null = null;

/**
 * The page's MIDI access. With `ask`, the browser asks for MIDI with SysEx if it hasn't been allowed yet.
 * Without it, access comes only when this site has been allowed already, so a page load never puts up a
 * permission prompt: null means the user has to ask (or this browser has no Web MIDI, or can't say).
 */
export async function midiAccess(ask: boolean): Promise<MIDIAccess | null> {
  if (!midiSupported) return null;
  if (access) return access;
  if (!ask) {
    try {
      const p = await navigator.permissions.query({ name: 'midi', sysex: true } as unknown as PermissionDescriptor);
      if (p.state !== 'granted') return null;
    } catch {
      return null; // a browser that can't be asked about MIDI: wait for the user
    }
  }
  try {
    access = await navigator.requestMIDIAccess({ sysex: true });
  } catch {
    throw new Error('MIDI access was refused. The editor needs MIDI with SysEx to reach the unit: allow it for this site and try again.');
  }
  return access;
}

// Web Serial gives a port no id of its own: each SerialPort object this page has seen gets one, and keeps it
// for as long as the page is open (getPorts hands back the same objects).
const serialIds = new WeakMap<SerialPort, string>();
const serialPorts = new Map<string, SerialPort>();
function serialId(port: SerialPort): string {
  let id = serialIds.get(port);
  if (!id) {
    id = `serial:${serialPorts.size + 1}`;
    serialIds.set(port, id);
    serialPorts.set(id, port);
  }
  return id;
}
const serialUnit = (port: SerialPort): UsbUnit => ({ id: serialId(port), name: serialName(port.getInfo()) });

/** The Fractal units on USB now: on the MIDI ports, once MIDI is allowed, and on the serial ports this site
 *  has been given (Web Serial never lists a port the user hasn't picked once, and never asks to). */
export async function listUnits(): Promise<UsbUnit[]> {
  const units: UsbUnit[] = [];
  if (access)
    for (const p of pairPorts(access)) if (p.fractal) units.push({ id: `midi:${p.input.id}`, name: unitName(p.label) });
  if (serialSupported)
    for (const port of await navigator.serial.getPorts()) if (port.getInfo().usbVendorId === FRACTAL_VID) units.push(serialUnit(port));
  return units;
}

/** Call `onChange` when a unit is plugged in, unplugged or switched on or off. */
export function watchUnits(onChange: () => void) {
  if (access) access.onstatechange = onChange;
  if (serialSupported) {
    navigator.serial.onconnect = onChange;
    navigator.serial.ondisconnect = onChange;
  }
}

/** Let the user pick a Fractal serial port in the browser's own chooser (a click must lead here). The unit
 *  picked, or null when the chooser was closed without one. */
export async function pickSerialUnit(): Promise<UsbUnit | null> {
  try {
    return serialUnit(await navigator.serial.requestPort({ filters: [{ usbVendorId: FRACTAL_VID }] }));
  } catch (e) {
    if ((e as DOMException).name === 'NotFoundError') return null; // closed without picking a port
    throw new Error(`Couldn't use that serial port: ${(e as Error).message || e}`);
  }
}

/** Open ForgeFX in the page over unit `id` (from listUnits). */
export async function connectDirect(id: string): Promise<ForgeFxDevice> {
  const rt = await import('forgefx-server/runtime');
  const gone = 'That unit is no longer connected. Plug it in, switch it on, and rescan.';
  let transport: Transport;
  let conn: Conn;
  let ports: ConnInfo[];
  if (id.startsWith('serial:')) {
    const port = serialPorts.get(id);
    if (!port) throw new Error(gone);
    const name = serialName(port.getInfo());
    transport = new WebSerialTransport(rt, port, `${name} (USB serial)`);
    conn = { transport: 'serial', id: transport.label };
    ports = [{ transport: 'serial', id: conn.id, label: conn.id, fractal: true, model: name }];
  } else {
    const a = await midiAccess(true);
    const pair = a && pairPorts(a).find((p) => `midi:${p.input.id}` === id);
    if (!pair) throw new Error(gone);
    transport = new WebMidiTransport(rt, pair);
    conn = { transport: 'midi', id: pair.label, inId: pair.input.name ?? pair.label, outId: pair.output.name ?? '' };
    ports = [
      { transport: 'midi', id: conn.inId!, label: conn.inId!, fractal: true, dir: 'input' },
      { transport: 'midi', id: conn.outId!, label: conn.outId!, fractal: true, dir: 'output' }
    ];
  }
  const deps: RegistryDeps = {
    resolveConn: async () => conn,
    openConn: () => transport,
    listConnections: async () => ports,
    // one port, chosen above: no overrides, and nothing persisted
    getConnOverride: () => null,
    setConnOverride: () => {},
    getProfileOverride: () => null,
    setProfileOverride: () => {},
    autoDetectPath: () => null,
    midiAvailable: () => conn.transport === 'midi'
  };
  const registry = rt.createRegistry(deps);
  // ForgeFX's store (backups, version history, definitions) lives in memory for this session; this editor
  // uses none of it. Blobs stay unpacked; content addressing still needs a real sha256.
  const store = rt.createStore(rt.createMemStoreBackend(), { pack: (b) => b, unpack: (b) => b, sha256Hex: (b) => sha256(b) });
  const router = rt.createRouter({ registry, store });

  const text = new TextDecoder();
  const link: ForgeFxLink = {
    async call(method, path, body) {
      const r = await router.handle(method, path, body);
      return { status: r.status, text: typeof r.body === 'string' ? r.body : text.decode(r.body) };
    },
    events: (onEvent) => router.subscribe(onEvent),
    close: () => transport.close()
  };
  const device = new ForgeFxDevice(link);
  device.label = transport.label;
  return device;
}
