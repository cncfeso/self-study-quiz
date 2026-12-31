import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import common from './vite.config.ts';

function androidCompat(): Plugin {
  return {
    name: 'android-webview-compatibility',
    enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (file.endsWith('/src/api.ts')) {
        return "import { fetchForWebView as fetch } from '../../android/request.js';\n" + source;
      }
      if (/\/src\/(?:bridge\.js|pdf\.worker\.ts)$/.test(file)) {
        const ui = file.endsWith('/bridge.js') ? "\nimport '../../android/webview.js';" : '';
        return "import '../../android/compat.js';\n" + source + ui;
      }
    },
  };
}
export default defineConfig({
  ...common,
  plugins: [
    ...(common.plugins || []),
    androidCompat(),
    {
      name: 'android-browser-notices',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'LICENSE-core-js.txt',
          source: readFileSync(new URL('../android/node_modules/core-js/LICENSE', import.meta.url)),
        });
      },
    },
  ],
  worker: {
    ...common.worker,
    plugins: () => [...(common.worker?.plugins?.() || []), androidCompat()],
  },
  build: {
    ...common.build,
    target: 'chrome69',
    cssTarget: 'chrome69',
  },
});
