// Knock's engine: devices, live status, and the wake → boot → remote desktop flow. Electron-free, so it's testable.
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { basename, join } from 'node:path';
import { bytes, count } from '@shared/format';
import { onTailnet } from '@shared/net';
import type {
  Activity,
  ActivityKind,
  BootEntries,
  Device,
  DeviceInput,
  DeviceState,
  DeviceView,
  Measure,
  Scan,
  StateMap,
  Tailscale,
  Transfer,
} from '@shared/types';
import { discover } from './discover';
import { checkPort, probe, RDP_PORT, SSH_PORT } from './probe';
import {
  type AppHome,
  closeSession,
  deviceApp,
  findFreerdp,
  focusSession,
  launchFreerdp,
  launchMstsc,
  rdpArgs,
  rdpError,
  removeDeviceApp,
  type Screen,
  sessionInfo,
} from './rdp';
import { HostKeyMismatch, type PowerAction, parseEfiboot, power, powerCommand, read, switchCommand, type Target } from './ssh';
import type { Store } from './store';
import { findTailscale, NO_TAILSCALE, readTailscale, startTailscale } from './tailscale';
import { connectRemote, normalizeDest, planOf, type Remote, Stopped, send } from './transfer';
import { normalizeBootEntry, normalizeHost, normalizeMac, normalizeName, normalizeUser, UserError } from './validate';
import { wake } from './wol';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WATCH_MS = 180_000; // how long a wake / shutdown / restart is followed before giving up
const ERROR_MS = 60_000; // how long a failure stays on the card
const RDP_GRACE_AWAKE_MS = 15_000; // already on when Connect was pressed: remote desktop should answer soon
const RDP_GRACE_BOOTED_MS = 90_000; // just booted: services can lag the network by a minute or so
const SCAN_FIRST_MS = 4_000; // the first background scan, once startup has settled
const SCAN_EVERY_MS = 10 * 60_000; // then a look around the network this often
const TRANSFER_TICK_MS = 250; // how often transfer progress goes to the UI
const SWITCH_BACK_MS = 60_000; // after restarting into another system: the old one answering again past this means it came back instead
export const DEFAULT_SEND_DIR = '~/Desktop';

export type Host = {
  logsDir: string;
  /** macOS: where each device's remote desktop app is made (see rdp.ts deviceApp). */
  apps?: AppHome | null;
  screen(): Screen;
  notify(title: string, body: string): void;
};

/** A transfer and what runs it. `stop` says why an abort happened. */
type Job = { view: Transfer; paths: string[]; abort: AbortController | null; stop: 'pause' | 'cancel' | null; lastSent: number; lastAt: number };

export class Knock extends EventEmitter {
  private state = new Map<string, DeviceState>();
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private wentOffline = new Set<string>(); // restarts seen going down
  private scanState: Scan = { at: null, scanning: false, found: [] };
  private scanning: Promise<Scan> | null = null;
  private scanTimer: NodeJS.Timeout | null = null;
  private jobs = new Map<string, Job>();
  private transferTimer: NodeJS.Timeout | null = null;
  private ts: Tailscale = NO_TAILSCALE;
  private tsStarting: Promise<Tailscale> | null = null;

  constructor(
    readonly store: Store,
    private host: Host,
  ) {
    super();
  }

  // ---------- views ----------
  view(d: Device): DeviceView {
    return { ...d, hasRdpPassword: this.store.hasPassword(d.id), hasHostKey: !!this.store.hostKey(d.id) };
  }

  devices(): DeviceView[] {
    return this.store.devices().map((d) => this.view(d));
  }

  states(): StateMap {
    const out: StateMap = {};
    for (const d of this.store.devices()) out[d.id] = this.stateOf(d.id);
    return out;
  }

  private stateOf(id: string): DeviceState {
    let s = this.state.get(id);
    if (!s)
      this.state.set(
        id,
        (s = {
          presence: 'unknown',
          rdp: false,
          ssh: false,
          checkedAt: null,
          activity: null,
          session: null,
          latency: null,
          onlineSince: null,
          blocked: null,
          otherSystem: null,
        }),
      );
    return s;
  }

  private emitDevices() {
    this.emit('devices', this.devices());
  }

