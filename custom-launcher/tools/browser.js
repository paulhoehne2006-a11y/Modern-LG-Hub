// Shared by the PC tools (localshot.js, scenes/render.js): find an installed Chromium-like browser, no downloads.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// $LOCALSHOT_BROWSER, Edge on Windows, otherwise the first Chromium-like browser found.
function findBrowser() {
  if (process.env.LOCALSHOT_BROWSER) return process.env.LOCALSHOT_BROWSER;
  if (process.platform === 'win32') return 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const names = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome', 'microsoft-edge', 'msedge'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const n of names) { const f = path.join(dir, n); try { fs.accessSync(f, fs.constants.X_OK); return f; } catch (e) { /* next */ } }
  }
  const fixed = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/opt/google/chrome/chrome', '/snap/bin/chromium'];
  for (const f of fixed) if (fs.existsSync(f)) return f;
  // Playwright's browsers (e.g. /opt/pw-browsers/chromium-1234/chrome-linux64/chrome or ~/.cache/ms-playwright/...)
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers', path.join(os.homedir(), '.cache', 'ms-playwright')].filter(Boolean);
  for (const root of roots) {
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d)).sort().reverse(); } catch (e) { continue; }
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const f = path.join(root, d, sub); if (fs.existsSync(f)) return f; }
    }
  }
  return null;
}

// Chromium refuses to start as root without --no-sandbox (containers, CI)
const rootFlags = () => (typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : [])
  .concat(process.platform === 'linux' ? ['--disable-dev-shm-usage'] : []);

module.exports = { findBrowser, rootFlags };
