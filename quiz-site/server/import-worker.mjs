import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { extract } from './importer.mjs';
try {
  const result = await extract(readFileSync(workerData.path), workerData.format, workerData.fileId);
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  parentPort.postMessage({ ok: false, error: error.message });
}
