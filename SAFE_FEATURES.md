# Safe feature boundaries

This file describes the boundaries RiftOps actually implements. It is the document linked from the README. It is not a statement that Riot Games has reviewed or allowed the app.

## Game process

RiftOps does not attach to `League of Legends.exe`, read or write that process's memory, inject a DLL, or hook DirectX or Vulkan. It does not load Pengu Loader or inject JavaScript or CSS into the League client UI.

League reads and League actions use two local Riot endpoints:

- the League Client API (LCU) on `127.0.0.1`, using the port and credentials in the client's lockfile
- the live Game Client Data API at `https://127.0.0.1:2999` during a running game

Those calls include mutations: creating a lobby, setting roles, accepting or declining a ready check, banning, picking, swapping, honoring, crafting loot, selecting rewards, and changing loadouts. Queue and champion-select automation in Play Flow and Quality of Life drives the same API. Full Auto can be started and stopped from the desktop app only.

Absence of a memory read is not a compatibility promise from Riot. Riot's terms still govern third-party programs that automate the client or alter presence.

## Chat presence

Offline and mobile presence do not go through the LCU availability field alone. When the masking proxy is active, RiftOps:

- rewrites Riot's client-config chat host and port so the client connects to a TLS proxy on this computer
- forwards that session upstream to Riot's chat servers
- rewrites outgoing presence stanzas, including removing League and Valorant presence for Offline
- can insert a local roster contact used to send presence commands

The proxy listener must bind to loopback. A rejected handshake falls back to native Riot chat. On Windows release builds, Offline masking requires the bundled trusted certificate. Native chat rejects an Offline request when that proxy is not active.

The optional proxy-setup path can add one marked line to the operating-system hosts file so the proxy hostname resolves to `127.0.0.1`. That line is labeled `# RiftOps managed chat proxy`. End-user release builds ship a fixed hostname and certificate; they do not ask for a DuckDNS token.

## Accounts

RiftOps has no Riot password field. Account switching stores Riot's remembered-login files for a named profile. Those files are sealed with Windows DPAPI or the macOS Keychain, checked against the live Riot ID before replacement, and given a local expiry. The vault does not extend Riot's own authentication lifetime.

DPAPI protection is bound to the Windows user. Another process running as that same user can decrypt a vault it can read. RiftOps does not upload the vault.

## Phone companion

Phone control is off until the desktop app turns it on. It listens on a private IPv4 address, ports 24081–24090, with a locally generated TLS certificate. The pairing code lasts 5 minutes, is compared in constant time, and is discarded on first use. A paired session lasts up to 8 hours and is held in memory.

A paired phone can read session, social, match, collection, and progress data, and it can:

- accept or decline a ready check
- create and control lobbies, including custom games
- take champion-select actions, including dodge, reroll, swaps, and rune-page selection
- honor, play again, and claim event rewards
- change availability and the status message
- apply profile, preparation, and lobby presets
- act on friend requests and send lobby invites
- list, download, and watch replays
- launch League

Saved logins, settings backup and restore, diagnostics, loot crafting, update checks, quitting the app, and starting or stopping Full Auto stay on the desktop. The route list is `remoteCapabilities` in `cmd/riftops-ui/remote_access.go`. A new desktop route is not reachable from the phone unless it is added there.

## Other network

The desktop dashboard binds to `127.0.0.1`. RiftOps does not operate an account service or an analytics collector.

These calls leave the machine when the related feature is used:

- Riot client, chat, and API endpoints
- Data Dragon and CommunityDragon, for public game artwork and names
- the GitHub Releases API, for update checks

Diagnostic logs pass through redaction that removes authorization headers, tokens, pairing secrets, and local file paths.
