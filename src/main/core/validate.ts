// Input checks. Pure functions, unit tested.
import { isIP } from 'node:net';

export class UserError extends Error {}

export function normalizeMac(mac: string | undefined): string {
  const clean = (mac ?? '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 12) throw new UserError('A MAC address has 12 hex digits, like a1:b2:c3:d4:e5:f6.');
  return clean.toLowerCase().match(/../g)!.join(':');
}

const HOSTNAME = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.?$/;

/** An IPv4 address or a hostname (e.g. `studio.local`). Empty is allowed. */
export function normalizeHost(host: string | undefined): string {
  const h = (host ?? '').trim();
  if (!h) return '';
  if (isIP(h) === 4) return h;
  if (/^[\d.]+$/.test(h) || !HOSTNAME.test(h)) throw new UserError(`Not a valid IPv4 address or hostname: ${h}`);
  return h;
}

/** A UEFI boot entry number ("0", "000a", "Boot000A") as efibootmgr writes it ("000A"); '' for none. */
export function normalizeBootEntry(entry: string | undefined): string {
  const e = (entry ?? '').trim().replace(/^boot/i, '');
  if (!e) return '';
  if (!/^[0-9a-f]{1,4}$/i.test(e)) throw new UserError(`Not a boot entry: ${entry}. It's 4 hex digits, like 0000.`);
  return e.toUpperCase().padStart(4, '0');
}

/** A Linux or Windows account name. Windows allows `DOMAIN\user` and `user@domain`. */
export function normalizeUser(user: string | undefined, label: string): string {
  const u = (user ?? '').trim();
  if (u && !/^[A-Za-z0-9_][A-Za-z0-9_.@\\-]{0,63}$/.test(u)) throw new UserError(`Not a valid ${label}: ${u}`);
  return u;
}

export function normalizeName(name: string | undefined): string {
  const n = (name ?? '').trim();
  if (!n) throw new UserError('Give the device a name.');
  if (n.length > 60) throw new UserError('Keep the name under 60 characters.');
  return n;
}
