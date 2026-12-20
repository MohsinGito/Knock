import type { DeviceState, DeviceView } from '@shared/types';
import { describe, expect, it } from 'vitest';
import { nbstatQuery, parseNbstat } from '../src/main/core/discover';
import { hash, layout, rings } from '../src/renderer/lib/layout';
import { duration, kindOf, planFor } from '../src/renderer/lib/plan';
import { isComputer } from '../src/shared/net';

const NOW = 1_800_000_000_000;

const device = (over: Partial<DeviceView> = {}): DeviceView => ({
  id: 'd1',
  name: 'Studio PC',
  mac: 'aa:bb:cc:dd:ee:ff',
  host: '192.168.1.20',
  rdpUser: 'mohsin',
  sshUser: 'mohsin',
  fullscreen: true,
  lastWake: null,
  createdAt: 0,
  hasRdpPassword: true,
  hasHostKey: false,
  ...over,
});

const state = (over: Partial<DeviceState> = {}): DeviceState => ({
  presence: 'offline',
  rdp: false,
  ssh: false,
  checkedAt: NOW,
  activity: null,
  session: null,
  latency: null,
  onlineSince: null,
  blocked: null,
  otherSystem: null,
  ...over,
});

const ready = { remoteDesktop: true, sshKey: true };
const ids = (p: ReturnType<typeof planFor>) => [p.primary?.id, ...p.secondary.map((a) => a.id)];

describe('what a device offers', () => {
  it('asleep and set up: wake & connect first, wake only second', () => {
    const p = planFor(device(), state(), ready, NOW);
    expect(p.tone).toBe('offline');
    expect(p.primary?.label).toBe('Wake & connect');
    expect(ids(p)).toEqual(['connect', 'wake']);
  });

  it('asleep without a remote desktop login: just Wake', () => {
    const p = planFor(device({ hasRdpPassword: false }), state(), ready, NOW);
    expect(ids(p)).toEqual(['wake']);
    expect(p.checklist.find((c) => c.key === 'rdp')?.fix?.id).toBe('setup-rdp');
  });

  it('no address: Wake, and a way to add the address', () => {
    const p = planFor(device({ host: '' }), state({ presence: 'unknown' }), ready, NOW);
    expect(ids(p)).toEqual(['wake', 'setup-address']);
    expect(p.status).toMatch(/No address/);
  });

  it('awake: Connect, with restart and shut down', () => {
    const p = planFor(device(), state({ presence: 'online', rdp: true, ssh: true, latency: 4, onlineSince: NOW - 42 * 60_000 }), ready, NOW);
    expect(p.tone).toBe('online');
    expect(ids(p)).toEqual(['connect', 'restart', 'shutdown']);
    expect(p.status).toBe('Awake · up 42 min · 4 ms');
    expect(p.secondary.find((a) => a.id === 'shutdown')?.danger).toBe(true);
  });

  it('awake without SSH set up: offers the setup instead of power buttons', () => {
    const p = planFor(device({ sshUser: '' }), state({ presence: 'online', rdp: true }), ready, NOW);
    expect(ids(p)).toEqual(['connect', 'setup-power']);
  });

  it('awake but this computer has no FreeRDP: points to installing it', () => {
    const p = planFor(device(), state({ presence: 'online', rdp: true }), { remoteDesktop: false, sshKey: true }, NOW);
    expect(p.primary?.id).toBe('setup-freerdp');
  });

  it('a session is open: Disconnect', () => {
    const p = planFor(device(), state({ presence: 'online', session: { since: NOW, fullscreen: true } }), ready, NOW);
    expect(p.tone).toBe('connected');
    expect(p.primary?.id).toBe('disconnect');
  });

  it('while connecting: no buttons, progress at the right step', () => {
    const activity = { kind: 'connect' as const, phase: 'booting' as const, message: 'Waiting for it to boot…', at: NOW, busy: true };
    const p = planFor(device(), state({ activity }), ready, NOW);
    expect(p.primary).toBeNull();
    expect(p.secondary).toEqual([]);
    expect(p.progress).toEqual({ steps: ['Checking', 'Waking', 'Starting up', 'Opening'], index: 2 });
  });

  it('shows a failure but keeps the buttons', () => {
    const activity = { kind: 'connect' as const, phase: 'error' as const, message: 'Wrong password.', at: NOW, busy: false };
    const p = planFor(device(), state({ presence: 'online', activity }), ready, NOW);
    expect(p.error).toBe('Wrong password.');
    expect(p.primary?.id).toBe('connect');
  });

  it('mentions how long it usually takes to start', () => {
    const p = planFor(device({ lastBootMs: 34_000 }), state(), ready, NOW);
    expect(p.primary?.hint).toMatch(/about 34 s/);
  });
});

