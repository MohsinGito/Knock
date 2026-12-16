// Sending files and folders to a device over SFTP, on the same SSH key and pinned host key as power.
// Like rsync: files already there unchanged are skipped, and an interrupted file resumes where it stopped.
// Each file is written to a hidden ".name.<tag>.knockpart" next to its place, then renamed, so a half-sent file never
// looks finished. Electron-free; the device side is the small `Remote` interface, so tests can use a local folder.
import { createHash } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import { basename, join, posix, sep } from 'node:path';
import { bytes } from '@shared/format';
import type { SFTPWrapper, Client as SshClient, Stats } from 'ssh2';
import { sshConnect, type Target } from './ssh';
import { UserError } from './validate';

/** Finder's folder metadata: meaningless anywhere else, so it isn't sent. */
const SKIP = new Set(['.DS_Store']);
/** Bytes per write, and writes in flight per file: enough to keep a fast network busy without hogging memory. */
const CHUNK = 64 * 1024;
const WINDOW = 32;
/** Files sent at once, so folders of many small files aren't one round trip at a time. */
const PARALLEL = 4;

// ---------- what to send ----------
export type Item = { local: string; rel: string; size: number /** whole seconds, as SFTP keeps it */; mtime: number; mode: number };
export type Plan = { dirs: string[]; files: Item[]; bytes: number };

/** Walks what was dropped: files and folders (symbolic links are left out). Paths in `rel` always use "/". */
export async function planOf(paths: string[]): Promise<Plan> {
  const plan: Plan = { dirs: [], files: [], bytes: 0 };
  const names = new Set<string>();
  const add = async (local: string, rel: string) => {
    const st = await lstat(local);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      plan.dirs.push(rel);
      const entries = (await readdir(local)).filter((n) => !SKIP.has(n)).sort();
      for (const name of entries) await add(join(local, name), `${rel}/${name}`);
    } else if (st.isFile()) {
      plan.files.push({ local, rel, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), mode: st.mode & 0o777 });
      plan.bytes += st.size;
    }
  };
  for (const p of paths) {
    const name = basename(p);
    if (!name || SKIP.has(name)) continue;
    if (names.has(name)) throw new UserError(`Two of the items are named "${name}". Send them separately.`);
    names.add(name);
    await add(p.endsWith(sep) ? p.slice(0, -1) : p, name);
  }
  return plan;
}

// ---------- where it goes ----------
/** Turns "~/Desktop", "Desktop" or "/srv/drop" into an absolute path on the device, given its home folder. */
export function resolveDest(dest: string, home: string): string {
  const d = dest.trim().replace(/\\/g, '/');
  const abs = d === '~' ? home : d.startsWith('~/') ? posix.join(home, d.slice(2)) : d.startsWith('/') ? d : posix.join(home, d);
  return abs.length > 1 ? abs.replace(/\/+$/, '') : abs;
}

/** Checks a destination typed by hand: a folder path, on the device. */
export function normalizeDest(dest: unknown): string {
  const d = typeof dest === 'string' ? dest.trim() : '';
  if (!d) throw new UserError('Choose a folder on the device to send to.');
  if (d.length > 1024 || /[\0\n\r]/.test(d)) throw new UserError("That folder path isn't valid.");
  return d;
}

/** The hidden file a file is written to before it's renamed into place. Its tag changes if the file does, so a stale
 * partial copy is never resumed into a different file. */
export function partName(remotePath: string, item: Pick<Item, 'size' | 'mtime'>): string {
  const tag = createHash('sha1').update(`${item.size}:${item.mtime}`).digest('hex').slice(0, 10);
  return posix.join(posix.dirname(remotePath), `.${posix.basename(remotePath).slice(0, 200)}.${tag}.knockpart`);
}

export type RemoteStat = { size: number; mtime: number; dir: boolean };

/** Already there and the same: same size and same modification time. */
export const unchanged = (item: Item, r: RemoteStat | null) => !!r && !r.dir && r.size === item.size && r.mtime === item.mtime;

// ---------- the device side ----------
export type Remote = {
  /** The device user's home folder. */
  home(): Promise<string>;
  stat(path: string): Promise<RemoteStat | null>;
  /** Makes a folder; fine if it's already there. */
  mkdir(path: string): Promise<void>;
  open(path: string, resume: boolean): Promise<Buffer>;
  write(handle: Buffer, data: Buffer, length: number, position: number): Promise<void>;
  close(handle: Buffer): Promise<void>;
  /** Gives a finished file its permissions and modification time (best effort). */
  stamp(path: string, item: Item): Promise<void>;
  /** Renames over whatever is at `to`. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Free bytes at `path`, or null when the device can't say. */
  free(path: string): Promise<number | null>;
  end(): void;
};

