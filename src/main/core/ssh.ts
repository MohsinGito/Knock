// Shut down / restart over SSH, with Knock's own key and trust-on-first-use host keys.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import ssh2 from 'ssh2';

const { Client, utils } = ssh2; // CommonJS package

/** The only commands Knock ever runs remotely. The setup guide's sudoers rule allows exactly these. */
export const POWER_COMMANDS = { shutdown: 'sudo -n systemctl poweroff', restart: 'sudo -n systemctl reboot' } as const;
export type PowerAction = keyof typeof POWER_COMMANDS;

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

type Options = {
  host: string;
  user: string;
  keyPath: string;
  action: PowerAction;
  knownFingerprint?: string;
  onNewHostKey: (fp: string) => void;
};

/** Runs the power command. Resolves when it ran (a dropped connection while powering off counts as success). */
export function power({ host, user, keyPath, action, knownFingerprint, onNewHostKey }: Options): Promise<void> {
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
        conn.exec(POWER_COMMANDS[action], (err, stream) => {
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
      .connect({
        host,
        port: 22,
        username: user,
        privateKey: readFileSync(keyPath),
        readyTimeout: 8000,
        hostVerifier: (key: Buffer) => {
          const fp = fingerprint(key);
          if (!knownFingerprint) {
            onNewHostKey(fp);
            return true;
          }
          if (fp === knownFingerprint) return true;
          mismatch = `The device's SSH identity changed (now ${fp}). If you reinstalled it, use "Forget SSH identity" in Edit.`;
          return false;
        },
      });
  });
}