  private emitState() {
    this.emit('state', this.states());
  }

  private setActivity(id: string, kind: ActivityKind, phase: Activity['phase'], message: string, busy = true) {
    this.stateOf(id).activity = { kind, phase, message, at: Date.now(), busy };
    this.emitState();
  }

  private clearActivity(id: string) {
    this.stateOf(id).activity = null;
    this.emitState();
  }

  private must(id: string): Device {
    const d = this.store.device(id);
    if (!d) throw new UserError('That device no longer exists.');
    return d;
  }

  // ---------- devices ----------
  private clean(input: DeviceInput, base?: Device) {
    return {
      name: normalizeName(input.name ?? base?.name),
      mac: normalizeMac(input.mac ?? base?.mac),
      host: normalizeHost(input.host ?? base?.host),
      rdpUser: normalizeUser(input.rdpUser ?? base?.rdpUser, 'remote desktop username'),
      sshUser: normalizeUser(input.sshUser ?? base?.sshUser, 'SSH username'),
      fullscreen: input.fullscreen ?? base?.fullscreen ?? true,
      system: input.system === 'windows' || input.system === 'linux' ? input.system : base?.system,
      bootEntry: normalizeBootEntry(input.bootEntry ?? base?.bootEntry) || undefined,
    };
  }

  /** The other systems of the same computer: cards with this card's MAC address, when both have a boot entry. */
  private siblings(d: Device): Device[] {
    if (!d.bootEntry) return [];
    return this.store.devices().filter((o) => o.id !== d.id && o.mac === d.mac && !!o.bootEntry);
  }

  /** The first of `devices` that answers (remote desktop or SSH), or null. */
  private async runningOf(devices: Device[]): Promise<Device | null> {
    const up = await Promise.all(
      devices.map(async (o) => {
        if (!o.host || this.tailscaleBlock(o)) return false;
        const [rdp, ssh] = await Promise.all([checkPort(o.host, RDP_PORT, 1500), checkPort(o.host, SSH_PORT, 1500)]);
        return rdp !== 'down' || ssh !== 'down';
      }),
    );
    return devices.find((_, i) => up[i]) ?? null;
  }

  /** Restarts the computer from `from` (the system running now) into `to`. */
  private async switchSystem(from: Device, to: Device) {
    if (!to.bootEntry) throw new UserError(`${to.name} has no boot entry. Set it in Edit → Dual boot.`);
    if (!from.sshUser)
      throw new UserError(
        `${from.name} is running. To switch to ${to.name}, Knock restarts it over SSH: set that up in ${from.name}'s Edit → Shutdown & restart.`,
      );
    await this.ensureTailscale(from);
    try {
      await power({ ...this.target(from), command: switchCommand(from.system, to.bootEntry) });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new UserError(`Couldn't restart ${from.name} into ${to.name}: ${why}`);
    }
    this.disconnect(from.id); // its remote desktop would only freeze as it restarts
  }

  /** Reads the computer's UEFI boot entries through whichever of its Linux cards is running (`efibootmgr`). */
  async bootEntries(id: string): Promise<BootEntries> {
    const d = this.must(id);
    const linux = [d, ...this.store.devices().filter((o) => o.id !== d.id && o.mac === d.mac)].filter(
      (o) => (o.system ?? 'linux') === 'linux' && o.host && o.sshUser,
    );
    if (!linux.length)
      throw new UserError(
        "Knock reads the boot entries from the computer's Linux system over SSH. Give Linux its own card (same MAC address) with Shutdown & restart set up.",
      );
    for (const o of linux) {
      if (this.tailscaleBlock(o) || (await checkPort(o.host, SSH_PORT, 1500)) !== 'open') continue;
      let found: Omit<BootEntries, 'from'>;
      try {
        // Not every distribution puts sbin on a normal user's PATH; reading the entries needs no root.
        found = parseEfiboot(await read(this.target(o), 'PATH="$PATH:/usr/sbin:/sbin" efibootmgr'));
      } catch (e) {
        throw new UserError(`Couldn't read the boot entries on ${o.name}: ${e instanceof HostKeyMismatch || e instanceof Error ? e.message : e}`);
      }
      if (!found.entries.length) throw new UserError(`${o.name} lists no UEFI boot entries. Dual boot switching needs a UEFI computer.`);
      return { from: o.name, ...found };
    }
    throw new UserError(`Start the computer in Linux (${linux.map((o) => o.name).join(' or ')}), then try again: Knock reads the boot entries there.`);
  }

