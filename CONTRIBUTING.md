# Contributing to Knock

Thanks for wanting to help. This page explains how changes get in and what we look for.

## How a change gets in

1. For anything bigger than a small fix, open an issue first and say what you want to do. That way you
   don't build something that won't be accepted.
2. Fork the repo, make a branch, and open a pull request against `dev`.
3. The checks run on Linux, macOS and Windows. All three must pass.
4. The maintainer reviews and merges. Nobody pushes to `dev` or `main` directly.

`dev` is where work collects. `main` only changes when a release goes out: merging `dev` into `main`
publishes the version in `package.json` (see [Releasing](README.md#releasing)).

Keep each pull request to one change. Small ones get reviewed faster.

## Get it running

You need Node 22.12+. The [README](README.md#development) has the details. The short version:

```sh
npm install
npm run dev     # the app with hot reload
```

Before you push, run what the checks run:

```sh
npm run check   # typecheck + lint + tests
```

`npm run format` fixes most lint complaints.

## What we look for

- **Keep it simple.** Make the smallest change that works. No extra layers, options or "just in case" code.
- **Fix the real cause**, once, in the place it lives.
- **The engine stays plain.** `src/main/core/` has no Electron imports, so it can be tested on its own.
  Add tests in `test/` for changes there.
- **The UI only talks to the system through `src/preload`.** Leave Electron security on (`contextIsolation`,
  `sandbox`, no `nodeIntegration`, the strict CSP).
- **Secrets stay on the machine.** Passwords go through `safeStorage`, never into logs, files in plain text or
  command lines.
- **SSH stays narrow.** Knock only runs `systemctl poweroff` and `systemctl reboot` on other computers, and sends
  files over SFTP or to `tar` (which unpacks them) as the computer's own user. Don't add other commands or use sudo
  for anything else.
- **Works on all three systems.** If something is macOS-, Windows- or Linux-only, say so in the pull request.
- **Add a line to `CHANGELOG.md`** for anything a user would notice.

The [Development](README.md#development) section of the README describes where the code lives.

## Bugs, ideas and security

- Found a bug or have an idea? [Open an issue](https://github.com/MohsinGito/Knock/issues/new/choose).
- Found a security problem? Please don't open a public issue. See [SECURITY.md](SECURITY.md).

## License

Knock is MIT licensed. By sending a pull request you agree your change is under the same license.
