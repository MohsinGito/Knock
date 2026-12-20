import { Check, Copy, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useEnvironment } from '@/app/StatusBar';
import { Button } from '@/components/ui/button';
import { knock } from '@/lib/knock';
import { linuxSudoers, WINDOWS_INSTALL_SSH, windowsAuthorize } from '@/lib/setup';
import { errorText } from '@/lib/utils';

const INSTALL_SSH =
  'command -v sshd >/dev/null || [ -x /usr/sbin/sshd ] || { command -v apt >/dev/null && sudo apt install -y openssh-server; } || { command -v dnf >/dev/null && sudo dnf install -y openssh-server; } || { command -v pacman >/dev/null && sudo pacman -S --noconfirm openssh; } || { command -v zypper >/dev/null && sudo zypper install -y openssh-server; }; sudo systemctl enable --now sshd 2>/dev/null || sudo systemctl enable --now ssh; command -v firewall-cmd >/dev/null && sudo firewall-cmd --permanent --add-service=ssh && sudo firewall-cmd --reload';

const authorize = (pub: string) =>
  `mkdir -p ~/.ssh && grep -qxF "${pub}" ~/.ssh/authorized_keys 2>/dev/null || echo "${pub}" >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys`;

export function Command({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    await knock.copy(text);
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <div className="relative mt-1.5">
      <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-bg py-2 pr-16 pl-2.5 font-mono text-[11.5px] leading-relaxed text-fg/90">
        {text}
      </pre>
      <Button type="button" size="sm" className="absolute top-1.5 right-1.5" onClick={copy}>
        {done ? <Check className="text-ok" /> : <Copy />}
        {done ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

const step = 'flex flex-col';
const n = 'mr-1.5 inline-grid size-4.5 place-items-center rounded-full bg-surface-3 text-[10.5px] font-semibold text-muted';

/** Knock's public key as a command to run, or a button to create the key first. */
function KeyStep({ command }: { command: (pub: string) => string }) {
  const [env, setEnv] = useEnvironment();
  const create = async () => {
    try {
      setEnv(await knock.createSshKey());
      toast.success('SSH key created');
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  if (env?.sshKey.publicKey) return <Command text={command(env.sshKey.publicKey)} />;
  if (!env) return null;
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-md border border-dashed border-line-2 p-2.5 text-[12px] text-muted">
      <KeyRound className="size-4 text-warn" />
      <span className="flex-1">Knock doesn't have an SSH key yet.</span>
      <Button type="button" size="sm" variant="primary" onClick={create}>
        Create key
      </Button>
    </div>
  );
}

/**
 * The one-time setup on a Linux computer so Knock can shut it down and restart it. `bootTargets`: the boot entries of
 * the computer's other systems, which the sudoers rule then also allows as the next boot.
 */
export function LinuxSetup({ bootTargets = [] }: { bootTargets?: string[] }) {
  return (
    <div className="flex flex-col gap-4 rounded-md border border-line bg-surface-2/40 p-3.5">
      <div className="text-[12.5px] font-medium">One-time setup on the Linux computer (run in its terminal)</div>
      <div className={step}>
        <span className="text-[12.5px] text-muted">
          <span className={n}>1</span>Install and start SSH (Ubuntu/Debian, Fedora, Arch, openSUSE):
        </span>
        <Command text={INSTALL_SSH} />
      </div>
      <div className={step}>
        <span className="text-[12.5px] text-muted">
          <span className={n}>2</span>Let Knock's key in (as your normal user):
        </span>
        <KeyStep command={authorize} />
      </div>
      <div className={step}>
        <span className="text-[12.5px] text-muted">
          <span className={n}>3</span>
          {bootTargets.length
            ? `Allow shutdown, restart and starting entry ${bootTargets.join(', ')} next, without a password (and nothing else):`
            : 'Allow shutdown and restart without a password (and nothing else):'}
        </span>
        <Command text={linuxSudoers(bootTargets)} />
      </div>
    </div>
  );
}

/** The one-time setup on a Windows computer: Microsoft's OpenSSH Server and Knock's key. */
export function WindowsSetup() {
  return (
    <div className="flex flex-col gap-4 rounded-md border border-line bg-surface-2/40 p-3.5">
      <div className="text-[12.5px] font-medium">One-time setup on the Windows computer (PowerShell, Run as administrator)</div>
      <div className={step}>
        <span className="text-[12.5px] text-muted">
          <span className={n}>1</span>Install and start Windows' own SSH server:
        </span>
        <Command text={WINDOWS_INSTALL_SSH} />
      </div>
      <div className={step}>
        <span className="text-[12.5px] text-muted">
          <span className={n}>2</span>Let Knock's key in (for an administrator account, the usual first account):
        </span>
        <KeyStep command={windowsAuthorize} />
      </div>
      <p className="text-[12px] text-faint">
        The SSH username is the Windows account name (<span className="font-mono">echo $env:USERNAME</span>). Shutdown and restart need no extra permission on
        Windows.
      </p>
    </div>
  );
}
