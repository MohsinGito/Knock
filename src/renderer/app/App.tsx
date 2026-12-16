import { useEffect } from 'react';
import { Toaster } from 'sonner';
import { ConfirmHost } from '@/components/ui/confirm';
import { Spinner, TooltipProvider } from '@/components/ui/misc';
import { DeviceDialog } from '@/features/devices/DeviceDialog';
import { DeviceList } from '@/features/devices/DeviceList';
import { DiscoverDialog } from '@/features/devices/DiscoverDialog';
import { WakeMacDialog } from '@/features/devices/WakeMacDialog';
import { HouseMap } from '@/features/map/HouseMap';
import { Inspector } from '@/features/map/Inspector';
import { SettingsDialog } from '@/features/settings/SettingsDialog';
import { SendDialog } from '@/features/transfer/SendDialog';
import { TransfersPanel } from '@/features/transfer/Transfers';
import { knock, openDialog, openSend, useKnock } from '@/lib/knock';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';

function useCommands() {
  useEffect(
    () =>
      knock.onCommand((cmd, arg) => {
        if (cmd === 'add') openDialog({ kind: 'add' });
        else if (cmd === 'edit' && arg) {
          const [id, tab] = arg.split(':');
          openDialog({ kind: 'edit', id, tab });
        } else if (cmd === 'discover') openDialog({ kind: 'discover' });
        else if (cmd === 'wake-mac') openDialog({ kind: 'wake-mac' });
        else if (cmd === 'settings') openDialog({ kind: 'settings' });
        else if (cmd === 'send' && arg) openSend(arg);
      }),
    [],
  );
}

export function App() {
  const ready = useKnock((s) => s.ready);
  const map = useKnock((s) => s.view === 'map' && s.devices.length > 0);
  useCommands();
  return (
    <TooltipProvider>
      <div className="flex h-full flex-col">
        <TitleBar />
        <main className={map && ready ? 'flex min-h-0 flex-1' : 'min-h-0 flex-1 overflow-y-auto'}>
          {ready && map ? (
            <>
              <HouseMap />
              <Inspector />
            </>
          ) : ready ? (
            <DeviceList />
          ) : (
            <div className="grid h-full place-items-center">
              <Spinner className="size-6" />
            </div>
          )}
        </main>
        <StatusBar />
      </div>
      <DeviceDialog />
      <DiscoverDialog />
      <WakeMacDialog />
      <SettingsDialog />
      <SendDialog />
      <TransfersPanel />
      <ConfirmHost />
      <Toaster
        theme="dark"
        position="bottom-center"
        offset={{ bottom: 40 }}
        closeButton
        toastOptions={{ className: '!bg-surface !border-line-2 !text-fg !text-[12.5px]' }}
      />
    </TooltipProvider>
  );
}
