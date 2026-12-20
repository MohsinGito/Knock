// The one-time setup commands Knock shows with copy buttons. Pure strings, so they're tested.

/**
 * The Linux sudoers rule: exactly the commands Knock runs with sudo and nothing else. Shutdown and restart, plus, on a
 * computer with more than one system, setting the next boot to each other system's entry. The rule is checked with
 * `visudo` before it's installed: a broken file in /etc/sudoers.d would stop sudo working at all.
 */
export function linuxSudoers(bootTargets: string[] = []): string {
  const allowed = ['/usr/bin/systemctl poweroff', '/usr/bin/systemctl reboot', ...bootTargets.map((e) => `$EFI --bootnext ${e}`)];
  const efi = bootTargets.length ? 'EFI=$(PATH="$PATH:/usr/sbin:/sbin" command -v efibootmgr) && [ -n "$EFI" ] && ' : '';
  return `${efi}f=$(mktemp) && echo "$USER ALL=(root) NOPASSWD: ${allowed.join(', ')}" > "$f" && sudo visudo -cqf "$f" && sudo install -m 440 "$f" /etc/sudoers.d/knock; rm -f "$f"`;
}

/** Windows (PowerShell as administrator): install, start and enable Microsoft's OpenSSH Server. */
export const WINDOWS_INSTALL_SSH =
  "Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0; Start-Service sshd; Set-Service -Name sshd -StartupType 'Automatic'";

/**
 * Windows (PowerShell as administrator): let Knock's key in for an administrator account. Administrators' keys go in
 * one shared file that only Administrators and SYSTEM may read (Microsoft's OpenSSH key management guide).
 */
export const windowsAuthorize = (pub: string) =>
  `$f = "$env:ProgramData\\ssh\\administrators_authorized_keys"; if (-not ((Test-Path $f) -and (Select-String -Quiet -SimpleMatch -Path $f -Pattern '${pub}'))) { Add-Content -Path $f -Value '${pub}' }; icacls.exe $f /inheritance:r /grant '*S-1-5-32-544:F' /grant 'SYSTEM:F'`;
