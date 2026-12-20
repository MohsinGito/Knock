// The only bridge between the UI and the main process. The page gets these functions and nothing else.
import type { KnockApi } from '@shared/types';
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from 'electron';

type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const r = (await ipcRenderer.invoke(`knock:${channel}`, ...args)) as Reply<T>;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

function on<T extends unknown[]>(channel: string, fn: (...args: T) => void) {
  const h = (_e: IpcRendererEvent, ...args: unknown[]) => fn(...(args as T));
  ipcRenderer.on(channel, h);
  return () => void ipcRenderer.off(channel, h);
}

const api: KnockApi = {
  platform: process.platform,
  listDevices: () => call('listDevices'),
  addDevice: (input) => call('addDevice', input),
  updateDevice: (id, input) => call('updateDevice', id, input),
  removeDevice: (id) => call('removeDevice', id),
  forgetHostKey: (id) => call('forgetHostKey', id),
  wake: (id) => call('wake', id),
  wakeMac: (mac) => call('wakeMac', mac),
  connect: (id) => call('connect', id),
  disconnect: (id) => call('disconnect', id),
  showSession: (id) => call('showSession', id),
  reopenSession: (id, fullscreen) => call('reopenSession', id, fullscreen),
  power: (id, action) => call('power', id, action),
  bootEntries: (id) => call('bootEntries', id),
  refresh: () => call('refresh'),
  states: () => call('states'),
  discover: () => call('discover'),
  lastScan: () => call('lastScan'),
  getSettings: () => call('getSettings'),
  setSettings: (patch) => call('setSettings', patch),
  environment: () => call('environment'),
  createSshKey: () => call('createSshKey'),
  pickFile: (title) => call('pickFile', title),
  importLegacy: () => call('importLegacy'),
  openLogs: () => call('openLogs'),
  openExternal: (url) => call('openExternal', url),
  copy: (text) => call('copy', text),
  pathForFile: (file) => webUtils.getPathForFile(file),
  pickToSend: (folder) => call('pickToSend', folder),
  measure: (paths) => call('measure', paths),
  send: (id, paths, dest) => call('send', id, paths, dest),
  transfers: () => call('transfers'),
  pauseTransfer: (id) => call('pauseTransfer', id),
  resumeTransfer: (id) => call('resumeTransfer', id),
  cancelTransfer: (id) => call('cancelTransfer', id),
  clearTransfers: () => call('clearTransfers'),
  onTransfers: (fn) => on('knock:transfers', fn),
  onState: (fn) => on('knock:state', fn),
  onDevices: (fn) => on('knock:devices', fn),
  onCommand: (fn) => on('knock:command', fn),
  onScan: (fn) => on('knock:scan', fn),
  tailscale: () => call('tailscale'),
  startTailscale: () => call('startTailscale'),
  onTailscale: (fn) => on('knock:tailscale', fn),
  updateState: () => call('updateState'),
  onUpdate: (fn) => on('knock:update', fn),
  downloadUpdate: () => call('updateDownload'),
  installUpdate: () => call('updateInstall'),
};

contextBridge.exposeInMainWorld('knock', api);
