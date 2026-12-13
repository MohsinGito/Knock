// "Find devices": nudge every address on the local /24 so the OS learns its MAC, then read the ARP table.
import { execFile } from 'node:child_process';
import { reverse } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import type { Discovered } from '@shared/types';
import { checkPort } from './probe';

const MAC = /\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i;
const IP = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/;

const padMac = (m: string) =>
  m
    .split(/[:-]/)
    .map((p) => p.padStart(2, '0'))
    .join(':')
    .toLowerCase();

/** IP→MAC pairs from `arp -a` (macOS, Windows), `ip neigh` or /proc/net/arp (Linux). Skips broadcast and multicast. */
export function parseArp(text: string): { ip: string; mac: string }[] {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const ip = line.match(IP)?.[1];
    const raw = line.match(MAC)?.[1];
    if (!ip || !raw || /incomplete|FAILED/i.test(line)) continue;
    const mac = padMac(raw);
    const first = Number(ip.split('.')[0]);
    const multicast = Number.parseInt(mac.slice(0, 2), 16) & 1;
    if (mac === '00:00:00:00:00:00' || multicast || ip.endsWith('.255') || first >= 224) continue;
    out.set(ip, mac);
  }
  return [...out].map(([ip, mac]) => ({ ip, mac }));
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((ok) => execFile(cmd, args, { timeout: 5000, windowsHide: true }, (_e, stdout) => ok(String(stdout ?? ''))));
}

async function arpTable(): Promise<string> {
  if (process.platform === 'linux') {
    const neigh = await run('ip', ['neigh']);
    return neigh || (await readFile('/proc/net/arp', 'utf8').catch(() => ''));
  }
  return run('arp', ['-a']);
}

/** Every host address on this machine's IPv4 networks, capped at a /24 per interface. */
export function localHosts(): string[] {
  const hosts = new Set<string>();
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const [a, b, c] = i.address.split('.');
      for (let d = 1; d < 255; d++) if (`${a}.${b}.${c}.${d}` !== i.address) hosts.add(`${a}.${b}.${c}.${d}`);
    }
  }
  return [...hosts];
}

async function sweep(hosts: string[], concurrency = 64) {
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < hosts.length) await checkPort(hosts[next++], 445, 350);
    }),
  );
}

async function nameOf(ip: string): Promise<string | null> {
  const timeout = new Promise<null>((ok) => setTimeout(() => ok(null), 800));
  const lookup = reverse(ip)
    .then((n) => n[0]?.replace(/\.$/, '') ?? null)
    .catch(() => null);
  return Promise.race([lookup, timeout]);
}

export async function discover(knownMacs: Set<string>): Promise<Discovered[]> {
  await sweep(localHosts());
  const pairs = parseArp(await arpTable());
  const named = await Promise.all(pairs.map(async (p) => ({ ...p, hostname: await nameOf(p.ip), known: knownMacs.has(p.mac) })));
  return named.sort((x, y) => Number(x.known) - Number(y.known) || x.ip.localeCompare(y.ip, undefined, { numeric: true }));
}
