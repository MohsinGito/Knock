// Knock's desktop app: one window, a menu-bar/tray menu, and the engine (core/knock.ts) running in this process.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DeviceInput, Settings, StateMap } from '@shared/types';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  nativeImage,
  nativeTheme,
  safeStorage,
  screen,
  shell,
  Tray,
} from 'electron';
import { Knock } from './core/knock';
import { LEGACY_KEY, legacyDevices, legacyPassword } from './core/legacy';
import { findFreerdp } from './core/rdp';
import { createKey, publicKeyOf } from './core/ssh';
import { Store } from './core/store';
import { UserError } from './core/validate';
import { startUpdates } from './updater';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEV = !app.isPackaged;
const isMac = process.platform === 'darwin';
const REPO = 'https://github.com/MohsinGito/Knock';
const RESOURCES = DEV ? join(HERE, '../../resources') : join(process.resourcesPath, 'resources');

app.setName('Knock');
// KNOCK_DATA_DIR (development only) points Knock at another folder, e.g. demo devices for screenshots.
if (DEV && process.env.KNOCK_DATA_DIR) app.setPath('userData', process.env.KNOCK_DATA_DIR);
const DATA = app.getPath('userData');
const LOGS = join(DATA, 'logs');
mkdirSync(LOGS, { recursive: true });

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let knock: Knock;

const defaults = (): Settings => ({
  // Keep using the key the earlier PC Remote app set up, so already-authorized devices keep working.
  sshKeyPath: existsSync(LEGACY_KEY) ? LEGACY_KEY : join(DATA, 'ssh', 'knock_ed25519'),
  freerdpPath: '',
  launchAtLogin: false,
  showInMenuBar: true,
  notifications: true,
  bootTimeout: 180,
  pollInterval: 5,
});

