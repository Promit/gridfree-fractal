/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** '1' in the hosted demo build: offline presets only, no live device. */
  readonly VITE_OFFLINE?: string;
  /** Comma-separated preset ids to offer, in menu order (all of them if unset). Read by vite.config.ts. */
  readonly VITE_PRESETS?: string;
}

/** The preset ids VITE_PRESETS names, in order, or null for all of them (set in vite.config.ts). */
declare const __PRESETS__: string[] | null;
/** Whether each preset backed by a dump in data/fixtures is in the build: a left-out dump is not bundled at all. */
declare const __WITH_GIFT__: boolean;
declare const __WITH_KILLING__: boolean;
declare const __WITH_SNAPSHOT__: boolean;
declare const __WITH_FM3__: boolean;
/** This build carries ForgeFX's browser runtime (Browser Direct), from the vendored clone (set in vite.config.ts). */
declare const __WITH_DIRECT__: boolean;
