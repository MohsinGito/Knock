import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { open as openFile, rename, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bytes, count } from '@shared/format';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDest, partName, planOf, type Remote, resolveDest, Stopped, send, shellQuote, sinkOf, tarEntry, unchanged } from '../src/main/core/transfer';

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'knock-transfer-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A device that is a folder on this computer: its paths are "/home/me/…" under `root`. */
const noTar = process.platform === 'win32';

/** A local command, shaped like the SSH channel a remote command runs on. */
function channelOf(child: ChildProcessWithoutNullStreams) {
  child.stdin.on('error', () => {});
  const ch = {
    write: (c: Buffer) => child.stdin.write(c),
    end: () => child.stdin.end(),
    close: () => child.kill(),
    on: (ev: string, fn: (...a: unknown[]) => void) => {
      (ev === 'close' ? child : child.stdin).on(ev, fn);
      return ch;
    },
    once: (ev: string, fn: (...a: unknown[]) => void) => {
      (ev === 'close' ? child : child.stdin).once(ev, fn);
      return ch;
    },
    resume: () => child.stdout.resume(),
    stderr: child.stderr,
  };
  return ch as never;
}

function folderRemote(root: string, o: { free?: number | null; failWriteAt?: number; tar?: boolean; unpack?: () => ChildProcessWithoutNullStreams } = {}) {
  const at = (p: string) => join(root, p);
  const handles = new Map<string, Awaited<ReturnType<typeof openFile>>>();
  let writes = 0;
  const log: string[] = [];
  const calls = { stat: 0, list: 0, open: 0 };
  const remote: Remote = {
    home: async () => '/home/me',
    list: async (p) => {
      calls.list++;
      try {
        const names = readdirSync(at(p));
        return new Map(
          names.map((n) => {
            const s = statSync(join(at(p), n));
            return [n, { size: s.size, mtime: Math.floor(s.mtimeMs / 1000), dir: s.isDirectory() }];
          }),
        );
      } catch {
        return null;
      }
    },
    // The real thing: this computer's tar unpacks the stream, as the device's would.
    extract:
      o.tar === false || noTar
        ? undefined
        : async (dir) => {
            log.push(`extract ${dir}`);
            return sinkOf(channelOf(o.unpack?.() ?? spawn('tar', ['-x', '-f', '-', '--no-same-owner', '-C', at(dir)])));
          },
    stat: async (p) => {
      calls.stat++;
      try {
        const s = await stat(at(p));
        return { size: s.size, mtime: Math.floor(s.mtimeMs / 1000), dir: s.isDirectory() };
      } catch {
        return null;
      }
    },
    mkdir: async (p) => {
      mkdirSync(at(p), { recursive: true });
    },
    open: async (p, resume) => {
      calls.open++;
      const fh = await openFile(at(p), resume ? 'r+' : 'w');
      const h = Buffer.from(String(handles.size + Math.random()));
      handles.set(h.toString(), fh);
      log.push(`open ${p}${resume ? ' resume' : ''}`);
      return h;
    },
    write: async (h, data, length, position) => {
      if (o.failWriteAt !== undefined && writes++ >= o.failWriteAt) throw new Error('Connection lost');
      await handles.get(h.toString())!.write(data, 0, length, position);
    },
    close: async (h) => {
      await handles.get(h.toString())?.close();
      handles.delete(h.toString());
    },
    stamp: async (p, item) => utimesSync(at(p), item.mtime, item.mtime),
    rename: (from, to) => rename(at(from), at(to)),
    remove: (p) => unlink(at(p)),
    free: async () => (o.free === undefined ? null : o.free),
    end: () => {},
  };
  return { remote, log, calls };
}

const noSignal = () => new AbortController().signal;
/** b.bin (300 KB) goes over SFTP, a.txt in the stream. */
const streamBelow = 100_000;

