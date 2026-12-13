# Security

Knock stores device passwords and an SSH key on your computer and runs power commands on your other computers, so
security reports are taken seriously.

Please report vulnerabilities privately through
[GitHub Security Advisories](https://github.com/MohsinGito/Knock/security/advisories/new), not in a public issue.

## Design

- Secrets never leave the machine: RDP passwords are encrypted with the OS keychain (Electron `safeStorage`).
- The UI is sandboxed with context isolation and a strict CSP; it reaches the system only through `src/preload`.
- SSH runs exactly two commands (`systemctl poweroff`, `systemctl reboot`), and the recommended sudoers rule allows only those.
- SSH host keys are pinned on first use; a changed key blocks the connection.
- FreeRDP gets the password on stdin, not on the command line.
