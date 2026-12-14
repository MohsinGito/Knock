// The app's state: devices and live status, pushed from the main process (no polling).
import type { DeviceState, DeviceView, Environment, KnockApi, Scan, StateMap } from '@shared/types';
import { create } from 'zustand';

declare global {
  interface Window {
    knock: KnockApi;
  }
}

export const knock = window.knock;
export const isMac = knock.platform === 'darwin';
export const modKey = isMac ? '⌘' : 'Ctrl';

type Dialog = { kind: 'add' } | { kind: 'edit'; id: string; tab?: string } | { kind: 'discover' } | { kind: 'wake-mac' } | { kind: 'settings' } | null;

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

export async function boot() {
  const [devices, states, scan, env] = await Promise.all([knock.listDevices(), knock.states(), knock.lastScan(), knock.environment()]);
  useKnock.setState({ devices, states, scan, env, ready: true });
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
  if (s?.presence === 'online') return { key: 'online', label: 'Online' };
  if (s?.presence === 'offline') return { key: 'offline', label: 'Offline' };
  return { key: 'unknown', label: 'Checking…' };
}
