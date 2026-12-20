// SSH with Knock's own key and trust-on-first-use host keys: shut down / restart, and the connection file transfer uses.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BootEntries, OsKind } from '@shared/types';
import ssh2, { type ConnectConfig, type Client as SshClient } from 'ssh2';

const { Client, utils } = ssh2; // CommonJS package

/**
 * The only commands Knock ever runs remotely (besides reading boot entries and file transfer). On Linux the setup
 * guide's sudoers rule allows exactly these; on Windows `shutdown` needs no elevation.
 */
export const POWER_COMMANDS = {
  linux: { shutdown: 'sudo -n systemctl poweroff', restart: 'sudo -n systemctl reboot' },
  windows: { shutdown: 'shutdown /s /t 0', restart: 'shutdown /r /t 0' },
} as const;
export type PowerAction = keyof (typeof POWER_COMMANDS)['linux'];

export const powerCommand = (system: OsKind | undefined, action: PowerAction) => POWER_COMMANDS[system ?? 'linux'][action];

/**
 * Restarts a computer into another of its systems, from the one running now. Linux sets UEFI BootNext (once, then the
 * firmware's own order again) and reboots. Windows only restarts: that starts the firmware's first boot choice, so it
 * reaches the target only when that's the first choice (Microsoft documents no BootNext for firmware entries).
 */
export function switchCommand(from: OsKind | undefined, entry: string): string {
  if ((from ?? 'linux') === 'windows') return POWER_COMMANDS.windows.restart;
  return `sudo -n efibootmgr --bootnext ${entry} >/dev/null && ${POWER_COMMANDS.linux.restart}`;
}

/** The output of `efibootmgr`: which entry started, the boot order, and each entry's number and name. */
export function parseEfiboot(text: string): Omit<BootEntries, 'from'> {
  const field = (name: string) => new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(text)?.[1] ?? null;
  const entries: BootEntries['entries'] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^Boot([0-9A-Fa-f]{4})\*?\s+(.+)$/.exec(line);
    // The name ends where the device path begins (a tab, or several spaces in older versions).
    if (m) entries.push({ id: m[1].toUpperCase(), name: m[2].split(/\t| {2,}/)[0].trim() });
  }
  const order = (field('BootOrder') ?? '')
    .split(',')
    .filter(Boolean)
    .map((e) => e.toUpperCase());
  return { current: field('BootCurrent')?.toUpperCase() ?? null, order, entries };
}

export const fingerprint = (key: Buffer) => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

export function publicKeyOf(privatePath: string): string | null {
  const pub = `${privatePath}.pub`;
  if (existsSync(pub)) return readFileSync(pub, 'utf8').trim();
  if (!existsSync(privatePath)) return null;
  const parsed = utils.parseKey(readFileSync(privatePath));
  if (parsed instanceof Error) return null;
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  return `${key.type} ${key.getPublicSSH().toString('base64')} knock`;
}

