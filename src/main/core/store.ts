// Knock's data, all in the OS app-data folder (never next to the code):
//   devices.json     the device list
//   settings.json    preferences
//   secrets.json     RDP passwords, encrypted with the OS keychain (Electron safeStorage)
//   known-hosts.json SSH host key fingerprints, trusted on first use
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Device, Settings } from '@shared/types';

export type Cipher = { available(): Promise<boolean>; encrypt(plain: string): Promise<string>; decrypt(sealed: string): Promise<string> };

type Files = { devices: Device[]; settings: Partial<Settings>; secrets: Record<string, string>; hosts: Record<string, string> };

function readJson<T>(path: string, fallback: T): T {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(path: string, value: unknown) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

export class Store {
  private data: Files;
  private paths: Record<keyof Files, string>;

  constructor(
    readonly dir: string,
    private cipher: Cipher,
    private defaults: Settings,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.paths = {
      devices: join(dir, 'devices.json'),
      settings: join(dir, 'settings.json'),
      secrets: join(dir, 'secrets.json'),
      hosts: join(dir, 'known-hosts.json'),
    };
    this.data = {
      devices: readJson(this.paths.devices, []),
      settings: readJson(this.paths.settings, {}),
      secrets: readJson(this.paths.secrets, {}),
      hosts: readJson(this.paths.hosts, {}),
    };
  }

  get isNew() {
    return !existsSync(this.paths.devices);
  }

  private save(key: keyof Files) {
    writeJson(this.paths[key], this.data[key]);
  }

  // ---- devices ----
  devices(): Device[] {
    return this.data.devices.map((d) => ({ ...d }));
  }

  device(id: string): Device | undefined {
    const d = this.data.devices.find((x) => x.id === id);
    return d && { ...d };
  }

  addDevice(d: Omit<Device, 'id' | 'createdAt' | 'lastWake'> & Partial<Pick<Device, 'id' | 'lastWake'>>): Device {
    const device: Device = { lastWake: null, ...d, id: d.id && !this.device(d.id) ? d.id : randomUUID().slice(0, 8), createdAt: Date.now() };
    this.data.devices.push(device);
    this.save('devices');
    return { ...device };
  }

  updateDevice(id: string, patch: Partial<Device>): Device {
    const d = this.data.devices.find((x) => x.id === id);
    if (!d) throw new Error('That device no longer exists.');
    Object.assign(d, patch, { id });
    this.save('devices');
    return { ...d };
  }

  removeDevice(id: string) {
    this.data.devices = this.data.devices.filter((d) => d.id !== id);
    delete this.data.secrets[`rdp:${id}`];
    delete this.data.hosts[id];
    this.save('devices');
    this.save('secrets');
    this.save('hosts');
  }

  // ---- secrets ----
  hasPassword(id: string) {
    return !!this.data.secrets[`rdp:${id}`];
  }

  async password(id: string): Promise<string | null> {
    const sealed = this.data.secrets[`rdp:${id}`];
    if (!sealed) return null;
    try {
      return await this.cipher.decrypt(sealed);
    } catch {
      return null;
    }
  }

  async setPassword(id: string, password: string) {
    if (!password) delete this.data.secrets[`rdp:${id}`];
    else {
      if (!(await this.cipher.available())) throw new Error("This computer's keychain isn't available, so Knock can't store the password safely.");
      this.data.secrets[`rdp:${id}`] = await this.cipher.encrypt(password);
    }
    this.save('secrets');
  }

  // ---- SSH host keys ----
  hostKey(id: string): string | undefined {
    return this.data.hosts[id];
  }

  setHostKey(id: string, fingerprint: string | null) {
    if (fingerprint) this.data.hosts[id] = fingerprint;
    else delete this.data.hosts[id];
    this.save('hosts');
  }

  // ---- settings ----
  settings(): Settings {
    return { ...this.defaults, ...this.data.settings };
  }

  setSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save('settings');
    return this.settings();
  }
}
