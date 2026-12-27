# Contributing to RiftOps

Thank you for your interest in contributing to RiftOps. RiftOps is a free, open-source, local-first League of Legends operations deck. The boundaries below are the ones the code has to keep. They are written out in [SAFE_FEATURES.md](SAFE_FEATURES.md).

---

## Architecture boundaries

Changes have to stay inside these rules:

1. **No game-memory access.** Do not attach to `League of Legends.exe`, read its memory, or write into that process.
2. **No injection or overlay hooks.** Do not inject a DLL, hook DirectX or Vulkan, or inject JavaScript or CSS into the League client.
3. **League actions stay on the local client API.** Lobby, queue, champion select, loot, and live-game reads go through the LCU on `127.0.0.1` or the live-game API on `127.0.0.1:2999`.
4. **Chat presence stays in the loopback proxy.** Presence masking may rewrite client-config and XMPP only inside `internal/configproxy`, `internal/chatproxy`, and `internal/presence`. The listener must remain on loopback.
5. **No analytics and no password store.** Do not add a Riot password field or an analytics upload. Remembered logins stay in the OS-sealed session vault (Windows DPAPI or the macOS Keychain). Calls to Riot, Data Dragon, CommunityDragon, and the GitHub Releases API are the existing network exceptions.

---

## Development setup

### Prerequisites
- **Go**: 1.26.6 or newer (the version in `go.mod` and CI)
- **Node.js**: 22 or newer
- **npm**: 10 or newer
- **GCC / MinGW**: (Required for Windows desktop builds with CGo/WebView2)

### Building and Running Locally

1. **Clone the repository**:
   ```bash
   git clone https://github.com/HassanSalah120/RiftOps.git
   cd RiftOps
   ```

2. **Build Frontend**:
   ```bash
   cd cmd/riftops-ui/frontend
   npm install
   npm run build
   cd ../../..
   ```

3. **Run the Desktop App**:
   ```bash
   go run ./cmd/riftops-ui
   ```

### Running Tests

Before submitting a pull request, ensure all test suites pass:

- **Go backend tests** (same command CI runs):
  ```bash
  go test -race -tags desktop ./...
  ```

- **Frontend Tests**:
  ```bash
  cd cmd/riftops-ui/frontend
  npm test
  ```

---

## Pull request process

1. Fork the repository and create a descriptive branch:
   ```bash
   git checkout -b feature/my-cool-feature
   ```
2. Write clean, focused code following project conventions.
3. Add unit tests for any new business logic or LCU API parsing.
4. Ensure `go test -race -tags desktop ./...` and `npm test` pass.
5. Submit a pull request referencing any relevant issue.

Thank you for helping build a safer, better companion for the League community!
