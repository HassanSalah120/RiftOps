# Security architecture

This note matches the controls in the current tree. The supported release stream is recorded in [SECURITY.md](SECURITY.md).

## Trust boundary

The person logged in on the desktop is trusted. The dashboard listens only on `127.0.0.1`. A browser origin that is not loopback is rejected. A request with no `Origin` header, such as another local program, is accepted. Any process running as the same user can also decrypt a DPAPI vault whose ciphertext it can read.

Phone control is a separate listener. It is not the desktop API with a wider bind address.

## Desktop listener

`listenDashboard` tries `127.0.0.1` ports 24080–24089, then asks the OS for a free loopback port. Mutating requests are limited to 1 MiB. `originCheck` rejects a non-loopback `Origin` on the desktop listener.

## Phone listener

The listener starts only after phone access is enabled. It binds a private LAN IPv4 address on the first free port from 24081 through 24090 and serves HTTPS with TLS 1.2 or newer. The certificate is generated for that address and cached under the user config directory.

Pairing:

- the pairing token is 32 random bytes, encoded for a URL
- it expires after 5 minutes
- comparison uses `subtle.ConstantTimeCompare`
- the token is cleared when a session is issued, so a second scan of the same code fails
- the session token is separate, hashed with SHA-256 for lookup, and expires after 8 hours
- sessions live in memory and are dropped when the listener stops

Authorization after pairing is an explicit method-and-path allowlist, `remoteCapabilities` in `cmd/riftops-ui/remote_access.go`. The groups cover session reads, social actions, match history, collection, progress, preset apply, custom bots, replays, lobby control, ready check, champion select (including dodge), rune selection, availability, post-game honor and reward claim, and League launch.

These stay desktop-only: saved Riot logins, settings import and restore, diagnostics, loot crafting, the presence-engine start and stop routes, update checks, quitting the app, and Full Auto. Regenerating a pairing code, showing the QR image, and revoking sessions are also refused when the request is already a phone session.

Phone mutations must send an `Origin` whose scheme is `https` and whose host equals the host that received the request. The listener sets a content security policy that allows images from Data Dragon and CommunityDragon and scripts only from the listener itself. API responses are `Cache-Control: no-store`.

## Chat proxy

`chatproxy.Listen` accepts `127.0.0.1` and `::1` only. The proxy completes TLS with the local client, then dials Riot chat with the upstream name from the rewritten client config. Config fetching and rewriting run in `internal/configproxy`. Presence edits run in `internal/presence`.

The optional `ConfigureProxy` path writes one hosts-file line, `127.0.0.1 <hostname> # RiftOps managed chat proxy`, and does not rewrite unrelated lines. It requires permission to edit the hosts file.

## Session vault

`internal/sessionvault` allowlists the Riot files it copies. Capture checks the live account before replacing a saved login, refuses a lifetime outside 1 minute through 90 days, and seals the payload with DPAPI on Windows or the Keychain on macOS. The profile ID is the DPAPI entropy. Protection uses `CRYPTPROTECT_UI_FORBIDDEN`, so Windows does not show a consent dialog. The ciphertext is only as private as the logged-in user.

## Logs and reports

`internal/diagnostics.Redact` removes bearer and basic authorization material, token tags, common secret query keys, the phone session cookie, and user-profile paths before a diagnostic line is written.

Report vulnerabilities through the process in [SECURITY.md](SECURITY.md). Do not attach lockfiles, vault files, or unredacted logs to a public issue.
