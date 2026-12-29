import { fileURLToPath } from 'node:url';

// Both the import worker and the local preview use the maps bundled with PDF.js.
// A CJK PDF may reference a predefined character map without embedding it.
export const pdfCMaps = fileURLToPath(
  new URL('cmaps', import.meta.resolve('pdfjs-dist/package.json')),
);
