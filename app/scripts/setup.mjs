// Gets and builds the two submodules the app needs to reach a real unit (see README, "Running"):
//   vendor/forgefx-midi   the codec (Promit's fork, with the 6-row cable fix)
//   vendor/ForgeFX        the ForgeFX server, and its browser runtime for Browser Direct
// Offline presets, tests and the build work without them.
//
//   npm run setup                   both, ready for the ForgeFX server and Browser Direct
//   npm run setup -- --browser-only skips the server's native MIDI/serial modules (Browser Direct only; CI)
//
// A submodule that is checked out already is used as it is, so work in progress there is never reset
// to the pinned commit (`git submodule status` shows whether it differs).
// Stop a running ForgeFX server first: its folder's node_modules are reinstalled.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const browserOnly = process.argv.includes('--browser-only');
const midi = join(root, 'vendor', 'forgefx-midi');
const server = join(root, 'vendor', 'ForgeFX', 'server');

function run(cmd, cwd) {
  console.log(`\n> ${cmd}    (in ${relative(root, cwd) || '.'})`);
  const r = spawnSync(cmd, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`\nsetup: "${cmd}" failed (${r.status ?? r.signal})`);
    process.exit(r.status || 1);
  }
}

for (const [path, check] of [
  ['vendor/forgefx-midi', join(midi, 'package.json')],
  ['vendor/ForgeFX', join(server, 'package.json')]
]) {
  if (existsSync(check)) console.log(`setup: using ${path} as it is checked out`);
  else run(`git submodule update --init -- ${path}`, root);
}

// the codec first: the server depends on it as file:../../forgefx-midi
run('npm ci', midi);
run('npm run build', midi);
run(browserOnly ? 'npm ci --ignore-scripts' : 'npm ci', server);
run('npm run build', server);

if (!existsSync(join(server, 'dist', 'runtime', 'index.js'))) {
  console.error('\nsetup: the build finished without dist/runtime/index.js in vendor/ForgeFX/server');
  process.exit(1);
}
console.log(
  `\nsetup: done. ${browserOnly ? 'Browser Direct is ready' : 'Browser Direct and the ForgeFX server (npm run dev --prefix vendor/ForgeFX/server) are ready'}.`
);
