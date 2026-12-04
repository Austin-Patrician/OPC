# Buddy Stateless E2EE Relay (`@opc/relay`)

Lightweight zero-knowledge WebSocket relay for connecting **Buddy Android** (on 4G/5G/external Wi-Fi) to **Buddy Desktop** behind NAT without port forwarding.

- **Zero storage**: No database, no disk state, no user accounts.
- **Zero plaintext visibility**: Desktop ↔ Android sessions are end-to-end encrypted (ECDH P-256 + HKDF-SHA256 + AES-256-GCM). The relay only forwards opaque ciphertext frames.
- **Identity-bound**: Desktop hosts authenticate `/host?hostId=...` using an ECDSA P-256 challenge-response signature.

## Self-Hosting with Docker

```bash
cd services/relay
docker compose up -d --build
```

Put Nginx / Caddy / Cloudflare in front of port `8787` to terminate TLS (`wss://relay.yourdomain.com`), then paste `wss://relay.yourdomain.com` into Buddy Desktop **Settings → 手机远程连接 → 加密中继地址**.
