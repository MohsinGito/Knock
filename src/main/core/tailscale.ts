// Tailscale, when this computer has it. Knock doesn't bundle Tailscale: it reads the official app's CLI
// (`tailscale status --json`) and, when asked, opens the app and connects it. Electron-free, so it's testable.
import { execFile, spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { isIP } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import type { Tailscale, TailscalePeer } from '@shared/types';
import { UserError } from './validate';

export const NO_TAILSCALE: Tailscale = { installed: false, running: false, backend: null, self: null, peers: [] };

// Where the official installers put the CLI. On macOS the app's own binary is the CLI (the App Store and standalone
// apps both live in /Applications); /usr/local/bin/tailscale is the shortcut the app can install.
const KNOWN: Record<string, string[]> = {
  darwin: ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'],
  linux: ['/usr/bin/tailscale', '/usr/sbin/tailscale', '/usr/local/bin/tailscale'],
  win32: ['C:\\Program Files\\Tailscale\\tailscale.exe'],
};

const executable = (p: string) => {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The Tailscale CLI, or null when Tailscale isn't installed. */
export function findTailscale(platform = process.platform, path = process.env.PATH ?? '', known = KNOWN[platform] ?? KNOWN.linux): string | null {
  const name = platform === 'win32' ? 'tailscale.exe' : 'tailscale';
  const candidates = [
    ...known,
    ...path
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, name)),
  ];
  return candidates.find(executable) ?? null;
}

type RawNode = { HostName?: string; DNSName?: string; OS?: string; TailscaleIPs?: string[] | null; Online?: boolean; LastSeen?: string };
type RawStatus = { BackendState?: string; Self?: RawNode | null; Peer?: Record<string, RawNode> | null };

function node(n: RawNode): TailscalePeer {
  const dnsName = (n.DNSName ?? '').replace(/\.$/, '');
  const seen = Date.parse(n.LastSeen ?? '');
  return {
    name: dnsName.split('.')[0] || n.HostName || '',
    dnsName,
    ip: (n.TailscaleIPs ?? []).find((ip) => isIP(ip) === 4) ?? '',
    os: n.OS ?? '',
    online: !!n.Online,
    // Tailscale reports the zero time (year 1) for "never" and for computers that are online.
    lastSeen: Number.isFinite(seen) && seen > 0 ? seen : null,
  };
}

/** The output of `tailscale status --json`, reduced to what Knock shows. */
export function parseStatus(json: string): Tailscale {
  const raw = JSON.parse(json) as RawStatus;
  const backend = raw.BackendState || null;
  const peers = Object.values(raw.Peer ?? {})
    .map(node)
    .filter((p) => p.ip)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { installed: true, running: backend === 'Running', backend, self: raw.Self ? node(raw.Self) : null, peers };
}

/**
 * On macOS the Tailscale app's own binary is the CLI, but only when it looks run from a terminal: started by an app
 * (no TERM), it tries to open a second Tailscale window instead and prints nothing useful. TAILSCALE_BE_CLI=1 makes it
 * the CLI either way; the other platforms' CLIs ignore it.
 */
const CLI_ENV = { ...process.env, TAILSCALE_BE_CLI: '1' };

function run(file: string, args: string[], timeout: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((ok) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 << 20, env: CLI_ENV }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      ok({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Reads Tailscale's state. Installed but not answering (the app quit, the service stopped) reads as not running. */
export async function readTailscale(bin: string | null): Promise<Tailscale> {
  if (!bin) return NO_TAILSCALE;
  // `status --json` still prints the state (exit 1) when Tailscale is stopped, so read stdout either way.
  const { stdout } = await run(bin, ['status', '--json'], 5000);
  try {
    return parseStatus(stdout);
  } catch {
    return { ...NO_TAILSCALE, installed: true };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reads until `done` holds or `ms` pass; returns the last reading. */
async function until(bin: string, ms: number, done: (t: Tailscale) => boolean): Promise<Tailscale> {
  const end = Date.now() + ms;
  for (;;) {
    const t = await readTailscale(bin);
    if (done(t) || Date.now() >= end) return t;
    await sleep(500);
  }
}

const SIGN_IN = new Set(['NeedsLogin', 'NeedsMachineAuth']);

/**
 * Opens the Tailscale app (macOS, Windows) and connects it with `tailscale up`, the documented way to reconnect. It
 * never signs in for you: when Tailscale needs a login it says so instead of starting one.
 */
export async function startTailscale(bin: string, platform = process.platform): Promise<Tailscale> {
  let t = await readTailscale(bin);
  if (t.running) return t;
  // On macOS and Windows the app runs Tailscale; when it was quit, opening it is what brings Tailscale back.
  if (platform === 'darwin') await run('open', ['-g', '-a', 'Tailscale'], 5000);
  if (platform === 'win32') {
    const gui = join(dirname(bin), 'tailscale-ipn.exe');
    if (executable(gui)) spawn(gui, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  if (platform === 'darwin' || platform === 'win32') t = await until(bin, 8000, (s) => s.running || (s.backend !== null && s.backend !== 'NoState'));
  if (t.running) return t;
  if (t.backend && SIGN_IN.has(t.backend)) throw new UserError('Tailscale needs you to sign in. Open Tailscale and log in, then try again.');
  const up = await run(bin, ['up'], 15_000);
  if (up.code !== 0) {
    const why = `${up.stderr}${up.stdout}`;
    if (/access denied|permission|operator|root/i.test(why))
      throw new UserError('Tailscale is off, and starting it needs an administrator here. Run "sudo tailscale up", then try again.');
    if (/log ?in|authenticate|https:\/\/login/i.test(why)) throw new UserError('Tailscale needs you to sign in. Open Tailscale and log in, then try again.');
  }
  t = await until(bin, 10_000, (s) => s.running);
  if (!t.running) throw new UserError("Tailscale didn't connect. Open Tailscale and turn it on, then try again.");
  return t;
}
