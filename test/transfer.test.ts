import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { open as openFile, rename, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bytes, count } from '@shared/format';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDest, partName, planOf, type Remote, resolveDest, Stopped, send, unchanged } from '../src/main/core/transfer';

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
function folderRemote(root: string, o: { free?: number | null; failWriteAt?: number } = {}) {
  const at = (p: string) => join(root, p);
  const handles = new Map<string, Awaited<ReturnType<typeof openFile>>>();
  let writes = 0;
  const log: string[] = [];
  const remote: Remote = {
    home: async () => '/home/me',
    stat: async (p) => {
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
  return { remote, log };
}

const noSignal = () => new AbortController().signal;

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
    const p = await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {} });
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
    await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {} });
    writeFileSync(join(photos, 'a.txt'), 'hello again');
    const again = await send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {} });
    expect(again).toMatchObject({ filesDone: 2, skipped: 1, sent: 11 });
    expect(readFileSync(join(dev, 'home/me/Desktop/photos/a.txt'), 'utf8')).toBe('hello again');
  });

  it('resumes a file that was cut off, from where it stopped', async () => {
    const photos = source();
    const dev = temp();
    const plan = await planOf([photos]);
    // The connection drops after two writes of the big file (a.txt is one write).
    const broken = folderRemote(dev, { failWriteAt: 3 });
    await expect(send({ remote: broken.remote, plan, dest: '~/Desktop', signal: noSignal(), onProgress: () => {} })).rejects.toThrow(/Connection lost/);
    const big = plan.files.find((f) => f.rel.endsWith('b.bin'))!;
    const part = join(dev, partName('/home/me/Desktop/photos/sub/b.bin', big));
    const kept = statSync(part).size;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(300_000);

    const { remote, log } = folderRemote(dev);
    const p = await send({ remote, plan, dest: '~/Desktop', signal: noSignal(), onProgress: () => {} });
    expect(log).toContain(`open ${partName('/home/me/Desktop/photos/sub/b.bin', big)} resume`);
    expect(p.sent).toBe(300_000 - kept);
    expect(readFileSync(join(dev, 'home/me/Desktop/photos/sub/b.bin')).equals(Buffer.alloc(300_000, 7))).toBe(true);
    expect(existsSync(part)).toBe(false);
  });

  it("refuses when the device hasn't the space", async () => {
    const photos = source();
    const { remote } = folderRemote(temp(), { free: 1000 });
    await expect(send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {} })).rejects.toThrow(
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
    });
    await expect(run).rejects.toBeInstanceOf(Stopped);
    expect(existsSync(join(dev, 'home/me/Desktop/photos/sub/b.bin'))).toBe(false);
  });

  it('will not put a file where a folder is', async () => {
    const photos = source();
    const dev = temp();
    mkdirSync(join(dev, 'home/me/Desktop/photos/a.txt'), { recursive: true });
    const { remote } = folderRemote(dev);
    await expect(send({ remote, plan: await planOf([photos]), dest: '~/Desktop', signal: noSignal(), onProgress: () => {} })).rejects.toThrow(
      /is a folder on the device/,
    );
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
