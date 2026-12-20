import type { DeviceInput, DeviceView } from '@shared/types';
import { Check, KeyRound, MonitorPlay, Power, Settings2, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { closeDialog, knock, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';
import { LinuxSetup } from './LinuxSetup';

type Form = { name: string; mac: string; host: string; rdpUser: string; rdpPassword: string; sshUser: string; fullscreen: boolean };

const blank: Form = { name: '', mac: '', host: '', rdpUser: '', rdpPassword: '', sshUser: '', fullscreen: true };

export function DeviceDialog() {
  const dialog = useKnock((s) => s.dialog);
  const draft = useKnock((s) => s.draft);
  const devices = useKnock((s) => s.devices);
  const open = dialog?.kind === 'add' || dialog?.kind === 'edit';
  const device = dialog?.kind === 'edit' ? devices.find((d) => d.id === dialog.id) : undefined;
  const [form, setForm] = useState<Form>(blank);
  const [tab, setTab] = useState('general');
  const [saving, setSaving] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the dialog opens on a device
  useEffect(() => {
    if (!open) return;
    setTab(dialog?.kind === 'edit' ? (dialog.tab ?? 'general') : 'general');
    setForm(device ? { ...blank, ...pick(device) } : { ...blank, ...draft });
  }, [open, dialog && 'id' in dialog ? dialog.id : null]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const input: DeviceInput = { name: form.name, mac: form.mac, host: form.host, rdpUser: form.rdpUser, sshUser: form.sshUser, fullscreen: form.fullscreen };
      if (form.rdpPassword) input.rdpPassword = form.rdpPassword;
      if (device) await knock.updateDevice(device.id, input);
      else await knock.addDevice(input);
      toast.success(device ? 'Saved' : `Added ${form.name.trim()}`);
      closeDialog();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDialog()}>
      {open ? (
        <DialogContent
          title={device ? `Edit ${device.name}` : 'Add a device'}
          description="Knock stores everything on this computer only. Passwords are encrypted with your system keychain."
          wide
        >
          <form onSubmit={save} className="flex min-h-0 flex-col">
            <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-col">
              <TabsList className="px-4">
                <TabsTrigger value="general">
                  <Settings2 />
                  General
                </TabsTrigger>
                <TabsTrigger value="rdp">
                  <MonitorPlay />
                  Remote desktop
                  {device?.hasRdpPassword && device.rdpUser ? <Check className="text-ok" /> : null}
                </TabsTrigger>
                <TabsTrigger value="power">
                  <Power />
                  Shutdown &amp; restart
                  {device?.sshUser ? <Check className="text-ok" /> : null}
                </TabsTrigger>
              </TabsList>
              <DialogBody className="max-h-[52vh] min-h-[300px] pt-4">
                <TabsContent value="general" className="flex flex-col gap-4">
                  <Field label="Name">
                    <Input value={form.name} onChange={set('name')} placeholder="Studio PC" required autoFocus />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="MAC address" hint="The network card that wakes it.">
                      <Input value={form.mac} onChange={set('mac')} placeholder="a1:b2:c3:d4:e5:f6" className="font-mono" required />
                    </Field>
                    <Field label="Address" hint="IP or hostname, for status and connecting.">
                      <Input value={form.host} onChange={set('host')} placeholder="192.168.1.20" className="font-mono" />
                    </Field>
                  </div>
                  <TailscalePicks host={form.host} onPick={(host) => setForm((f) => ({ ...f, host }))} />
                  <p className="text-[12px] text-faint">
                    Give the computer a fixed address (a DHCP reservation in your router) so Knock always finds it. Wake-on-LAN must be enabled in its BIOS/UEFI
                    and network settings.
                  </p>
                </TabsContent>

                <TabsContent value="rdp" className="flex flex-col gap-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Username">
                      <Input value={form.rdpUser} onChange={set('rdpUser')} placeholder="Remote desktop user" className="font-mono" autoComplete="off" />
                    </Field>
                    <Field label="Password" hint={device?.hasRdpPassword ? 'Saved. Type a new one to replace it.' : undefined}>
                      <Input
                        type="password"
                        value={form.rdpPassword}
                        onChange={set('rdpPassword')}
                        placeholder={device?.hasRdpPassword ? '•••••••• saved' : 'Remote desktop password'}
                        autoComplete="new-password"
                      />
                    </Field>
                  </div>
                  <label className="flex items-center justify-between rounded-md border border-line bg-bg-2 px-3 py-2.5">
                    <span>
                      <span className="block text-[13px]">Full screen</span>
                      <span className="block text-[11.5px] text-faint">Sharp at your display's native resolution. Off opens a resizable window.</span>
                    </span>
                    <Switch checked={form.fullscreen} onCheckedChange={(v) => setForm((f) => ({ ...f, fullscreen: v }))} />
                  </label>
                  <p className="text-[12px] text-faint">
                    Works with Windows Remote Desktop, GNOME Remote Desktop and xrdp. <b className="text-muted">Connect</b> wakes the computer if it's off,
                    waits for it to boot, then opens the session.
                  </p>
                </TabsContent>

                <TabsContent value="power" className="flex flex-col gap-4">
                  <Field label="SSH username" hint="Run whoami on the computer to see it.">
                    <Input value={form.sshUser} onChange={set('sshUser')} placeholder="Linux username" className="font-mono" autoComplete="off" />
                  </Field>
                  {device ? <HostKey device={device} /> : null}
                  <LinuxSetup />
                </TabsContent>
              </DialogBody>
            </Tabs>
            <DialogFooter className="justify-end">
              <Button type="button" variant="ghost" onClick={closeDialog}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {device ? 'Save' : 'Add device'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function HostKey({ device }: { device: DeviceView }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-line bg-bg-2 px-3 py-2 text-[12px]">
      {device.hasHostKey ? <ShieldCheck className="size-4 text-ok" /> : <KeyRound className="size-4 text-faint" />}
      <span className="flex-1 text-muted">
        {device.hasHostKey ? 'SSH identity trusted. Knock refuses to connect if it changes.' : 'Knock trusts its SSH identity the first time it connects.'}
      </span>
      {device.hasHostKey ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => knock.forgetHostKey(device.id).then(() => toast.success('SSH identity forgotten'))}>
          Forget
        </Button>
      ) : (
        <Badge>not yet</Badge>
      )}
    </div>
  );
}

const pick = (d: DeviceView) => ({ name: d.name, mac: d.mac, host: d.host, rdpUser: d.rdpUser, sshUser: d.sshUser, fullscreen: d.fullscreen });

/** The computers on this computer's Tailscale network, to fill in as the address (it works at home and away). */
function TailscalePicks({ host, onPick }: { host: string; onPick(host: string): void }) {
  const peers = useKnock((s) => s.tailscale.peers);
  if (!peers.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] text-muted">On your Tailscale network (reachable at home and away):</span>
      <div className="flex flex-wrap gap-1.5">
        {peers.map((p) => (
          <button
            key={p.ip}
            type="button"
            onClick={() => onPick(p.ip)}
            className={`rounded-md border px-2 py-1 font-mono text-[11.5px] hover:bg-surface-2 ${host === p.ip ? 'border-brand-b text-fg' : 'border-line-2 text-muted'}`}
            title={`${p.dnsName || p.name} · ${p.os}${p.online ? ' · online' : ' · offline'}`}
          >
            <span className={`mr-1.5 inline-block size-1.5 rounded-full align-middle ${p.online ? 'bg-ok' : 'bg-line-2'}`} />
            {p.name} · {p.ip}
          </button>
        ))}
      </div>
    </div>
  );
}
