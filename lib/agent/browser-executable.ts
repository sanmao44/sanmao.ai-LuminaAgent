import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Managed Windows renderer shipped for the pinned HyperFrames CLI version.
const CHROME_VERSION = '158.0.8127.88';

export function browserExecutable() {
  const configured = process.env.HYPERFRAMES_BROWSER_PATH;
  if (configured) return path.isAbsolute(configured) && existsSync(configured) ? configured : undefined;
  if (process.platform === 'win32') {
    const platform = process.arch === 'ia32' ? 'win32' : 'win64';
    const managedChrome = path.join(os.homedir(), '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell',
      `${platform}-${CHROME_VERSION}`, `chrome-headless-shell-${platform}`, 'chrome-headless-shell.exe');
    if (existsSync(managedChrome)) return managedChrome;
  }
  const candidates = process.platform === 'win32'
    ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap((base) => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((name) => path.join(base!, name)))
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find(existsSync);
}
