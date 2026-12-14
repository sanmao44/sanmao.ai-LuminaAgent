import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveLocalDataDir } from '@/lib/data-paths';

// Managed Windows renderer shipped for the pinned HyperFrames CLI version.
const CHROME_VERSION = '158.0.8127.88';

export function browserExecutable() {
  const configured = process.env.HYPERFRAMES_BROWSER_PATH;
  if (configured) return path.isAbsolute(configured) && existsSync(configured) ? configured : undefined;
  const managedMatch = managedChromeCandidates().find(existsSync);
  if (managedMatch) return managedMatch;
  const candidates = process.platform === 'win32'
    ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap((base) => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((name) => path.join(base!, name)))
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find(existsSync);
}

function managedChromeCandidates() {
  const executable = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
  const roots = [
    path.join(resolveLocalDataDir(), 'tools', 'hyperframes-cache', 'chrome', 'chrome-headless-shell'),
    path.join(os.homedir(), '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell'),
  ];
  const result: string[] = [];
  for (const root of roots) {
    if (process.platform === 'win32') {
      const platform = process.arch === 'ia32' ? 'win32' : 'win64';
      result.push(path.join(root, `${platform}-${CHROME_VERSION}`, `chrome-headless-shell-${platform}`, executable));
    }
    // HyperFrames owns the cache layout. Search its version/platform folders so
    // this resolver stays compatible when the managed browser build changes.
    try {
      for (const versionFolder of readdirSync(root, { withFileTypes: true })) {
        if (!versionFolder.isDirectory()) continue;
        const versionPath = path.join(root, versionFolder.name);
        for (const platformFolder of readdirSync(versionPath, { withFileTypes: true })) {
          if (platformFolder.isDirectory()) result.push(path.join(versionPath, platformFolder.name, executable));
        }
      }
    } catch {
      // The cache does not exist until the renderer has prepared its browser.
    }
  }
  return [...new Set(result)];
}
