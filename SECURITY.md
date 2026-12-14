# Security

Knock stores device passwords and an SSH key on your computer and runs power commands on your other computers, so
security reports are taken seriously.

## Reporting a problem

Please **don't open a public issue** for a security problem. Report it privately instead:

1. Go to the [Security tab](https://github.com/MohsinGito/Knock/security) of this repo.
2. Press **Report a vulnerability**.
3. Say what you found, how to make it happen, and which version and operating system you use.

Only the maintainer sees the report. You'll get a reply there, and credit in the release notes once it
is fixed, if you want it.

## Supported versions

Fixes go into the newest release. The app updates itself, so the fix reaches everyone on the latest
version.

## Design

- Secrets never leave the machine: RDP passwords are encrypted with the OS keychain (Electron `safeStorage`).
- The UI is sandboxed with context isolation and a strict CSP; it reaches the system only through `src/preload`.
- SSH runs exactly two commands (`systemctl poweroff`, `systemctl reboot`), and the recommended sudoers rule allows only those.
- SSH host keys are pinned on first use; a changed key blocks the connection.
- FreeRDP gets the password on stdin, not on the command line.
