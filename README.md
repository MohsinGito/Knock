<p align="center">
  <img src="docs/images/banner.png" alt="" width="100%" />
</p>

<p align="center">
  <img src="docs/images/icon.png" alt="Knock" width="96" />
</p>

<h1 align="center">Knock</h1>

<p align="center">
  <b>Wake, check, power and remote into the computers on your network. One click.</b>
</p>

<p align="center">
  <a href="https://github.com/MohsinGito/Knock/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/MohsinGito/Knock?style=flat-square&color=4c9dff" /></a>
  <a href="https://github.com/MohsinGito/Knock/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/MohsinGito/Knock/ci.yml?branch=main&style=flat-square&label=CI" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-8d94a3?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/MohsinGito/Knock?style=flat-square&color=a78bfa" /></a>
</p>

---

Your desktop sleeps in another room. Knock wakes it with Wake-on-LAN, shows you the moment it's up, and drops you
straight into its desktop over RDP, sharp at your display's native resolution. When you're done, shut it down or
restart it from the same window, or from the menu bar without opening the app at all.

<p align="center">
  <img src="docs/images/screen-main.png" alt="Knock's house map: four computers around this Mac, one awake and selected, with Connect, Restart and Shut down beside it" width="860" />
</p>

## Features

- **House map.** Your network drawn around this computer: awake computers close in, asleep ones further out, and
  computers Knock found but you haven't saved on the edge. Pick one and the panel beside the map shows only the buttons
  that make sense right now (*Wake & connect* when it's asleep, *Connect* when it's awake, *Disconnect* while a session
  is open) and a checklist of what it's set up for, with a *Set up* button for anything missing. Prefer a list? It's one
  click away.
- **Connect in one click.** Knock checks whether the computer is up, wakes it if it isn't, waits for it to boot, and opens
  remote desktop. You see each step on the card: *Waking up… → Waiting for it to boot… → Opening remote desktop…*
- **Live status.** Every computer shows Awake or Asleep, how long it's been up, how quickly it answers, and which services
  answer (RDP, SSH), refreshed every few seconds. Knock remembers how long each one takes to start.
- **A tab for every open remote desktop** at the top of the window. Click one to bring that desktop to the front,
  switch it between full screen and a window, or close it. On macOS each desktop shows in the Dock under its computer's
  name with Knock's icon.
- **Shut down and restart** Linux computers over SSH with a dedicated key. A sudoers rule allows those two commands and nothing else.
- **Send files and folders.** Drop them on a computer (its card, its place on the map, the panel beside the map, or its
  remote desktop tab) and pick the folder they go into. A panel above the status bar shows each transfer's progress,
  speed and time left, with pause, resume and cancel. Files already there unchanged are skipped, and a transfer that
  stops picks up where it left off, so sending a big folder again only sends what changed. Folders of thousands of
  small files stream in one go, so a send runs as fast as your network allows. It works with any computer that has
  SSH (Linux, macOS with Remote Login, Windows with OpenSSH Server) and uses the same key as shutdown.
- **Menu bar / system tray.** Every device with its status, and Connect, Wake, Restart and Shut Down, without opening the window.
- **Notifications** when a computer wakes up, finishes shutting down, or is back after a restart.
- **Find devices.** Knock looks around your network in the background and puts new computers on the map, ready to save.
  It fills in the MAC address when your system or the computer tells it (see below).
- **Wake any MAC address** with a one-off packet, without saving the device.
- **Secrets stay on your machine.** RDP passwords are encrypted with the OS keychain (macOS Keychain, Windows DPAPI,
  Linux Secret Service). Nothing is sent anywhere, and there is no account or cloud.
- **Updates in one click.** When a new version is out, an **Update** button appears at the top right. Click it to
  download, then **Restart now** (or it installs the next time you quit).

<table>
  <tr>
    <td><img src="docs/images/screen-rdp.png" alt="Remote desktop settings for a device" /></td>
    <td><img src="docs/images/screen-power.png" alt="Shutdown and restart setup with copyable commands" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Per-device remote desktop settings</sub></td>
    <td align="center"><sub>Guided one-time setup for shutdown and restart</sub></td>
  </tr>
</table>

## Install

