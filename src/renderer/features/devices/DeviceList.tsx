import { Download, Plus, Radar } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/misc';
import { isMac, knock, openDialog, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';
import { DeviceCard } from './DeviceCard';

export function DeviceList() {
  const devices = useKnock((s) => s.devices);
  if (!devices.length) return <Welcome />;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-2.5 p-5">
      {devices.map((d) => (
        <DeviceCard key={d.id} device={d} />
      ))}
    </div>
  );
}

function Welcome() {
  const importOld = async () => {
    try {
      const { imported } = await knock.importLegacy();
      toast[imported ? 'success' : 'info'](
        imported ? `Imported ${imported} device${imported === 1 ? '' : 's'} from PC Remote` : 'Nothing to import from PC Remote',
      );
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="flex flex-col items-center">
        <img src="./icon.png" alt="" className="mb-2 size-20 drop-shadow-[0_8px_24px_rgba(79,209,255,0.25)]" draggable={false} />
        <EmptyState title={<span className="text-[18px] font-semibold">Knock, and your computer answers.</span>} className="pt-2">
          Add a computer on your network to wake it, see when it's up, shut it down, and open remote desktop to it in one click.
        </EmptyState>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" size="lg" onClick={() => openDialog({ kind: 'add' })}>
            <Plus />
            Add device
          </Button>
          <Button size="lg" onClick={() => openDialog({ kind: 'discover' })}>
            <Radar />
            Find devices on my network
          </Button>
          {isMac ? (
            <Button variant="ghost" size="lg" onClick={importOld}>
              <Download />
              Import from PC Remote
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
