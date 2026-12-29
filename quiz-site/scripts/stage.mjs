// Create an OS-independent runtime without compilers, native canvas binaries or user data.
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  lstatSync,
  readdirSync,
} from 'node:fs';
import { resolve, join, basename, relative, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = process.argv[2] && resolve(process.argv[2]);
if (!output || existsSync(output) || !process.env.npm_execpath)
  throw new Error('请用 pnpm run stage <全新目录> 生成运行文件');
const assets = join(root, 'dist', 'assets');
const worker = readdirSync(assets).find((name) => /^pdf\.worker-[\w-]+\.js$/.test(name));
if (
  !worker ||
  typeof (await import(pathToFileURL(join(assets, worker)))).WorkerMessageHandler?.setup !==
    'function'
)
  throw new Error('PDF 预览线程缺失或不支持兼容模式，请重新构建前端');
const temp = mkdtempSync(join(tmpdir(), 'quiz-stage-'));
const reject =
  /(^|\/)(?:data|\.private|\.env(?:\..*)?|\.qa)(?:\/|$)|\.(?:sqlite(?:-wal|-shm)?|log|pem|key|docx|pdf|pfx|jks)$/i;
try {
  for (const name of ['package.json', 'pnpm-lock.yaml']) cpSync(join(root, name), join(temp, name));
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'install',
      '--prod',
      '--frozen-lockfile',
      '--ignore-scripts',
      '--config.node-linker=hoisted',
    ],
    {
      cwd: temp,
      stdio: 'inherit',
    },
  );
  mkdirSync(output, { recursive: true });
  for (const name of ['server', 'dist', 'package.json']) {
    cpSync(join(root, name), join(output, name), {
      recursive: true,
      filter(file) {
        if (
          lstatSync(file).isSymbolicLink() ||
          reject.test(relative(root, file).replaceAll('\\', '/'))
        )
          throw new Error('非程序文件或链接 ' + file);
        return true;
      },
    });
  }
  const source = join(temp, 'node_modules');
  const files = [];
  // Client dependencies are already in dist. Keep their copyright notices.
  const client = /^(?:lucide-react|react(?:-dom|-router|-router-dom)?|scheduler|@types\/[^/]+)\//;
  function collect(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(source, path).replaceAll('\\', '/');
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (
          !/^(?:test|tests|__tests__|benchmarks?|examples?|docs|fixtures|coverage|bench)$/i.test(
            entry.name,
          )
        )
          collect(path);
      } else if (entry.isFile()) {
        const license = /^(licen[cs]e|notice|copying|copyright)\b/i.test(basename(path));
        if (
          !license &&
          (client.test(name) ||
            reject.test(name) ||
            !/\.(?:[cm]?js|json|wasm|txt|html|css|bcmap)$/.test(name))
        )
          continue;
        if (
          !license &&
          name.startsWith('pdfjs-dist/') &&
          !/^pdfjs-dist\/(?:package\.json|cmaps\/[\w-]+\.bcmap|legacy\/build\/pdf(?:\.worker)?\.mjs)$/.test(
            name,
          )
        )
          continue;
        files.push({ name, path });
      }
    }
  }
  collect(source);
  for (const { name, path } of files) {
    const dest = join(output, 'node_modules', name);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(path, dest);
  }
  console.log('已准备运行文件', output, files.length);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