  async add(input: DeviceInput): Promise<DeviceView> {
    const d = this.store.addDevice(this.clean(input));
    if (input.rdpPassword) await this.store.setPassword(d.id, input.rdpPassword);
    this.emitDevices();
    void this.check();
    return this.view(d);
  }

  async update(id: string, input: DeviceInput): Promise<DeviceView> {
    const before = this.must(id);
    const next = this.clean(input, before);
    const d = this.store.updateDevice(id, next);
    if (input.rdpPassword !== undefined) await this.store.setPassword(id, input.rdpPassword);
    // A different machine at that address has a different SSH identity.
    if (next.host !== before.host) this.store.setHostKey(id, null);
    this.emitDevices();
    void this.check();
    return this.view(d);
  }

  remove(id: string) {
    this.store.removeDevice(id);
    this.state.delete(id);
    if (this.host.apps) removeDeviceApp(this.host.apps, id);
    this.emitDevices();
    this.emitState();
  }

  forgetHostKey(id: string) {
    this.store.setHostKey(id, null);
    this.emitDevices();
  }

  // ---------- status ----------
  start() {
    void this.check();
    this.scanTimer = setTimeout(() => this.backgroundScan(), SCAN_FIRST_MS);
  }

  stop() {
    for (const j of this.jobs.values()) j.abort?.abort();
    if (this.timer) clearTimeout(this.timer);
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.timer = null;
    this.scanTimer = null;
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    const busy = [...this.state.values()].some((s) => s.activity?.busy);
    const every = busy ? 2000 : Math.max(2, this.store.settings().pollInterval) * 1000;
    this.timer = setTimeout(() => void this.check(), every);
  }

  // ---------- Tailscale ----------
  /** Tailscale on this computer, as last read. */
  tailscale(): Tailscale {
    return this.ts;
  }

  private async readTailscale(): Promise<Tailscale> {
    const next = await readTailscale(findTailscale());
    if (JSON.stringify(next) !== JSON.stringify(this.ts)) {
      this.ts = next;
      this.emit('tailscale', next);
    }
    return next;
  }

  /** Opens Tailscale and connects it (one attempt at a time), then checks every device again. */
  async startTailscale(): Promise<Tailscale> {
    const bin = findTailscale();
    if (!bin) throw new UserError("Tailscale isn't installed on this computer. Get it at tailscale.com/download.");
    this.tsStarting ??= startTailscale(bin).finally(() => {
      this.tsStarting = null;
    });
    await this.tsStarting;
    const t = await this.readTailscale();
    void this.check();
    return t;
  }

  /** Why a device can't be reached right now because of Tailscale on this computer, or null. */
  private tailscaleBlock(d: Device): string | null {
    if (!d.host || this.ts.running || !onTailnet(d.host, this.ts.peers)) return null;
    return this.ts.installed ? 'Tailscale is off on this computer' : 'Needs Tailscale on this computer';
  }

  /** Before reaching a device through Tailscale: make sure Tailscale is on here, starting it if it's off. */
  private async ensureTailscale(d: Device, kind?: ActivityKind) {
    if (!onTailnet(d.host, this.ts.peers)) return;
    if ((await this.readTailscale()).running) return;
    if (!this.ts.installed) throw new UserError(`${d.name} is reached through Tailscale, which isn't installed on this computer.`);
    if (kind) this.setActivity(d.id, kind, 'checking', 'Starting Tailscale…');
    await this.startTailscale();
  }

  /** "Tailscale last saw it 12 min ago." for a device on the tailnet that Tailscale reports offline; else ''. */
  private lastSeen(d: Device): string {
    const h = d.host.toLowerCase();
    const p = this.ts.peers.find((p) => p.ip === h || p.name.toLowerCase() === h || p.dnsName.toLowerCase() === h);
    if (!p || p.online || !p.lastSeen) return '';
    const min = Math.max(1, Math.round((Date.now() - p.lastSeen) / 60_000));
    return ` Tailscale last saw it ${min < 120 ? `${min} min` : `${Math.round(min / 60)} h`} ago.`;
  }

