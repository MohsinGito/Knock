// What a device can do right now, and what's in the way. One place decides which buttons show, so the
// map's inspector, the list cards and their wording always agree. Pure: no window, no IPC.
import type { DeviceState, DeviceView } from '@shared/types';

export type ActionId =
  'connect' | 'wake' | 'disconnect' | 'restart' | 'shutdown' | 'setup-address' | 'setup-rdp' | 'setup-power' | 'setup-freerdp' | 'setup-sshkey';

export type Action = { id: ActionId; label: string; hint?: string; danger?: boolean };

export type Tone = 'online' | 'connected' | 'offline' | 'unknown' | 'busy' | 'error';

export type Check = { key: 'wake' | 'status' | 'rdp' | 'power' | 'files'; label: string; ok: boolean; detail: string; fix?: Action };

export type Plan = {
  tone: Tone;
  /** One line: "Awake · up 42 min · 4 ms", "Asleep · woken 2 h ago", "Waiting for it to boot…". */
  status: string;
  /** The one obvious next step; null while something is already running. */
  primary: Action | null;
  secondary: Action[];
  /** While a wake / connect / power action runs: its steps and the current one. */
  progress: { steps: string[]; index: number } | null;
  error: string | null;
  checklist: Check[];
};

/** What this computer (the one running Knock) has: a remote desktop client and an SSH key. */
export type Local = { remoteDesktop: boolean; sshKey: boolean };

export function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 && h < 10 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

const STEPS: Record<string, { steps: string[]; index: (phase: string) => number }> = {
  connect: { steps: ['Checking', 'Waking', 'Starting up', 'Opening'], index: (p) => ({ checking: 0, waking: 1, booting: 2, opening: 3 })[p] ?? 0 },
  // Connect on a system that isn't running: the computer restarts into it instead of waking.
  switch: { steps: ['Checking', 'Restarting', 'Starting up', 'Opening'], index: (p) => ({ checking: 0, switching: 1, opening: 3 })[p] ?? 2 },
  wake: { steps: ['Wake sent', 'Starting up', 'Awake'], index: () => 1 },
  shutdown: { steps: ['Sent', 'Shutting down', 'Off'], index: () => 1 },
  restart: { steps: ['Sent', 'Restarting', 'Back up'], index: () => 1 },
};

