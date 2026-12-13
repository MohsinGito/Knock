import { MoreHorizontal, Plus, Radar, RefreshCw, Settings, Zap } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tooltip } from '@/components/ui/misc';
import { isMac, knock, modKey, openDialog } from '@/lib/knock';
import { cn } from '@/lib/utils';

export function TitleBar() {
  const [spinning, setSpinning] = useState(false);
  const refresh = async () => {
    setSpinning(true);
    await knock.refresh().finally(() => setTimeout(() => setSpinning(false), 400));
  };
  return (
    <header className={cn('drag flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg-2 pr-3', isMac ? 'pl-[84px]' : 'pl-3')}>
      <img src="./icon.png" alt="" className="size-6" draggable={false} />
      <span className="text-[14px] font-semibold tracking-tight">Knock</span>
      <div className="flex-1" />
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
      <Button variant="ghost" onClick={() => openDialog({ kind: 'discover' })}>
        <Radar />
        Find devices
      </Button>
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
    </header>
  );
}
