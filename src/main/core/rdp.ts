// Remote desktop through FreeRDP. The password goes in on stdin, so it never shows in the process list.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, openSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const NAMES: Record<string, string[]> = {
  darwin: ['sdl-freerdp3', 'sdl-freerdp', 'xfreerdp3', 'xfreerdp'],
  linux: ['sdl-freerdp3', 'xfreerdp3', 'sdl-freerdp', 'xfreerdp', 'wlfreerdp3', 'wlfreerdp'],
  win32: ['sdl-freerdp3.exe', 'wfreerdp3.exe', 'sdl-freerdp.exe', 'wfreerdp.exe'],
};
// Apps opened from Finder don't inherit the shell's PATH, so look where package managers install.
const EXTRA_DIRS: Record<string, string[]> = {
  darwin: ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin'],
  linux: ['/usr/bin', '/usr/local/bin', '/snap/bin', '/var/lib/flatpak/exports/bin'],
  win32: ['C:\\Program Files\\FreeRDP', 'C:\\Program Files\\FreeRDP\\bin'],
};

const executable = (p: string) => {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export function findFreerdp(configured = '', platform = process.platform, path = process.env.PATH ?? ''): string | null {
  if (configured) return executable(configured) ? configured : null;
  const dirs = [...path.split(delimiter).filter(Boolean), ...(EXTRA_DIRS[platform] ?? [])];
  for (const name of NAMES[platform] ?? NAMES.linux) for (const dir of dirs) if (executable(join(dir, name))) return join(dir, name);
  return null;
}

export type Screen = { width: number; height: number; scale: number };

/**
 * FreeRDP arguments. Full screen uses the display's native pixels and scales the desktop (sharp on Retina/HiDPI);
 * a window takes most of the screen and resizes with it.
 */
export function rdpArgs(o: { host: string; user: string; password: string; title: string; fullscreen: boolean; screen: Screen }): string[] {
  const { width, height, scale } = o.screen;
  const px = (n: number) => Math.round(n * scale);
  const size = o.fullscreen ? `${px(width)}x${px(height)}` : `${px(width * 0.8)}x${px(height * 0.8)}`;
  const args = [`/v:${o.host}`, `/u:${o.user}`, `/p:${o.password}`, '/cert:ignore', `/size:${size}`];
  if (scale >= 1.5) args.push(`/scale-desktop:${Math.min(500, Math.round(scale * 100))}`);
  args.push(o.fullscreen ? '/f' : '/dynamic-resolution', `/title:${o.title}`, '+clipboard', '/sound', '/gfx:AVC444');
  return args;
}

const sessions = new Map<string, ChildProcess>();

/** `closed`: Knock ended it (Disconnect, or a new window replaced it), so a non-zero exit isn't an error. */
export type Exit = { code: number | null; log: string; closed: boolean };
export type Launch = { pid: number; exited: Promise<Exit> };

export const hasSession = (id: string) => sessions.has(id);

/** Closes the device's remote desktop window. Returns false if none was open. */
export function closeSession(id: string): boolean {
  const child = sessions.get(id);
  if (!child) return false;
  closing.add(child);
  child.kill();
  return true;
}

const closing = new WeakSet<ChildProcess>();

/** Starts FreeRDP for a device, replacing that device's previous window. */
export function launchFreerdp(o: { id: string; binary: string; args: string[]; logPath: string }): Launch {
  closeSession(o.id);
  // FreeRDP writes its log straight to the file (not through Knock), so the session outlives Knock quitting.
  const log = openSync(o.logPath, 'w');
  const child = spawn(o.binary, ['/args-from:stdin'], { stdio: ['pipe', log, log], windowsHide: false });
  closeSync(log);
  child.stdin?.end(`${o.args.join('\n')}\n`);
  sessions.set(o.id, child);
  const exited = new Promise<Exit>((ok) => {
    const done = (code: number | null, log: string) => {
      if (sessions.get(o.id) === child) sessions.delete(o.id);
      ok({ code, log, closed: closing.has(child) });
    };
    child.on('error', (e) => done(-1, e.message));
    child.on('exit', (code) => setTimeout(() => done(code, existsSync(o.logPath) ? readFileSync(o.logPath, 'utf8') : ''), 200));
  });
  return { pid: child.pid ?? -1, exited };
}

/** Windows without FreeRDP: store the credential for mstsc with cmdkey, then open mstsc. */
export function launchMstsc(o: { host: string; user: string; password: string; fullscreen: boolean }) {
  const r = spawnSync('cmdkey', [`/generic:TERMSRV/${o.host}`, `/user:${o.user}`, `/pass:${o.password}`], { windowsHide: true });
  if (r.status !== 0) throw new Error('Windows could not store the remote desktop credential.');
  spawn('mstsc', [`/v:${o.host}`, o.fullscreen ? '/f' : '/w:1600'], { detached: true, stdio: 'ignore' }).unref();
}

/** The most useful line of a FreeRDP log when it fails. */
export function rdpError(log: string): string {
  if (/LOGON_FAILURE|AUTHENTICATION_FAILED|ERRCONNECT_AUTHENTICATION/i.test(log)) return 'Remote desktop rejected the username or password.';
  if (/CONNECT_TRANSPORT_FAILED|ERRCONNECT_CONNECT_FAILED|DNS_NAME_NOT_FOUND/i.test(log)) return "Couldn't reach remote desktop on the device.";
  if (/SECURITY_NEGO|TLS_CONNECT_FAILED/i.test(log)) return 'Remote desktop security negotiation failed (check the server allows TLS/NLA).';
  const line = log
    .split('\n')
    .reverse()
    .find((l) => /ERROR/.test(l));
  return line ? line.replace(/^.*?\] - /, '').trim() : 'Remote desktop closed unexpectedly.';
}

export const installHint: Record<string, string> = {
  darwin: 'brew install freerdp',
  linux: 'sudo apt install freerdp3-sdl   (or freerdp3-x11 / freerdp2-x11)',
  win32: 'winget install FreeRDP.FreeRDP   (or Knock falls back to Remote Desktop Connection)',
};