/** Creates an ed25519 key pair at `path` (+ `.pub`). Never overwrites. */
export function createKey(path: string): string {
  if (existsSync(path)) throw new Error(`A key already exists at ${path}`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const { private: priv, public: pub } = utils.generateKeyPairSync('ed25519', { comment: 'knock' });
  writeFileSync(path, priv, { mode: 0o600 });
  writeFileSync(`${path}.pub`, `${pub.trim()}\n`, { mode: 0o644 });
  return pub.trim();
}

/** Turns SSH and sudo failures into a sentence that says what to do. */
export function explain(err: string): string {
  if (/password is required|terminal is required|no tty present/i.test(err)) return 'sudo asked for a password. Add the sudoers rule from the setup steps.';
  if (/ECONNREFUSED/i.test(err)) return "SSH isn't running on the device (connection refused).";
  if (/All configured authentication methods failed|authentication/i.test(err))
    return "The device didn't accept Knock's key. Add the public key from the setup steps.";
  if (/ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|Timed out/i.test(err)) return 'The device is unreachable. Is it already off?';
  if (/ENOTFOUND|EAI_AGAIN/i.test(err)) return "That hostname doesn't resolve on this network.";
  if (/not allowed to execute|not in the sudoers/i.test(err)) return 'sudo refused the command. Check the sudoers rule from the setup steps.';
  return err.trim().split('\n').pop() || 'SSH failed.';
}

export class HostKeyMismatch extends Error {}

/** How to reach a device over SSH: Knock's key, and the host key pinned on first use. */
export type Target = {
  host: string;
  user: string;
  keyPath: string;
  knownFingerprint?: string;
  onNewHostKey: (fp: string) => void;
};

type Options = Target & { command: string };

const mismatchText = (fp: string) => `The device's SSH identity changed (now ${fp}). If you reinstalled it, use "Forget SSH identity" in Edit.`;

/** ssh2 connect options for a target. `onMismatch` hears a changed host key (the connection is then refused). */
function connectConfig(t: Target, onMismatch: (message: string) => void): ConnectConfig {
  return {
    host: t.host,
    port: 22,
    username: t.user,
    privateKey: readFileSync(t.keyPath),
    readyTimeout: 8000,
    keepaliveInterval: 10_000,
    hostVerifier: (key: Buffer) => {
      const fp = fingerprint(key);
      if (!t.knownFingerprint) {
        t.onNewHostKey(fp);
        return true;
      }
      if (fp === t.knownFingerprint) return true;
      onMismatch(mismatchText(fp));
      return false;
    },
  };
}

/** Opens an SSH connection (end it when done), or fails with a sentence that says what to do (HostKeyMismatch for a changed identity). */
export function sshConnect(t: Target): Promise<SshClient> {
  if (!existsSync(t.keyPath)) return Promise.reject(new Error(`No SSH key at ${t.keyPath}. Create one in Settings.`));
  return new Promise((ok, bad) => {
    const conn = new Client();
    let mismatch: string | null = null;
    const fail = (e: Error) => bad(mismatch ? new HostKeyMismatch(mismatch) : new Error(explain(e.message)));
    conn
      .once('ready', () => {
        conn.off('error', fail);
        // SFTP is small request/reply round trips: with Nagle on, each one waits out the peer's delayed ACK (~40 ms).
        conn.setNoDelay(true);
        // A later failure surfaces through the caller's requests and 'close'; an unheard 'error' would crash Knock.
        conn.on('error', () => {});
        ok(conn);
      })
      .once('error', fail)
      .connect(connectConfig(t, (m) => (mismatch = m)));
  });
}

/** Runs a command and returns what it printed; fails with what it printed to stderr when it exits non-zero. */
export async function read(t: Target, command: string): Promise<string> {
  const conn = await sshConnect(t);
  try {
    return await new Promise<string>((ok, bad) => {
      conn.exec(command, (err, stream) => {
        if (err) return bad(new Error(explain(err.message)));
        let out = '';
        let errOut = '';
        stream.on('data', (d: Buffer) => (out += d.toString()));
        stream.stderr.on('data', (d: Buffer) => (errOut += d.toString()));
        stream.on('close', (code: number | null) => (code ? bad(new Error(explain(errOut || out || `The command exited with ${code}.`))) : ok(out)));
      });
    });
  } finally {
    conn.end();
  }
}

/**
 * Runs a command that powers the computer off or restarts it. Resolves when it ran (a dropped connection while
 * powering off counts as success).
 */
export function power({ host, user, keyPath, command, knownFingerprint, onNewHostKey }: Options): Promise<void> {
  if (!existsSync(keyPath)) return Promise.reject(new Error(`No SSH key at ${keyPath}. Create one in Settings.`));
  return new Promise((ok, bad) => {
    const conn = new Client();
    let started = false;
    let stderr = '';
    let settled = false;
    let mismatch: string | null = null;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      conn.end();
      err ? bad(err) : ok();
    };
    conn
      .on('ready', () => {
        conn.exec(command, (err, stream) => {
          if (err) return finish(new Error(explain(err.message)));
          started = true;
          stream.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
          stream.on('close', (code: number | null) => {
            if (code === 0 || code === null) finish();
            else finish(new Error(explain(stderr || `The command exited with ${code}.`)));
          });
        });
      })
      .on('error', (e) => {
        if (mismatch) return finish(new HostKeyMismatch(mismatch));
        // The machine often drops the session as it powers off: that's success.
        if (started && /ECONNRESET|socket hang up|Connection lost/i.test(e.message)) return finish();
        finish(new Error(explain(e.message)));
      })
      .on('close', () => {
        if (started && !settled) finish();
      })
      .connect(connectConfig({ host, user, keyPath, knownFingerprint, onNewHostKey }, (m) => (mismatch = m)));
  });
}
