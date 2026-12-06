// Browser Direct: ForgeFX itself, running in this page, talking to the unit over Web MIDI. No ForgeFX
// server is involved: ForgeFX's browser build (its device registry, gen-3 drivers and request router,
// the same code its server runs) answers the same API calls in the page, and its events arrive by
// subscription instead of SSE. The runtime is loaded on first connect, so the editor doesn't carry it
// until it's needed.
import { sha256 } from 'js-sha256';
import type { Conn, RegistryDeps } from 'forgefx-server/runtime';
import { ForgeFxDevice, type ForgeFxLink } from './device';
import { pairPorts, unitName, WebMidiTransport } from './webmidi';

/** This build carries ForgeFX's browser runtime, and this browser has Web MIDI. */
export const directSupported = __WITH_DIRECT__ && typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

/** A Fractal unit seen over USB: its input port's id, and what the source menu calls it. */
export interface UsbUnit {
  id: string;
  name: string;
}

// One MIDIAccess for the page: asking again would only hand back the same ports.
let access: MIDIAccess | null = null;

/**
 * The page's MIDI access. With `ask`, the browser asks for MIDI with SysEx if it hasn't been allowed yet.
 * Without it, access comes only when this site has been allowed already, so a page load never puts up a
 * permission prompt: null means the user has to ask (or the browser can't say).
 */
export async function midiAccess(ask: boolean): Promise<MIDIAccess | null> {
  if (!directSupported) throw new Error('This browser has no Web MIDI. Use Chrome, Edge or Firefox.');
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

/** The Fractal units on the MIDI ports now. */
export function listUnits(a: MIDIAccess): UsbUnit[] {
  return pairPorts(a)
    .filter((p) => p.fractal)
    .map((p) => ({ id: p.input.id, name: unitName(p.label) }));
}

/** Open ForgeFX in the page over the USB MIDI ports of unit `id` (from listUnits). */
export async function connectDirect(id: string): Promise<ForgeFxDevice> {
  const a = await midiAccess(true);
  const pair = a && pairPorts(a).find((p) => p.input.id === id);
  if (!pair) throw new Error('That unit is no longer connected. Plug it in, switch it on, and rescan.');

  const rt = await import('forgefx-server/runtime');
  const transport = new WebMidiTransport(rt, pair);
  const conn: Conn = { transport: 'midi', id: pair.label, inId: pair.input.name ?? pair.label, outId: pair.output.name ?? '' };
  const deps: RegistryDeps = {
    resolveConn: async () => conn,
    openConn: () => transport,
    listConnections: async () => [
      { transport: 'midi', id: conn.inId!, label: conn.inId!, fractal: true, dir: 'input' },
      { transport: 'midi', id: conn.outId!, label: conn.outId!, fractal: true, dir: 'output' }
    ],
    // one port, chosen above: no overrides, and nothing persisted
    getConnOverride: () => null,
    setConnOverride: () => {},
    getProfileOverride: () => null,
    setProfileOverride: () => {},
    autoDetectPath: () => null,
    midiAvailable: () => true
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