const cipher = {
  available: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: async (plain: string) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
  decrypt: async (sealed: string) => (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result,
};

// ---------- import from PC Remote ----------
async function importLegacy(): Promise<{ imported: number }> {
  const known = new Set(knock.store.devices().map((d) => d.mac));
  let imported = 0;
  for (const d of legacyDevices()) {
    try {
      if (known.has(d.mac.toLowerCase())) continue;
      const view = await knock.add({ name: d.name, mac: d.mac, host: d.ip ?? '', rdpUser: d.rdp_user ?? '', sshUser: d.ssh_user ?? '' });
      knock.store.updateDevice(view.id, { lastWake: d.last_wake ? d.last_wake * 1000 : null });
      const password = legacyPassword(d.id);
      if (password) await knock.store.setPassword(view.id, password);
      imported++;
    } catch (e) {
      console.error('Import skipped a device:', e);
    }
  }
  return { imported };
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 780,
    minHeight: 560,
    show: false,
    title: 'Knock',
    backgroundColor: '#15171b',
    icon: DEV ? join(HERE, '../../build/icon.png') : undefined,
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 14 } } : {}),
    webPreferences: { preload: join(HERE, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('close', (e) => {
    // With the tray on, closing hides the window; Knock keeps watching in the background.
    if (!quitting && knock.store.settings().showInMenuBar) {
      e.preventDefault();
      win?.hide();
      if (isMac) app.dock?.hide();
    }
  });
  win.on('closed', () => (win = null));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (DEV && process.env.KNOCK_CAPTURE) capture(process.env.KNOCK_CAPTURE, process.env.KNOCK_CAPTURE_CMD);
  if (DEV && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(HERE, '../renderer/index.html'));
}

/** Development aid: save a screenshot of the window (optionally after a menu command), e.g. for the README. */
function capture(path: string, cmd?: string) {
  win!.webContents.once('did-finish-load', () => {
    const [name, ...arg] = (cmd ?? '').split(':');
    setTimeout(() => name && send('knock:command', name, arg.join(':')), 2500);
    setTimeout(async () => {
      const image = await win!.webContents.capturePage();
      writeFileSync(path, image.toPNG());
      console.log(`captured ${path}`);
    }, Number(process.env.KNOCK_CAPTURE_DELAY) || 4500);
  });
}

function showWindow(cmd?: string, arg?: string) {
  if (isMac) void app.dock?.show();
  if (!win) createWindow();
  win!.show();
  win!.focus();
  if (cmd) send('knock:command', cmd, arg);
}

const send = (channel: string, ...args: unknown[]) => win?.webContents.send(channel, ...args);

// ---------- notifications ----------
function notify(title: string, body: string) {
  if (!knock?.store.settings().notifications || !Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => showWindow());
  n.show();
}

// ---------- tray ----------
const DOT = { online: '🟢', offline: '⚫️', unknown: '⚪️' } as const;
let traySignature = '';

function trayMenu(states: StateMap) {
  const devices = knock.devices();
  const items: MenuItemConstructorOptions[] = devices.length
    ? devices.map((d) => {
        const s = states[d.id];
        const busy = s?.activity?.busy;
        const label = busy ? s!.activity!.message : s?.presence === 'online' ? 'Online' : s?.presence === 'offline' ? 'Offline' : 'Unknown';
        const online = s?.presence === 'online';
        return {
          label: `${DOT[s?.presence ?? 'unknown']}  ${d.name} — ${label}`,
          submenu: [
            ...(s?.session
              ? [
                  { label: 'Show Remote Desktop', click: () => act(() => knock.showSession(d.id)) },
                  { label: 'Disconnect', click: () => act(() => knock.disconnect(d.id)) },
                ]
              : [{ label: 'Connect', enabled: !busy, click: () => act(() => knock.connect(d.id)) }]),
            { label: 'Wake', enabled: !busy && !online, click: () => act(() => knock.wake(d.id)) },
            { type: 'separator' },
            { label: 'Restart…', enabled: !busy && online && !!d.sshUser, click: () => confirmPower(d.id, d.name, 'restart') },
            { label: 'Shut Down…', enabled: !busy && online && !!d.sshUser, click: () => confirmPower(d.id, d.name, 'shutdown') },
          ],
        };
      })
    : [{ label: 'No devices yet', enabled: false }];
  return Menu.buildFromTemplate([
    ...items,
    { type: 'separator' },
    { label: 'Open Knock', click: () => showWindow() },
    { label: 'Add Device…', click: () => showWindow('add') },
    { label: 'Check Now', click: () => void knock.check() },
    { type: 'separator' },
    { label: 'Quit Knock', role: 'quit' },
  ]);
}

async function act(fn: () => unknown) {
  try {
    await fn();
  } catch (e) {
    notify('Knock', e instanceof Error ? e.message : String(e));
  }
}

async function confirmPower(id: string, name: string, action: 'shutdown' | 'restart') {
  const word = action === 'shutdown' ? 'Shut down' : 'Restart';
  const { response } = await dialog.showMessageBox({ type: 'question', message: `${word} ${name}?`, buttons: [word, 'Cancel'], defaultId: 0, cancelId: 1 });
  if (response === 0) await act(() => knock.power(id, action));
}

function updateTray(states: StateMap) {
  if (!knock.store.settings().showInMenuBar) {
    tray?.destroy();
    tray = null;
    traySignature = '';
    return;
  }
  if (!tray) {
    const icon = isMac ? nativeImage.createFromPath(join(RESOURCES, 'tray/trayTemplate.png')) : nativeImage.createFromPath(join(RESOURCES, 'tray/tray.png'));
    if (isMac) icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('Knock');
    if (!isMac) tray.on('click', () => showWindow());
  }
  const signature = JSON.stringify([
    knock.devices().map((d) => [d.id, d.name, d.sshUser]),
    Object.entries(states).map(([id, s]) => [id, s.presence, s.activity?.message, s.session]),
  ]);
  if (signature === traySignature) return;
  traySignature = signature;
  tray.setContextMenu(trayMenu(states));
}

// ---------- app menu ----------
function menu() {
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: 'Knock',
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Settings…', accelerator: 'Cmd+,', click: () => showWindow('settings') },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add Device…', accelerator: 'CmdOrCtrl+N', click: () => showWindow('add') },
        { label: 'Find Devices…', accelerator: 'CmdOrCtrl+Shift+F', click: () => showWindow('discover') },
        { label: 'Wake by MAC Address…', accelerator: 'CmdOrCtrl+Shift+W', click: () => showWindow('wake-mac') },
        { type: 'separator' },
        { label: 'Check Status Now', accelerator: 'CmdOrCtrl+R', click: () => void knock.check() },
        ...(isMac ? [] : [{ type: 'separator' as const }, { label: 'Settings…', accelerator: 'Ctrl+,', click: () => showWindow('settings') }]),
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(DEV ? [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }] : []),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Knock on GitHub', click: () => void shell.openExternal(REPO) },
        { label: 'Report an Issue', click: () => void shell.openExternal(`${REPO}/issues`) },
        { type: 'separator' },
        { label: 'Open Logs Folder', click: () => void shell.openPath(LOGS) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- IPC ----------
/** Every handler returns { ok, value } or { ok: false, error } so the UI gets clean messages. */
function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(`knock:${channel}`, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`[${channel}]`, e);
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/** Paths from the page: absolute paths on this computer, nothing else. */
function localPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || !paths.length || paths.length > 10_000) throw new UserError('Choose something to send.');
  return paths.map((p) => {
    if (typeof p !== 'string' || !isAbsolute(p) || !existsSync(p)) throw new UserError(`Not a file on this computer: ${String(p)}`);
    return p;
  });
}