  /** Checks every device once, then follows up on what's in progress. */
  async check() {
    if (this.checking) return;
    this.checking = true;
    try {
      await this.readTailscale();
      const devices = this.store.devices();
      const results = await Promise.all(devices.map(async (d) => [d, d.host && !this.tailscaleBlock(d) ? await probe(d.host) : null] as const));
      for (const [d, r] of results) {
        const s = this.stateOf(d.id);
        s.blocked = this.tailscaleBlock(d);
        const before = s.presence;
        s.presence = !r ? 'unknown' : r.online ? 'online' : 'offline';
        // Only a computer seen coming up has a known start; one already on when Knock started doesn't.
        if (s.presence !== 'online') s.onlineSince = null;
        else if (before === 'offline') s.onlineSince = Date.now();
        s.rdp = !!r?.rdp;
        s.ssh = !!r?.ssh;
        s.latency = r?.latency ?? null;
        s.checkedAt = Date.now();
        this.follow(d, s);
      }
      for (const d of devices) {
        const s = this.stateOf(d.id);
        s.otherSystem = s.presence === 'online' ? null : (this.siblings(d).find((o) => this.stateOf(o.id).presence === 'online')?.name ?? null);
      }
      this.emitState();
    } finally {
      this.checking = false;
      this.schedule();
    }
  }

  /** Resolves wake / shutdown / restart once the status shows they happened. */
  private follow(d: Device, s: DeviceState) {
    const a = s.activity;
    if (!a) return;
    const age = Date.now() - a.at;
    if (!a.busy) {
      if (age > ERROR_MS) s.activity = null;
      return;
    }
    if (a.kind === 'connect') return; // the connect flow owns its own activity
    const done =
      (a.kind === 'wake' && s.presence === 'online') ||
      (a.kind === 'shutdown' && s.presence === 'offline') ||
      (a.kind === 'restart' && this.wentOffline.has(d.id) && s.presence === 'online');
    if (a.kind === 'restart' && s.presence === 'offline') this.wentOffline.add(d.id);
    if (done) {
      s.activity = null;
      this.wentOffline.delete(d.id);
      if (a.kind === 'wake') this.recordBoot(d.id, Date.now() - a.at);
      const words = { wake: 'is awake', shutdown: 'has shut down', restart: 'is back up' } as const;
      this.host.notify(d.name, `${d.name} ${words[a.kind]}.`);
    } else if (age > WATCH_MS) {
      const words = {
        wake: "didn't wake up within 3 minutes",
        shutdown: 'still answers after 3 minutes',
        restart: "didn't come back within 3 minutes",
      } as const;
      s.activity = { ...a, phase: 'error', message: `It ${words[a.kind]}.`, busy: false, at: Date.now() };
      this.wentOffline.delete(d.id);
    }
  }

  // ---------- actions ----------
  private recordBoot(id: string, ms: number) {
    if (!this.store.device(id)) return;
    this.store.updateDevice(id, { lastBootMs: ms });
    this.emitDevices();
  }

  private async sendWake(d: Device) {
    const r = await wake(d.mac);
    this.store.updateDevice(d.id, { lastWake: Date.now() });
    this.emitDevices();
    return r;
  }

  async wake(id: string) {
    const d = this.must(id);
    const r = await this.sendWake(d);
    if (d.host && this.stateOf(id).presence !== 'online') {
      this.setActivity(id, 'wake', 'booting', 'Waking up…');
      this.schedule();
    }
    return r;
  }

  wakeMac(mac: string) {
    return wake(normalizeMac(mac));
  }

  async power(id: string, action: PowerAction) {
    const d = this.must(id);
    if (!d.host || !d.sshUser) throw new UserError('Set the address and SSH user first (Edit → Power).');
    await this.ensureTailscale(d);
    try {
      await power({ ...this.target(d), command: powerCommand(d.system, action) });
    } catch (e) {
      throw e instanceof HostKeyMismatch ? new UserError(e.message) : e;
    }
    this.disconnect(id); // its remote desktop would only freeze as it goes down
    this.wentOffline.delete(id);
    this.setActivity(id, action, 'sent', action === 'shutdown' ? 'Shutting down…' : 'Restarting…');
    this.schedule();
  }

