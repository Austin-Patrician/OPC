#!/usr/bin/env bash
# Buddy Stateless E2EE Relay — One-Click Linux VPS Installer & Updater
#
# Supports bare-IP deployment (ws://IP:8787, zero domain / zero ICP filing needed —
# Desktop <-> Android traffic is strictly E2EE with ECDH P-256 + AES-256-GCM) as well
# as optional automatic HTTPS/WSS via Caddy when `--domain` is provided.
#
# Usage:
#   curl -fsSL https://github.com/Austin-Patrician/OPC/releases/download/relay-latest/buddy-relay-install.sh | sudo bash -s -- \
#     --port 8787 \
#     --allow-host-pub "<YOUR_DESKTOP_HOST_SIGN_PUB>"
#
# Options:
#   --port <port>              Relay TCP port (default: 8787)
#   --allow-host-pub <pub>     Restrict relay to specific desktop ECDSA P-256 public key(s) (comma-separated)
#   --allow-host-id <id>       Restrict relay to specific desktop hostId(s) (comma-separated)
#   --domain <domain>          Optional domain for automatic Caddy HTTPS/WSS reverse proxy
#   --version <ver>            Specific release version (default: latest)
#   --mirror <prefix>          Optional GitHub download mirror prefix (e.g. https://ghfast.top/)
#   --local-bundle <path>      Install from an already-uploaded local buddy-relay.mjs file
#   --uninstall                Stop and remove buddy-relay service and files

set -euo pipefail

REPO="Austin-Patrician/OPC"
INSTALL_DIR="/opt/buddy-relay"
NODE_DIR="/opt/buddy-relay/node"
SERVICE_NAME="buddy-relay"
CTL_PATH="/usr/local/bin/buddy-relay-ctl"
NODE_VERSION="v22.19.0"

RELAY_PORT="${RELAY_PORT:-8787}"
ALLOW_HOST_PUB="${RELAY_ALLOWED_HOST_PUBS:-}"
ALLOW_HOST_ID="${RELAY_ALLOWED_HOST_IDS:-}"
DOMAIN=""
TARGET_VERSION="latest"
MIRROR_PREFIX="${BUDDY_GH_MIRROR:-}"
LOCAL_BUNDLE=""
UNINSTALL="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) RELAY_PORT="$2"; shift 2 ;;
    --allow-host-pub) ALLOW_HOST_PUB="$2"; shift 2 ;;
    --allow-host-id) ALLOW_HOST_ID="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --version) TARGET_VERSION="${2#v}"; shift 2 ;;
    --mirror) MIRROR_PREFIX="$2"; shift 2 ;;
    --local-bundle) LOCAL_BUNDLE="$2"; shift 2 ;;
    --uninstall) UNINSTALL="true"; shift ;;
    -h|--help)
      sed -n '2,22p' "$0"
      exit 0
      ;;
    *) echo "[buddy-relay] Unknown option: $1" >&2; exit 1 ;;
  esac
done

log() { echo "[buddy-relay] $*"; }
die() { echo "[buddy-relay] ERROR: $*" >&2; exit 1; }

if [[ "$(id -u)" -ne 0 ]]; then
  die "Please run as root (use sudo)."
fi

if [[ "$UNINSTALL" == "true" ]]; then
  log "Stopping and removing ${SERVICE_NAME}..."
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now "$SERVICE_NAME" 2>/dev/null || true
    rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload 2>/dev/null || true
  fi
  rm -rf "$INSTALL_DIR" "$CTL_PATH"
  log "Removed successfully."
  exit 0
fi

if ! [[ "$RELAY_PORT" =~ ^[0-9]+$ ]] || (( RELAY_PORT < 1 || RELAY_PORT > 65535 )); then
  die "Invalid port: $RELAY_PORT"
fi

detect_node_arch() {
  local arch
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) echo "x64" ;;
    aarch64|arm64) echo "arm64" ;;
    *) die "Unsupported CPU architecture: $arch" ;;
  esac
}

find_node_bin() {
  if [[ -x "${NODE_DIR}/bin/node" ]]; then
    local major
    major="$("${NODE_DIR}/bin/node" -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if (( major >= 20 )); then
      echo "${NODE_DIR}/bin/node"
      return 0
    fi
  fi
  if command -v node >/dev/null 2>&1; then
    local sys_node major
    sys_node="$(command -v node)"
    major="$("$sys_node" -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if (( major >= 20 )); then
      echo "$sys_node"
      return 0
    fi
  fi
  return 1
}

