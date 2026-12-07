import fs from 'node:fs';
import path from 'node:path';
import { readJson, run, writeJson } from './common.mjs';

const key = 'CODEX_APP_SERVER_WS_URL';
const receipt = 'dock-route.json';

export function guiLaunchctl(...args) {
  return run('/bin/launchctl', ['asuser', String(process.getuid()), '/bin/launchctl', ...args]);
}

// launchd has one routing value per graphical login, even across --state-dir overrides.
// The caller holds the lock in the common receipt directory.
export function updateDockRoute(receiptDir, stateDir, url, gui = guiLaunchctl) {
  if (gui('managername') !== 'Aqua') throw new Error('Cannot reach the macOS graphical login');
  const saved = readJson(receiptDir, receipt);
  const current = gui('getenv', key);
  if (url !== null) {
    if (gui('getenv', 'CODEX_APP_SERVER_FORCE_CLI') === '1') throw new Error('The graphical login forces CLI transport');
    if (current && current !== url) throw new Error('The graphical login already has a different Desktop route');
    if (current === url) {
      return { enabled: true, changed: false, managedByThisSetup: saved?.url === url && saved?.stateDir === stateDir };
    }
    // Save intent first so disable can recover even if the process exits during setenv.
    writeJson(receiptDir, receipt, { stateDir, url });
    gui('setenv', key, url);
    if (gui('getenv', key) !== url) throw new Error('Could not verify the Desktop route in the graphical login');
    return { enabled: true, changed: true, managedByThisSetup: true };
  }
  if (!saved) return { changed: false, managedByThisSetup: false };
  if (saved.stateDir !== stateDir) throw new Error('Use the state directory that enabled the Dock route');
  if (current && current !== saved.url) throw new Error('Another Desktop route has replaced the saved value; preserved it');
  if (current) {
    gui('unsetenv', key);
    if (gui('getenv', key)) throw new Error('Could not verify removal of the Desktop route');
  }
  fs.unlinkSync(path.join(receiptDir, receipt));
  return { enabled: false, changed: Boolean(current), managedByThisSetup: false };
}