/** A folder to send: photos/a.txt, photos/sub/b.bin (300 KB, several chunks), photos/.DS_Store, photos/empty/. */
function source() {
  const src = temp();
  const photos = join(src, 'photos');
  mkdirSync(join(photos, 'sub'), { recursive: true });
  mkdirSync(join(photos, 'empty'));
  writeFileSync(join(photos, 'a.txt'), 'hello');
  writeFileSync(join(photos, 'sub', 'b.bin'), Buffer.alloc(300_000, 7));
  writeFileSync(join(photos, '.DS_Store'), 'finder');
  return photos;
}

describe('planning a send', () => {
  it('walks folders, leaves out .DS_Store and symbolic links', async () => {
    const photos = source();
    symlinkSync(join(photos, 'a.txt'), join(photos, 'link.txt'));
    const plan = await planOf([photos]);
    expect(plan.dirs).toEqual(['photos', 'photos/empty', 'photos/sub']);
    expect(plan.files.map((f) => f.rel)).toEqual(['photos/a.txt', 'photos/sub/b.bin']);
    expect(plan.bytes).toBe(300_005);
  });
  it('refuses two items with the same name', async () => {
    const a = temp();
    const b = temp();
    writeFileSync(join(a, 'x.txt'), '1');
    writeFileSync(join(b, 'x.txt'), '2');
    await expect(planOf([join(a, 'x.txt'), join(b, 'x.txt')])).rejects.toThrow(/Two of the items/);
  });
  it('resolves destinations against the home folder', () => {
    expect(resolveDest('~/Desktop', '/home/me')).toBe('/home/me/Desktop');
    expect(resolveDest('~', '/home/me')).toBe('/home/me');
    expect(resolveDest('Downloads/', '/home/me')).toBe('/home/me/Downloads');
    expect(resolveDest('/srv/drop/', '/home/me')).toBe('/srv/drop');
    expect(resolveDest('~/Desktop', '/C:/Users/me')).toBe('/C:/Users/me/Desktop');
    expect(resolveDest('C:\\Users\\me\\Desktop', '/home/me')).toBe('/home/me/C:/Users/me/Desktop');
    expect(() => normalizeDest('  ')).toThrow();
    expect(normalizeDest(' ~/Desktop ')).toBe('~/Desktop');
  });
  it('names partial files after the version of the file they hold', () => {
    const a = partName('/home/me/x/big.iso', { size: 10, mtime: 100 });
    expect(a).toMatch(/^\/home\/me\/x\/\.big\.iso\.[0-9a-f]{10}\.knockpart$/);
    expect(partName('/home/me/x/big.iso', { size: 10, mtime: 101 })).not.toBe(a);
    const item = { local: '', rel: '', size: 5, mtime: 9, mode: 0o644 };
    expect(unchanged(item, { size: 5, mtime: 9, dir: false })).toBe(true);
    expect(unchanged(item, { size: 5, mtime: 8, dir: false })).toBe(false);
    expect(unchanged(item, null)).toBe(false);
  });
});

