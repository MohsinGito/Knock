// The app's state: devices and live status, pushed from the main process (no polling).
import type { DeviceState, DeviceView, Environment, KnockApi, Scan, StateMap, Tailscale, Transfer } from '@shared/types';
import { create } from 'zustand';

declare global {
  interface Window {
    knock: KnockApi;
  }
}

export const knock = window.knock;
export const isMac = knock.platform === 'darwin';
export const modKey = isMac ? '⌘' : 'Ctrl';

type Dialog =
  | { kind: 'add' }
  | { kind: 'edit'; id: string; tab?: string }
  | { kind: 'discover' }
  | { kind: 'wake-mac' }
  | { kind: 'settings' }
  | { kind: 'send'; id: string; paths: string[] }
  | null;

export type View = 'map' | 'list';

type S = {
  ready: boolean;
  devices: DeviceView[];
  states: StateMap;
  scan: Scan;
  env: Environment | null;
  view: View;
  /** The map's selection: a device id, or `found:<mac>` for a computer found on the network. */
  selected: string | null;
  dialog: Dialog;
  /** Prefill for the add dialog (from Find devices). */
  draft: { name?: string; mac?: string; host?: string } | null;
  transfers: Transfer[];
  /** The transfers panel above the status bar. */
  transfersOpen: boolean;
  /** Tailscale on this computer. */
  tailscale: Tailscale;
};

const VIEW_KEY = 'knock.view';
const savedView = (): View => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'map');

export const useKnock = create<S>(() => ({
  ready: false,
  devices: [],
  states: {},
  scan: { at: null, scanning: false, found: [] },
  env: null,
  view: savedView(),
  selected: null,
  dialog: null,
  draft: null,
  transfers: [],
  transfersOpen: false,
  tailscale: { installed: false, running: false, backend: null, self: null, peers: [] },
}));

/** Re-reads FreeRDP and the SSH key, which settings and the device dialog can change. */
export const refreshEnv = () => void knock.environment().then((env) => useKnock.setState({ env }));

export const openDialog = (dialog: Dialog, draft: S['draft'] = null) => useKnock.setState({ dialog, draft });
export const closeDialog = () => {
  useKnock.setState({ dialog: null, draft: null });
  refreshEnv();
};
export const setView = (view: View) => {
  localStorage.setItem(VIEW_KEY, view);
  useKnock.setState({ view });
};
export const select = (selected: string | null) => useKnock.setState({ selected });

export const showTransfers = (transfersOpen: boolean) => useKnock.setState({ transfersOpen });

/** Opens the send dialog for a device, with what was dropped (or nothing yet). */
export const openSend = (id: string, paths: string[] = []) => openDialog({ kind: 'send', id, paths });

/** Still running or waiting, as opposed to finished, failed or canceled. */
export const isActive = (t: Transfer) => t.status === 'queued' || t.status === 'comparing' || t.status === 'sending';

export async function boot() {
  const [devices, states, scan, env, transfers, tailscale] = await Promise.all([
    knock.listDevices(),
    knock.states(),
    knock.lastScan(),
    knock.environment(),
    knock.transfers(),
    knock.tailscale(),
  ]);
  useKnock.setState({ devices, states, scan, env, transfers, tailscale, ready: true });
  knock.onTailscale((tailscale) => useKnock.setState({ tailscale }));
  knock.onTransfers((transfers) => useKnock.setState({ transfers }));
  knock.onDevices((devices) => useKnock.setState({ devices }));
  knock.onState((states) => useKnock.setState({ states }));
  knock.onScan((scan) => useKnock.setState({ scan }));
}

export type Look = { key: 'online' | 'offline' | 'unknown' | 'busy' | 'error'; label: string };

/** How a device reads at a glance: one dot colour and one status line. */
export function lookOf(d: DeviceView, s: DeviceState | undefined): Look {
  const a = s?.activity;
  if (a?.busy) return { key: 'busy', label: a.message };
  if (a && a.phase === 'error') return { key: 'error', label: a.message };
  if (s?.session) return { key: 'online', label: 'Connected · remote desktop open' };
  if (!d.host) return { key: 'unknown', label: 'No address set' };
  if (s?.blocked) return { key: 'unknown', label: s.blocked };
  if (s?.otherSystem && s.presence !== 'online') return { key: 'offline', label: `${s.otherSystem} is running` };
  if (s?.presence === 'online') return { key: 'online', label: 'Online' };
  if (s?.presence === 'offline') return { key: 'offline', label: 'Offline' };
  return { key: 'unknown', label: 'Checking…' };
}
