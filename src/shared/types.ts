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
  /** How long the last wake took, from the wake signal to the computer answering (ms). */
  lastBootMs?: number | null;
  createdAt: number;
  /** The folder on the device that files were last sent to ("~/Desktop" until then). */
  sendDir?: string;
  /** What it runs, for shutdown/restart and setup. Unset means Linux (every device was, before Windows support). */
  system?: OsKind;
  /**
   * The UEFI boot entry that starts this system ("0000"), for a computer with more than one system. Cards with the
   * same MAC address and a boot entry are one computer: Connect on one restarts the computer into it.
   */
  bootEntry?: string;
};

export type OsKind = 'linux' | 'windows';

/** What the UI receives: the device plus facts about its secrets (never the secrets). */
export type DeviceView = Device & { hasRdpPassword: boolean; hasHostKey: boolean };

export type DeviceInput = Partial<Pick<Device, 'name' | 'mac' | 'host' | 'rdpUser' | 'sshUser' | 'fullscreen' | 'system' | 'bootEntry'>> & {
  /** A new RDP password. Undefined keeps the saved one; '' removes it. */
  rdpPassword?: string;
};

export type Presence = 'online' | 'offline' | 'unknown';

export type ConnectPhase = 'checking' | 'waking' | 'switching' | 'booting' | 'opening' | 'connected' | 'error';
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
  /** The remote desktop window Knock opened to this device, while it's open. */
  session: RemoteSession | null;
  /** Round trip of the last check that got an answer (ms); null when only ping answered or it's down. */
  latency: number | null;
  /** When Knock saw it come online (null when it was already on as Knock started). */
  onlineSince: number | null;
  /** Why Knock can't check it right now (e.g. "Tailscale is off on this computer"); null when nothing's in the way. */
  blocked: string | null;
  /** For a computer with more than one system: the card of the system running instead of this one, by name. */
  otherSystem: string | null;
};

/** An open remote desktop window: since when, and whether it opened full screen. */
export type RemoteSession = { since: number; fullscreen: boolean };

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

export type Discovered = {
  ip: string;
  /** '' when neither the ARP table nor the computer itself told us. */
  mac: string;
  hostname: string | null;
  known: boolean;
  /** Which services answered: a device with any of these is a computer, the rest are phones, TVs, plugs… */
  rdp: boolean;
  ssh: boolean;
  smb: boolean;
};

/** The latest look around the local network (Knock scans in the background and on request). */
export type Scan = { at: number | null; scanning: boolean; found: Discovered[] };

/** Where the app update is. Nothing downloads until the user clicks Update. */
export type UpdateState =
  { kind: 'none' } | { kind: 'available'; version: string } | { kind: 'downloading'; version: string; percent: number } | { kind: 'ready'; version: string };

/** Files and folders on its way to a device. Runs one at a time per device; the rest wait as `queued`. */
export type TransferStatus = 'queued' | 'comparing' | 'sending' | 'paused' | 'done' | 'failed' | 'canceled';

export type Transfer = {
  id: string;
  deviceId: string;
  deviceName: string;
  /** "photos", "photos and 3 more" */
  label: string;
  /** The folder as chosen ("~/Desktop"), and where that is on the device once known. */
  dest: string;
  target: string | null;
  status: TransferStatus;
  /** Why it failed. */
  error: string | null;
  files: number;
  filesDone: number;
  /** Folders in what's sent, and how many have been checked on the device so far. */
  folders: number;
  checked: number;
  /** Files that were already there, unchanged. */
  skipped: number;
  bytes: number;
  bytesDone: number;
  /** Bytes a second, smoothed; 0 when not sending. */
  speed: number;
  current: string | null;
  createdAt: number;
  endedAt: number | null;
};

/** What a drop adds up to, before it's sent. */
export type Measure = { files: number; folders: number; bytes: number; items: { path: string; folder: boolean; bytes: number }[] };

export type WakeResult = { targets: string[]; packets: number };

