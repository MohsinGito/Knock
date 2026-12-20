import { execFileSync } from 'node:child_process';
import type { DeviceState, DeviceView } from '@shared/types';
import { describe, expect, it } from 'vitest';
import { parseEfiboot, powerCommand, switchCommand } from '../src/main/core/ssh';
import { normalizeBootEntry } from '../src/main/core/validate';
import { planFor } from '../src/renderer/lib/plan';
import { linuxSudoers, windowsAuthorize } from '../src/renderer/lib/setup';

// What `efibootmgr` prints on a dual-boot computer (made-up device paths).
const EFIBOOT = [
  'BootCurrent: 0002',
  'Timeout: 1 seconds',
  'BootOrder: 0002,0000,0003',
  'Boot0000* Windows Boot Manager\tHD(1,GPT,00000000-0000-0000-0000-000000000001,0x800,0x32000)/\\EFI\\Microsoft\\Boot\\bootmgfw.efi',
  'Boot0002* Fedora\tHD(1,GPT,00000000-0000-0000-0000-000000000001,0x800,0x32000)/\\EFI\\fedora\\shimx64.efi',
  'Boot0003  UEFI OS  HD(2,GPT,00000000-0000-0000-0000-000000000002)',
  'Boot000a* ubuntu',
].join('\n');

describe('boot entries', () => {
  it('reads the order, the current entry and each entry name', () => {
    const b = parseEfiboot(EFIBOOT);
    expect(b.current).toBe('0002');
    expect(b.order).toEqual(['0002', '0000', '0003']);
    expect(b.entries).toEqual([
      { id: '0000', name: 'Windows Boot Manager' },
      { id: '0002', name: 'Fedora' },
      { id: '0003', name: 'UEFI OS' },
      { id: '000A', name: 'ubuntu' },
    ]);
  });
  it('reads nothing from a computer without UEFI entries', () => {
    expect(parseEfiboot('EFI variables are not supported on this system.')).toEqual({ current: null, order: [], entries: [] });
  });
  it('normalizes entry numbers as efibootmgr writes them', () => {
    expect(normalizeBootEntry('0')).toBe('0000');
    expect(normalizeBootEntry(' boot000a ')).toBe('000A');
    expect(normalizeBootEntry('')).toBe('');
    expect(() => normalizeBootEntry('12345')).toThrow(/4 hex digits/);
    expect(() => normalizeBootEntry('00; reboot')).toThrow();
  });
});

describe('switching systems', () => {
  it('Linux sets the next boot, then restarts; only when setting it worked', () => {
    expect(switchCommand('linux', '0000')).toBe('sudo -n efibootmgr --bootnext 0000 >/dev/null && sudo -n systemctl reboot');
    expect(switchCommand(undefined, '000A')).toContain('--bootnext 000A');
  });
  it('Windows only restarts (its first boot choice starts)', () => {
    expect(switchCommand('windows', '0002')).toBe('shutdown /r /t 0');
  });
  it('power commands follow the system', () => {
    expect(powerCommand(undefined, 'shutdown')).toBe('sudo -n systemctl poweroff');
    expect(powerCommand('linux', 'restart')).toBe('sudo -n systemctl reboot');
    expect(powerCommand('windows', 'shutdown')).toBe('shutdown /s /t 0');
    expect(powerCommand('windows', 'restart')).toBe('shutdown /r /t 0');
  });
});

describe('setup commands', () => {
  it('the sudoers rule allows exactly the commands Knock runs, and is checked before it is installed', () => {
    const plain = linuxSudoers();
    expect(plain).toContain('NOPASSWD: /usr/bin/systemctl poweroff, /usr/bin/systemctl reboot"');
    expect(plain).toMatch(/visudo -cqf "\$f" && sudo install -m 440 "\$f" \/etc\/sudoers\.d\/knock/);
    const boot = linuxSudoers(['0000', '000A']);
    expect(boot).toContain('/usr/bin/systemctl reboot, $EFI --bootnext 0000, $EFI --bootnext 000A"');
    expect(boot).toMatch(/^EFI=.*command -v efibootmgr\) && \[ -n "\$EFI" \] && /);
  });
  it.skipIf(process.platform === 'win32')('the sudoers command is valid shell', () => {
    for (const cmd of [linuxSudoers(), linuxSudoers(['0000'])]) expect(() => execFileSync('sh', ['-n', '-c', cmd])).not.toThrow();
  });
  it("Windows gets Knock's key in the administrators' key file, once", () => {
    const cmd = windowsAuthorize('ssh-ed25519 AAAA knock');
    expect(cmd).toContain('administrators_authorized_keys');
    expect(cmd).toContain("-Pattern 'ssh-ed25519 AAAA knock'");
    expect(cmd).toContain("/grant '*S-1-5-32-544:F' /grant 'SYSTEM:F'");
  });
});

const device = (over: Partial<DeviceView> = {}): DeviceView => ({
  id: 'w',
  name: 'Windows PC',
  mac: 'aa:bb:cc:dd:ee:ff',
  host: '100.101.0.3',
  rdpUser: 'me',
  sshUser: 'me',
  fullscreen: true,
  lastWake: null,
  createdAt: 0,
  hasRdpPassword: true,
  hasHostKey: true,
  system: 'windows',
  bootEntry: '0000',
  ...over,
});

const state = (over: Partial<DeviceState> = {}): DeviceState => ({
  presence: 'offline',
  rdp: false,
  ssh: false,
  checkedAt: 0,
  activity: null,
  session: null,
  latency: null,
  onlineSince: null,
  blocked: null,
  otherSystem: null,
  ...over,
});

const ready = { remoteDesktop: true, sshKey: true };

describe('a system that is not running', () => {
  it('says which system runs instead and offers to switch', () => {
    const p = planFor(device(), state({ otherSystem: 'Linux PC' }), ready);
    expect(p.status).toBe('Not running · Linux PC is running');
    expect(p.primary).toMatchObject({ id: 'connect', label: 'Switch & connect' });
    expect(p.secondary).toEqual([]);
  });
  it('shows the restart as its own steps while switching', () => {
    const activity = { kind: 'connect', phase: 'switching', message: 'Starting Windows PC…', at: 0, busy: true } as const;
    expect(planFor(device(), state({ activity }), ready).progress).toEqual({ steps: ['Checking', 'Restarting', 'Starting up', 'Opening'], index: 1 });
  });
});
