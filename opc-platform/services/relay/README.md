# Buddy Stateless E2EE Relay (`@opc/relay`)

Lightweight zero-knowledge WebSocket relay for connecting **Buddy Android** (on 4G/5G/external Wi-Fi) to **Buddy Desktop** behind NAT without Cloudflare, Tailscale, or domain/ICP filing.

- **Zero storage**: No database, no disk state, no user accounts.
- **Zero plaintext visibility**: Desktop ↔ Android sessions are end-to-end encrypted (`ECDH P-256 + HKDF-SHA256 + AES-256-GCM`). Bare-IP `ws://<VPS_IP>:8787` is safe without a domain or ICP filing; optional Caddy `wss://` TLS is also supported when a domain is provided.
- **Personal VPS lock-down**: Pin `RELAY_ALLOWED_HOST_PUBS` (or `RELAY_ALLOWED_HOST_IDS`) so only your own Buddy Desktop can use your VPS bandwidth.

## Option 1: One-Click Deploy from Buddy Desktop (Recommended)

Open **Buddy Desktop → Settings → 手机远程连接 → 一键部署到我的 VPS**. Desktop pushes the embedded ~53 KB standalone `buddy-relay.mjs` directly over SFTP (bypassing GitHub / Docker Hub reachability issues in mainland China), configures `systemd`, pins your desktop identity key, and verifies port reachability automatically.

## Option 2: One-Line Linux VPS Install

```bash
curl -fsSL https://github.com/Austin-Patrician/OPC/releases/download/relay-latest/buddy-relay-install.sh | sudo bash -s -- \
  --port 8787 \
  --allow-host-pub "<YOUR_HOST_SIGN_PUB>"
```

Optional management commands after installation:

```bash
buddy-relay-ctl status
buddy-relay-ctl logs
buddy-relay-ctl update
buddy-relay-ctl uninstall
```

## Option 3: Docker / 1Panel / Baota

```bash
RELAY_ALLOWED_HOST_PUBS="<YOUR_HOST_SIGN_PUB>" docker compose up -d
```
