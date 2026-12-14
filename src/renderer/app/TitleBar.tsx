import { List, Map as MapIcon, MoreHorizontal, Plus, Radar, RefreshCw, Settings, Zap } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Kbd, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tooltip } from '@/components/ui/misc';
import { isMac, knock, modKey, openDialog, setView, useKnock, type View } from '@/lib/knock';
import { cn, errorText } from '@/lib/utils';
import { SessionTabs } from './SessionTabs';
import { UpdateButton } from './UpdateButton';

const VIEWS: { id: View; label: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'Map', icon: MapIcon },
  { id: 'list', label: 'List', icon: List },
];

export function TitleBar() {
  const [spinning, setSpinning] = useState(false);
  const view = useKnock((s) => s.view);
  const scanning = useKnock((s) => s.scan.scanning);
  const hasDevices = useKnock((s) => s.devices.length > 0);
  const refresh = async () => {
    setSpinning(true);
    await knock.refresh().finally(() => setTimeout(() => setSpinning(false), 400));
  };
  const scan = () => knock.discover().catch((e) => toast.error(errorText(e)));
  return (
    <header className={cn('drag flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg-2 pr-3', isMac ? 'pl-[84px]' : 'pl-3')}>
      <img src="./icon.png" alt="" className="size-6" draggable={false} />
      <span className="mr-2 text-[14px] font-semibold tracking-tight">Knock</span>
      {hasDevices ? (
        <div role="group" aria-label="View" className="flex rounded-md border border-line bg-surface p-0.5">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium transition-colors [&_svg]:size-3.5',
                view === id ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg',
              )}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <SessionTabs />
      <div className="min-w-2 flex-1" />
      <Tooltip
        content={
          <>
            Check status now <Kbd>{modKey}R</Kbd>
          </>
        }
      >
        <Button variant="ghost" size="icon" onClick={refresh} aria-label="Check status now">
          <RefreshCw className={cn(spinning && 'animate-spin')} />
        </Button>
      </Tooltip>
      {view === 'map' && hasDevices ? (
        <Tooltip content="Look for computers on your network">
          <Button variant="ghost" onClick={scan} loading={scanning}>
            {scanning ? null : <Radar />}
            {scanning ? 'Scanning…' : 'Scan network'}
          </Button>
        </Tooltip>
      ) : (
        <Button variant="ghost" onClick={() => openDialog({ kind: 'discover' })}>
          <Radar />
          Find devices
        </Button>
      )}
      <Button variant="primary" onClick={() => openDialog({ kind: 'add' })}>
        <Plus />
        Add device
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More">
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => openDialog({ kind: 'discover' })}>
            <Radar />
            Everything on my network…
          </MenuItem>
          <MenuItem onSelect={() => openDialog({ kind: 'wake-mac' })}>
            <Zap />
            Wake by MAC address…
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => openDialog({ kind: 'settings' })}>
            <Settings />
            Settings…
          </MenuItem>
        </MenuContent>
      </Menu>
      <div className="flex items-center empty:hidden">
        <UpdateButton />
      </div>
    </header>
  );
}