Download the latest build for your system from **[Releases](https://github.com/MohsinGito/Knock/releases/latest)**:

| System  | File                       |
| ------- | -------------------------- |
| macOS   | `Knock-x.y.z-arm64.dmg` (Apple silicon) or `Knock-x.y.z.dmg` (Intel) |
| Windows | `Knock-Setup-x.y.z.exe`    |
| Linux   | `Knock-x.y.z.AppImage` or `.deb` |

Knock opens remote desktop sessions with **[FreeRDP](https://www.freerdp.com/)**. Install it once:

```bash
brew install freerdp                 # macOS
sudo apt install freerdp3-sdl        # Ubuntu / Debian (or freerdp3-x11)
winget install FreeRDP.FreeRDP       # Windows (optional: Knock falls back to Remote Desktop Connection)
```

Knock finds it automatically. You can also pick the program yourself in **Settings → Remote desktop**.

> **macOS:** builds that aren't notarized need one right-click → **Open** the first time. On first use, macOS asks
> whether Knock may find devices on your local network: choose **Allow**, or waking and status checks can't reach your computers.

## Set up a computer

Each computer needs a one-time setup. Knock only needs what you'll use.

### 1. Wake-on-LAN (to wake it)

1. In the computer's BIOS/UEFI, enable **Wake on LAN** (sometimes called *Power On by PCI-E* or *Resume by LAN*).
2. In the OS, allow the network card to wake the machine:
   - **Linux:** `sudo nmcli connection modify "<your connection>" 802-3-ethernet.wake-on-lan magic`
   - **Windows:** Device Manager → network adapter → *Power Management* → *Allow this device to wake the computer* and *Only allow a magic packet*.
3. Use a wired connection. Most Wi-Fi cards can't be woken.
4. Give it a fixed address (a DHCP reservation in your router) so Knock always finds it.

### 2. Remote desktop (to connect)

- **Windows:** Settings → System → Remote Desktop → **On** (Pro or higher).
- **Linux (GNOME):** Settings → System → Remote Desktop → enable **Remote Login**, then set a username and password.
- **Linux (other desktops):** `sudo apt install xrdp && sudo systemctl enable --now xrdp`.

In Knock, open the device's **Edit → Remote desktop** tab and enter that username and password.

### 3. Shutdown and restart (optional)

Open **Edit → Shutdown & restart** and choose what the computer runs.

**Linux.** Knock shows three commands with copy buttons to run on the Linux computer:

1. Install and start SSH.
2. Authorize Knock's SSH key. Knock creates its own ed25519 key; no password is involved.
3. Add a sudoers rule that allows **only** `systemctl poweroff` and `systemctl reboot` without a password.

Then enter the SSH username (`whoami` on that computer). The first connection pins the computer's SSH identity, and
Knock refuses to connect if that identity changes.

Steps 1 and 2 are also all that **sending files** needs; the sudoers rule is only for shutdown and restart. The rule
is checked with `visudo` before it's installed.

**Windows.** Two PowerShell commands (Run as administrator): install and start Microsoft's OpenSSH Server, and add
Knock's key to the administrators' key file. The SSH username is the Windows account name. Knock runs only
`shutdown /s /t 0` and `shutdown /r /t 0`.

### 4. Dual boot (optional)

For a computer that starts more than one system, such as Linux and Windows:

1. Give each system its own card, with the **same MAC address** and that system's own address.
2. Set up **Shutdown & restart** on each (Linux and Windows as above).
3. In each card's **Edit → Dual boot**, click **Read from the computer** (while it runs Linux) and pick the boot
   entry that starts that system.
4. On the Linux card, run the Shutdown & restart step 3 command again: it now also allows starting the other
   systems' entries next.

Then **Connect** on a system that isn't running restarts the computer into it: Linux sets UEFI *BootNext* (one boot
only) with `efibootmgr --bootnext` and reboots; Windows restarts, which starts the computer's first boot choice. So
**put Linux first in the BIOS/UEFI boot order**: then Knock can switch both ways. When the computer is off, Connect
wakes it, and if the other system starts, switches once. Knock never loops: if a restart comes back as the same
system, it stops and says why.

### 5. Away from home (optional)

Knock talks to a computer at the address you give it, so it works from anywhere that address can be reached. Don't
open RDP or SSH to the internet. Put both computers on a private network instead, such as
[Tailscale](https://tailscale.com) (or self-hosted [Headscale](https://headscale.net), or plain WireGuard):

1. Install Tailscale on this computer and on the one you connect to, and sign in to the same account on both.
2. In the Tailscale admin console, turn off **key expiry** for the computer you connect to, so it stays reachable.
3. In Knock, set that computer's address to its Tailscale address (`100.x.y.z`, or its MagicDNS name). The address
   field lists the computers on your Tailscale network to pick from. At home, Tailscale connects the two directly
   over your network, so nothing gets slower.

Knock reads Tailscale's state from the Tailscale app on this computer (it doesn't bundle Tailscale). The status bar
shows whether it's on; a computer with a Tailscale address says *Tailscale is off on this computer* instead of
*Offline* when that's the reason; and Connect, shutdown, restart and sending files turn Tailscale on first if it's off.
Knock never signs in for you: if Tailscale needs a login, it says so. On Linux, starting Tailscale needs `sudo` unless
you've made yourself its operator (`sudo tailscale set --operator=$USER`).

Connect, shutdown, restart, status and sending files then work at home and away. **Wake doesn't:** the wake signal
only reaches computers on the network you're on. Keep a computer you need from away on, and have it start by itself
after a power cut (BIOS: *Restore on AC power loss → Power On*).

## How it works

```mermaid
flowchart LR
  A([Connect]) --> B{RDP port<br/>answering?}
  B -- yes --> F[Open FreeRDP]
  B -- no --> C[Send magic packet<br/>to every broadcast address]
  C --> D{Up within<br/>3 minutes?}
  D -- "not yet (resend every 30 s)" --> D
  D -- yes --> E[Wait for the login screen]
  E --> F
  D -- no --> X[Show why on the card]
```

- **Wake:** a standard magic packet (6 × `FF` followed by the MAC address 16 times), sent three times on UDP ports 9 and 7
  to `255.255.255.255` and to each local network's broadcast address.
- **Status:** TCP checks on ports 3389 (RDP) and 22 (SSH). A refused connection still means the machine is up. When both
  ports go unanswered, Knock falls back to `ping`.
- **Remote desktop:** FreeRDP receives its arguments on standard input, so the password never appears in the process list.
  Full screen uses the display's native pixels with matching desktop scaling, plus clipboard, sound and H.264 graphics.
- **Find devices:** TCP checks on 3389, 22 and 445 at every address on each local /24 (anything that answers is there),
  plus the ARP table where the system lets apps read it. Where it doesn't (recent macOS), a NetBIOS node status query asks
  Windows computers for their name and MAC. A computer that answers neither needs its MAC typed in once
  (`ipconfig /all` on Windows, `ip link` on Linux).
- **Power:** an SSH session (via [`ssh2`](https://github.com/mscdex/ssh2)) runs `sudo -n systemctl poweroff|reboot`, and
  no other command. A connection that drops while the computer powers off counts as success.
- **Sending files:** over the same SSH connection: no extra server, port or password. Knock lists each folder on the
  computer once (many at a time) and compares size and modification time to skip what's already there, then checks
  the computer has the space. Two lanes then run at once:
  - Files under 8 MB go as one tar stream that the computer's own `tar` unpacks as it arrives, so thousands of small
    files cost no round trip each. An interrupted file is left with the wrong size or time, so the next send replaces it.
  - Bigger files go over SFTP, each to a hidden `.name.<tag>.knockpart` beside its place, renamed when complete, so a
    half-sent file never looks finished. The tag comes from the file's size and time, so an interrupted file resumes
    only into the same version of it. Several go at once, each with many writes in flight.

  A computer without `tar`, and Windows, get everything over SFTP. The socket has Nagle's algorithm off: SFTP is small
  request/reply exchanges, and with it on each one waits out the other side's delayed ACK.

## Privacy & security

| What                       | Where it lives                                                                  |
| -------------------------- | ------------------------------------------------------------------------------- |
| Devices and settings       | `devices.json`, `settings.json` in the app-data folder                          |
| RDP passwords              | `secrets.json`, encrypted with the OS keychain via Electron `safeStorage`       |
| SSH host fingerprints      | `known-hosts.json` (trust on first use)                                         |
| Knock's SSH key            | `ssh/knock_ed25519` (mode `600`)                                                |
| Logs                       | `logs/` (FreeRDP output per device)                                             |

The app-data folder is `~/Library/Application Support/Knock` (macOS), `%APPDATA%\Knock` (Windows) or `~/.config/Knock`
(Linux). Knock makes no network requests beyond your own devices and the GitHub update check. The UI runs sandboxed
with context isolation and a strict Content-Security-Policy; it can only call the functions in `src/preload`.

> Remote desktop certificates are not verified (`/cert:ignore`), because home RDP servers almost always use
> self-signed certificates. Only connect to computers on networks you trust.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Wake does nothing | Check that Wake-on-LAN is on in BIOS **and** the OS, the cable is plugged in, and the MAC address is that of the wired card. Some machines only wake from sleep, not from a full shutdown. |
| *Didn't come online within 3 minutes* | The computer woke but remote desktop isn't running, or its address changed. Set a DHCP reservation, or raise the wait time in Settings. Away from home, wake can't reach it: see [Away from home](#5-away-from-home-optional). |
| *Remote desktop rejected the username or password* | Re-enter them in **Edit → Remote desktop**. On GNOME these are the Remote Login credentials, not your account password. |
| *sudo asked for a password* | Run step 3 of the shutdown setup again. |
| *The device's SSH identity changed* | Expected after a reinstall: **Edit → Shutdown & restart → Forget**. Otherwise, check what's at that address. |
| FreeRDP not found | Install it (see [Install](#install)) or point Knock at it in **Settings → Remote desktop**. |

Logs: **Help → Open Logs Folder**.

## Development

Requires Node 22.12+.

```bash
npm install
npm run dev          # the app with hot reload
npm run check        # typecheck + lint + tests
npm run dist         # installers for the current OS → release/
```

| Path | What's there |
| --- | --- |
| `src/main/index.ts` | Electron main: window, tray, menus, notifications, IPC |
| `src/main/updater.ts` | Update checks against GitHub Releases, the header's Update button and restart |
| `src/main/core/` | The engine, with no Electron imports: `wol`, `probe`, `rdp`, `ssh`, `transfer` (sending files: folder listings, a tar stream and SFTP), `discover`, `store`, `knock` (status, connect flow and the transfer queue) |
| `src/preload/` | The typed bridge (`window.knock`), the UI's only access to the system |
| `src/renderer/` | React 19 + Tailwind v4 + Radix UI: `app/` (shell), `features/` (map, devices, transfer, settings), `components/ui/` (kit), `lib/plan.ts` (which buttons a device gets) |
| `src/shared/` | Types and formatting shared by all three |
| `test/` | Vitest unit tests for the engine |

**Stack:** Electron · TypeScript · React 19 · Tailwind CSS v4 · Radix UI · Zustand · electron-vite · electron-builder ·
electron-updater · ssh2 · Vitest · Biome.

### Releasing

Raise `version` in `package.json`, add its entry to `CHANGELOG.md`, and merge into `main`. GitHub Actions builds the
macOS, Windows and Linux installers and publishes the release, which is also the update feed: installed copies show the
Update button within a few hours (or at their next start). A merge that doesn't raise the version releases nothing.
**Actions → Release → Run workflow** releases a version you type, by hand.

To try an update without publishing, serve `release/` from `npm run dist` over HTTP and start an installed copy with
`KNOCK_UPDATE_URL=http://localhost:8080`. `KNOCK_DISABLE_UPDATES=1` turns update checks off.

To sign and notarize the macOS build, add these repository secrets: `MAC_CERT_P12_BASE64` (the Developer ID Application
certificate exported as `.p12`, base64-encoded), `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
`APPLE_TEAM_ID`. Without them, the builds are unsigned.

## Roadmap

- **Wake from away:** connecting from away already works over Tailscale/WireGuard (see
  [Away from home](#5-away-from-home-optional)). Next: power control that doesn't depend on Wake-on-LAN, through a
  KVM-over-IP box with ATX power control (PiKVM and similar) or a small always-on relay at home.
- Getting files back from a computer, with a browser for its folders.
- An optional Knock helper on each computer for faster transfers on multi-gigabit networks, falling back to SFTP.
- Scheduled wake and shutdown.
- A built-in RDP viewer.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how changes get in, and [SECURITY.md](SECURITY.md) to report a
security problem privately.

## License

[MIT](LICENSE) © 2026 Mohsin Iqbal
