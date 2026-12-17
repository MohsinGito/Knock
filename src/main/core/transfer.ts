// Sending files and folders to a device over SSH, on the same SSH key and pinned host key as power.
// Like rsync: what's already there unchanged is skipped (found with one listing per folder, not a question per file),
// and an interrupted big file resumes where it stopped.
// Two lanes run at once, so the network stays full whatever the mix:
// - small files go as one tar stream that the device unpacks (no round trip per file), when the device has tar;
// - big files go over SFTP, each to a hidden ".name.<tag>.knockpart" renamed when complete, so a half-sent file never
//   looks finished and can resume. Without tar on the device, everything takes this lane.
// Electron-free; the device side is the small `Remote` interface, so tests can use a local folder.
import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile } from 'node:fs/promises';
import { basename, join, posix, sep } from 'node:path';
import { bytes } from '@shared/format';
import type { Attributes, ClientChannel, SFTPWrapper, Client as SshClient, Stats } from 'ssh2';
import { sshConnect, type Target } from './ssh';
import { UserError } from './validate';

/** Finder's folder metadata: meaningless anywhere else, so it isn't sent. */
const SKIP = new Set(['.DS_Store']);
/** Bytes per write, and writes in flight per file: enough to keep a fast network busy without hogging memory. */
const CHUNK = 64 * 1024;
const WINDOW = 32;
/** Files sent at once over SFTP: a few when small files go in the stream, more when SFTP carries them too. */
const PARALLEL = 4;
const PARALLEL_SMALL = 16;
/** Files under this go in the tar stream; bigger ones over SFTP, where they can resume part-way. */
const STREAM_BELOW = 8 * 1024 * 1024;
/** Folder listings and folder creations in flight. */
const LIST_PARALLEL = 32;
/** How far the stream reads ahead of the network: files and bytes. */
const AHEAD_FILES = 64;
const AHEAD_BYTES = 32 * 1024 * 1024;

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
  /** What's in a folder, by name; null when the folder isn't there. */
  list(path: string): Promise<Map<string, RemoteStat> | null>;
  /** Unpacks a tar stream into the folder `dir`; left out when the device can't. */
  extract?: (dir: string) => Promise<Sink>;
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

/** A stream into the device. `end` resolves once everything written is in place. */
export type Sink = { write(chunk: Buffer): Promise<void>; end(): Promise<void>; abort(): void };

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
  const toStat = (s: Stats | Attributes): RemoteStat => ({ size: s.size, mtime: s.mtime, dir: (s.mode & 0o170000) === 0o040000 });
  let home: string;
  let tar: boolean;
  try {
    home = await call<string>((cb) => sftp.realpath('.', cb));
    // Windows' shell quotes differently: it takes the SFTP lane, which needs no shell.
    tar = !/^\/?[A-Za-z]:/.test(home) && (await succeeds(conn, 'tar --version'));
  } catch (e) {
    conn.end();
    throw e;
  }
  return {
    home: async () => home,
    stat: (path) =>
      call<Stats>((cb) => sftp.stat(path, cb)).then(toStat, (e: { code?: number }) => {
        if (e.code === NO_SUCH_FILE) return null;
        throw e;
      }),
    list: (path) =>
      call<{ filename: string; attrs: Attributes }[]>((cb) => sftp.readdir(path, cb)).then(
        (entries) => new Map(entries.map((e) => [e.filename, toStat(e.attrs)])),
        (e: { code?: number }) => {
          if (e.code === NO_SUCH_FILE) return null;
          throw e;
        },
      ),
    extract: tar ? (dir) => call<ClientChannel>((cb) => conn.exec(`tar -x -f - --no-same-owner -C ${shellQuote(dir)}`, cb)).then(sinkOf) : undefined,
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

/** For a POSIX shell (also fish and csh): one argument, whatever it holds. */
export const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Whether a command runs and exits 0 on the device (false after 10 s). */
function succeeds(conn: SshClient, command: string): Promise<boolean> {
  return new Promise((ok) => {
    const timer = setTimeout(() => ok(false), 10_000);
    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        return ok(false);
      }
      stream.on('close', (code: number | null) => {
        clearTimeout(timer);
        ok(code === 0);
      });
      stream.resume();
      stream.stderr.resume();
    });
  });
}