export function planFor(d: DeviceView, s: DeviceState | undefined, local: Local | null, now = Date.now()): Plan {
  const a = s?.activity ?? null;
  const busy = !!a?.busy;
  const online = s?.presence === 'online';
  const hasLogin = !!(d.rdpUser && d.hasRdpPassword);
  // Until the environment is read, assume this computer is ready rather than flash a warning.
  const rdpReady = !!d.host && hasLogin && local?.remoteDesktop !== false;
  const powerReady = !!d.host && !!d.sshUser && local?.sshKey !== false;

  const setupAddress: Action = { id: 'setup-address', label: 'Add its address' };
  const setupRdp: Action = !d.host
    ? setupAddress
    : !hasLogin
      ? { id: 'setup-rdp', label: 'Set up remote desktop' }
      : { id: 'setup-freerdp', label: 'Install FreeRDP' };
  const setupPower: Action = !d.host ? setupAddress : !d.sshUser ? { id: 'setup-power', label: 'Set up' } : { id: 'setup-sshkey', label: 'Create SSH key' };

  const checklist: Check[] = [
    { key: 'wake', label: 'Wake-on-LAN', ok: true, detail: `Wakes ${d.mac.toUpperCase()}` },
    {
      key: 'status',
      label: 'Live status',
      ok: !!d.host,
      detail: d.host ? `Checks ${d.host}` : 'Needs its address',
      fix: d.host ? undefined : setupAddress,
    },
    {
      key: 'rdp',
      label: 'Remote desktop',
      ok: rdpReady,
      detail: rdpReady
        ? `Signs in as ${d.rdpUser}`
        : !d.host
          ? 'Needs its address'
          : !hasLogin
            ? 'Needs a username and password'
            : 'FreeRDP isn’t installed on this computer',
      fix: rdpReady ? undefined : setupRdp,
    },
    {
      key: 'power',
      label: 'Shut down & restart',
      ok: powerReady,
      detail: powerReady
        ? `Over SSH as ${d.sshUser}`
        : !d.host
          ? 'Needs its address'
          : !d.sshUser
            ? 'One-time setup, about a minute'
            : 'No SSH key on this computer yet',
      fix: powerReady ? undefined : setupPower,
    },
    {
      key: 'files',
      label: 'Send files',
      ok: powerReady,
      // Same SSH setup as power: only the key, no sudo.
      detail: powerReady ? `Drop files on it · into ${d.sendDir ?? '~/Desktop'}` : !d.host ? 'Needs its address' : 'Uses the same SSH setup as shut down',
      fix: powerReady ? undefined : setupPower,
    },
  ];

  const power: Action[] = powerReady
    ? [
        { id: 'restart', label: 'Restart' },
        { id: 'shutdown', label: 'Shut down', danger: true },
      ]
    : [];

  const base = { checklist, progress: null, error: null } as const;

  if (busy && a) {
    const flow = STEPS[a.kind === 'connect' && a.phase === 'switching' ? 'switch' : a.kind];
    return {
      ...base,
      tone: 'busy',
      status: a.message,
      primary: null,
      secondary: [],
      progress: flow ? { steps: flow.steps, index: flow.index(a.phase) } : null,
    };
  }

  const error = a && a.phase === 'error' ? a.message : null;

  if (s?.session) {
    return {
      ...base,
      error,
      tone: 'connected',
      status: 'Connected · remote desktop is open',
      primary: { id: 'disconnect', label: 'Disconnect', hint: 'Closes the remote desktop window' },
      secondary: power,
    };
  }

  if (online) {
    const up = s?.onlineSince ? ` · up ${duration(now - s.onlineSince)}` : '';
    const ms = s?.latency != null ? ` · ${s.latency} ms` : '';
    return {
      ...base,
      error,
      tone: error ? 'error' : 'online',
      status: `Awake${up}${ms}`,
      primary: rdpReady
        ? {
            id: 'connect',
            label: 'Connect',
            hint: s?.rdp
              ? `Opens remote desktop${d.fullscreen ? ' full screen' : ''} as ${d.rdpUser}`
              : 'Remote desktop isn’t answering yet, Knock will wait for it',
          }
        : { ...setupRdp, hint: setupRdp.id === 'setup-freerdp' ? 'Needed to open remote desktop from here' : 'Add the login to connect in one click' },
      secondary: powerReady ? power : [{ ...setupPower, label: 'Set up shutdown & restart' }],
    };
  }

  const woken = d.lastWake ? ` · woken ${duration(now - d.lastWake)} ago` : '';
  const status = !d.host
    ? 'No address · status unknown'
    : s?.blocked
      ? s.blocked
      : s?.otherSystem
        ? `Not running · ${s.otherSystem} is running`
        : s?.presence === 'offline'
          ? `Asleep${woken}`
          : 'Checking…';
  const took = d.lastBootMs ? `, usually about ${duration(d.lastBootMs)}` : '';
  return {
    ...base,
    error,
    tone: error ? 'error' : d.host && s?.presence !== 'offline' ? 'unknown' : d.host ? 'offline' : 'unknown',
    status,
    primary: rdpReady
      ? s?.blocked
        ? { id: 'connect', label: 'Connect', hint: 'Turns on Tailscale, then opens remote desktop' }
        : s?.otherSystem
          ? { id: 'connect', label: 'Switch & connect', hint: `Restarts the computer from ${s.otherSystem} into ${d.name}, then opens remote desktop` }
          : { id: 'connect', label: 'Wake & connect', hint: `Wakes it, waits for it to start${took}, then opens remote desktop` }
      : { id: 'wake', label: 'Wake', hint: d.host ? `Sends the wake signal${took}` : 'Sends the wake signal. Add its address to see when it’s up.' },
    secondary: s?.otherSystem ? [] : rdpReady ? [{ id: 'wake', label: 'Wake only' }] : d.host ? [] : [setupAddress],
  };
}

/** A guess at what kind of computer it is, for its icon. */
export function kindOf(name: string): 'server' | 'laptop' | 'desktop' {
  if (/server|nas|synology|qnap|unraid|truenas|plex|proxmox|esxi|pi\b|raspberry/i.test(name)) return 'server';
  if (/laptop|book|thinkpad|xps|surface|latitude|zenbook|yoga|elitebook/i.test(name)) return 'laptop';
  return 'desktop';
}
