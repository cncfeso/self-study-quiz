// Keep startup diagnostics inside the application's private storage.
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.QUIZ_DATA_DIR, '.startup-error');
import('./server/index.mjs').catch((error) => {
  fs.writeFileSync(file, String(error?.stack || error).slice(0, 3000), { mode: 0o600 });
});