  /** Wake if needed, wait for remote desktop to answer, then open it. Runs in the background; progress goes to state. */
  connect(id: string) {
    const d = this.must(id);
    if (!d.host) throw new UserError('Set the device address first (Edit).');
    if (!d.rdpUser || !this.store.hasPassword(id)) throw new UserError('Set the remote desktop username and password first (Edit → Remote desktop).');
    if (this.stateOf(id).activity?.kind === 'connect' && this.stateOf(id).activity?.busy) return;
    this.setActivity(id, 'connect', 'checking', 'Checking…');
    void this.connectFlow(d).catch((e) => this.setActivity(id, 'connect', 'error', e instanceof Error ? e.message : String(e), false));
  }

  private async connectFlow(d: Device) {
    const id = d.id;
    const { bootTimeout } = this.store.settings();
    await this.ensureTailscale(d, 'connect');
    const first = await checkPort(d.host, RDP_PORT, 1500);
    if (first !== 'open') {
      // Already up (it refuses RDP or answers SSH)? Then waking won't help: only give remote desktop a moment to start.
      const alreadyUp = first === 'refused' || (await checkPort(d.host, SSH_PORT, 1500)) === 'open';
      // The computer's other systems: when one of them is running, Knock restarts into this one instead of waking.
      const others = alreadyUp ? [] : this.siblings(d);
      const start = Date.now();
      let upSince = alreadyUp ? start : 0;
      let lastPacket = start;
      let switched: { from: Device; at: number } | null = null; // at most once per Connect
      const running = alreadyUp ? null : await this.runningOf(others);
      if (alreadyUp) {
        this.setActivity(id, 'connect', 'booting', 'Waiting for remote desktop…');
      } else if (running) {
        switched = await this.switchInto(d, running);
      } else {
        this.setActivity(id, 'connect', 'waking', 'Waking up…');
        await this.sendWake(d);
        this.setActivity(id, 'connect', 'booting', 'Waiting for it to boot…');
      }
      for (;;) {
        const rdp = await checkPort(d.host, RDP_PORT, 1500);
        if (rdp === 'open') break;
        if (!upSince && (rdp === 'refused' || (await checkPort(d.host, SSH_PORT, 1500)) === 'open')) upSince = Date.now();
        if (upSince && Date.now() - upSince > (alreadyUp ? RDP_GRACE_AWAKE_MS : RDP_GRACE_BOOTED_MS)) {
          throw new Error(
            `${d.name} is on, but remote desktop isn't answering on port ${RDP_PORT}. Turn on remote desktop on it (GNOME: Settings → System → Remote Desktop → Remote Login, or install xrdp).`,
          );
        }
        if (Date.now() - start > bootTimeout * 1000)
          throw new Error(
            `It didn't come online within ${Math.round(bootTimeout / 60)} minutes. Wake only works on its own network: away from home, it has to be on already.${this.lastSeen(d)}`,
          );
        if (!upSince && others.length) {
          const now = await this.runningOf(others);
          // Woken into another system: restart into this one. Switched already and that system is back: it can't.
          if (now && !switched) switched = await this.switchInto(d, now);
          else if (now && switched && Date.now() - switched.at > SWITCH_BACK_MS) throw new UserError(cameBack(d, switched.from));
        }
        if (!upSince && !switched && Date.now() - lastPacket > 30_000) {
          await wake(d.mac); // resend in case the first was missed
          lastPacket = Date.now();
        }
        await sleep(2000);
      }
      if (!alreadyUp && !switched) this.recordBoot(id, Date.now() - start);
      await sleep(4000); // let the login screen finish starting
      this.host.notify(d.name, `${d.name} is awake. Opening remote desktop…`);
    }
    this.setActivity(id, 'connect', 'opening', 'Opening remote desktop…');
    await this.openRemoteDesktop(d);
  }