describe('sending', () => {
  it('copies folders, files and empty folders, keeping modification times', async () => {
    const photos = source();
    const dev = temp();
    const { remote } = folderRemote(dev);
    const p = await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow });
    const out = join(dev, 'home/me/Desktop/photos');
    expect(p.target).toBe('/home/me/Desktop');
    expect(readFileSync(join(out, 'a.txt'), 'utf8')).toBe('hello');
    expect(readFileSync(join(out, 'sub/b.bin')).equals(Buffer.alloc(300_000, 7))).toBe(true);
    expect(existsSync(join(out, 'empty'))).toBe(true);
    expect(existsSync(join(out, '.DS_Store'))).toBe(false);
    expect(Math.floor(statSync(join(out, 'a.txt')).mtimeMs / 1000)).toBe(Math.floor(statSync(join(photos, 'a.txt')).mtimeMs / 1000));
    expect(readdirSync(join(out, 'sub'))).toEqual(['b.bin']); // no partial files left behind
    expect(p).toMatchObject({ filesDone: 2, skipped: 0, bytesDone: 300_005, sent: 300_005 });
  });

  it('skips what is already there unchanged, and sends what changed', async () => {
    const photos = source();
    const dev = temp();
    const { remote } = folderRemote(dev);
    await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow });
    writeFileSync(join(photos, 'a.txt'), 'hello again');
    const again = await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow });
    expect(again).toMatchObject({ filesDone: 2, skipped: 1, sent: 11 });
    expect(readFileSync(join(dev, 'home/me/Desktop/photos/a.txt'), 'utf8')).toBe('hello again');
  });

  it('resumes a file that was cut off, from where it stopped', async () => {
    const photos = source();
    const dev = temp();
    const plan = await planOf([photos]);
    // Everything over SFTP here. The connection drops after two writes of the big file (a.txt is one write).
    const broken = folderRemote(dev, { failWriteAt: 3 });
    await expect(send({ remote: broken.remote, plan, dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow: 0 })).rejects.toThrow(
      /Connection lost/,
    );
    const big = plan.files.find((f) => f.rel.endsWith('b.bin'))!;
    const part = join(dev, partName('/home/me/Desktop/photos/sub/b.bin', big));
    const kept = statSync(part).size;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(300_000);

    const { remote, log } = folderRemote(dev);
    const p = await send({ remote, plan, dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow: 0 });
    expect(log).toContain(`open ${partName('/home/me/Desktop/photos/sub/b.bin', big)} resume`);
    expect(p.sent).toBe(300_000 - kept);
    expect(readFileSync(join(dev, 'home/me/Desktop/photos/sub/b.bin')).equals(Buffer.alloc(300_000, 7))).toBe(true);
    expect(existsSync(part)).toBe(false);
  });

  it("refuses when the device hasn't the space", async () => {
    const photos = source();
    const { remote } = folderRemote(temp(), { free: 1000 });
    await expect(send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow })).rejects.toThrow(
      /Not enough space on the device: this needs 300 KB, and 1.0 KB is free/,
    );
  });

  it('stops when asked, keeping the partial file to resume', async () => {
    const photos = source();
    const dev = temp();
    const abort = new AbortController();
    const { remote } = folderRemote(dev);
    const run = send({
      remote,
      plan: await planOf([photos]),
      dest: '~/Desktop',
      signal: abort.signal,
      onProgress: (p) => p.sent > 100_000 && abort.abort(),
      streamBelow,
    });
    await expect(run).rejects.toBeInstanceOf(Stopped);
    expect(existsSync(join(dev, 'home/me/Desktop/photos/sub/b.bin'))).toBe(false);
  });

  it('will not put a file where a folder is', async () => {
    const photos = source();
    const dev = temp();
    mkdirSync(join(dev, 'home/me/Desktop/photos/a.txt'), { recursive: true });
    const { remote } = folderRemote(dev);
    await expect(send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {}, streamBelow })).rejects.toThrow(
      /is a folder on the device/,
    );
  });
});

