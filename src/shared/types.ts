// Types shared by the main process, the preload bridge and the UI.

export type Device = {
  id: string;
  name: string;
  mac: string;
  /** IPv4 address or hostname on the local network. Empty when only waking is wanted. */
  host: string;
  rdpUser: string;
  sshUser: string;
  /** Open remote desktop full screen (otherwise a window). */
  fullscreen: boolean;
  lastWake: number | null;
  createdAt: number;
};

/** What the UI receives: the device plus facts about its secrets (never the secrets). */
export type DeviceView = Device & { hasRdpPassword: boolean; hasHostKey: boolean };

export type DeviceInput = Partial<Pick<Device, 'name' | 'mac' | 'host' | 'rdpUser' | 'sshUser' | 'fullscreen'>> & {
  /** A new RDP password. Undefined keeps the saved one; '' removes it. */
  rdpPassword?: string;
};

export type Presence = 'online' | 'offline' | 'unknown';

export type ConnectPhase = 'checking' | 'waking' | 'booting' | 'opening' | 'connected' | 'error';
export type ActivityKind = 'connect' | 'wake' | 'shutdown' | 'restart';

/** Something in progress (or just finished) on a device. `busy` while it runs; errors linger briefly. */
export type Activity = { kind: ActivityKind; phase: ConnectPhase | 'sent'; message: string; at: number; busy: boolean };

export type DeviceState = {
  presence: Presence;
  /** Which services answered on the last check. */
  rdp: boolean;
  ssh: boolean;
  checkedAt: number | null;
  activity: Activity | null;
  /** A remote desktop window Knock opened to this device is still open. */
  session: boolean;
};

export type StateMap = Record<string, DeviceState>;

export type Settings = {
  /** Path to the SSH private key used for shutdown/restart. */
  sshKeyPath: string;
  /** FreeRDP executable; empty means detect. */
  freerdpPath: string;
  launchAtLogin: boolean;
  showInMenuBar: boolean;
  notifications: boolean;
  /** Seconds to wait for a woken computer to accept remote desktop. */
  bootTimeout: number;
  /** Seconds between status checks. */
  pollInterval: number;
};

export type Environment = {
  version: string;
  platform: NodeJS.Platform;
  freerdp: string | null;
  sshKey: { path: string; exists: boolean; publicKey: string | null };
  dataDir: string;
};

export type Discovered = { ip: string; mac: string; hostname: string | null; known: boolean };

export type WakeResult = { targets: string[]; packets: number };

/** Every request the UI can make of the main process. */
export type KnockApi = {
  platform: NodeJS.Platform;
  listDevices(): Promise<DeviceView[]>;
  addDevice(input: DeviceInput): Promise<DeviceView>;
  updateDevice(id: string, input: DeviceInput): Promise<DeviceView>;
  removeDevice(id: string): Promise<void>;
  forgetHostKey(id: string): Promise<void>;
  wake(id: string): Promise<WakeResult>;
  wakeMac(mac: string): Promise<WakeResult>;
  connect(id: string): Promise<void>;
  disconnect(id: string): Promise<void>;
  power(id: string, action: 'shutdown' | 'restart'): Promise<void>;
  refresh(): Promise<void>;
  states(): Promise<StateMap>;
  discover(): Promise<Discovered[]>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  environment(): Promise<Environment>;
  createSshKey(): Promise<Environment>;
  pickFile(title: string): Promise<string | null>;
  importLegacy(): Promise<{ imported: number }>;
  openLogs(): Promise<void>;
  openExternal(url: string): Promise<void>;
  copy(text: string): Promise<void>;
  onState(fn: (states: StateMap) => void): () => void;
  onDevices(fn: (devices: DeviceView[]) => void): () => void;
  onCommand(fn: (cmd: string, arg?: string) => void): () => void;
};