/** A command's stdin as a Sink: `end` waits for it to exit, and fails with the last thing it said if that's not 0. */
export function sinkOf(stream: Pick<ClientChannel, 'write' | 'end' | 'close' | 'on' | 'once' | 'resume'> & { stderr: NodeJS.ReadableStream }): Sink {
  let said = '';
  let closed = false;
  stream.stderr.on('data', (d: Buffer) => {
    said = (said + d.toString()).slice(-4000);
  });
  stream.resume();
  const exited = new Promise<void>((ok, bad) =>
    stream.on('close', (code: number | null | undefined) => {
      closed = true;
      if (code === 0) ok();
      else bad(new Error(said.trim().split('\n').pop() || 'The device stopped unpacking the files.'));
    }),
  );
  exited.catch(() => {});
  const gone = () => exited.then(() => Promise.reject(new Error('The device stopped unpacking the files.')));
  return {
    write: async (chunk) => {
      if (closed) return gone();
      if (!stream.write(chunk)) await Promise.race([new Promise((ok) => stream.once('drain', ok)), gone()]);
    },
    end: async () => {
      if (!closed) stream.end();
      await exited;
    },
    abort: () => {
      if (!closed) stream.close();
    },
  };
}

// ---------- sending ----------
export type Progress = {
  /** Where it all goes, once known. */
  target: string;
  phase: 'comparing' | 'sending';
  /** Folders in what's sent, and how many have been checked on the device. */
  folders: number;
  checked: number;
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
  /** Files under this many bytes go in the tar stream (tests lower it). */
  streamBelow?: number;
};

export class Stopped extends Error {}

/** Turns SFTP and unpacking failures into a sentence. */
export function sftpError(e: unknown, path: string): Error {
  if (e instanceof Stopped || e instanceof UserError) return e;
  const err = e as { code?: number; message?: string };
  if (err.code === PERMISSION_DENIED) return new UserError(`Permission denied writing ${path} on the device.`);
  if (err.code === NO_SUCH_FILE) return new UserError(`${path} isn't there on the device.`);
  if (/no space|quota/i.test(err.message ?? '')) return new UserError('The device ran out of space.');
  if (/permission denied/i.test(err.message ?? '')) return new UserError(`Permission denied writing in ${path} on the device.`);
  return new Error(err.message || 'The transfer failed.');
}

type Todo = { item: Item; from: number };

