# What's new

What changed in each version of Knock, newest first. Downloads are on the
[Releases page](https://github.com/MohsinGito/Knock/releases).

## 1.5.1

- Fixed: on macOS, the installed app saw Tailscale as off even when it was on, and wouldn't connect to computers on
  Tailscale. (The Tailscale app's own program answers as the command line only when told to, or when run from a
  terminal.)

## 1.5.0

- **Dual boot.** Give each system of a computer its own card (same MAC address) and its boot entry (Edit → Dual
  boot, which reads the entries for you). Connect on the system that isn't running restarts the computer into it,
  and the card says which system is running.
- **Windows shutdown and restart**, over Microsoft's OpenSSH Server (Edit → Shutdown & restart → Windows).
- **Away from home over Tailscale.** The README's new *Away from home* section shows how to reach your computers
  over Tailscale (or WireGuard) without opening RDP or SSH to the internet.
- Tailscale in the status bar: on (with how many of your Tailscale computers are online), off (click to turn it on),
  or not installed when a device needs it.
- A computer reached through Tailscale says *Tailscale is off on this computer* when that's why Knock can't see it,
  and Connect, shutdown, restart and sending files turn Tailscale on first.
- Edit → Address lists the computers on your Tailscale network to pick from.
- When a computer doesn't come online, Knock says that waking only works on its own network, and for a computer on
  Tailscale, when Tailscale last saw it.
- Shutting down, restarting or switching a computer closes its remote desktop window instead of leaving it frozen.
- The Linux sudoers command is checked with `visudo` before it's installed.
- The "remote desktop isn't answering" hint names GNOME's Remote Login instead of only Ubuntu.

## 1.4.0

- Sending is much faster. A folder of many small files now streams in one go instead of file by file: 3,931 files
  that took 72 seconds take 8, and a big folder runs as fast as your network allows. Big files still resume
  part-way after an interruption.
- Sending a folder again checks what's already there in seconds, even with thousands of folders.
- While it checks, the transfers panel counts the folders, so a big send never looks stuck.
- Shutdown, restart and transfers no longer wait about 40 ms on every exchange with the computer.

## 1.3.0

- Send files and folders to a computer: drop them on its card, its place on the map, the panel beside the map or its
  remote desktop tab, or use **Send files…**. Choose the folder they go into (Desktop, Downloads, home or any path).
- A transfers panel above the status bar shows progress, speed and time left, with pause, resume and cancel.
  Knock tells you when a transfer finishes.
- Sending again only sends what changed, and a transfer that stops (a dropped connection, a sleeping computer, Pause)
  picks up where it left off, even halfway through a big file.
- Uses the SSH setup you already have for shutdown and restart (no sudo needed).
- Connect on a computer that's already on but has remote desktop turned off now says so within seconds, with how to
  turn it on, instead of waiting out the whole boot timeout.

## 1.2.0

- Each open remote desktop gets a tab at the top of Knock. Click it to bring that window to the front, switch it
  between full screen and a window, or close it.
- On macOS, remote desktop windows show in the Dock with the computer's name and Knock's icon, instead of "exec".
- The map spreads computers out more evenly, so names and status lines no longer crowd each other.

## 1.1.0

- New house map: your network drawn around this computer, with awake computers close in, asleep ones further out,
  and computers found on your network (but not saved yet) on the edge. Switch to the list any time.
- The panel beside the map shows only the buttons that make sense right now: Wake & connect when a computer is
  asleep, Connect when it's awake, Disconnect while a session is open. A checklist shows what each computer is
  set up for, with a Set up button for anything missing.
- See how long a computer has been up, how quickly it answers, and how long it took to start last time.
- Knock now looks for new computers in the background, and finds them on recent macOS too.
- Updates: when a new version is out, an Update button appears at the top right. Click it, then Restart now.

## 1.0.0

- Wake the computers on your network with Wake-on-LAN, in one click.
- See which computers are on, live.
- Shut down, restart or sleep a computer over SSH.
- Open a remote desktop session to a computer in one click, and disconnect from the same button.
