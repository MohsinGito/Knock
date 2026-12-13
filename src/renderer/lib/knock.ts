// The app's state: devices and live status, pushed from the main process (no polling).
import type { DeviceState, DeviceView, KnockApi, StateMap } from '@shared/types';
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

type S = {
  ready: boolean;
  devices: DeviceView[];
  states: StateMap;
  dialog: Dialog;
  /** Prefill for the add dialog (from Find devices). */
  draft: { name?: string; mac?: string; host?: string } | null;
};

export const useKnock = create<S>(() => ({ ready: false, devices: [], states: {}, dialog: null, draft: null }));

export const openDialog = (dialog: Dialog, draft: S['draft'] = null) => useKnock.setState({ dialog, draft });
export const closeDialog = () => useKnock.setState({ dialog: null, draft: null });

export async function boot() {
  const [devices, states] = await Promise.all([knock.listDevices(), knock.states()]);
  useKnock.setState({ devices, states, ready: true });
  knock.onDevices((devices) => useKnock.setState({ devices }));
  knock.onState((states) => useKnock.setState({ states }));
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
