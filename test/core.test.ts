import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArp } from '../src/main/core/discover';
import { pingArgs } from '../src/main/core/probe';
import {
  closeSession,
  deviceApp,
  focusCommand,
  hasSession,
  infoPlist,
  launchFreerdp,
  rdpArgs,
  rdpError,
  removeDeviceApp,
  sessionInfo,
} from '../src/main/core/rdp';
import { createKey, explain, fingerprint, publicKeyOf } from '../src/main/core/ssh';
import { Store } from '../src/main/core/store';
import { normalizeHost, normalizeMac, normalizeName, normalizeUser } from '../src/main/core/validate';
import { broadcastOf, magicPacket } from '../src/main/core/wol';

describe('validate', () => {
  it('normalizes MAC addresses in any common format', () => {
    expect(normalizeMac('A1-B2-C3-D4-E5-F6')).toBe('a1:b2:c3:d4:e5:f6');
    expect(normalizeMac('a1b2.c3d4.e5f6')).toBe('a1:b2:c3:d4:e5:f6');
    expect(() => normalizeMac('a1:b2:c3')).toThrow(/12 hex digits/);
  });
  it('accepts IPv4 and hostnames, rejects junk', () => {
    expect(normalizeHost(' 192.168.1.20 ')).toBe('192.168.1.20');
    expect(normalizeHost('studio.local')).toBe('studio.local');
    expect(normalizeHost('')).toBe('');
    expect(() => normalizeHost('300.1.1.1')).toThrow();
    expect(() => normalizeHost('bad host')).toThrow();
  });
  it('checks usernames and names', () => {
    expect(normalizeUser('alice', 'user')).toBe('alice');
    expect(normalizeUser('CORP\\bob', 'user')).toBe('CORP\\bob');
    expect(() => normalizeUser('rm -rf', 'user')).toThrow();
    expect(() => normalizeName('  ')).toThrow();
  });
});

describe('wake-on-lan', () => {
  it('builds a 102-byte magic packet', () => {
    const p = magicPacket('a1:b2:c3:d4:e5:f6');
    expect(p.length).toBe(102);
    expect(p.subarray(0, 6).equals(Buffer.alloc(6, 0xff))).toBe(true);
    expect(p.subarray(96).toString('hex')).toBe('a1b2c3d4e5f6');
  });
  it('computes directed broadcast addresses', () => {
    expect(broadcastOf('192.168.18.40', '255.255.255.0')).toBe('192.168.18.255');
    expect(broadcastOf('10.1.2.3', '255.255.0.0')).toBe('10.1.255.255');
  });
});

describe('probe', () => {
  it('uses each platform ping syntax', () => {
    expect(pingArgs('h', 'darwin')).toEqual(['-c', '1', '-t', '1', 'h']);
    expect(pingArgs('h', 'linux')).toEqual(['-c', '1', '-W', '1', 'h']);
    expect(pingArgs('h', 'win32')).toEqual(['-n', '1', '-w', '1000', 'h']);
  });
});

describe('discover', () => {
  it('parses macOS, Linux and Windows ARP tables', () => {
    const mac =
      '? (192.168.1.20) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]\n? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0\n? (192.168.1.9) at (incomplete) on en0';
    const linux = '192.168.1.21 dev wlan0 lladdr aa:bb:cc:dd:ee:01 REACHABLE\n192.168.1.22 dev wlan0  FAILED';
    const win = '  192.168.1.23          aa-bb-cc-dd-ee-02     dynamic\n  224.0.0.22            01-00-5e-00-00-16     static';
    expect(parseArp(mac)).toEqual([{ ip: '192.168.1.20', mac: '00:1a:2b:3c:4d:5e' }]);
    expect(parseArp(linux)).toEqual([{ ip: '192.168.1.21', mac: 'aa:bb:cc:dd:ee:01' }]);
    expect(parseArp(win)).toEqual([{ ip: '192.168.1.23', mac: 'aa:bb:cc:dd:ee:02' }]);
  });
});