install_node_runtime() {
  local arch tarball tmp_tar base_url
  arch="$(detect_node_arch)"
  tarball="node-${NODE_VERSION}-linux-${arch}.tar.xz"
  tmp_tar="/tmp/${tarball}"
  mkdir -p "$NODE_DIR"

  # Prefer Alibaba Cloud npmmirror for fast China VPS installs, fall back to nodejs.org.
  local mirrors=(
    "https://npmmirror.com/mirrors/node/${NODE_VERSION}/${tarball}"
    "https://nodejs.org/dist/${NODE_VERSION}/${tarball}"
  )
  local downloaded="false"
  for base_url in "${mirrors[@]}"; do
    log "Downloading Node.js ${NODE_VERSION} (${arch}) from ${base_url}..."
    if curl -fsSL --connect-timeout 10 --max-time 180 -o "$tmp_tar" "$base_url"; then
      downloaded="true"
      break
    fi
  done
  [[ "$downloaded" == "true" ]] || die "Failed to download Node.js runtime from all mirrors."

  rm -rf "${NODE_DIR:?}/"*
  tar -xJf "$tmp_tar" -C "$NODE_DIR" --strip-components=1
  rm -f "$tmp_tar"
  [[ -x "${NODE_DIR}/bin/node" ]] || die "Node.js binary missing after extraction."
  echo "${NODE_DIR}/bin/node"
}

resolve_download_url() {
  local raw_url="$1"
  if [[ -n "$MIRROR_PREFIX" ]]; then
    local prefix="${MIRROR_PREFIX%/}/"
    echo "${prefix}${raw_url}"
  else
    echo "$raw_url"
  fi
}

download_release_bundle() {
  local dest_file="$1"
  local release_tag=""
  local bundle_name=""
  local bundle_url=""
  local sums_url=""
  local tmp_bundle="${dest_file}.tmp"
  local tmp_sums="/tmp/buddy-relay-sha256sums.txt"

  if [[ "$TARGET_VERSION" != "latest" ]]; then
    local clean_ver="${TARGET_VERSION#relay-}"
    clean_ver="${clean_ver#v}"
    bundle_name="buddy-relay-${clean_ver}.mjs"
    local relay_tag="relay-v${clean_ver}"
    local legacy_tag="v${clean_ver}"
    local relay_url legacy_url
    relay_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${relay_tag}/${bundle_name}")"
    legacy_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${legacy_tag}/${bundle_name}")"

    log "Downloading ${bundle_name} (${relay_tag})..."
    if curl -fsSL --connect-timeout 10 --max-time 120 -o "$tmp_bundle" "$relay_url"; then
      release_tag="$relay_tag"
      sums_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${relay_tag}/SHA256SUMS.txt")"
    else
      log "Tag ${relay_tag} not found; trying legacy tag ${legacy_tag}..."
      curl -fsSL --connect-timeout 10 --max-time 120 -o "$tmp_bundle" "$legacy_url" || die "Download failed: $relay_url (and fallback $legacy_url)"
      release_tag="$legacy_tag"
      sums_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${legacy_tag}/SHA256SUMS.txt")"
    fi
  else
    log "Checking latest Buddy Relay release..."
    local api_url resolved_meta
    api_url="$(resolve_download_url "https://api.github.com/repos/${REPO}/releases?per_page=30")"
    resolved_meta="$(curl -fsSL --connect-timeout 10 "$api_url" | "$NODE_BIN" -e '
      const fs = require("fs");
      const raw = fs.readFileSync(0, "utf8");
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) process.exit(1);
      const bundleRe = /^buddy-relay-.+\.mjs$/;
      const pickFrom = (pred) => {
        for (const rel of list) {
          if (!rel || rel.draft || rel.prerelease || typeof rel.tag_name !== "string") continue;
          if (!pred(rel.tag_name)) continue;
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const asset = assets.find((a) => a && typeof a.name === "string" && bundleRe.test(a.name));
          if (asset) return `${rel.tag_name}\t${asset.name}`;
        }
        return "";
      };
      const hit =
        pickFrom((tag) => /^relay-v/i.test(tag)) ||
        pickFrom((tag) => tag === "relay-latest") ||
        pickFrom((tag) => /^v\d/i.test(tag));
      if (!hit) process.exit(1);
      process.stdout.write(hit);
    ')" || die "Could not locate a Buddy Relay release bundle on GitHub Releases. Pass --version X.Y.Z or deploy via Buddy Desktop SSH wizard."

    release_tag="${resolved_meta%%$'\t'*}"
    bundle_name="${resolved_meta#*$'\t'}"
    [[ -n "$release_tag" && -n "$bundle_name" ]] || die "Could not parse Buddy Relay release metadata."

    bundle_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${release_tag}/${bundle_name}")"
    sums_url="$(resolve_download_url "https://github.com/${REPO}/releases/download/${release_tag}/SHA256SUMS.txt")"

    log "Downloading ${bundle_name} (${release_tag})..."
    curl -fsSL --connect-timeout 10 --max-time 120 -o "$tmp_bundle" "$bundle_url" || die "Download failed: $bundle_url"
  fi

  if [[ -n "$sums_url" ]] && curl -fsSL --connect-timeout 10 --max-time 30 -o "$tmp_sums" "$sums_url" 2>/dev/null; then
    local expected actual
    expected="$(awk -v f="$bundle_name" '$2 == f || $2 == ("*" f) { print $1; exit }' "$tmp_sums")"
    rm -f "$tmp_sums"
    if [[ -n "$expected" ]]; then
      actual="$(sha256sum "$tmp_bundle" | awk '{print $1}')"
      if [[ "$actual" != "$expected" ]]; then
        rm -f "$tmp_bundle"
        die "SHA-256 verification failed for ${bundle_name}."
      fi
      log "SHA-256 verified (${actual:0:12})."
    fi
  fi

  if [[ -f "$dest_file" ]]; then
    cp -f "$dest_file" "${dest_file}.bak"
  fi
  mv -f "$tmp_bundle" "$dest_file"
}

