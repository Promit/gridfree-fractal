// The part of ForgeFX's browser build (`forgefx-server/runtime`, "Browser Direct") this app uses. It is
// not an npm dependency: vite.config.ts points the import at the vendored clone's build
// (vendor/ForgeFX/server/dist/runtime), or at a stub when that is missing. Declared here, narrowly, so
// type checking doesn't need the clone; the shapes mirror vendor/ForgeFX/server/src (transport/types.ts,
// drivers/registryCore.ts, runtime/router.ts, runtime/store.ts).
declare module 'forgefx-server/runtime' {
  export interface RequestOpts {
    timeoutMs?: number;
    quietMs?: number;
    match?: (frames: number[][]) => boolean;
    owns?: (frame: number[]) => boolean;
    settles?: (frame: number[]) => boolean;
    rejectOnly?: boolean;
    routine?: boolean;
  }
  export type ConnKind = 'serial' | 'midi';
  export interface Transport {
    readonly label: string;
    readonly kind: ConnKind;
    readonly slow: boolean;
    readonly isOpen: boolean;
    open(): Promise<void>;
    close(): Promise<void>;
    send(bytes: readonly number[]): void;
    sendQueued(bytes: readonly number[], settleMs?: number): Promise<void>;
    request(bytes: readonly number[], opts?: RequestOpts): Promise<number[][]>;
    onFrame(handler: (frame: number[]) => void): () => void;
  }
  export interface Conn {
    transport: ConnKind;
    id: string;
    inId?: string;
    outId?: string;
  }
  export interface ConnInfo {
    transport: ConnKind;
    id: string;
    label: string;
    fractal: boolean;
    model?: string;
    dir?: 'input' | 'output';
  }
  export interface RegistryDeps {
    resolveConn(): Promise<Conn | null>;
    openConn(conn: Conn): Transport;
    listConnections(): Promise<ConnInfo[]>;
    getConnOverride(): Conn | null;
    setConnOverride(c: Conn | null): void;
    getProfileOverride(): string | null;
    setProfileOverride(key: string | null): void;
    autoDetectPath(): string | null;
    midiAvailable(): boolean;
  }
  export interface DeviceRegistry {
    readonly __brand: 'DeviceRegistry';
  }
  export interface StoreBackend {
    readonly __brand: 'StoreBackend';
  }
  export interface StoreCodec {
    pack(bytes: Uint8Array): Uint8Array;
    unpack(packed: Uint8Array): Uint8Array;
    sha256Hex(bytes: Uint8Array): string;
  }
  export interface Store {
    readonly __brand: 'Store';
  }
  export interface RouterResponse {
    status: number;
    contentType: string;
    body: string | Uint8Array;
  }
  export interface DeviceEvent {
    type: string;
  }

  /** Request/completion engine shared by ForgeFX's Node transports (transport/requestQueue.ts). */
  export class RequestQueue {
    constructor(
      link: { send(bytes: readonly number[]): void; onFrame(handler: (frame: number[]) => void): () => void },
      opts: { tag: string; beforeRequest?: () => void }
    );
    request(bytes: readonly number[], opts?: RequestOpts): Promise<number[][]>;
    sendQueued(bytes: readonly number[], settleMs?: number): Promise<void>;
  }

  export function createRegistry(deps: RegistryDeps): DeviceRegistry;
  export function createMemStoreBackend(): StoreBackend;
  export function createStore(backend: StoreBackend, codec: StoreCodec): Store;
  export function createRouter(deps: { registry: DeviceRegistry; store: Store; versions?: { forgefx?: string; codec?: string } }): {
    handle(method: string, path: string, body?: string | Uint8Array): Promise<RouterResponse>;
    subscribe(fn: (e: DeviceEvent) => void): () => void;
  };
}
