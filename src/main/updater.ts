// App updates from GitHub Releases, the way Mosim does them: a new version shows as an Update button
// at the top right; it downloads only when clicked (just the changed blocks), then the window offers a
// restart. A downloaded update also installs on the next quit.
import type { UpdateState } from '@shared/types';
import electronUpdater from 'electron-updater';

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

type Options = {
  /** Updates only run in an installed app. */
  packaged: boolean;
  /** Registers an IPC handler (Knock's `handle`, which wraps replies for the preload). */
  handle(channel: string, fn: (...args: any[]) => unknown): void;
  /** Tells the window where the update is. */
  broadcast(state: UpdateState): void;
  /** Called right before the app quits to install, so closing the window really quits. */
  beforeInstall(): void;
};

/**
 * Checks the feed (`publish` in electron-builder.yml, baked into the installed app as `app-update.yml`)
 * at startup and every few hours. Set `KNOCK_DISABLE_UPDATES=1` to turn it off, or `KNOCK_UPDATE_URL`
 * to read another feed, e.g. `release/` from `npm run dist` served over HTTP, to test an update.
 */
export function startUpdates({ packaged, handle, broadcast, beforeInstall }: Options) {
  const { autoUpdater } = electronUpdater;
  let state: UpdateState = { kind: 'none' };
  const set = (next: UpdateState) => {
    state = next;
    broadcast(state);
  };

  handle('updateState', () => state);
  handle('updateDownload', () => {
    if (state.kind !== 'available') return;
    const { version } = state;
    set({ kind: 'downloading', version, percent: 0 });
    autoUpdater.downloadUpdate().catch((e: unknown) => {
      console.error('[updater]', e);
      if (state.kind === 'downloading') set({ kind: 'available', version });
    });
  });
  handle('updateInstall', () => {
    if (state.kind !== 'ready') return;
    beforeInstall();
    // Quiet install on Windows, then open the new version.
    autoUpdater.quitAndInstall(true, true);
  });

  if (!packaged || process.env.KNOCK_DISABLE_UPDATES === '1') return;

  const feed = process.env.KNOCK_UPDATE_URL;
  if (feed) autoUpdater.setFeedURL({ provider: 'generic', url: feed });

  autoUpdater.logger = console;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', ({ version }) => {
    if (state.kind === 'none' || state.kind === 'available') set({ kind: 'available', version });
  });
  autoUpdater.on('download-progress', ({ percent }) => {
    const rounded = Math.floor(percent);
    if (state.kind === 'downloading' && rounded !== state.percent) set({ ...state, percent: rounded });
  });
  autoUpdater.on('update-downloaded', ({ version }) => set({ kind: 'ready', version }));
  autoUpdater.on('error', (e) => console.error('[updater]', e?.message ?? e));

  const check = () => {
    if (state.kind !== 'none' && state.kind !== 'available') return;
    autoUpdater.checkForUpdates().catch((e: unknown) => console.error('[updater]', e));
  };
  check();
  setInterval(check, CHECK_EVERY_MS);
}