mkdir -p "$INSTALL_DIR"

NODE_BIN="$(find_node_bin || true)"
if [[ -z "$NODE_BIN" ]]; then
  NODE_BIN="$(install_node_runtime)"
fi
log "Using Node.js: ${NODE_BIN} ($("$NODE_BIN" -v))"

BUNDLE_PATH="${INSTALL_DIR}/buddy-relay.mjs"
if [[ -n "$LOCAL_BUNDLE" ]]; then
  [[ -f "$LOCAL_BUNDLE" ]] || die "Local bundle not found: $LOCAL_BUNDLE"
  if [[ -f "$BUNDLE_PATH" ]]; then
    cp -f "$BUNDLE_PATH" "${BUNDLE_PATH}.bak"
  fi
  cp -f "$LOCAL_BUNDLE" "$BUNDLE_PATH"
else
  download_release_bundle "$BUNDLE_PATH"
fi

cat > "${INSTALL_DIR}/.env" <<EOF
NODE_ENV=production
RELAY_HOST=0.0.0.0
RELAY_PORT=${RELAY_PORT}
RELAY_ALLOWED_HOST_PUBS=${ALLOW_HOST_PUB}
RELAY_ALLOWED_HOST_IDS=${ALLOW_HOST_ID}
BUDDY_GH_MIRROR=${MIRROR_PREFIX}
EOF
chmod 600 "${INSTALL_DIR}/.env"

if command -v systemctl >/dev/null 2>&1; then
  cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=Buddy Stateless E2EE WebSocket Relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${INSTALL_DIR}/.env
ExecStart=${NODE_BIN} ${BUNDLE_PATH}
Restart=always
RestartSec=2
MemoryMax=128M
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || true
  systemctl restart "$SERVICE_NAME"
else
  die "systemd is required for managed installation. You can still run: ${NODE_BIN} ${BUNDLE_PATH}"
fi

# Open host-level firewall if ufw / firewalld is active (cloud security group still applies).
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
  ufw allow "${RELAY_PORT}/tcp" >/dev/null 2>&1 || true
fi
if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port="${RELAY_PORT}/tcp" >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
fi

