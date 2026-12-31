import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { build } from 'vite';
import { notices } from './notices.mjs';

const android = process.argv.includes('--android');
const dir = fileURLToPath(new URL('..', import.meta.url));
process.chdir(dir);
const env = { ...process.env };
const target = 'wasm32-unknown-unknown';
const args = ['build', '--locked', '--release', '-p', 'quiz-client', '--target', target];
if (android) {
  // Build the standard library for the original WebAssembly instruction set.
  // Old Android WebViews lack bulk-memory and multi-value instructions.
  args.unshift('+nightly-2026-12-24');
  args.push('-Zbuild-std=std,panic_abort');
  env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS = '-Ctarget-cpu=mvp';
}
const result = spawnSync('cargo', args, { env, stdio: 'inherit' });
if (result.status !== 0) throw result.error || Error('WebAssembly build failed');
const wasm = resolve(env.CARGO_TARGET_DIR || '../target', target, 'release/quiz_client.wasm');
const dest = resolve(android ? 'dist-android' : 'dist');
await build({
  configFile: resolve(android ? 'vite.android.config.ts' : 'vite.config.ts'),
  build: { outDir: dest, emptyOutDir: true },
});
copyFileSync(wasm, join(dest, 'quiz.wasm'));
mkdirSync(join(dest, 'pdf-cmaps'), { recursive: true });
for (const name of readdirSync('node_modules/pdfjs-dist/cmaps')) {
  if (name.endsWith('.bcmap'))
    copyFileSync('node_modules/pdfjs-dist/cmaps/' + name, join(dest, 'pdf-cmaps', name));
}
for (const [source, name] of [
  ['pdfjs-dist/LICENSE', 'PDF.js'],
  ['pdfjs-dist/cmaps/LICENSE', 'CMaps'],
  ['morphdom/LICENSE', 'morphdom'],
]) {
  copyFileSync('node_modules/' + source, join(dest, 'LICENSE-' + name + '.txt'));
}

notices(dest, android);
