// One-time import from the earlier "PC Remote" app (Python + Swift), so an existing setup keeps working:
// its device list, its RDP passwords (macOS Keychain, service "wol-web-rdp") and its SSH key.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type LegacyDevice = {
  id: string;
  name: string;
  mac: string;
  ip?: string;
  ssh_user?: string;
  rdp_user?: string;
  last_wake?: number | null;
};

export const LEGACY_DATA = join(homedir(), 'Library', 'Application Support', 'PC Remote', 'devices.json');
export const LEGACY_KEY = join(homedir(), '.ssh', 'wol_web_ed25519');
const KEYCHAIN_SERVICE = 'wol-web-rdp';

export function legacyDevices(path = LEGACY_DATA): LegacyDevice[] {
  if (process.platform !== 'darwin' || !existsSync(path)) return [];
  try {
    const list = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(list) ? list.filter((d) => d && typeof d.id === 'string' && typeof d.mac === 'string') : [];
  } catch {
    return [];
  }
}

/** Reads a saved RDP password. The old app stored it with /usr/bin/security, which may read it back without a prompt. */
export function legacyPassword(id: string): string | null {
  if (process.platform !== 'darwin') return null;
  const r = spawnSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', id, '-w'], { encoding: 'utf8', timeout: 30000 });
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null;
}