/** The computer's UEFI boot entries, read from its Linux system (`efibootmgr`). */
export type BootEntries = {
  /** The card they were read through. */
  from: string;
  /** The entry the computer started from this time, and the order it tries them in (first = the default). */
  current: string | null;
  order: string[];
  entries: { id: string; name: string }[];
};

/** A computer on this computer's Tailscale network. */
export type TailscalePeer = {
  /** Its MagicDNS name ("studio"), or its host name when it has none. */
  name: string;
  /** The full MagicDNS name ("studio.tail1234.ts.net"); '' when MagicDNS is off. */
  dnsName: string;
  /** Its Tailscale IPv4 address (100.x.y.z). */
  ip: string;
  os: string;
  online: boolean;
  /** When Tailscale last saw it, for one that's offline; null when unknown. */
  lastSeen: number | null;
};

/**
 * Tailscale on this computer, read from the official app (Knock doesn't bundle it). `backend` is Tailscale's own
 * state ("Running", "Stopped", "NeedsLogin"…), null when Tailscale isn't installed or didn't answer.
 */
export type Tailscale = { installed: boolean; running: boolean; backend: string | null; self: TailscalePeer | null; peers: TailscalePeer[] };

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
  /** Brings the device's remote desktop window to the front. */
  showSession(id: string): Promise<void>;
  /** Reopens the device's remote desktop full screen or in a window. */
  reopenSession(id: string, fullscreen: boolean): Promise<void>;
  power(id: string, action: 'shutdown' | 'restart'): Promise<void>;
  /** Reads the computer's boot entries through whichever of its Linux cards is running. */
  bootEntries(id: string): Promise<BootEntries>;
  refresh(): Promise<void>;
  states(): Promise<StateMap>;
  discover(): Promise<Discovered[]>;
  /** The latest scan without starting one. */
  lastScan(): Promise<Scan>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  environment(): Promise<Environment>;
  createSshKey(): Promise<Environment>;
  pickFile(title: string): Promise<string | null>;
  importLegacy(): Promise<{ imported: number }>;
  openLogs(): Promise<void>;
  openExternal(url: string): Promise<void>;
  copy(text: string): Promise<void>;
  /** The path of a dropped file (the page itself can't see paths). */
  pathForFile(file: File): string;
  /** Asks for files (or, with `folder`, a folder) to send. */
  pickToSend(folder: boolean): Promise<string[]>;
  measure(paths: string[]): Promise<Measure>;
  /** Sends files and folders into `dest` on the device ("~/Desktop", "/srv/drop"…). */
  send(id: string, paths: string[], dest: string): Promise<Transfer>;
  transfers(): Promise<Transfer[]>;
  pauseTransfer(id: string): Promise<void>;
  resumeTransfer(id: string): Promise<void>;
  cancelTransfer(id: string): Promise<void>;
  /** Removes finished, failed and canceled transfers from the list. */
  clearTransfers(): Promise<void>;
  onTransfers(fn: (transfers: Transfer[]) => void): () => void;
  onState(fn: (states: StateMap) => void): () => void;
  onDevices(fn: (devices: DeviceView[]) => void): () => void;
  onCommand(fn: (cmd: string, arg?: string) => void): () => void;
  onScan(fn: (scan: Scan) => void): () => void;
  /** Tailscale on this computer, as last read. */
  tailscale(): Promise<Tailscale>;
  /** Opens Tailscale and connects it; fails with a sentence saying what to do when it can't. */
  startTailscale(): Promise<Tailscale>;
  onTailscale(fn: (tailscale: Tailscale) => void): () => void;
  updateState(): Promise<UpdateState>;
  onUpdate(fn: (state: UpdateState) => void): () => void;
  /** Downloads the update the header offers (only when the user asks). */
  downloadUpdate(): Promise<void>;
  /** Quits, installs the downloaded update and opens the new version. */
  installUpdate(): Promise<void>;
};
