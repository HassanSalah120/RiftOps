# Security Policy

The RiftOps project takes local data confidentiality seriously. The desktop dashboard binds to loopback. The app does not attach to the League game process, inject into that process, or send analytics to a RiftOps server. Presence masking proxies Riot chat from a loopback listener, and optional phone control listens on the private LAN. Those paths are described in [SECURITY_AUDIT.md](SECURITY_AUDIT.md).

## Supported Versions

Only the latest release branch and minor patch stream receive security updates and fixes.

| Version | Supported          |
| ------- | ------------------ |
| 2.11.x  | :white_check_mark: |
| < 2.11.0 | :x:               |

## Reporting a Vulnerability

If you discover a potential security vulnerability in RiftOps, please **do not open a public issue**. Instead, report it responsibly via one of the following channels:

1. **GitHub Private Vulnerability Reporting (Recommended)**:
   Navigate to the [Security Advisories](https://github.com/HassanSalah120/RiftOps/security/advisories) section of this repository and click **"Report a vulnerability"** to submit a confidential report directly to maintainers.

2. **Direct Maintainer Contact**:
   If needed, reach out to the project maintainer via [HassanSalah120](https://github.com/HassanSalah120).

### What to Include in Your Report
- A detailed description of the vulnerability.
- Clear steps or a safe proof-of-concept (PoC) to reproduce the issue.
- Affected components (e.g., Local Phone Companion listener, DPAPI / Keychain session vault, XMPP Chat Proxy, WebView2 frontend).
- Any potential impact or suggested mitigations.

## Response Process & SLA
- **Initial Acknowledgement**: Within 48 hours of receipt.
- **Triage & Assessment**: We will assess impact and verify reproduction within 5 business days.
- **Coordination & Release**: A fix will be developed, tested, and published as part of a new release accompanied by a public security advisory giving appropriate credit.

## Security Architecture Reference
For the desktop listener, phone pairing, route allowlist, chat proxy, and session vault, see [SECURITY_AUDIT.md](SECURITY_AUDIT.md).