describe('remote desktop', () => {
  const base = { host: '10.0.0.5', user: 'me', password: 'p w', title: 'PC' };
  it('matches the original full-screen Retina setup', () => {
    const a = rdpArgs({ ...base, fullscreen: true, screen: { width: 1512, height: 982, scale: 2 } });
    expect(a).toEqual([
      '/v:10.0.0.5',
      '/u:me',
      '/p:p w',
      '/cert:ignore',
      '/size:3024x1964',
      '/scale-desktop:200',
      '/f',
      '/title:PC',
      '+clipboard',
      '/sound',
      '/gfx:AVC444',
    ]);
  });
  it('uses a resizable window when not full screen', () => {
    const a = rdpArgs({ ...base, fullscreen: false, screen: { width: 1920, height: 1080, scale: 1 } });
    expect(a).toContain('/size:1536x864');
    expect(a).toContain('/dynamic-resolution');
    expect(a.some((x) => x.startsWith('/scale-desktop'))).toBe(false);
  });
  it.skipIf(process.platform === 'win32')('tracks an open session until Disconnect closes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knock-'));
    const fake = join(dir, 'fake-freerdp');
    writeFileSync(fake, `#!/bin/sh\ncat > '${fake}.args'\nexec sleep 30\n`);
    chmodSync(fake, 0o755);
    const s = launchFreerdp({ id: 'pc', binary: fake, args: ['/v:h', '/p:secret'], logPath: join(dir, 'log'), fullscreen: true });
    // Wait for the fake to have read its arguments (a fixed sleep raced on busy machines).
    for (let i = 0; i < 100 && !(existsSync(`${fake}.args`) && readFileSync(`${fake}.args`, 'utf8').endsWith('\n/p:secret\n')); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(hasSession('pc')).toBe(true);
    expect(sessionInfo('pc')).toMatchObject({ fullscreen: true });
    expect(readFileSync(`${fake}.args`, 'utf8')).toBe('/v:h\n/p:secret\n'); // arguments arrive on stdin
    expect(closeSession('pc')).toBe(true);
    const exit = await s.exited;
    expect(exit.closed).toBe(true);
    expect(hasSession('pc')).toBe(false);
    expect(closeSession('pc')).toBe(false);
    expect(sessionInfo('pc')).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
  it('wraps FreeRDP in a per-device app, refreshed when FreeRDP or the name changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knock-'));
    const bin = join(dir, 'sdl-freerdp');
    writeFileSync(bin, 'v1');
    writeFileSync(join(dir, 'icon.icns'), 'icon');
    const home = { dir: join(dir, 'remote'), icon: join(dir, 'icon.icns'), bundleId: 'app.knock.desktop' };
    const a = deviceApp(home, { id: 'ab12', name: 'Office: PC', binary: bin })!;
    expect(a.app).toBe(join(home.dir, 'ab12', 'Office- PC.app'));
    expect(a.binary).toBe(join(a.app, 'Contents', 'MacOS', 'sdl-freerdp'));
    expect(readFileSync(a.binary, 'utf8')).toBe('v1');
    const plist = readFileSync(join(a.app, 'Contents', 'Info.plist'), 'utf8');
    expect(plist).toContain('<string>app.knock.desktop.remote.ab12</string>');
    expect(plist).toContain('<key>CFBundleIconFile</key><string>icon</string>');
    expect(existsSync(join(a.app, 'Contents', 'Resources', 'icon.icns'))).toBe(true);

    writeFileSync(bin, 'v2-upgraded');
    utimesSync(bin, new Date(), new Date(Date.now() + 5000));
    expect(readFileSync(deviceApp(home, { id: 'ab12', name: 'Office: PC', binary: bin })!.binary, 'utf8')).toBe('v2-upgraded');

    const renamed = deviceApp(home, { id: 'ab12', name: 'Studio', binary: bin })!;
    expect(existsSync(renamed.app)).toBe(true);
    expect(existsSync(a.app)).toBe(false);

    removeDeviceApp(home, 'ab12');
    expect(existsSync(join(home.dir, 'ab12'))).toBe(false);
    expect(deviceApp(home, { id: 'x', name: 'X', binary: join(dir, 'missing') })).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
  it('escapes names in the app description', () => {
    expect(infoPlist({ name: 'R&D <lab>', bundleId: 'a.b', executable: 'x', icon: false })).toContain('<string>R&amp;D &lt;lab&gt;</string>');
  });
  it('brings windows forward the way each system allows', () => {
    expect(focusCommand({ pid: 7, app: '/A/PC.app' }, 'darwin')).toEqual(['open', ['-a', '/A/PC.app']]);
    expect(focusCommand({ pid: 7, app: null }, 'darwin')).toBeNull();
    expect(focusCommand({ pid: 7, app: null }, 'win32')?.[1].at(-1)).toContain('AppActivate(7)');
    expect(focusCommand({ pid: 7, app: null }, 'linux')).toEqual(['xdotool', ['search', '--onlyvisible', '--pid', '7', 'windowactivate']]);
  });
  it('explains FreeRDP failures', () => {
    expect(rdpError('[ERROR] ERRCONNECT_LOGON_FAILURE [0x00020014]')).toMatch(/username or password/);
    expect(rdpError('x\n[12:00] [ERROR][com.freerdp.core] - something odd')).toBe('something odd');
  });
});