# Optional Caddy automatic HTTPS/WSS when --domain is provided.
if [[ -n "$DOMAIN" ]]; then
  if command -v caddy >/dev/null 2>&1; then
    mkdir -p /etc/caddy/conf.d
    cat > "/etc/caddy/conf.d/buddy-relay.caddy" <<EOF
${DOMAIN} {
  reverse_proxy 127.0.0.1:${RELAY_PORT}
}
EOF
    if ! grep -q "conf.d/\*.caddy" /etc/caddy/Caddyfile 2>/dev/null; then
      printf '\nimport /etc/caddy/conf.d/*.caddy\n' >> /etc/caddy/Caddyfile
    fi
    systemctl reload caddy 2>/dev/null || systemctl restart caddy 2>/dev/null || true
    log "Configured Caddy TLS reverse proxy for wss://${DOMAIN}"
  else
    log "NOTE: --domain ${DOMAIN} requested, but caddy is not installed. Install caddy or proxy 443 -> 127.0.0.1:${RELAY_PORT}."
  fi
fi

# Install helper CLI for status/logs/update/uninstall.
cat > "$CTL_PATH" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="/opt/buddy-relay"
SERVICE="buddy-relay"
CMD="${1:-status}"

case "$CMD" in
  status)
    systemctl status "$SERVICE" --no-pager || true
    echo "--- /health ---"
    source "${INSTALL_DIR}/.env" 2>/dev/null || true
    curl -fsS "http://127.0.0.1:${RELAY_PORT:-8787}/health" && echo "" || echo "unreachable"
    ;;
  logs)
    journalctl -u "$SERVICE" -n 60 --no-pager
    ;;
  restart)
    systemctl restart "$SERVICE"
    ;;
  update)
    source "${INSTALL_DIR}/.env" 2>/dev/null || true
    MIRROR="${BUDDY_GH_MIRROR:-}"
    RAW_URL="https://github.com/Austin-Patrician/OPC/releases/download/relay-latest/buddy-relay-install.sh"
    URL="${MIRROR:+${MIRROR%/}/}${RAW_URL}"
    curl -fsSL "$URL" | bash -s -- \
      --port "${RELAY_PORT:-8787}" \
      --allow-host-pub "${RELAY_ALLOWED_HOST_PUBS:-}" \
      --allow-host-id "${RELAY_ALLOWED_HOST_IDS:-}" \
      --mirror "${MIRROR}"
    ;;
  uninstall)
    systemctl disable --now "$SERVICE" 2>/dev/null || true
    rm -f "/etc/systemd/system/${SERVICE}.service"
    systemctl daemon-reload 2>/dev/null || true
    rm -rf "$INSTALL_DIR" "/usr/local/bin/buddy-relay-ctl"
    echo "[buddy-relay] Uninstalled."
    ;;
  *)
    echo "Usage: buddy-relay-ctl {status|logs|restart|update|uninstall}"
    exit 1
    ;;
esac
EOF
chmod +x "$CTL_PATH"

# Verify local /health responds; roll back automatically if upgrade broke startup.
HEALTH_OK="false"
for _ in 1 2 3 4 5; do
  if curl -fsS "http://127.0.0.1:${RELAY_PORT}/health" >/dev/null 2>&1; then
    HEALTH_OK="true"
    break
  fi
  sleep 0.6
done

if [[ "$HEALTH_OK" != "true" ]]; then
  if [[ -f "${BUNDLE_PATH}.bak" ]]; then
    log "Health check failed after update — rolling back to previous version..."
    cp -f "${BUNDLE_PATH}.bak" "$BUNDLE_PATH"
    systemctl restart "$SERVICE_NAME" || true
  fi
  die "buddy-relay failed to pass /health check on 127.0.0.1:${RELAY_PORT}. Run: buddy-relay-ctl logs"
fi

HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${RELAY_PORT}/health")"
log "Health OK: ${HEALTH_JSON}"
if [[ -n "$DOMAIN" ]]; then
  log "Ready! Paste into Buddy Desktop: wss://${DOMAIN}"
else
  log "Ready! Open TCP port ${RELAY_PORT} in your cloud firewall, then paste ws://<YOUR_VPS_IP>:${RELAY_PORT} into Buddy Desktop."
fi
