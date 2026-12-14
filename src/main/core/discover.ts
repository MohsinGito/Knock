// "Find devices": knock on remote desktop, SSH and file sharing at every address on the local /24.
// Whatever answers is there. A MAC address (needed to wake it) comes from the ARP table, or, where the
// OS keeps that table from apps (recent macOS does), from the computer itself over NetBIOS.
import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { reverse } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { isComputer } from '@shared/net';
import type { Discovered } from '@shared/types';
import { checkPort, type PortResult, RDP_PORT, SSH_PORT } from './probe';

const SMB_PORT = 445;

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
  // -n: no name lookups. Without it macOS resolves every entry, which can outlast the timeout and
  // return nothing at all; names come from nameOf() instead. Windows' arp never looks names up.
  return run('arp', process.platform === 'win32' ? ['-a'] : ['-an']);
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

type Ports = { rdp: PortResult; ssh: PortResult; smb: PortResult };

/** Knocks on the three ports at every address (which also fills the ARP table). Returns who answered. */
async function sweep(hosts: string[], concurrency = 96): Promise<Map<string, Ports>> {
  const out = new Map<string, Ports>();
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < hosts.length) {
        const ip = hosts[next++];
        const [rdp, ssh, smb] = await Promise.all([checkPort(ip, RDP_PORT, 400), checkPort(ip, SSH_PORT, 400), checkPort(ip, SMB_PORT, 400)]);
        if (rdp !== 'down' || ssh !== 'down' || smb !== 'down') out.set(ip, { rdp, ssh, smb });
      }
    }),
  );
  return out;
}

// ---------- NetBIOS node status (UDP 137): a Windows PC's name and MAC, straight from it ----------

/** A node status request for the wildcard name "*". */
export function nbstatQuery(id = 0x4b4e): Buffer {
  const name = Buffer.alloc(34);
  name[0] = 0x20;
  const raw = Buffer.alloc(16);
  raw[0] = 0x2a; // '*', then 15 zero bytes
  for (let i = 0; i < 16; i++) {
    name[1 + i * 2] = 0x41 + (raw[i] >> 4);
    name[2 + i * 2] = 0x41 + (raw[i] & 0x0f);
  }
  name[33] = 0;
  const header = Buffer.from([id >> 8, id & 0xff, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([header, name, Buffer.from([0x00, 0x21, 0x00, 0x01])]);
}

/** The computer's name and MAC from a node status reply; null when it doesn't parse or has no MAC. */
export function parseNbstat(buf: Buffer): { name: string | null; mac: string } | null {
  try {
    let off = 12;
    if (buf.length < off + 1) return null;
    if ((buf[off] & 0xc0) === 0xc0) off += 2;
    else {
      // Walk the name's labels; a reply cut short ends the walk instead of looping forever.
      while (off < buf.length && buf[off] !== 0) off += buf[off] + 1;
      off += 1;
    }
    off += 10; // type, class, TTL, data length
    if (off >= buf.length) return null;
    const count = buf[off];
    off += 1;
    if (off + count * 18 + 6 > buf.length) return null;
    let name: string | null = null;
    for (let i = 0; i < count; i++) {
      const entry = buf.subarray(off + i * 18, off + i * 18 + 18);
      const suffix = entry[15];
      const group = (entry.readUInt16BE(16) & 0x8000) !== 0;
      if (!name && suffix === 0x00 && !group) name = entry.subarray(0, 15).toString('latin1').trim() || null;
    }
    const macBytes = buf.subarray(off + count * 18, off + count * 18 + 6);
    if (macBytes.length < 6 || macBytes.every((b) => b === 0)) return null;
    const mac = [...macBytes].map((b) => b.toString(16).padStart(2, '0')).join(':');
    return { name, mac };
  } catch {
    return null;
  }
}

function nbstat(ip: string, timeout = 800): Promise<{ name: string | null; mac: string } | null> {
  return new Promise((ok) => {
    const sock = createSocket('udp4');
    const done = (r: { name: string | null; mac: string } | null) => {
      clearTimeout(timer);
      sock.close();
      ok(r);
    };
    const timer = setTimeout(() => done(null), timeout);
    sock.on('error', () => done(null));
    sock.on('message', (msg) => done(parseNbstat(msg)));
    sock.send(nbstatQuery(), 137, ip, (e) => e && done(null));
  });
}

async function nameOf(ip: string): Promise<string | null> {
  const timeout = new Promise<null>((ok) => setTimeout(() => ok(null), 800));
  const lookup = reverse(ip)
    .then((n) => n[0]?.replace(/\.$/, '') ?? null)
    .catch(() => null);
  return Promise.race([lookup, timeout]);
}

/** `known`: the MACs and addresses of saved computers. */
export async function discover(known: { macs: Set<string>; hosts: Set<string> }): Promise<Discovered[]> {
  const answered = await sweep(localHosts());
  const arp = new Map(parseArp(await arpTable()).map((p) => [p.ip, p.mac]));
  // Everything that answered, plus anything the ARP table knows about (phones, TVs… where it's readable).
  const ips = new Set([...answered.keys(), ...arp.keys()]);
  const found = await Promise.all(
    [...ips].map(async (ip): Promise<Discovered> => {
      const ports = answered.get(ip);
      const rdp = ports?.rdp === 'open';
      const ssh = ports?.ssh === 'open';
      const smb = ports?.smb === 'open';
      const [dns, nb] = await Promise.all([nameOf(ip), arp.has(ip) || !(rdp || ssh || smb) ? null : nbstat(ip)]);
      const mac = arp.get(ip) ?? nb?.mac ?? '';
      return { ip, mac, hostname: dns ?? nb?.name ?? null, known: (!!mac && known.macs.has(mac)) || known.hosts.has(ip), rdp, ssh, smb };
    }),
  );
  return found.sort(
    (x, y) => Number(x.known) - Number(y.known) || Number(isComputer(y)) - Number(isComputer(x)) || x.ip.localeCompare(y.ip, undefined, { numeric: true }),
  );
}
