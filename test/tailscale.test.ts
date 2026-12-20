import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTailnet } from '@shared/net';
import { afterEach, describe, expect, it } from 'vitest';
import { findTailscale, parseStatus, readTailscale, startTailscale } from '../src/main/core/tailscale';

// What `tailscale status --json` prints, trimmed to the fields Knock reads. Made-up names and addresses.
const STATUS = (backend: string) =>
  JSON.stringify({
    BackendState: backend,
    Self: {
      HostName: 'My Laptop',
      DNSName: 'my-laptop.tail0000.ts.net.',
      OS: 'macOS',
      TailscaleIPs: ['100.101.0.1', 'fd7a:115c:a1e0::1'],
      Online: true,
      LastSeen: '0001-01-01T00:00:00Z',
    },
    Peer: {
      'nodekey:b': {
        HostName: 'studio',
        DNSName: 'studio.tail0000.ts.net.',
        OS: 'linux',
        TailscaleIPs: ['fd7a:115c:a1e0::2', '100.101.0.2'],
        Online: false,
        LastSeen: '2026-01-02T03:04:05Z',
      },
      'nodekey:a': { HostName: 'DESKTOP-1', DNSName: 'attic.tail0000.ts.net.', OS: 'windows', TailscaleIPs: ['100.101.0.3'], Online: true },
      'nodekey:c': { HostName: 'no-ip', TailscaleIPs: [] },
    },
  });

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A stand-in `tailscale` CLI: prints the state kept in a file; `up` behaves as `upScript` says. */
function fakeCli(o: { backend: string; upScript?: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'knock-ts-'));
  dirs.push(dir);
  const state = join(dir, 'backend');
  writeFileSync(state, o.backend);
  const bin = join(dir, 'tailscale');
  writeFileSync(
    bin,
    `#!/bin/sh
# Like the macOS app's binary: without TAILSCALE_BE_CLI (and no terminal) it isn't the CLI.
if [ "$TAILSCALE_BE_CLI" != 1 ]; then echo "The Tailscale GUI failed to start"; exit 0; fi
if [ "$1" = status ]; then
  b=$(cat "${state}")
  printf '{"BackendState":"%s","Peer":{}}' "$b"
  [ "$b" = Running ] || exit 1
  exit 0
fi
if [ "$1" = up ]; then
${o.upScript ?? `echo Running > "${state}"`}
fi
`,
  );
  chmodSync(bin, 0o755);
  return { dir, bin };
}

describe('tailscale status', () => {
  it('reads the state and the computers on the tailnet', () => {
    const t = parseStatus(STATUS('Running'));
    expect(t).toMatchObject({ installed: true, running: true, backend: 'Running' });
    expect(t.self).toMatchObject({ name: 'my-laptop', ip: '100.101.0.1', lastSeen: null });
    // Sorted by name, IPv4 only, MagicDNS name over host name, and no computer without an address.
    expect(t.peers.map((p) => [p.name, p.ip, p.online])).toEqual([
      ['attic', '100.101.0.3', true],
      ['studio', '100.101.0.2', false],
    ]);
    expect(t.peers[1]).toMatchObject({ dnsName: 'studio.tail0000.ts.net', os: 'linux', lastSeen: Date.parse('2026-01-02T03:04:05Z') });
  });
  it('is not running unless Tailscale says Running', () => {
    expect(parseStatus(STATUS('Stopped')).running).toBe(false);
    expect(parseStatus(STATUS('NeedsLogin'))).toMatchObject({ running: false, backend: 'NeedsLogin' });
    expect(parseStatus('{}')).toMatchObject({ installed: true, running: false, backend: null, peers: [] });
  });
});

describe('tailnet addresses', () => {
  const peers = [{ name: 'studio', dnsName: 'studio.tail0000.ts.net' }];
  it('knows Tailscale addresses and MagicDNS names', () => {
    expect(onTailnet('100.64.0.1')).toBe(true);
    expect(onTailnet('100.127.255.254')).toBe(true);
    expect(onTailnet('studio.tail0000.ts.net.')).toBe(true);
    expect(onTailnet('STUDIO', peers)).toBe(true);
  });
  it('leaves home-network addresses and other names alone', () => {
    expect(onTailnet('100.63.255.255')).toBe(false);
    expect(onTailnet('100.128.0.1')).toBe(false);
    expect(onTailnet('192.168.1.20')).toBe(false);
    expect(onTailnet('studio.local', peers)).toBe(false);
    expect(onTailnet('studio')).toBe(false);
    expect(onTailnet('')).toBe(false);
  });
});

// The stand-in CLI is a shell script, which Windows can't run.
describe.skipIf(process.platform === 'win32')('tailscale CLI', () => {
  it('finds the CLI in a known place or on PATH, or not at all', () => {
    const { dir, bin } = fakeCli({ backend: 'Running' });
    expect(findTailscale('linux', '', [bin])).toBe(bin);
    expect(findTailscale('linux', dir, [])).toBe(bin);
    expect(findTailscale('linux', '', [join(dir, 'missing')])).toBeNull();
  });
  it('reads a stopped Tailscale even though the CLI exits with an error', async () => {
    const { bin } = fakeCli({ backend: 'Stopped' });
    expect(await readTailscale(bin)).toMatchObject({ installed: true, running: false, backend: 'Stopped' });
    expect(await readTailscale(null)).toMatchObject({ installed: false, running: false });
  });
  it('connects a stopped Tailscale with `tailscale up`', async () => {
    const { bin } = fakeCli({ backend: 'Stopped' });
    expect(await startTailscale(bin, 'linux')).toMatchObject({ running: true });
  });
  it('never starts a sign-in: it says to sign in instead', async () => {
    const { bin } = fakeCli({ backend: 'NeedsLogin', upScript: 'echo "To authenticate, visit: https://login.example" ; sleep 30' });
    await expect(startTailscale(bin, 'linux')).rejects.toThrow(/sign in/);
  });
  it('says when starting Tailscale needs an administrator', async () => {
    const { bin } = fakeCli({ backend: 'Stopped', upScript: 'echo "Access denied: prefs write access denied" >&2; exit 1' });
    await expect(startTailscale(bin, 'linux')).rejects.toThrow(/sudo tailscale up/);
  });
});
