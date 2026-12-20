// Small facts about the network shared by the engine and the UI. No Node imports: the UI uses these too.
import type { Discovered, TailscalePeer } from './types';

/** Is it a computer Knock can do something with? Anything answering remote desktop, SSH or file sharing counts. */
export const isComputer = (d: Pick<Discovered, 'rdp' | 'ssh' | 'smb'>) => d.rdp || d.ssh || d.smb;

/** The four numbers of a dotted IPv4 address, or null. */
function octets(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  const n = m ? m.slice(1).map(Number) : [];
  return n.length === 4 && n.every((x) => x <= 255) ? n : null;
}

/**
 * Is this address reached through Tailscale? Tailscale gives every computer an address in 100.64.0.0/10 and a
 * MagicDNS name under ts.net; a short MagicDNS name ("studio") counts when it's one of `peers`.
 */
export function onTailnet(host: string, peers: Pick<TailscalePeer, 'name' | 'dnsName'>[] = []): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  const ip = octets(h);
  if (ip) return ip[0] === 100 && ip[1] >= 64 && ip[1] <= 127;
  if (h.endsWith('.ts.net')) return true;
  return peers.some((p) => p.name.toLowerCase() === h || p.dnsName.toLowerCase() === h);
}
