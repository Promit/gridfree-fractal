// forgefx-midi's Node serial connector holds a lazy `import('serialport')` that only a Node process can
// reach. The browser never calls it (Browser Direct injects its Web MIDI transport), but the bundler
// still resolves it, so it resolves here (as in Axis's vite.config.ts).
export class SerialPort {
  constructor() {
    throw new Error('Serial ports are not available in the browser.');
  }
}
export default { SerialPort };
