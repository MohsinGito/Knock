// Remote desktop through FreeRDP. The password goes in on stdin, so it never shows in the process list.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, join } from 'node:path';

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

// ---------- the remote desktop as its own app (macOS) ----------
/**
 * FreeRDP is a bare program, so macOS shows it in the Dock as a generic "exec". Wrapping a copy of it in a small
 * per-device .app makes the Dock and menu bar show the device's name with Knock's icon, and lets Knock bring that
 * window forward with `open -a` (no extra permissions). Homebrew links FreeRDP's libraries by absolute path, so the copy
 * runs from anywhere; it's refreshed whenever FreeRDP itself changes (an upgrade moves it to a new folder).
 */
export type AppHome = { dir: string; icon: string; bundleId: string };

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function infoPlist(o: { name: string; bundleId: string; executable: string; icon: boolean }): string {
  const entries: [string, string][] = [
    ['CFBundleExecutable', o.executable],
    ['CFBundleIdentifier', o.bundleId],
    ['CFBundleName', o.name],
    ['CFBundleDisplayName', o.name],
    ['CFBundlePackageType', 'APPL'],
    ['CFBundleInfoDictionaryVersion', '6.0'],
    ...(o.icon ? ([['CFBundleIconFile', 'icon']] as [string, string][]) : []),
  ];
  const body = entries.map(([k, v]) => `  <key>${k}</key><string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`;
}

/** A device name that works as a file name and a bundle identifier part. */
const fileName = (name: string) =>
  name
    .replace(/[/:\\\0]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 60) || 'Remote Desktop';
const idPart = (id: string) => id.replace(/[^A-Za-z0-9-]/g, '-') || 'device';

/**
 * Makes (or reuses) the device's remote desktop app and returns the program inside it, or null when it can't, in which
 * case Knock runs FreeRDP as it is.
 */
export function deviceApp(home: AppHome, o: { id: string; name: string; binary: string }): { app: string; binary: string } | null {
  try {
    const source = realpathSync(o.binary);
    const st = statSync(source);
    const folder = join(home.dir, idPart(o.id));
    const app = join(folder, `${fileName(o.name)}.app`);
    const binary = join(app, 'Contents', 'MacOS', basename(source));
    const hasIcon = existsSync(home.icon);
    const stamp = JSON.stringify({ source, size: st.size, mtime: st.mtimeMs, name: o.name, bundleId: home.bundleId, icon: hasIcon });
    const stampPath = join(folder, 'stamp.json');
    if (existsSync(binary) && existsSync(stampPath) && readFileSync(stampPath, 'utf8') === stamp) return { app, binary };

    rmSync(folder, { recursive: true, force: true });
    mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
    mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true });
    copyFileSync(source, binary);
    chmodSync(binary, 0o755);
    if (hasIcon) copyFileSync(home.icon, join(app, 'Contents', 'Resources', 'icon.icns'));
    const bundleId = `${home.bundleId}.remote.${idPart(o.id)}`;
    writeFileSync(join(app, 'Contents', 'Info.plist'), infoPlist({ name: o.name, bundleId, executable: basename(source), icon: hasIcon }));
    writeFileSync(stampPath, stamp);
    return { app, binary };
  } catch (e) {
    console.warn('Running FreeRDP without its app wrapper:', e instanceof Error ? e.message : e);
    return null;
  }
}

/** Deletes a removed device's remote desktop app. */
export function removeDeviceApp(home: AppHome, id: string) {
  rmSync(join(home.dir, idPart(id)), { recursive: true, force: true });
}

// ---------- sessions ----------
/** An open remote desktop window: since when, and whether it opened full screen. */
export type SessionInfo = { since: number; fullscreen: boolean };

type Session = SessionInfo & { child: ChildProcess; app: string | null };
const sessions = new Map<string, Session>();

/** `closed`: Knock ended it (Disconnect, or a new window replaced it), so a non-zero exit isn't an error. */
export type Exit = { code: number | null; log: string; closed: boolean };
export type Launch = { pid: number; exited: Promise<Exit> };

export const hasSession = (id: string) => sessions.has(id);

export function sessionInfo(id: string): SessionInfo | null {
  const s = sessions.get(id);
  return s ? { since: s.since, fullscreen: s.fullscreen } : null;
}

/** Closes the device's remote desktop window. Returns false if none was open. */
export function closeSession(id: string): boolean {
  const s = sessions.get(id);
  if (!s) return false;
  closing.add(s.child);
  s.child.kill();
  return true;
}

const closing = new WeakSet<ChildProcess>();

/** Starts FreeRDP for a device, replacing that device's previous window. */
export function launchFreerdp(o: { id: string; binary: string; args: string[]; logPath: string; app?: string | null; fullscreen?: boolean }): Launch {
  closeSession(o.id);
  // FreeRDP writes its log straight to the file (not through Knock), so the session outlives Knock quitting.
  const log = openSync(o.logPath, 'w');
  const child = spawn(o.binary, ['/args-from:stdin'], { stdio: ['pipe', log, log], windowsHide: false });
  closeSync(log);
  child.stdin?.end(`${o.args.join('\n')}\n`);
  sessions.set(o.id, { child, app: o.app ?? null, since: Date.now(), fullscreen: !!o.fullscreen });
  const exited = new Promise<Exit>((ok) => {
    const done = (code: number | null, log: string) => {
      if (sessions.get(o.id)?.child === child) sessions.delete(o.id);
      ok({ code, log, closed: closing.has(child) });
    };
    child.on('error', (e) => done(-1, e.message));
    child.on('exit', (code) => setTimeout(() => done(code, existsSync(o.logPath) ? readFileSync(o.logPath, 'utf8') : ''), 200));
  });
  return { pid: child.pid ?? -1, exited };
}

/** How to bring a window forward on each system; null when there's no way. */
export function focusCommand(s: { pid: number; app: string | null }, platform = process.platform): [string, string[]] | null {
  if (platform === 'darwin') return s.app ? ['open', ['-a', s.app]] : null;
  if (platform === 'win32')
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject WScript.Shell).AppActivate(${s.pid}) | Out-Null`]];
  return ['xdotool', ['search', '--onlyvisible', '--pid', String(s.pid), 'windowactivate']];
}

/** Brings the device's remote desktop window to the front. Resolves false when that isn't possible here. */
export function focusSession(id: string): Promise<boolean> {
  const s = sessions.get(id);
  const cmd = s?.child.pid ? focusCommand({ pid: s.child.pid, app: s.app }) : null;
  if (!cmd) return Promise.resolve(false);
  return new Promise((ok) => {
    const p = spawn(cmd[0], cmd[1], { stdio: 'ignore', windowsHide: true });
    p.on('error', () => ok(false));
    p.on('exit', (code) => ok(code === 0));
  });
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
