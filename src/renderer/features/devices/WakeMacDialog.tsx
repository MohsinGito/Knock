import { Zap } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { closeDialog, knock, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';

export function WakeMacDialog() {
  const open = useKnock((s) => s.dialog?.kind === 'wake-mac');
  const [mac, setMac] = useState('');
  const [sending, setSending] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const r = await knock.wakeMac(mac);
      toast.success(`Wake packet sent (${r.packets} packets to ${r.targets.length} networks)`);
      closeDialog();
      setMac('');
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDialog()}>
      {open ? (
        <DialogContent title="Wake by MAC address" description="Send a one-off wake packet to any computer on this network without adding it.">
          <form onSubmit={send}>
            <DialogBody>
              <Field label="MAC address">
                <Input value={mac} onChange={(e) => setMac(e.target.value)} placeholder="a1:b2:c3:d4:e5:f6" className="font-mono" required autoFocus />
              </Field>
            </DialogBody>
            <DialogFooter className="justify-end">
              <Button type="button" variant="ghost" onClick={closeDialog}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={sending}>
                {sending ? null : <Zap />}
                Send wake packet
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