  /** Restarts the computer from `from` into `d`, showing it on `d`'s card. */
  private async switchInto(d: Device, from: Device) {
    this.setActivity(d.id, 'connect', 'switching', `${from.name} is running. Restarting into ${d.name}…`);
    await this.switchSystem(from, d);
    this.setActivity(d.id, 'connect', 'switching', `Starting ${d.name}…`);
    return { from, at: Date.now() };
  }

  /** Opens the device's remote desktop. `fullscreen` overrides the device's setting for this window only. */
  private async openRemoteDesktop(d: Device, o: { fullscreen?: boolean; quiet?: boolean } = {}) {
    const fullscreen = o.fullscreen ?? d.fullscreen;
    const password = await this.store.password(d.id);
    if (!password) throw new Error("Knock couldn't read the saved password. Enter it again in Edit.");
    const binary = findFreerdp(this.store.settings().freerdpPath);
    if (!binary) {
      if (process.platform === 'win32') {
        launchMstsc({ host: d.host, user: d.rdpUser, password, fullscreen });
        return this.setActivity(d.id, 'connect', 'connected', 'Remote desktop opened', false);
      }
      throw new Error('FreeRDP is not installed. See Settings → Remote desktop.');
    }
    const args = rdpArgs({ host: d.host, user: d.rdpUser, password, title: d.name, fullscreen, screen: this.host.screen() });
    const app = this.host.apps ? deviceApp(this.host.apps, { id: d.id, name: d.name, binary }) : null;
    const session = launchFreerdp({
      id: d.id,
      binary: app?.binary ?? binary,
      app: app?.app,
      fullscreen,
      args,
      logPath: join(this.host.logsDir, `rdp-${d.id}.log`),
    });
    // Most failures (missing library, refused) end the process at once; a wrong password can take a few seconds more.
    const launched = Date.now();
    const early = await Promise.race([session.exited, sleep(3000).then(() => null)]);
    if (early && early.code !== 0 && !early.closed) throw new Error(rdpError(early.log));
    void session.exited.then((r) => {
      const s = this.stateOf(d.id);
      s.session = sessionInfo(d.id); // another window may have replaced this one
      if (r.code !== 0 && !r.closed && Date.now() - launched < 30_000) this.setActivity(d.id, 'connect', 'error', rdpError(r.log), false);
      else this.emitState();
    });
    if (early) return this.clearActivity(d.id); // closed again at once without an error
    this.stateOf(d.id).session = sessionInfo(d.id);
    this.clearActivity(d.id);
    if (!o.quiet) this.host.notify(d.name, `Connected to ${d.name}.`);
  }

  /** Closes the remote desktop window Knock opened to this device. */
  disconnect(id: string) {
    if (!closeSession(id)) {
      this.stateOf(id).session = null;
      this.emitState();
    }
  }

  /** Brings the device's remote desktop window to the front. */
  async showSession(id: string) {
    const d = this.must(id);
    if (!sessionInfo(id)) throw new UserError(`${d.name}'s remote desktop isn't open.`);
    if (!(await focusSession(id))) throw new UserError(`Knock couldn't bring ${d.name}'s window forward. Find it in the Dock or taskbar.`);
  }

  /**
   * Reopens an open remote desktop full screen or in a window. FreeRDP can't switch an open window itself (only its
   * own Ctrl+Alt+Enter can), so Knock reconnects; the computer keeps the signed-in session, so nothing is lost.
   */
  reopen(id: string, fullscreen: boolean) {
    const d = this.must(id);
    const a = this.stateOf(id).activity;
    if (a?.busy) return;
    this.setActivity(id, 'connect', 'opening', fullscreen ? 'Switching to full screen…' : 'Switching to a window…');
    void this.openRemoteDesktop(d, { fullscreen, quiet: true }).catch((e) =>
      this.setActivity(id, 'connect', 'error', e instanceof Error ? e.message : String(e), false),
    );
  }

  // ---------- file transfer ----------
  /** The SSH connection details for a device, pinning its host key on first use. */
  private target(d: Device): Target {
    return {
      host: d.host,
      user: d.sshUser,
      keyPath: this.store.settings().sshKeyPath,
      knownFingerprint: this.store.hostKey(d.id),
      onNewHostKey: (fp) => {
        this.store.setHostKey(d.id, fp);
        this.emitDevices();
      },
    };
  }

