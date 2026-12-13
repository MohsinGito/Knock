// Is a device up? TCP checks on the ports Knock uses, with ping as a fallback.
import { execFile } from 'node:child_process';
import { Socket } from 'node:net';

export const RDP_PORT = 3389;
export const SSH_PORT = 22;

/** 'open' — something listens; 'refused' — the host is up but nothing listens; 'down' — no answer. */
export type PortResult = 'open' | 'refused' | 'down';

export function checkPort(host: string, port: number, timeout = 1200): Promise<PortResult> {
  return new Promise((ok) => {
    const s = new Socket();
    let done = false;
    const finish = (r: PortResult) => {
      if (done) return;
      done = true;
      s.destroy();
      ok(r);
    };
    s.setTimeout(timeout);
    s.once('connect', () => finish('open'));
    s.once('timeout', () => finish('down'));
    s.once('error', (e: NodeJS.ErrnoException) => finish(e.code === 'ECONNREFUSED' ? 'refused' : 'down'));
    s.connect(port, host);
  });
}

export function pingArgs(host: string, platform = process.platform): string[] {
  if (platform === 'win32') return ['-n', '1', '-w', '1000', host];
  if (platform === 'darwin') return ['-c', '1', '-t', '1', host];
  return ['-c', '1', '-W', '1', host];
}

export function ping(host: string): Promise<boolean> {
  return new Promise((ok) => {
    execFile('ping', pingArgs(host), { timeout: 3000, windowsHide: true }, (err) => ok(!err));
  });
}

export type Probe = { online: boolean; rdp: boolean; ssh: boolean };

export async function probe(host: string): Promise<Probe> {
  const [rdp, ssh] = await Promise.all([checkPort(host, RDP_PORT), checkPort(host, SSH_PORT)]);
  const answered = rdp !== 'down' || ssh !== 'down';
  const online = answered || (await ping(host));
  return { online, rdp: rdp === 'open', ssh: ssh === 'open' };
}
