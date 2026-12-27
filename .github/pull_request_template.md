## Description
<!-- Provide a clear and concise summary of the changes introduced in this pull request. -->

## Related Issue
<!-- Link any relevant issues, e.g. Fixes #123 -->

## Type of Change
- [ ] Bug fix (non-breaking change fixing an issue)
- [ ] New feature (non-breaking change adding functionality)
- [ ] UI / UX enhancement
- [ ] Refactoring or performance optimization
- [ ] Documentation update

## Architecture checklist
- [ ] **No game-memory access**: Change does not attach to `League of Legends.exe` or read or write its memory.
- [ ] **No in-game overlays**: Does not hook DirectX, Vulkan, or graphics swapchains, and does not inject into the League client UI.
- [ ] **Feature boundary**: League actions use the local client API or the live-game API. Chat-presence changes stay in the loopback proxy. See `SAFE_FEATURES.md`.
- [ ] **No analytics**: Does not upload account data, credentials, or telemetry to a RiftOps server. A new phone route is added to `remoteCapabilities` on purpose, or it stays desktop-only.

## Testing & Verification
- [ ] Go tests pass: `go test ./...`
- [ ] Frontend tests pass: `npm test` (inside `cmd/riftops-ui/frontend`)
- [ ] Verified on local desktop window