function environment() {
  const { sshKeyPath, freerdpPath } = knock.store.settings();
  return {
    version: app.getVersion(),
    platform: process.platform,
    freerdp: findFreerdp(freerdpPath),
    sshKey: { path: sshKeyPath, exists: existsSync(sshKeyPath), publicKey: publicKeyOf(sshKeyPath) },
    dataDir: DATA,
  };
}

function applySettings(s: Settings, before?: Settings) {
  if (before && s.launchAtLogin !== before.launchAtLogin && process.platform !== 'linux') app.setLoginItemSettings({ openAtLogin: s.launchAtLogin });
  updateTray(knock.states());
}

function ipc() {
  handle('listDevices', () => knock.devices());
  handle('addDevice', (input: DeviceInput) => knock.add(input));
  handle('updateDevice', (id: string, input: DeviceInput) => knock.update(id, input));
  handle('removeDevice', (id: string) => knock.remove(id));
  handle('forgetHostKey', (id: string) => knock.forgetHostKey(id));
  handle('wake', (id: string) => knock.wake(id));
  handle('wakeMac', (mac: string) => knock.wakeMac(mac));
  handle('connect', (id: string) => knock.connect(id));
  handle('disconnect', (id: string) => knock.disconnect(id));
  handle('showSession', (id: string) => knock.showSession(id));
  handle('reopenSession', (id: string, fullscreen: unknown) => knock.reopen(id, fullscreen === true));
  handle('power', (id: string, action: unknown) => {
    if (action !== 'shutdown' && action !== 'restart') throw new UserError('Unknown power action.');
    return knock.power(id, action);
  });
  handle('bootEntries', (id: string) => knock.bootEntries(id));
  handle('refresh', () => knock.check());
  handle('states', () => knock.states());
  handle('discover', () => knock.discover());
  handle('lastScan', () => knock.lastScan());
  handle('getSettings', () => knock.store.settings());
  handle('setSettings', (patch: Partial<Settings>) => {
    const allowed: (keyof Settings)[] = ['sshKeyPath', 'freerdpPath', 'launchAtLogin', 'showInMenuBar', 'notifications', 'bootTimeout', 'pollInterval'];
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k as keyof Settings)));
    const before = knock.store.settings();
    const s = knock.store.setSettings(clean);
    applySettings(s, before);
    return s;
  });
  handle('environment', environment);
  handle('createSshKey', () => {
    const path = join(DATA, 'ssh', 'knock_ed25519');
    if (!existsSync(path)) createKey(path);
    knock.store.setSettings({ sshKeyPath: path });
    return environment();
  });
  handle('pickFile', async (title: string) => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openFile', 'showHiddenFiles'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('importLegacy', () => importLegacy());
  handle('openLogs', () => shell.openPath(LOGS));
  handle('openExternal', (url: string) => {
    if (typeof url === 'string' && /^https:\/\//.test(url)) return shell.openExternal(url);
  });
  handle('copy', (text: string) => clipboard.writeText(String(text)));
  handle('pickToSend', async (folder: unknown) => {
    // macOS can offer files and folders in one dialog; Windows and Linux can't, so they ask for one or the other.
    const properties: ('openFile' | 'openDirectory' | 'multiSelections' | 'showHiddenFiles')[] =
      folder === true ? ['openDirectory', 'multiSelections'] : isMac ? ['openFile', 'openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'];
    const r = await dialog.showOpenDialog(win!, { title: 'Send to device', buttonLabel: 'Choose', properties });
    return r.canceled ? [] : r.filePaths;
  });
  handle('measure', (paths: unknown) => knock.measure(localPaths(paths)));
  handle('send', (id: string, paths: unknown, dest: unknown) => knock.send(id, localPaths(paths), String(dest ?? '')));
  handle('transfers', () => knock.transfers());
  handle('pauseTransfer', (id: string) => knock.pauseTransfer(id));
  handle('resumeTransfer', (id: string) => knock.resumeTransfer(id));
  handle('cancelTransfer', (id: string) => knock.cancelTransfer(id));
  handle('clearTransfers', () => knock.clearTransfers());
  handle('tailscale', () => knock.tailscale());
  handle('startTailscale', () => knock.startTailscale());
}

// ---------- start ----------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showWindow());
  nativeTheme.themeSource = 'dark';
  app.setAboutPanelOptions({ applicationName: 'Knock', applicationVersion: app.getVersion(), copyright: 'Copyright © 2026 Mohsin Iqbal', website: REPO });

  void app.whenReady().then(async () => {
    const store = new Store(DATA, cipher, defaults());
    knock = new Knock(store, {
      logsDir: LOGS,
      // On macOS each remote desktop runs as its own small app, so the Dock shows the device with Knock's icon.
      apps: isMac ? { dir: join(DATA, 'remote'), icon: join(RESOURCES, 'remote', 'icon.icns'), bundleId: 'app.knock.desktop' } : null,
      notify,
      screen: () => {
        const d = screen.getPrimaryDisplay();
        return { width: d.size.width, height: d.size.height, scale: d.scaleFactor };
      },
    });
    if (store.isNew) await importLegacy();
    knock.on('state', (s: StateMap) => {
      send('knock:state', s);
      updateTray(s);
    });
    knock.on('devices', (d) => send('knock:devices', d));
    knock.on('scan', (s) => send('knock:scan', s));
    knock.on('transfers', (t) => send('knock:transfers', t));
    knock.on('tailscale', (t) => send('knock:tailscale', t));

    // In development the bundle is Electron's own, so set Knock's Dock icon explicitly (packaged builds have it).
    if (DEV && isMac) app.dock?.setIcon(join(HERE, '../../build/icon.png'));
    menu();
    ipc();
    createWindow();
    applySettings(store.settings());
    knock.start();
    startUpdates({
      packaged: !DEV,
      handle,
      broadcast: (state) => send('knock:update', state),
      beforeInstall: () => {
        quitting = true;
      },
    });

    app.on('activate', () => showWindow());
  });

  app.on('window-all-closed', () => {
    if (!knock?.store.settings().showInMenuBar && !isMac) app.quit();
  });
  app.on('before-quit', () => {
    quitting = true;
    knock?.stop();
  });
}
