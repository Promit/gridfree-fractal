// Browser Direct: ForgeFX itself, running in this page, talking to the unit over Web MIDI. No ForgeFX
// server is involved: ForgeFX's browser build (its device registry, gen-3 drivers and request router,
// the same code its server runs) answers the same API calls in the page, and its events arrive by
// subscription instead of SSE. The runtime is loaded on first connect, so the editor doesn't carry it
// until it's needed.
import { sha256 } from 'js-sha256';
import type { Conn, RegistryDeps } from 'forgefx-server/runtime';
import { ForgeFxDevice, type ForgeFxLink } from './device';
import { pairPorts, WebMidiTransport } from './webmidi';

/** This build carries ForgeFX's browser runtime, and this browser has Web MIDI. */
export const directSupported = __WITH_DIRECT__ && typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

/** Find the unit's USB MIDI ports and open ForgeFX in the page over them. */
export async function connectDirect(): Promise<ForgeFxDevice> {
  if (!directSupported) throw new Error('This browser has no Web MIDI. Use Chrome, Edge or Firefox.');
  let access: MIDIAccess;
  try {
    access = await navigator.requestMIDIAccess({ sysex: true });
  } catch {
    throw new Error('MIDI access was refused. The editor needs MIDI with SysEx to reach the unit: allow it for this site and try again.');
  }
  const pairs = pairPorts(access);
  const pair = pairs.find((p) => p.fractal);
  if (!pair) {
    throw new Error(
      pairs.length
        ? `No Fractal unit among the MIDI ports (${pairs.map((p) => p.label).join(', ')}). Connect it over USB and switch it on.`
        : 'No MIDI ports found. Connect the unit over USB, switch it on, and try again.'
    );
  }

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
