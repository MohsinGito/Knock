// Wake-on-LAN: the magic packet, sent to every broadcast address this machine can reach.
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import type { WakeResult } from '@shared/types';

const PORTS = [9, 7];

export function magicPacket(mac: string): Buffer {
  const bytes = Buffer.from(mac.replace(/[^0-9a-f]/gi, ''), 'hex');
  if (bytes.length !== 6) throw new Error(`Bad MAC address: ${mac}`);
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)]);
}

/** The directed broadcast address of an IPv4 address and netmask (192.168.1.20/255.255.255.0 → 192.168.1.255). */
export function broadcastOf(address: string, netmask: string): string {
  const a = address.split('.').map(Number);
  const m = netmask.split('.').map(Number);
  return a.map((o, i) => (o | (~m[i] & 255)) & 255).join('.');
}

export function broadcastAddresses(): string[] {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && i.netmask !== '255.255.255.255') out.add(broadcastOf(i.address, i.netmask));
    }
  }
  return [...out].sort();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends the packet a few times to every broadcast address on ports 9 and 7 (WoL is fire-and-forget UDP). */
export async function wake(mac: string, rounds = 3): Promise<WakeResult> {
  const packet = magicPacket(mac);
  const targets = broadcastAddresses();
  const socket = createSocket({ type: 'udp4', reuseAddr: true });
  await new Promise<void>((ok, bad) => {
    socket.once('error', bad);
    socket.bind(() => {
      socket.setBroadcast(true);
      ok();
    });
  });
  let packets = 0;
  try {
    for (let r = 0; r < rounds; r++) {
      for (const ip of targets) {
        for (const port of PORTS) {
          const sent = await new Promise<boolean>((ok) => socket.send(packet, port, ip, (err) => ok(!err)));
          if (sent) packets++;
        }
      }
      if (r < rounds - 1) await sleep(150);
    }
  } finally {
    socket.close();
  }
  if (!packets) throw new Error('No wake packet could be sent. Is this computer connected to a network?');
  return { targets, packets };
}