describe('words', () => {
  it('formats durations', () => {
    expect(duration(9_000)).toBe('9 s');
    expect(duration(42 * 60_000)).toBe('42 min');
    expect(duration(90 * 60_000)).toBe('1 h 30 min');
    expect(duration(3 * 86_400_000)).toBe('3 d');
  });
  it('guesses the kind of computer from its name', () => {
    expect(kindOf('Media Server')).toBe('server');
    expect(kindOf('Old ThinkPad')).toBe('laptop');
    expect(kindOf('Studio PC')).toBe('desktop');
  });
  it('counts only machines with remote desktop, SSH or file sharing as computers', () => {
    expect(isComputer({ rdp: false, ssh: false, smb: true })).toBe(true);
    expect(isComputer({ rdp: false, ssh: false, smb: false })).toBe(false);
  });
});

describe('map layout', () => {
  const items = [
    { key: 'a', ring: 0 as const, seed: 'aa' },
    { key: 'b', ring: 0 as const, seed: 'bb' },
    { key: 'c', ring: 1 as const, seed: 'cc' },
    { key: 'f', ring: 2 as const, seed: 'ff' },
  ];

  it('is stable for the same computers', () => {
    expect(layout(items, 900, 700)).toEqual(layout([...items].reverse(), 900, 700));
    expect(hash('aa:bb')).toBe(hash('aa:bb'));
  });

  it('puts each computer on its ring', () => {
    const points = layout(items, 900, 700);
    const [r0, r1, r2] = rings(900, 700);
    const along = (key: string, r: { rx: number; ry: number }) => {
      const { x, y } = points[key];
      return ((x - 450) / r.rx) ** 2 + ((y - 350) / r.ry) ** 2;
    };
    expect(along('a', r0)).toBeCloseTo(1, 1);
    expect(along('c', r1)).toBeCloseTo(1, 1);
    expect(along('f', r2)).toBeCloseTo(1, 1);
  });

  it('spreads computers on the same ring apart', () => {
    const points = layout(items, 900, 700);
    const d = Math.hypot(points.a.x - points.b.x, points.a.y - points.b.y);
    expect(d).toBeGreaterThan(150);
  });
});

describe('NetBIOS node status', () => {
  const entry = (name: string, suffix: number, flags: number) => {
    const b = Buffer.alloc(18, 0x20);
    b.write(name, 0, 'latin1');
    b[15] = suffix;
    b.writeUInt16BE(flags, 16);
    return b;
  };
  const reply = (mac: number[]) => {
    const query = nbstatQuery();
    const header = Buffer.from([0x4b, 0x4e, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
    const name = query.subarray(12, 46);
    const rr = Buffer.from([0, 0x21, 0, 1, 0, 0, 0, 0, 0, 0x41]);
    const names = [entry('WORKGROUP', 0x00, 0x8400), entry('STUDIO-PC', 0x00, 0x0400), entry('STUDIO-PC', 0x20, 0x0400)];
    return Buffer.concat([header, name, rr, Buffer.from([names.length]), ...names, Buffer.from(mac), Buffer.alloc(40)]);
  };

  it('asks for the wildcard name', () => {
    const q = nbstatQuery();
    expect(q.length).toBe(50);
    expect(q.subarray(13, 15).toString()).toBe('CK');
  });
  it('reads the computer name (not the workgroup) and MAC', () => {
    expect(parseNbstat(reply([0x3c, 0x7c, 0x3f, 0x1a, 0x22, 0x9e]))).toEqual({ name: 'STUDIO-PC', mac: '3c:7c:3f:1a:22:9e' });
  });
  it('ignores an all-zero MAC (Samba) and junk', () => {
    expect(parseNbstat(reply([0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(parseNbstat(Buffer.from([1, 2, 3]))).toBeNull();
  });
});