const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;

const call = <T>(fn: (cb: (err: Error | null | undefined, value?: T) => void) => void) =>
  new Promise<T>((ok, bad) => fn((err, value) => (err ? bad(err) : ok(value as T))));

function sftpOf(conn: SshClient) {
  return call<SFTPWrapper>((cb) => conn.sftp(cb));
}

/** A device reached over SFTP. */
export async function connectRemote(target: Target): Promise<Remote> {
  const conn = await sshConnect(target);
  let sftp: SFTPWrapper;
  try {
    sftp = await sftpOf(conn);
  } catch (e) {
    conn.end();
    throw new Error(`The device's SSH doesn't offer file transfer (SFTP). ${e instanceof Error ? e.message : ''}`.trim());
  }
  const toStat = (s: Stats): RemoteStat => ({ size: s.size, mtime: s.mtime, dir: s.isDirectory() });
  return {
    home: () => call<string>((cb) => sftp.realpath('.', cb)),
    stat: (path) =>
      call<Stats>((cb) => sftp.stat(path, cb)).then(toStat, (e: { code?: number }) => {
        if (e.code === NO_SUCH_FILE) return null;
        throw e;
      }),
    mkdir: async (path) => {
      try {
        await call((cb) => sftp.mkdir(path, cb));
      } catch (e) {
        const st = await call<Stats>((cb) => sftp.stat(path, cb)).catch(() => null);
        if (!st?.isDirectory()) throw e;
      }
    },
    open: (path, resume) => call<Buffer>((cb) => sftp.open(path, resume ? 'r+' : 'w', cb)),
    write: (handle, data, length, position) => call((cb) => sftp.write(handle, data, 0, length, position, cb)),
    close: (handle) => call((cb) => sftp.close(handle, cb)),
    stamp: async (path, item) => {
      try {
        await call((cb) => sftp.setstat(path, { mode: item.mode, atime: item.mtime, mtime: item.mtime }, cb));
      } catch {
        // Some servers (Windows) refuse permissions; the time is what matters, so skipping works next time.
        await call((cb) => sftp.utimes(path, item.mtime, item.mtime, cb)).catch(() => {});
      }
    },
    rename: async (from, to) => {
      try {
        await call((cb) => sftp.ext_openssh_rename(from, to, cb));
        return;
      } catch (e) {
        if (!/does not support/i.test(e instanceof Error ? e.message : '')) throw e;
      }
      // Plain SFTP rename fails when the target exists.
      await call((cb) => sftp.unlink(to, cb)).catch(() => {});
      await call((cb) => sftp.rename(from, to, cb));
    },
    remove: (path) => call((cb) => sftp.unlink(path, cb)),
    free: async (path) => {
      try {
        const s = await call<{ bavail: number; frsize: number }>((cb) => sftp.ext_openssh_statvfs(path, cb as never));
        return s.bavail * s.frsize;
      } catch {
        return null;
      }
    },
    end: () => conn.end(),
  };
}

// ---------- sending ----------
export type Progress = {
  /** Where it all goes, once known. */
  target: string;
  phase: 'comparing' | 'sending';
  filesDone: number;
  skipped: number;
  /** Bytes already on the device: skipped files, resumed parts and what's been sent. */
  bytesDone: number;
  /** Bytes that actually crossed the network (for the speed). */
  sent: number;
  current: string | null;
};

export type SendOptions = {
  remote: Remote;
  plan: Plan;
  dest: string;
  signal: AbortSignal;
  onProgress(p: Progress): void;
};

export class Stopped extends Error {}

/** Turns SFTP failures into a sentence. */
export function sftpError(e: unknown, path: string): Error {
  if (e instanceof Stopped || e instanceof UserError) return e;
  const err = e as { code?: number; message?: string };
  if (err.code === PERMISSION_DENIED) return new UserError(`Permission denied writing ${path} on the device.`);
  if (err.code === NO_SUCH_FILE) return new UserError(`${path} isn't there on the device.`);
  if (/no space|quota/i.test(err.message ?? '')) return new UserError('The device ran out of space.');
  return new Error(err.message || 'The transfer failed.');
}