describe('ssh', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  it('creates an ed25519 key and reads its public half', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knock-'));
    dirs.push(dir);
    const pub = createKey(join(dir, 'k'));
    expect(pub).toMatch(/^ssh-ed25519 /);
    expect(publicKeyOf(join(dir, 'k'))).toBe(pub);
    expect(() => createKey(join(dir, 'k'))).toThrow(/already exists/);
  });
  it('formats fingerprints like OpenSSH', () => {
    expect(fingerprint(Buffer.from('abc'))).toMatch(/^SHA256:[A-Za-z0-9+/]+$/);
  });
  it('turns errors into next steps', () => {
    expect(explain('sudo: a password is required')).toMatch(/sudoers/);
    expect(explain('connect ECONNREFUSED 1.2.3.4:22')).toMatch(/isn't running/);
    expect(explain('All configured authentication methods failed')).toMatch(/key/);
  });
});

describe('store', () => {
  it('keeps passwords encrypted at rest and removes them with the device', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knock-'));
    const cipher = {
      available: async () => true,
      encrypt: async (s: string) => Buffer.from(s).toString('base64'),
      decrypt: async (s: string) => Buffer.from(s, 'base64').toString(),
    };
    const defaults = { sshKeyPath: '', freerdpPath: '', launchAtLogin: false, showInMenuBar: true, notifications: true, bootTimeout: 180, pollInterval: 5 };
    const store = new Store(dir, cipher, defaults);
    const d = store.addDevice({ name: 'PC', mac: 'a1:b2:c3:d4:e5:f6', host: '', rdpUser: 'me', sshUser: '', fullscreen: true });
    await store.setPassword(d.id, 'hunter2');
    expect(readFileSync(join(dir, 'secrets.json'), 'utf8')).not.toContain('hunter2');
    expect(await new Store(dir, cipher, defaults).password(d.id)).toBe('hunter2');
    store.removeDevice(d.id);
    expect(store.hasPassword(d.id)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
  it('refuses to store a password without a keychain', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knock-'));
    const store = new Store(dir, { available: async () => false, encrypt: async (s) => s, decrypt: async (s) => s }, {} as any);
    await expect(store.setPassword('x', 'p')).rejects.toThrow(/keychain/);
    rmSync(dir, { recursive: true, force: true });
  });
});
