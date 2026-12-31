import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join, basename } from 'node:path';
import { createHash } from 'node:crypto';

// Keep license texts in the packaged app. Avoid embedding the local Cargo
// cache paths and deduplicate identical license files across crates.
export function notices(out, android) {
  const native = android
    ? 'aarch64-linux-android'
    : process.platform === 'darwin'
      ? 'aarch64-apple-darwin'
      : process.platform === 'win32'
        ? 'x86_64-pc-windows-msvc'
        : 'x86_64-unknown-linux-gnu';
  const targets = android
    ? [native, 'armv7-linux-androideabi', 'x86_64-linux-android']
    : process.platform === 'darwin'
      ? [native, 'x86_64-apple-darwin']
      : [native];
  const index = new Map(),
    texts = new Map();
  for (const target of [...targets, 'wasm32-unknown-unknown']) {
    const meta = JSON.parse(
      execFileSync(
        'cargo',
        ['metadata', '--format-version', '1', '--locked', '--filter-platform', target],
        { encoding: 'utf8', maxBuffer: 48 * 1024 * 1024 },
      ),
    );
    for (const p of meta.packages) if (p.source) index.set(p.name + ' ' + p.version, p);
  }
  const lines = [
    '自主刷题  ·  Rust dependencies / licenses',
    'https://www.rust-lang.org/policies/licenses',
    '',
  ];
  for (const [key, p] of [...index].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const dir = dirname(p.manifest_path);
    const names = readdirSync(dir, { withFileTypes: true })
      .filter(
        (e) => e.isFile() && /^(license|licence|copying|notice|copyright)(\.|-|_|$)/i.test(e.name),
      )
      .map((e) => e.name)
      .sort();
    if (p.license_file && !names.includes(p.license_file)) names.push(p.license_file);
    const refs = [];
    for (const name of names) {
      const file = resolve(dir, name);
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
      const hash = createHash('sha256').update(text).digest('hex');
      if (!texts.has(hash)) texts.set(hash, { id: texts.size + 1, text });
      refs.push(basename(name) + ' [' + texts.get(hash).id + ']');
    }
    lines.push(
      key +
        '    ' +
        (p.license || 'see attached texts') +
        '    https://crates.io/crates/' +
        p.name +
        '/' +
        p.version,
      '    ' + (p.authors || []).join(', '),
      '    ' + refs.join(', '),
    );
  }
  for (const { id, text } of texts.values())
    lines.push('\n============== [' + id + '] ==============\n', text);
  writeFileSync(join(out, 'LICENSE-Rust.txt'), lines.join('\n'));
}