/** Sends `plan` into `dest` on the device. Resolves when everything is there; rejects with `Stopped` when aborted. */
export async function send({ remote, plan, dest, signal, onProgress }: SendOptions): Promise<Progress> {
  const target = resolveDest(dest, await remote.home());
  const p: Progress = { target, phase: 'comparing', filesDone: 0, skipped: 0, bytesDone: 0, sent: 0, current: null };
  const stop = () => {
    if (signal.aborted) throw new Stopped();
  };
  const at = (rel: string) => posix.join(target, rel);
  onProgress({ ...p });

  // Make the folders first (parents come before children in the plan), then see what's already there.
  await mkdirs(remote, target);
  for (const dir of plan.dirs) {
    stop();
    await remote.mkdir(at(dir)).catch((e) => {
      throw sftpError(e, at(dir));
    });
  }
  const todo: { item: Item; from: number }[] = [];
  await pool(plan.files, PARALLEL, async (item) => {
    stop();
    const path = at(item.rel);
    const there = await remote.stat(path);
    if (there?.dir) throw new UserError(`${path} is a folder on the device, so the file can't go there.`);
    if (unchanged(item, there)) {
      p.skipped++;
      p.filesDone++;
      p.bytesDone += item.size;
      return;
    }
    const part = await remote.stat(partName(path, item));
    const from = part && !part.dir && part.size <= item.size ? part.size : 0;
    p.bytesDone += from;
    todo.push({ item, from });
  });
  const needed = todo.reduce((n, t) => n + t.item.size - t.from, 0);
  const free = await remote.free(target);
  if (free !== null && free < needed) throw new UserError(`Not enough space on the device: this needs ${bytes(needed)}, and ${bytes(free)} is free.`);

  p.phase = 'sending';
  onProgress({ ...p });
  // Biggest last, so the many small files finish early and the count moves.
  todo.sort((a, b) => a.item.size - b.item.size || a.item.rel.localeCompare(b.item.rel));
  await pool(todo, PARALLEL, async ({ item, from }) => {
    stop();
    const path = at(item.rel);
    const part = partName(path, item);
    p.current = item.rel;
    try {
      await upload(remote, item, part, from, signal, (n) => {
        p.bytesDone += n;
        p.sent += n;
        onProgress({ ...p });
      });
      await remote.stamp(part, item);
      await remote.rename(part, path);
    } catch (e) {
      throw sftpError(e, path);
    }
    p.filesDone++;
    onProgress({ ...p });
  });
  p.current = null;
  onProgress({ ...p });
  return p;
}

/** Like `mkdir -p`. */
async function mkdirs(remote: Remote, path: string) {
  const there = await remote.stat(path);
  if (there?.dir) return;
  if (there) throw new UserError(`${path} is a file on the device, not a folder.`);
  const parent = posix.dirname(path);
  if (parent !== path) await mkdirs(remote, parent);
  await remote.mkdir(path).catch((e) => {
    throw sftpError(e, path);
  });
}

/** Streams one file from `from`, keeping WINDOW writes in flight. */
async function upload(remote: Remote, item: Item, path: string, from: number, signal: AbortSignal, onBytes: (n: number) => void) {
  const file = await open(item.local, 'r');
  let handle: Buffer | null = null;
  try {
    handle = await remote.open(path, from > 0);
    const h = handle;
    const inflight = new Set<Promise<void>>();
    let failed: unknown = null;
    let pos = from;
    while (pos < item.size) {
      if (failed) break;
      if (signal.aborted) break;
      const len = Math.min(CHUNK, item.size - pos);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await file.read(buf, 0, len, pos);
      if (!bytesRead) throw new UserError(`${item.rel} got shorter while it was being sent.`);
      const position = pos;
      pos += bytesRead;
      const w: Promise<void> = remote
        .write(h, buf, bytesRead, position)
        .then(
          () => onBytes(bytesRead),
          (e) => {
            failed ??= e;
          },
        )
        .finally(() => inflight.delete(w));
      inflight.add(w);
      if (inflight.size >= WINDOW) await Promise.race(inflight);
    }
    await Promise.all(inflight);
    if (failed) throw failed;
    if (signal.aborted) throw new Stopped();
  } finally {
    if (handle) await remote.close(handle).catch(() => {});
    await file.close();
  }
}

/** Runs `fn` over `items`, `size` at a time; the first failure stops the rest from starting. */
async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(size, items.length) }, worker));
  const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
  // A real failure says more than the "stopped" its siblings saw.
  if (errors.length) throw errors.find((e) => !(e instanceof Stopped)) ?? errors[0];
}
