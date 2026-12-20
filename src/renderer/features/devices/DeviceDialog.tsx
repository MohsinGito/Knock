import type { BootEntries, DeviceInput, DeviceView, OsKind } from '@shared/types';
import { Check, KeyRound, Layers, MonitorPlay, Power, Settings2, ShieldCheck } from 'lucide-react';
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
import { LinuxSetup, WindowsSetup } from './LinuxSetup';

type Form = {
  name: string;
  mac: string;
  host: string;
  rdpUser: string;
  rdpPassword: string;
  sshUser: string;
  fullscreen: boolean;
  system: OsKind;
  bootEntry: string;
};

const blank: Form = { name: '', mac: '', host: '', rdpUser: '', rdpPassword: '', sshUser: '', fullscreen: true, system: 'linux', bootEntry: '' };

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
      const input: DeviceInput = {
        name: form.name,
        mac: form.mac,
        host: form.host,
        rdpUser: form.rdpUser,
        sshUser: form.sshUser,
        fullscreen: form.fullscreen,
        system: form.system,
        bootEntry: form.bootEntry,
      };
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
                <TabsTrigger value="boot">
                  <Layers />
                  Dual boot
                  {device?.bootEntry ? <Check className="text-ok" /> : null}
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
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="It runs">
                      <SystemPick value={form.system} onChange={(system) => setForm((f) => ({ ...f, system }))} />
                    </Field>
                    <Field label="SSH username" hint={form.system === 'windows' ? 'Its Windows account name.' : 'Run whoami on the computer to see it.'}>
                      <Input
                        value={form.sshUser}
                        onChange={set('sshUser')}
                        placeholder={form.system === 'windows' ? 'Windows username' : 'Linux username'}
                        className="font-mono"
                        autoComplete="off"
                      />
                    </Field>
                  </div>
                  {device ? <HostKey device={device} /> : null}
                  {form.system === 'windows' ? <WindowsSetup /> : <LinuxSetup bootTargets={form.bootEntry ? bootTargets(devices, device) : []} />}
                </TabsContent>

                <TabsContent value="boot" className="flex flex-col gap-4">
                  <DualBoot device={device} form={form} onEntry={(bootEntry) => setForm((f) => ({ ...f, bootEntry }))} set={set} />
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

const pick = (d: DeviceView): Partial<Form> => ({
  name: d.name,
  mac: d.mac,
  host: d.host,
  rdpUser: d.rdpUser,
  sshUser: d.sshUser,
  fullscreen: d.fullscreen,
  system: d.system ?? 'linux',
  bootEntry: d.bootEntry ?? '',
});

/** The other cards of the same computer (same MAC address). */
const sameComputer = (devices: DeviceView[], d: DeviceView | undefined) => (d ? devices.filter((o) => o.id !== d.id && o.mac === d.mac) : []);

/** The boot entries of the computer's other systems: what this card's Linux may start next. */
const bootTargets = (devices: DeviceView[], d: DeviceView | undefined) =>
  sameComputer(devices, d)
    .map((o) => o.bootEntry)
    .filter((e): e is string => !!e);

function SystemPick({ value, onChange }: { value: OsKind; onChange(v: OsKind): void }) {
  const options: { v: OsKind; label: string }[] = [
    { v: 'linux', label: 'Linux' },
    { v: 'windows', label: 'Windows' },
  ];
  return (
    <div className="flex h-8 rounded-md border border-line-2 bg-bg-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          className={`flex-1 rounded text-[12.5px] ${value === o.v ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * One computer, several systems: each system has its own card (same MAC address, that system's address), and each
 * card its UEFI boot entry. Connect on a system that isn't running then restarts the computer into it.
 */
function DualBoot({
  device,
  form,
  onEntry,
  set,
}: {
  device: DeviceView | undefined;
  form: Form;
  onEntry(entry: string): void;
  set: (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const devices = useKnock((s) => s.devices);
  const [found, setFound] = useState<BootEntries | null>(null);
  const [reading, setReading] = useState(false);
  const others = sameComputer(devices, device);
  const read = async () => {
    if (!device) return;
    setReading(true);
    try {
      setFound(await knock.bootEntries(device.id));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setReading(false);
    }
  };
  return (
    <>
      <p className="text-[12.5px] text-muted">
        For a computer that starts more than one system: give each system its own card, with the same MAC address and that system's own address. Then set each
        card's boot entry, and <b className="text-fg">Connect</b> on a system that isn't running restarts the computer into it.
      </p>
      <div className="rounded-md border border-line bg-bg-2 px-3 py-2 text-[12px]">
        {others.length ? (
          <>
            <span className="text-muted">Same computer: </span>
            {others.map((o, i) => (
              <span key={o.id}>
                {i ? ', ' : ''}
                <span className="text-fg">{o.name}</span>
                <span className="text-faint">
                  {' '}
                  ({o.system === 'windows' ? 'Windows' : 'Linux'}, {o.bootEntry ? `entry ${o.bootEntry}` : 'no entry yet'})
                </span>
              </span>
            ))}
          </>
        ) : (
          <span className="text-faint">No other card has this MAC address yet. Add one for the computer's other system.</span>
        )}
      </div>
      <div className="flex items-end gap-2">
        <Field label="Boot entry" hint="The UEFI entry that starts this system, like 0000.">
          <Input value={form.bootEntry} onChange={set('bootEntry')} placeholder="0000" className="w-28 font-mono" autoComplete="off" />
        </Field>
        <Button type="button" onClick={read} loading={reading} disabled={!device} className="mb-5">
          Read from the computer
        </Button>
      </div>
      {found ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-muted">Boot entries, read through {found.from}. Pick the one that starts this system:</span>
          {found.entries.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => onEntry(e.id)}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[12.5px] hover:bg-surface-2 ${form.bootEntry === e.id ? 'border-brand-b' : 'border-line-2'}`}
            >
              <span className="font-mono text-muted">{e.id}</span>
              <span className="flex-1">{e.name}</span>
              {found.order[0] === e.id ? <Badge>first boot choice</Badge> : null}
              {found.current === e.id ? <Badge>running now</Badge> : null}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="list-disc pl-4 text-[12px] text-faint">
        <li>Linux can start any system next (UEFI BootNext). Its setup in Shutdown &amp; restart then allows exactly that.</li>
        <li>Windows can only restart, which starts the computer's first boot choice: put Linux first in the BIOS/UEFI boot order.</li>
        <li>Each system needs Shutdown &amp; restart set up, so Knock can restart it.</li>
      </ul>
    </>
  );
}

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
