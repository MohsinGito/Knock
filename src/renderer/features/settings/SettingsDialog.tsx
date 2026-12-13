import type { Settings } from '@shared/types';
import { AlertTriangle, CircleCheck, FolderOpen, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useEnvironment } from '@/app/StatusBar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Section, Switch } from '@/components/ui/misc';
import { closeDialog, knock, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';

const HINT: Record<string, string> = {
  darwin: 'brew install freerdp',
  linux: 'sudo apt install freerdp3-sdl',
  win32: 'winget install FreeRDP.FreeRDP',
};

export function SettingsDialog() {
  const open = useKnock((s) => s.dialog?.kind === 'settings');
  const [s, setS] = useState<Settings | null>(null);
  const [env, setEnv] = useEnvironment(open);

  useEffect(() => {
    if (open) void knock.getSettings().then(setS);
  }, [open]);

  const save = async (patch: Partial<Settings>) => {
    try {
      setS(await knock.setSettings(patch));
      setEnv(await knock.environment());
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const browse = async (key: 'sshKeyPath' | 'freerdpPath', title: string) => {
    const path = await knock.pickFile(title);
    if (path) await save({ [key]: path });
  };

  const row = 'flex items-center justify-between gap-4 rounded-md border border-line bg-bg-2 px-3 py-2.5';

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDialog()}>
      {open && s && env ? (
        <DialogContent title="Settings" wide>
          <DialogBody className="max-h-[60vh] gap-6">
            <Section title="General">
              <label className={row}>
                <span>Keep Knock in the {env.platform === 'darwin' ? 'menu bar' : 'system tray'}</span>
                <Switch checked={s.showInMenuBar} onCheckedChange={(v) => save({ showInMenuBar: v })} />
              </label>
              {env.platform !== 'linux' ? (
                <label className={row}>
                  <span>Open Knock when I log in</span>
                  <Switch checked={s.launchAtLogin} onCheckedChange={(v) => save({ launchAtLogin: v })} />
                </label>
              ) : null}
              <label className={row}>
                <span>Notify me when a computer wakes, shuts down or is ready</span>
                <Switch checked={s.notifications} onCheckedChange={(v) => save({ notifications: v })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Check status every (seconds)">
                  <Input
                    type="number"
                    min={2}
                    max={120}
                    defaultValue={s.pollInterval}
                    onBlur={(e) => save({ pollInterval: clamp(e.target.value, 2, 120, 5) })}
                  />
                </Field>
                <Field label="Wait for a woken computer up to (seconds)">
                  <Input
                    type="number"
                    min={30}
                    max={900}
                    defaultValue={s.bootTimeout}
                    onBlur={(e) => save({ bootTimeout: clamp(e.target.value, 30, 900, 180) })}
                  />
                </Field>
              </div>
            </Section>

            <Section title="Remote desktop">
              <div className={row}>
                <span className="flex min-w-0 items-center gap-2">
                  {env.freerdp ? <CircleCheck className="size-4 shrink-0 text-ok" /> : <AlertTriangle className="size-4 shrink-0 text-warn" />}
                  <span className="min-w-0">
                    <span className="block">{env.freerdp ? 'FreeRDP found' : 'FreeRDP not found'}</span>
                    <span className="selectable block truncate font-mono text-[11.5px] text-faint">
                      {env.freerdp ??
                        (env.platform === 'win32' ? 'Knock will use Remote Desktop Connection instead.' : `Install it: ${HINT[env.platform] ?? HINT.linux}`)}
                    </span>
                  </span>
                </span>
                <div className="flex shrink-0 gap-1.5">
                  {s.freerdpPath ? (
                    <Button size="sm" variant="ghost" onClick={() => save({ freerdpPath: '' })}>
                      Auto-detect
                    </Button>
                  ) : null}
                  <Button size="sm" onClick={() => browse('freerdpPath', 'Choose the FreeRDP program')}>
                    Choose…
                  </Button>
                </div>
              </div>
            </Section>

            <Section title="Shutdown & restart (SSH)">
              <div className={row}>
                <span className="flex min-w-0 items-center gap-2">
                  <KeyRound className={`size-4 shrink-0 ${env.sshKey.exists ? 'text-ok' : 'text-warn'}`} />
                  <span className="min-w-0">
                    <span className="block">{env.sshKey.exists ? 'SSH key' : 'No SSH key yet'}</span>
                    <span className="selectable block truncate font-mono text-[11.5px] text-faint">{env.sshKey.path}</span>
                  </span>
                </span>
                <div className="flex shrink-0 gap-1.5">
                  {env.sshKey.publicKey ? (
                    <Button size="sm" variant="ghost" onClick={() => knock.copy(env.sshKey.publicKey!).then(() => toast.success('Public key copied'))}>
                      Copy public key
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => knock.createSshKey().then(setEnv)}>
                      Create key
                    </Button>
                  )}
                  <Button size="sm" onClick={() => browse('sshKeyPath', 'Choose an SSH private key')}>
                    Choose…
                  </Button>
                </div>
              </div>
            </Section>

            <Section title="Data">
              <div className={row}>
                <span className="min-w-0">
                  <span className="block">Devices, settings and encrypted passwords</span>
                  <span className="selectable block truncate font-mono text-[11.5px] text-faint">{env.dataDir}</span>
                </span>
                <Button size="sm" onClick={() => knock.openLogs()}>
                  <FolderOpen />
                  Open logs
                </Button>
              </div>
            </Section>
          </DialogBody>
          <DialogFooter>
            <span className="flex-1 text-[11.5px] text-faint">Knock {env.version}</span>
            <Button onClick={closeDialog}>Done</Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

const clamp = (v: string, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback;
};
