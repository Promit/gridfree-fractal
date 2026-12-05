// Stands in for ForgeFX's browser runtime when vendor/ForgeFX isn't built (vite.config.ts): the build
// then has no Browser Direct (__WITH_DIRECT__ is false), and nothing reaches these.
const missing = (): never => {
  throw new Error('This build has no ForgeFX browser runtime (vendor/ForgeFX/server is not built).');
};
export const createRegistry = missing;
export const createMemStoreBackend = missing;
export const createStore = missing;
export const createRouter = missing;
export class RequestQueue {
  constructor() {
    missing();
  }
}
