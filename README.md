<div align="center">
  <img src="docs/favicon.svg" alt="" width="66">
  <h1>RiftOps</h1>
  <p><strong>A League of Legends companion for Windows and Apple Silicon.</strong></p>
  <p>Switch accounts, prepare your draft, and review your last five matches from your desktop.</p>
  <p><a href="https://hassansalah120.github.io/RiftOps/">Explore RiftOps</a> · <a href="https://github.com/HassanSalah120/RiftOps/releases/latest">Download the latest release</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="PRIVACY.md">Privacy</a></p>
  <img src="docs/assets/screenshots/command-center.png" alt="RiftOps Home with rank, recent matches, and quick controls" width="100%">
  <p><em>Home in the 2.11 redesign. Screenshots use sample accounts and placeholder portraits.</em></p>
</div>

## Explore the new design

The [interactive tour](https://hassansalah120.github.io/RiftOps/#showcase) covers all 12 workspaces. Start with the [setup screen](docs/assets/screenshots/first-run-setup.png) or open a workspace below.

| Workspace | What you can do |
| --- | --- |
| [Home](docs/assets/screenshots/command-center.png) | Launch a Riot game, check Solo/Duo rank, change quick controls, and expand recent matches. |
| [Accounts](docs/assets/screenshots/account-ranks.png) | Filter saved accounts by region or tier and inspect Solo/Duo and Flex ranks. |
| [Play & Queue](docs/assets/screenshots/play-flow.png) | Choose a queue, set lanes, and review draft rules. |
| [Live Game](docs/assets/screenshots/live-session.png) | Follow the current phase from matchmaking to the game. |
| [Friends](docs/assets/screenshots/social-center.png) | Review friend requests, party invites, and availability. |
| [Match History](docs/assets/screenshots/match-history.png) | Review recent games, champions, and item builds. |
| [Skins & Splash](docs/assets/screenshots/skins-vault.png) | Browse champions, check ownership and shards, and choose artwork. |
| [Progress](docs/assets/screenshots/progress.png) | Track mastery, missions, and rewards. |
| [Hextech Loot](docs/assets/screenshots/loot-workshop.png) | Inspect materials and review crafting actions. |
| [Automations](docs/assets/screenshots/qol-cockpit.png) | Configure ready checks, picks, bans, and post-game actions. |
| [Phone Companion](docs/assets/screenshots/remote-access.png) | Pair a browser on your private network. |
| [Settings](docs/assets/screenshots/settings-cockpit.png) | Change language, appearance, and desktop preferences. |

> [!IMPORTANT]
> Offline masking requires a trusted chat proxy on Windows. Launch League through RiftOps and check the proxy status. Your own League badge can still show Online while outgoing presence is masked. Riot controls sign-in, two-factor prompts, and remembered devices.

## Phone Companion

RiftOps includes a local-first mobile companion inspired by Mimic. It communicates directly with your desktop over your home Wi-Fi network—**no external servers or cloud relays are involved**.

<div align="center">
  <img src="docs/assets/screenshots/remote-access.png" alt="Remote Access & QR Pairing" width="100%" style="border-radius: 8px;" />
</div>

```
┌─────────────────┐      Wi-Fi LAN (HTTPS)       ┌────────────────────────┐
│  Mobile Device  │ ◄──────────────────────────► │  RiftOps Desktop Hub   │
│  (Phone / Pad)  │  Single-use QR / Session     │ (Ports 24081-24090)     │
└─────────────────┘                              └───────────┬────────────┘
                                                             │ Loopback API
                                                 ┌───────────▼────────────┐
                                                 │   League Client (LCU)  │
                                                 │   (127.0.0.1:Port)     │
                                                 └────────────────────────┘
```

1. Open **Phone Companion** in RiftOps.
2. Click **Turn on** to activate the local network listener.
3. Scan the displayed QR code with your smartphone camera.
4. From the phone, accept a queue, play champion select, change availability, or launch League. The note below lists the rest of the allowlist.

> [!NOTE]
> Pairing codes expire after 5 minutes and are discarded on first use. A paired session lasts up to 8 hours. Phone control uses HTTPS with a locally generated certificate; the phone may show a first-visit certificate warning. Continue only on a trusted private network.
>
> A paired phone can accept or decline a queue, run champion select (including dodge, reroll, swaps, and rune selection), create lobbies, honor, play again, claim event rewards, change availability, apply presets, act on friend requests, download or watch replays, and launch League. Saved logins, settings backup and restore, diagnostics, loot crafting, update checks, quitting the app, and Full Auto stay on the desktop. The allowlist is `remoteCapabilities` in `cmd/riftops-ui/remote_access.go`.

---

## Local architecture

RiftOps does not attach to the League game process. That is an implementation boundary, not a statement that Riot has reviewed the app or that every feature is covered by Riot's policies. Queue automation and the chat proxy are described in [SAFE_FEATURES.md](SAFE_FEATURES.md).

| Category | Unsafe third-party tools | RiftOps |
|---|---|---|
| **Process memory** | Reads or writes game RAM and injects DLLs | Does not attach to `League of Legends.exe`. |
| **DirectX / GPU hooks** | Hooks DirectX or Vulkan to draw an overlay | Standalone desktop window. No graphics hook. |
| **League client** | Injects JavaScript or CSS into the client | League actions use the local LCU and the live-game API on `127.0.0.1:2999`. |
| **Chat presence** | Ships presence changes through an external service | A loopback TLS proxy rewrites client-config and XMPP presence, then connects to Riot chat. It can insert a local roster contact. |
| **Credentials** | Stores plaintext passwords or uploads tokens | No password field. Remembered Riot login files are sealed with Windows DPAPI or the macOS Keychain and stay on this computer. |
| **Network** | Relays the account through an operator's server | The dashboard binds to loopback. Phone control binds to the private LAN. Update checks call GitHub. Artwork calls Data Dragon and CommunityDragon. There is no RiftOps analytics service. |

---

## 🚀 Quick Start

### Windows (10 / 11)

1. Download the latest `RiftOps-Setup-<version>-x64.exe` from the [Releases Page](https://github.com/HassanSalah120/RiftOps/releases).
2. Run the installer and choose whether to create Desktop and startup shortcuts.
3. Launch **RiftOps** from the Start Menu or Desktop. It will automatically detect your Riot Client and League installations.
4. Launch League of Legends from Home and sign in through Riot.

Check the SHA-256 checksum against the release before running the installer. Windows may warn about an unverified publisher.

### macOS on Apple Silicon

Download the matching archive from [Releases](https://github.com/HassanSalah120/RiftOps/releases), verify its SHA-256 checksum, and move the extracted app to Applications. The app uses an ad hoc signature. macOS may show a warning on first launch.

## Command palette

Press **Ctrl+K** on Windows or **Cmd+K** on macOS to search for a page or action. Press **Escape** to close the palette.

## 🛠️ Building from Source

### Prerequisites
- **Go**: 1.26.6 or newer (the version in `go.mod` and CI)
- **Node.js**: 22.18 or newer, and `npm`
- **CGO Compiler**: MinGW-w64 (Windows) or Xcode Command Line Tools (macOS)

### 1. Build the Frontend
```sh
cd cmd/riftops-ui/frontend
npm ci --ignore-scripts
npm test
npm run build
cd ../../..
```

### 2. Build the Desktop App
**Windows:**
```sh
go run ./cmd/build windows --build 1
```

Maintainers bootstrap the shared Deceive-style loopback certificate separately
from normal releases. The command prompts for the DuckDNS token without echoing
it, validates the issued certificate, stores the PFX in the encrypted
`RIFTOPS_PROXY_PFX_B64` GitHub Actions secret, and deletes the temporary file:

```powershell
./scripts/bootstrap-proxy-certificate.ps1
```

The Windows release workflow validates the certificate before packaging. The v2.11.1 tag permits one release-specific renewal using the configured DuckDNS secret. This does not refresh the stored certificate for future releases. The hostname must resolve
to `127.0.0.1` for the bundled proxy to activate. End users only install and
launch RiftOps. They never need a DuckDNS token.
Run the bootstrap command again and publish an update before the certificate
expires.

**macOS:**
```sh
go run ./cmd/build macos
```

The Windows setup installer will be generated under `dist/RiftOps-Setup-<version>-x64.exe` (or `dist/RiftOps-macOS.zip` for macOS).

---

## 🔒 Privacy & Data Commitment

Settings and remembered logins stay on the desktop. Riot services handle authentication. RiftOps has no analytics service.
- **Diagnostic logs are scrubbed** of authorization headers, tokens, and file paths.
- Read the [Privacy Policy](PRIVACY.md) and the [feature boundaries](SAFE_FEATURES.md).

---

## 📄 License

RiftOps is licensed under the [GNU General Public License v3.0](LICENSE).  
Third-party notices and open-source licenses are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

*RiftOps isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.*