  transfers(): Transfer[] {
    return [...this.jobs.values()].map((j) => ({ ...j.view }));
  }

  /** Adds up what was dropped, for the send dialog. */
  async measure(paths: string[]): Promise<Measure> {
    const plan = await planOf(paths);
    const items = paths.map((path) => {
      const name = basename(path);
      const folder = plan.dirs.includes(name);
      const size = plan.files.filter((f) => f.rel === name || f.rel.startsWith(`${name}/`)).reduce((n, f) => n + f.size, 0);
      return { path, folder, bytes: size };
    });
    return { files: plan.files.length, folders: plan.dirs.length, bytes: plan.bytes, items };
  }

  /** Queues files and folders for a device and remembers the folder for next time. */
  send(id: string, paths: string[], destInput: string): Transfer {
    const d = this.must(id);
    if (!d.host || !d.sshUser) throw new UserError('Set the address and SSH user first (Edit → Shutdown & restart).');
    if (!paths.length) throw new UserError('Choose something to send.');
    if (this.stateOf(id).presence === 'offline') throw new UserError(`${d.name} is offline. Wake it first.`);
    const dest = normalizeDest(destInput);
    if (dest !== (d.sendDir ?? DEFAULT_SEND_DIR)) {
      this.store.updateDevice(id, { sendDir: dest });
      this.emitDevices();
    }
    const first = basename(paths[0]) || 'files';
    const view: Transfer = {
      id: randomUUID().slice(0, 8),
      deviceId: id,
      deviceName: d.name,
      label: paths.length > 1 ? `${first} and ${paths.length - 1} more` : first,
      dest,
      target: null,
      status: 'queued',
      error: null,
      files: 0,
      filesDone: 0,
      folders: 0,
      checked: 0,
      skipped: 0,
      bytes: 0,
      bytesDone: 0,
      speed: 0,
      current: null,
      createdAt: Date.now(),
      endedAt: null,
    };
    this.jobs.set(view.id, { view, paths: [...paths], abort: null, stop: null, lastSent: 0, lastAt: 0 });
    this.pump();
    this.emitTransfers();
    return { ...view };
  }

  pauseTransfer(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    if (j.abort) {
      j.stop = 'pause';
      j.abort.abort();
    } else if (j.view.status === 'queued') this.finishJob(j, 'paused');
  }

  /** Picks up where it stopped: what's there is skipped and the half-sent file continues. */
  resumeTransfer(id: string) {
    const j = this.jobs.get(id);
    if (!j || j.abort || !['paused', 'failed', 'canceled'].includes(j.view.status)) return;
    Object.assign(j.view, { status: 'queued', error: null, endedAt: null, speed: 0 });
    this.pump();
    this.emitTransfers();
  }

  cancelTransfer(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    if (j.abort) {
      j.stop = 'cancel';
      j.abort.abort();
    } else if (j.view.status === 'queued' || j.view.status === 'paused') this.finishJob(j, 'canceled');
  }

  clearTransfers() {
    for (const [id, j] of this.jobs) if (['done', 'failed', 'canceled'].includes(j.view.status)) this.jobs.delete(id);
    this.emitTransfers();
  }

  /** Starts the next queued transfer on each device that isn't sending already. */
  private pump() {
    const busy = new Set([...this.jobs.values()].filter((j) => j.abort).map((j) => j.view.deviceId));
    for (const j of this.jobs.values()) {
      if (j.view.status !== 'queued' || busy.has(j.view.deviceId)) continue;
      busy.add(j.view.deviceId);
      void this.runJob(j);
    }
  }

  private finishJob(j: Job, status: Transfer['status'], error: string | null = null) {
    Object.assign(j.view, { status, error, speed: 0, current: null, endedAt: Date.now() });
    j.abort = null;
    j.stop = null;
    this.emitTransfers();
    this.pump();
  }