// Unpacks with this computer's tar and sh, which Windows runners don't reliably have.
describe.skipIf(noTar)('the stream lane', () => {
  /** 300 small files in nested folders, with a long name and a non-ASCII one. */
  function many() {
    const src = temp();
    const root = join(src, 'demos');
    const long = `${'very-long-folder-name-'.repeat(6)}x`;
    for (let i = 0; i < 30; i++) {
      const d = join(root, `game ${i}`, i % 2 ? long : 'images');
      mkdirSync(d, { recursive: true });
      for (let j = 0; j < 10; j++) writeFileSync(join(d, `${j}.json`), `{"i":${i},"j":${j}}`);
    }
    writeFileSync(join(root, 'café ☕.txt'), 'unicode');
    utimesSync(join(root, 'café ☕.txt'), 1_600_000_000, 1_600_000_000);
    return root;
  }

  it('sends many small files as one stream, names and times kept', async () => {
    const demos = many();
    const dev = temp();
    const { remote, log, calls } = folderRemote(dev);
    const plan = await planOf([demos]);
    const p = await send({ remote, plan, dest: '~/drop', signal: noSignal(), onProgress: () => {} });
    expect(log.filter((l) => l.startsWith('extract'))).toEqual(['extract /home/me/drop']);
    expect(calls.open).toBe(0); // not one SFTP file
    expect(p).toMatchObject({ filesDone: 301, skipped: 0, sent: plan.bytes, folders: 61, checked: 61 });
    const out = join(dev, 'home/me/drop/demos');
    const long = `${'very-long-folder-name-'.repeat(6)}x`;
    expect(readFileSync(join(out, 'game 7', long, '9.json'), 'utf8')).toBe('{"i":7,"j":9}');
    expect(readFileSync(join(out, 'café ☕.txt'), 'utf8')).toBe('unicode');
    expect(Math.floor(statSync(join(out, 'café ☕.txt')).mtimeMs / 1000)).toBe(1_600_000_000);
  });

  it('checks a second send with one listing per folder, and sends nothing', async () => {
    const demos = many();
    const dev = temp();
    await send({ remote: folderRemote(dev).remote, plan: await planOf([demos]), dest: '~/drop', signal: noSignal(), onProgress: () => {} });
    const { remote, log, calls } = folderRemote(dev);
    const p = await send({ remote, plan: await planOf([demos]), dest: '~/drop', signal: noSignal(), onProgress: () => {} });
    expect(p).toMatchObject({ filesDone: 301, skipped: 301, sent: 0 });
    expect(calls.list).toBe(62); // the destination and each of the 61 folders, not a question per file
    expect(calls.stat).toBeLessThan(5);
    expect(log.some((l) => l.startsWith('extract'))).toBe(false);
  });

  it('uses SFTP for everything when the device has no tar', async () => {
    const demos = many();
    const dev = temp();
    const { remote, calls } = folderRemote(dev, { tar: false });
    const p = await send({ remote, plan: await planOf([demos]), dest: '~/drop', signal: noSignal(), onProgress: () => {} });
    expect(p.filesDone).toBe(301);
    expect(calls.open).toBe(301);
    expect(readFileSync(join(dev, 'home/me/drop/demos/café ☕.txt'), 'utf8')).toBe('unicode');
  });

  it('stops when asked', async () => {
    const demos = many();
    const abort = new AbortController();
    const { remote } = folderRemote(temp());
    const run = send({
      remote,
      plan: await planOf([demos]),
      dest: '~/drop',
      signal: abort.signal,
      onProgress: (p) => p.filesDone > 20 && abort.abort(),
    });
    await expect(run).rejects.toBeInstanceOf(Stopped);
  });

  it('says what went wrong when the device fails to unpack', async () => {
    const demos = many();
    const unpack = () => spawn('sh', ['-c', 'cat >/dev/null; echo "tar: demos/x: Cannot write: No space left on device" >&2; exit 2']);
    const { remote } = folderRemote(temp(), { unpack });
    await expect(send({ remote, plan: await planOf([demos]), dest: '~/drop', signal: noSignal(), onProgress: () => {} })).rejects.toThrow(
      'The device ran out of space.',
    );
  });

  it('writes pax records whose length counts itself, and quotes for the shell', () => {
    for (const n of [101, 500, 989, 990, 991, 2000]) {
      const name = 'a'.repeat(n);
      const [, body] = tarEntry(name, 0, 0, 0o644);
      const record = body.toString('utf8').replace(/\0+$/, '');
      expect(Number(record.split(' ')[0])).toBe(Buffer.byteLength(record));
    }
    expect(tarEntry('short.txt', 1, 0, 0o644)).toHaveLength(1);
    expect(shellQuote("/home/me/it's here")).toBe(`'/home/me/it'\\''s here'`);
  });
});

describe('format', () => {
  it('reads sizes and counts', () => {
    expect(bytes(0)).toBe('0 bytes');
    expect(bytes(1)).toBe('1 byte');
    expect(bytes(41_200_000_000)).toBe('41 GB');
    expect(bytes(3_200_000)).toBe('3.2 MB');
    expect(count(1, 'file')).toBe('1 file');
    expect(count(12_000, 'file')).toBe('12,000 files');
  });
});