/** Sends `plan` into `dest` on the device. Resolves when everything is there; rejects with `Stopped` when aborted. */
export async function send({ remote, plan, dest, signal, onProgress, streamBelow = STREAM_BELOW }: SendOptions): Promise<Progress> {
  const target = resolveDest(dest, await remote.home());
  const p: Progress = {
    target,
    phase: 'comparing',
    folders: plan.dirs.length,
    checked: 0,
    filesDone: 0,
    skipped: 0,
    bytesDone: 0,
    sent: 0,
    current: null,
  };
  const stop = () => {
    if (signal.aborted) throw new Stopped();
  };
  const at = (rel: string) => posix.join(target, rel);
  const tell = () => onProgress({ ...p });
  tell();

  // What's there already: one listing per folder that exists on the device, many at once.
  await mkdirs(remote, target);
  const there = await survey(remote, target, plan, stop, (n) => {
    p.checked += n;
    tell();
  });

  // The folders that are missing, parents before children.
  const missing = plan.dirs.filter((d) => !there.get(d)?.dir);
  for (const level of byDepth(missing)) {
    await pool(level, LIST_PARALLEL, async (dir) => {
      stop();
      await remote.mkdir(at(dir)).catch((e) => {
        throw sftpError(e, at(dir));
      });
    });
  }

  const todo: Todo[] = [];
  for (const item of plan.files) {
    const r = there.get(item.rel) ?? null;
    if (r?.dir) throw new UserError(`${at(item.rel)} is a folder on the device, so the file can't go there.`);
    if (unchanged(item, r)) {
      p.skipped++;
      p.filesDone++;
      p.bytesDone += item.size;
      continue;
    }
    const part = there.get(posix.join(posix.dirname(item.rel), posix.basename(partName(at(item.rel), item))));
    const from = part && !part.dir && part.size <= item.size ? part.size : 0;
    p.bytesDone += from;
    todo.push({ item, from });
  }
  const needed = todo.reduce((n, t) => n + t.item.size - t.from, 0);
  const free = await remote.free(target);
  if (free !== null && free < needed) throw new UserError(`Not enough space on the device: this needs ${bytes(needed)}, and ${bytes(free)} is free.`);

  p.phase = 'sending';
  tell();
  const sent = (item: Item, n: number, whole: boolean) => {
    p.bytesDone += n;
    p.sent += n;
    if (whole) p.filesDone++;
    p.current = item.rel;
    tell();
  };
  const streamed = remote.extract ? todo.filter((t) => t.item.size < streamBelow && !t.from) : [];
  const inStream = new Set(streamed);
  const sftp = streamed.length ? todo.filter((t) => !inStream.has(t)) : todo;

  // Both lanes at once; the first real failure stops the other.
  const lanes = new AbortController();
  const quit = () => lanes.abort();
  signal.addEventListener('abort', quit, { once: true });
  try {
    const results = await Promise.allSettled([
      streamed.length
        ? streamFiles(remote, target, streamed, lanes.signal, sent).catch((e) => {
            quit();
            throw sftpError(e, target);
          })
        : null,
      sendFiles(remote, at, sftp, streamed.length ? PARALLEL : PARALLEL_SMALL, lanes.signal, sent).catch((e) => {
        quit();
        throw e;
      }),
    ]);
    const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (signal.aborted) throw new Stopped();
    if (errors.length) throw errors.find((e) => !(e instanceof Stopped)) ?? errors[0];
  } finally {
    signal.removeEventListener('abort', quit);
  }
  p.current = null;
  tell();
  return p;
}

/** What a survey found, by path relative to the target. Names compare in one Unicode form: a Mac may have stored
 * "é" as two code points where the plan has one, and that is the same file. */
class There {
  private map = new Map<string, RemoteStat>();
  set = (rel: string, st: RemoteStat) => this.map.set(rel.normalize('NFC'), st);
  get = (rel: string) => this.map.get(rel.normalize('NFC'));
}

/** Everything in the folders of `plan` that's on the device, by path relative to `target`. */
async function survey(remote: Remote, target: string, plan: Plan, stop: () => void, onChecked: (n: number) => void) {
  const there = new There();
  const list = async (rel: string) => {
    const entries = await remote.list(rel ? posix.join(target, rel) : target);
    for (const [name, st] of entries ?? []) there.set(rel ? `${rel}/${name}` : name, st);
  };
  await list('');
  // A folder is listed once its parent's listing shows it's there; a missing folder's insides are all new.
  for (const level of byDepth(plan.dirs)) {
    const found = level.filter((d) => {
      const r = there.get(d);
      if (r && !r.dir) throw new UserError(`${posix.join(target, d)} is a file on the device, not a folder.`);
      return !!r;
    });
    if (level.length > found.length) onChecked(level.length - found.length);
    await pool(found, LIST_PARALLEL, async (dir) => {
      stop();
      await list(dir).catch((e) => {
        throw sftpError(e, posix.join(target, dir));
      });
      onChecked(1);
    });
  }
  return there;
}