  private async runJob(j: Job) {
    const v = j.view;
    const abort = new AbortController();
    Object.assign(j, { abort, stop: null, lastSent: 0, lastAt: Date.now() });
    Object.assign(v, { status: 'comparing', error: null, speed: 0 });
    this.emitTransfers();
    let remote: Remote | null = null;
    try {
      const d = this.must(v.deviceId);
      const plan = await planOf(j.paths);
      Object.assign(v, { files: plan.files.length, bytes: plan.bytes });
      await this.ensureTailscale(d);
      remote = await connectRemote(this.target(d));
      if (abort.signal.aborted) throw new Stopped();
      const p = await send({
        remote,
        plan,
        dest: v.dest,
        signal: abort.signal,
        onProgress: (p) => {
          Object.assign(v, {
            target: p.target,
            status: p.phase,
            folders: p.folders,
            checked: p.checked,
            filesDone: p.filesDone,
            skipped: p.skipped,
            bytesDone: p.bytesDone,
            current: p.current,
          });
          this.tickSpeed(j, p.sent);
          this.emitTransfersSoon();
        },
      });
      this.finishJob(j, 'done');
      const sent = p.filesDone - p.skipped;
      const what = sent ? `${count(sent, 'file')} (${bytes(p.sent)})` : 'Everything was already there';
      this.host.notify(d.name, sent ? `Sent ${what} to ${d.name}.` : `${what} on ${d.name}.`);
    } catch (e) {
      if (j.stop || e instanceof Stopped) this.finishJob(j, j.stop === 'cancel' ? 'canceled' : 'paused');
      else {
        const message = e instanceof HostKeyMismatch || e instanceof Error ? e.message : String(e);
        this.finishJob(j, 'failed', message);
        this.host.notify(v.deviceName, `Sending ${v.label} failed: ${message}`);
      }
    } finally {
      remote?.end();
    }
  }

  /** Smoothed bytes a second, from what crossed the network since the last look. */
  private tickSpeed(j: Job, sent: number) {
    const now = Date.now();
    const dt = now - j.lastAt;
    if (dt < 500) return;
    const rate = ((sent - j.lastSent) * 1000) / dt;
    j.view.speed = j.view.speed ? j.view.speed * 0.6 + rate * 0.4 : rate;
    j.lastSent = sent;
    j.lastAt = now;
  }

  private emitTransfers() {
    if (this.transferTimer) clearTimeout(this.transferTimer);
    this.transferTimer = null;
    this.emit('transfers', this.transfers());
  }

  private emitTransfersSoon() {
    this.transferTimer ??= setTimeout(() => this.emitTransfers(), TRANSFER_TICK_MS);
  }

  // ---------- network scan ----------
  lastScan(): Scan {
    return { ...this.scanState, found: this.scanState.found.map((f) => ({ ...f })) };
  }

  /** Looks around the local network. A scan already running is shared, not started twice. */
  scan(): Promise<Scan> {
    if (this.scanning) return this.scanning;
    this.scanState = { ...this.scanState, scanning: true };
    this.emit('scan', this.lastScan());
    const devices = this.store.devices();
    this.scanning = discover({ macs: new Set(devices.map((d) => d.mac)), hosts: new Set(devices.map((d) => d.host).filter(Boolean)) })
      .then((found) => {
        this.scanState = { at: Date.now(), scanning: false, found };
        return this.lastScan();
      })
      .finally(() => {
        this.scanning = null;
        this.scanState = { ...this.scanState, scanning: false };
        this.emit('scan', this.lastScan());
      });
    return this.scanning;
  }

  private backgroundScan() {
    this.scan().catch((e) => console.warn('Network scan failed:', e instanceof Error ? e.message : e));
    this.scanTimer = setTimeout(() => this.backgroundScan(), SCAN_EVERY_MS);
  }

  async discover() {
    return (await this.scan()).found;
  }
}

/** Why a switch to `d` ended back in `from`, and what fixes it. */
function cameBack(d: Device, from: Device): string {
  const why =
    (from.system ?? 'linux') === 'windows'
      ? ` Restarting Windows starts the computer's first boot choice, so make ${d.name}'s system first in its BIOS/UEFI boot order.`
      : ` Check ${d.name}'s boot entry in Edit → Dual boot.`;
  return `${d.name} didn't start: the computer came back up as ${from.name}.${why}`;
}