/** Folders grouped by depth, shallowest first. */
function byDepth(dirs: string[]): string[][] {
  const levels: string[][] = [];
  for (const d of dirs) (levels[d.split('/').length - 1] ??= []).push(d);
  return levels.filter(Boolean);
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

type OnSent = (item: Item, n: number, whole: boolean) => void;

// ---------- the SFTP lane ----------
/** Big files (or all of them, without tar), each to its part file and renamed into place. Biggest last. */
async function sendFiles(remote: Remote, at: (rel: string) => string, todo: Todo[], parallel: number, signal: AbortSignal, onSent: OnSent) {
  const order = [...todo].sort((a, b) => a.item.size - b.item.size || a.item.rel.localeCompare(b.item.rel));
  await pool(order, parallel, async ({ item, from }) => {
    if (signal.aborted) throw new Stopped();
    const path = at(item.rel);
    const part = partName(path, item);
    try {
      await upload(remote, item, part, from, signal, (n) => onSent(item, n, false));
      await remote.stamp(part, item);
      await remote.rename(part, path);
    } catch (e) {
      throw sftpError(e, path);
    }
    onSent(item, 0, true);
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

// ---------- the stream lane ----------
/** Small files as one tar stream, in folder order, read a little ahead so the disk and the network both stay busy. */
async function streamFiles(remote: Remote, target: string, todo: Todo[], signal: AbortSignal, onSent: OnSent) {
  const items = todo.map((t) => t.item).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const sink = await remote.extract!(target);
  const abort = () => sink.abort();
  signal.addEventListener('abort', abort, { once: true });
  const ahead: { item: Item; data: Promise<Buffer> }[] = [];
  let next = 0;
  let queued = 0;
  const readAhead = () => {
    while (next < items.length && (!ahead.length || (ahead.length < AHEAD_FILES && queued < AHEAD_BYTES))) {
      const item = items[next++];
      const data = readFile(item.local);
      data.catch(() => {});
      queued += item.size;
      ahead.push({ item, data });
    }
  };
  try {
    readAhead();
    while (ahead.length) {
      if (signal.aborted) throw new Stopped();
      const { item, data } = ahead.shift()!;
      const buf = await data;
      queued -= item.size;
      readAhead();
      // A file that changed since it was measured goes as it is now; its new size and time make the next send fix it.
      for (const block of tarEntry(item.rel, buf.length, item.mtime, item.mode)) await sink.write(block);
      await sink.write(buf);
      const pad = -buf.length & (BLOCK - 1);
      if (pad) await sink.write(Buffer.alloc(pad));
      onSent(item, buf.length, true);
    }
    await sink.write(Buffer.alloc(BLOCK * 2));
    await sink.end();
  } catch (e) {
    sink.abort();
    throw signal.aborted ? new Stopped() : e;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

const BLOCK = 512;

/** A ustar header, with a pax header before it when the name is long or not plain ASCII. */
export function tarEntry(name: string, size: number, mtime: number, mode: number): Buffer[] {
  const plain = /^[\x20-\x7e]*$/.test(name) && name.length <= 100;
  if (plain) return [tarHeader(name, size, mtime, mode, '0')];
  const body = Buffer.from(paxRecord('path', name));
  const short = name.replace(/[^\x20-\x7e]/g, '_').slice(-100);
  return [
    tarHeader('PaxHeader', body.length, mtime, 0o644, 'x'),
    Buffer.concat([body, Buffer.alloc(-body.length & (BLOCK - 1))]),
    tarHeader(short, size, mtime, mode, '0'),
  ];
}

/** "<length> key=value\n", where the length counts itself. */
function paxRecord(key: string, value: string): string {
  const rest = Buffer.byteLength(` ${key}=${value}\n`);
  let len = rest + 1;
  while (String(len).length + rest !== len) len = String(len).length + rest;
  return `${len} ${key}=${value}\n`;
}

function tarHeader(name: string, size: number, mtime: number, mode: number, type: '0' | 'x'): Buffer {
  const h = Buffer.alloc(BLOCK);
  const octal = (n: number, width: number, at: number) => h.write(`${n.toString(8).padStart(width - 1, '0')}\0`, at, width, 'ascii');
  h.write(name, 0, 100, 'ascii');
  octal(mode & 0o7777, 8, 100);
  octal(0, 8, 108); // uid
  octal(0, 8, 116); // gid
  octal(size, 12, 124);
  octal(Math.max(0, Math.floor(mtime)), 12, 136);
  h.write(' '.repeat(8), 148, 8, 'ascii'); // the checksum counts its own field as spaces
  h.write(type, 156, 1, 'ascii');
  h.write('ustar\u000000', 257, 8, 'ascii');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return h;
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
