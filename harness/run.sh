#!/usr/bin/env bash
# =============================================================================
#  Steuererklärung – Proxmox-Installer Mock-Harness
#  Testet install/steuererklaerung.sh ohne Proxmox-Host gegen gemockte
#  pct/pvesm/pveam/pvesh/qm/curl-Umgebung. Exit 0 = alle Cases grün.
#  Usage: bash harness/run.sh [-v]
# =============================================================================
set -u
unset -f grep 2>/dev/null || true

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
INSTALLER="$REPO_ROOT/install/steuererklaerung.sh"
[[ -f "$INSTALLER" ]] || { echo "✘ Installer nicht gefunden: $INSTALLER" >&2; exit 1; }

WORK_DIR=$(mktemp -d /tmp/steuer-harness.XXXXXX)
KEEP="${HARNESS_KEEP:-0}"
trap 'if [[ "$KEEP" == "1" ]]; then echo "(Behalten: $WORK_DIR)"; else rm -rf "$WORK_DIR"; fi' EXIT

STATE="$WORK_DIR/state"
HOSTBIN="$WORK_DIR/bin-host"
CASE_DIR="$WORK_DIR/cases"
mkdir -p "$STATE" "$HOSTBIN" "$CASE_DIR"
export MOCK_STATE_DIR="$STATE"

PASS=0
FAIL=0
CUR=""
OUT=""
RC=0

pass() { PASS=$((PASS + 1)); echo "  ✔ $CUR – $1"; }
fail() { FAIL=$((FAIL + 1)); echo "  ✘ $CUR – $1"; [[ -n "${2:-}" ]] && echo "      ↳ $2"; }
t()    { CUR="$1"; CASE_DIR=$(mktemp -d "$WORK_DIR/case.XXXXXX"); echo; echo "▶ $1"; }

assert_exit()     { if [[ "$RC" == "$1" ]]; then pass "exit=$RC"; else fail "exit=$RC (erwartet $1)"; tail -n 25 "$OUT" 2>/dev/null || true; fi; }
assert_nonzero()  { if [[ "$RC" != "0" ]]; then pass "exit=$RC (≠0)"; else fail "exit=0 (Fehler erwartet)"; fi; }
assert_out()      { if /bin/grep -qF -- "$1" "$OUT" 2>/dev/null; then pass "Ausgabe enthält: $1"; else fail "Ausgabe enthält NICHT: $1"; tail -n 25 "$OUT" 2>/dev/null || true; fi; }
assert_no_out()   { if /bin/grep -qF -- "$1" "$OUT" 2>/dev/null; then fail "Ausgabe enthält (sollte nicht): $1"; else pass "Ausgabe enthält nicht: $1"; fi; }
assert_calls()    { local want="$1" needle="$2" got=0; got=$(/bin/grep -cF -- "$needle" "$STATE/calls.log" 2>/dev/null || true); if (( got >= want )); then pass "Calls ≥${want}: ${needle} (ist ${got})"; else fail "Calls <${want}: ${needle} (ist ${got})"; fi; }
assert_no_calls() { local got=0; got=$(/bin/grep -cF -- "$1" "$STATE/calls.log" 2>/dev/null || true); if (( got == 0 )); then pass "keine Calls: ${1}"; else fail "Calls vorhanden (sollte 0): ${1} (ist ${got})"; fi; }
assert_file()     { if [[ -f "$1" ]]; then pass "Datei: ${1#"$WORK_DIR"/}"; else fail "Datei fehlt: ${1#"$WORK_DIR"/}"; fi; }
assert_fcontains(){ if [[ -f "$1" ]] && /bin/grep -qF -- "$2" "$1"; then pass "$(basename "$1") enthält: $2"; else fail "$(basename "$1") enthält NICHT: $2"; fi; }
assert_fregex()   { if [[ -f "$1" ]] && /bin/grep -qE -- "$2" "$1"; then pass "$(basename "$1") matcht: $2"; else fail "$(basename "$1") matcht NICHT: $2"; fi; }

# ── Mocks: pct ──────────────────────────────────────────────────────────────
cat > "$WORK_DIR/mock-pct" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
cmd="${1:-}"
printf 'pct %s\n' "$*" >> "$STATE/calls.log"
shift || true
set_status() { # id status
  local id="$1" st="$2" tmp
  tmp=$(mktemp)
  awk -v id="$id" -v st="$st" '$1==id {print id, st, $3; next} {print}' "$STATE/ct.list" > "$tmp"
  mv "$tmp" "$STATE/ct.list"
  echo "$st" > "$STATE/$id.status"
}
case "$cmd" in
  list)
    echo "VMID       Status     Lock         Name"
    while read -r id st host; do
      [[ -n "${id:-}" ]] || continue
      printf '%-10s %-10s %-12s %s\n' "$id" "$st" "-" "$host"
    done < "$STATE/ct.list"
    ;;
  status)
    id="${1:-}"
    if awk -v id="$id" '$1==id {found=1} END {exit !found}' "$STATE/ct.list" 2>/dev/null; then
      st=$(awk -v id="$id" '$1==id {print $2; exit}' "$STATE/ct.list")
      echo "status: $st"
      exit 0
    fi
    echo "Configuration file does not exist" >&2
    exit 1
    ;;
  create)
    id="${1:-}"; shift || true
    hostname="ct"; rootfs="local-lvm:8"; cores="2"; memory="4096"
    args=("$@")
    for ((i = 0; i < ${#args[@]}; i++)); do
      case "${args[$i]}" in
        --hostname) hostname="${args[$((i + 1))]:-}" ;;
        --rootfs)   rootfs="${args[$((i + 1))]:-}" ;;
        --cores)    cores="${args[$((i + 1))]:-}" ;;
        --memory)   memory="${args[$((i + 1))]:-}" ;;
      esac
    done
    if [[ -f "$STATE/create_fail" ]]; then
      echo "mock: pct create absichtlich fehlgeschlagen" >&2
      exit 1
    fi
    if [[ -f "$STATE/spawn_fail" ]]; then
      echo "$id stopped $hostname" >> "$STATE/ct.list"
      echo "stopped" > "$STATE/$id.status"
      echo "10.120.5.$((id % 250 + 1))" > "$STATE/$id.ip"
      echo "sync_wait: Failed to spawn container" >&2
      exit 0
    fi
    echo "$id running $hostname" >> "$STATE/ct.list"
    echo "running" > "$STATE/$id.status"
    echo "${rootfs}" > "$STATE/$id.rootfs"
    echo "$cores" > "$STATE/$id.cores"
    echo "$memory" > "$STATE/$id.memory"
    echo "$hostname" > "$STATE/$id.hostname"
    echo "10.120.5.$((id % 250 + 1))" > "$STATE/$id.ip"
    echo "1" > "$STATE/$id.onboot"
    ;;
  set)
    id="${1:-}"; shift || true
    if [[ "${1:-}" == "--onboot" && "${2:-}" == "1" ]]; then echo "1" > "$STATE/$id.onboot"; fi
    ;;
  start)
    set_status "${1:-}" running
    ;;
  stop)
    set_status "${1:-}" stopped
    ;;
  destroy)
    id="${1:-}"
    if [[ -f "$STATE/destroy_fail" ]]; then exit 1; fi
    tmp=$(mktemp)
    awk -v id="$id" '$1!=id' "$STATE/ct.list" > "$tmp"
    mv "$tmp" "$STATE/ct.list"
    rm -f "$STATE/$id.status" "$STATE/$id.ip" "$STATE/$id.rootfs" "$STATE/$id.cores" \
          "$STATE/$id.memory" "$STATE/$id.hostname" "$STATE/$id.onboot" \
          "$STATE/$id.service-active" "$STATE/$id.version" "$STATE/$id.install.env" \
          "$STATE/$id.web-auth.env"
    ;;
  push)
    src="${2:-}"; dst="${3:-}"
    mkdir -p "$STATE/pushed"
    cp "$src" "$STATE/pushed/$(basename "$dst")"
    ;;
  config)
    id="${1:-}"
    if ! awk -v id="$id" '$1==id {found=1} END {exit !found}' "$STATE/ct.list" 2>/dev/null; then exit 255; fi
    host=$(awk -v id="$id" '$1==id {print $3; exit}' "$STATE/ct.list")
    rootfs=$(cat "$STATE/$id.rootfs" 2>/dev/null || echo "local:10")
    storage="${rootfs%%:*}"; size="${rootfs##*:}"
    echo "hostname: $host"
    echo "onboot: $(cat "$STATE/$id.onboot" 2>/dev/null || echo 1)"
    echo "unprivileged: 1"
    echo "cores: $(cat "$STATE/$id.cores" 2>/dev/null || echo 2)"
    echo "memory: $(cat "$STATE/$id.memory" 2>/dev/null || echo 4096)"
    echo "rootfs: ${storage}:vm-${id}-disk-0,size=${size}G"
    ;;
  exec)
    id="${1:-}"; shift || true
    if [[ "${1:-}" == "--" ]]; then shift; fi
    if [[ "${1:-}" == "env" ]]; then
      shift
      while (( $# > 0 )) && [[ "$1" == *=* ]]; do export "$1"; shift; done
    fi
    cmd2="${1:-}"; shift || true
    case "$cmd2" in
      hostname)
        cat "$STATE/$id.ip" 2>/dev/null || echo "10.120.5.$((id % 250 + 1))"
        ;;
      getent)
        if [[ -f "$STATE/dns-broken" && ! -f "$STATE/dns-fixed" ]]; then exit 2; fi
        exit 0
        ;;
      test)
        case "$*" in
          *"dist/steuer.gjs.mjs"*) [[ -f "$STATE/no_cli" ]] && exit 1; exit 0 ;;
          *"dist/web/index.html"*) [[ -f "$STATE/no_web" ]] && exit 1; exit 0 ;;
          *"/opt/steuererklaerung-ui/index.html"*) [[ -f "$STATE/no_ui" ]] && exit 1; exit 0 ;;
          *"/opt/steuererklaerung-ui/manifest.webmanifest"*) [[ -f "$STATE/no_ui_pwa" ]] && exit 1; exit 0 ;;
          *"/opt/steuererklaerung-ui/sw.js"*) [[ -f "$STATE/no_ui_pwa" ]] && exit 1; exit 0 ;;
          *"/opt/steuererklaerung-ui/assets"*) [[ -f "$STATE/no_ui_pwa" ]] && exit 1; exit 0 ;;
          *) exit 0 ;;
        esac
        ;;
      bash)
        case "$*" in
          *"setup-inner.sh"*)
            if [[ -f "$STATE/setup_fail" ]]; then
              echo "mock: setup-inner.sh fehlgeschlagen" >&2
              exit 1
            fi
            echo "${UPSTREAM_VERSION:-v0.1.9}" > "$STATE/$id.version"
            echo "${OLD_PORT:-8081}" > "$STATE/old-port"
            printf 'PORT=%s\nOLD_PORT=%s\nINTERNAL_PORT=%s\nUPSTREAM_VERSION=%s\n' \
              "${PORT:-8080}" "${OLD_PORT:-8081}" "${INTERNAL_PORT:-3000}" "${UPSTREAM_VERSION:-}" > "$STATE/$id.install.env"
            printf 'WEB_USER=%s\nWEB_PASSWORD=%s\n' "${WEB_USER:-steuer}" "${WEB_PASSWORD:-pw}" > "$STATE/$id.web-auth.env"
            touch "$STATE/$id.service-active"
            echo "mock: setup-inner.sh ausgeführt (PORT ${PORT:-?}, Version ${UPSTREAM_VERSION:-?})"
            exit 0
            ;;
        esac
        exit 0
        ;;
      sh)
        case "$*" in
          *"install.env"*) cat "$STATE/$id.install.env" 2>/dev/null; exit 0 ;;
          *"web-auth.env"*) cat "$STATE/$id.web-auth.env" 2>/dev/null; exit 0 ;;
          *"/.version"*) cat "$STATE/$id.version" 2>/dev/null; exit 0 ;;
          *"du -sh"*) echo "4.0M"; exit 0 ;;
          *"nameserver"*"resolv.conf"*) touch "$STATE/dns-fixed"; exit 0 ;;
          *"journalctl"*|*"ss -tlnp"*|*"tail -n"*) echo "mock: keine Logs"; exit 0 ;;
        esac
        exit 0
        ;;
      systemctl)
        sub="${1:-}"
        if [[ "$sub" == "is-active" ]]; then
          quiet=0
          for a in "$@"; do [[ "$a" == "--quiet" ]] && quiet=1; done
          if [[ -f "$STATE/$id.service-active" ]]; then
            [[ "$quiet" == "0" ]] && echo "active"
            exit 0
          fi
          [[ "$quiet" == "0" ]] && echo "inactive"
          exit 3
        fi
        echo "mock systemctl $*"
        exit 0
        ;;
      curl)
        if [[ "$*" == *"%{http_code}"* ]]; then
          if [[ -f "$STATE/inner_bad_auth" ]]; then echo "200"; else echo "401"; fi
        else
          echo "ok"
        fi
        exit 0
        ;;
      ip) echo "mock ip addr"; exit 0 ;;
      *)  echo "mock pct exec($id): $cmd2 $*"; exit 0 ;;
    esac
    ;;
  *) ;;
esac
exit 0
MOCK
chmod +x "$WORK_DIR/mock-pct"
ln -sf "$WORK_DIR/mock-pct" "$HOSTBIN/pct"

cat > "$WORK_DIR/mock-qm" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
printf 'qm %s\n' "$*" >> "$STATE/calls.log"
case "${1:-}" in
  status) exit 255 ;;
  list) echo "      VMID NAME                 STATUS     MEM(MB)    BOOTDISK(GB) PID" ;;
esac
exit 0
MOCK
chmod +x "$WORK_DIR/mock-qm"
ln -sf "$WORK_DIR/mock-qm" "$HOSTBIN/qm"

cat > "$WORK_DIR/mock-pveam" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
printf 'pveam %s\n' "$*" >> "$STATE/calls.log"
case "${1:-}" in
  list) cat "$STATE/templates.list" 2>/dev/null || true ;;
  available)
    if [[ -f "$STATE/templates.avail" ]]; then
      while IFS= read -r tpl; do
        [[ -n "$tpl" ]] && printf 'system          %s\n' "$tpl"
      done < "$STATE/templates.avail"
    fi
    ;;
  update) exit 0 ;;
  download)
    storage="${2:-local}"; tpl="${3:-}"
    if [[ -n "$tpl" ]]; then echo "${storage}:vztmpl/${tpl}    158.43MB" >> "$STATE/templates.list"; fi
    ;;
esac
exit 0
MOCK
chmod +x "$WORK_DIR/mock-pveam"
ln -sf "$WORK_DIR/mock-pveam" "$HOSTBIN/pveam"

cat > "$WORK_DIR/mock-pvesm" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
printf 'pvesm %s\n' "$*" >> "$STATE/calls.log"
content="rootdir"; prev=""
for a in "$@"; do
  if [[ "$prev" == "--content" ]]; then content="$a"; fi
  prev="$a"
done
if [[ "${1:-}" == "status" ]]; then
  if [[ "$content" == "vztmpl" ]]; then
    echo "Name             Type     Status           Total            Used       Available        %"
    echo "local             dir     active        71126168        43653008        23814408   61.37%"
  else
    echo "Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %"
    while read -r name type total used avail; do
      [[ -n "${name:-}" ]] || continue
      echo "$name $type active $total $used $avail 50.00%"
    done < "$STATE/storage.txt"
  fi
fi
exit 0
MOCK
chmod +x "$WORK_DIR/mock-pvesm"
ln -sf "$WORK_DIR/mock-pvesm" "$HOSTBIN/pvesm"

cat > "$WORK_DIR/mock-pvesh" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
printf 'pvesh %s\n' "$*" >> "$STATE/calls.log"
if [[ "$*" == *"nextid"* ]]; then printf '"200"\n'; fi
exit 0
MOCK
chmod +x "$WORK_DIR/mock-pvesh"
ln -sf "$WORK_DIR/mock-pvesh" "$HOSTBIN/pvesh"

cat > "$WORK_DIR/mock-curl" <<'MOCK'
#!/usr/bin/env bash
set -u
STATE="${MOCK_STATE_DIR:?}"
printf 'curl %s\n' "$*" >> "$STATE/calls.log"
if [[ "$*" == *"%{http_code}"* ]]; then
  if [[ -f "$STATE/health_fail" ]]; then echo "000"
  elif [[ "$*" == *" -u "* ]]; then
    if [[ -f "$STATE/auth_fail" ]]; then echo "401"; else echo "200"; fi
  else echo "401"
  fi
  exit 0
fi
if [[ "$*" == *"api.github.com"* ]]; then exit 0; fi
if [[ "$*" == *"http://"* ]]; then
  if [[ "$*" == *"/api/meta"* ]]; then
    echo '{"entities":[]}'
  elif [[ "$*" == *"/manifest.webmanifest"* ]]; then
    echo '{"name":"Steuererklärung","short_name":"Steuer","start_url":"/"}'
  elif [[ "$*" == *"/sw.js"* ]]; then
    echo 'const CACHE = "steuer-shell-v1"; /* cacht nie /api/ */'
  else
    oldp=$(cat "$STATE/old-port" 2>/dev/null || echo 8081)
    if [[ "$*" == *":${oldp}/"* ]]; then
      echo '<!doctype html><html><head><title>Steuererklärung · Review</title></head><body><bh-app></bh-app></body></html>'
    else
      echo '<!doctype html><html lang="de"><head><title>Steuererklärung</title><link rel="manifest" href="/manifest.webmanifest"></head><body><div id="root" data-app="steuer"></div><script type="module" src="/assets/index-test.js"></script></body></html>'
    fi
  fi
  exit 0
fi
out=""; prev=""
for a in "$@"; do
  if [[ "$prev" == "-o" ]]; then out="$a"; fi
  prev="$a"
done
if [[ -n "$out" && "$out" != "/dev/null" ]]; then
  echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAItestkey test@example" > "$out"
fi
exit 0
MOCK
chmod +x "$WORK_DIR/mock-curl"
ln -sf "$WORK_DIR/mock-curl" "$HOSTBIN/curl"

# sleep sofort zurückkehren lassen (Poll-Schleifen in Fehler-Cases schnell).
cat > "$WORK_DIR/mock-sleep" <<'MOCK'
#!/bin/sh
exit 0
MOCK
chmod +x "$WORK_DIR/mock-sleep"
ln -sf "$WORK_DIR/mock-sleep" "$HOSTBIN/sleep"

export PATH="$HOSTBIN:$PATH"

if [[ "$(id -u)" -ne 0 ]] && command -v unshare >/dev/null 2>&1 && unshare -rm true 2>/dev/null; then
  RUN_PREFIX=(unshare -rm bash "$INSTALLER")
else
  RUN_PREFIX=(bash "$INSTALLER")
fi

reset_state() {
  rm -rf "$STATE"
  mkdir -p "$STATE"
  : > "$STATE/calls.log"
  : > "$STATE/ct.list"
  : > "$STATE/templates.list"
  printf '%s\n' \
    "ubuntu-26.04-standard_26.04-1_amd64.tar.zst" \
    "ubuntu-26.10-standard_26.10-1_amd64.tar.zst" \
    "debian-13-standard_13.6-1_amd64.tar.zst" \
    "debian-13-standard_13.6-1_arm64.tar.zst" > "$STATE/templates.avail"
  printf '%s\n' \
    "local dir 71126168 43653008 23814408" \
    "local-lvm lvmthin 165195776 123417764 41778011" > "$STATE/storage.txt"
}

run() {
  OUT="$CASE_DIR/out-$RANDOM.log"
  :
  "${RUN_PREFIX[@]}" "$@" >"$OUT" 2>&1 </dev/null
  RC=$?
  :
}

run_status() {
  OUT="$CASE_DIR/out-$RANDOM.log"
  :
  "${RUN_PREFIX[@]}" --status "$@" >"$OUT" 2>&1 </dev/null
  RC=$?
  :
}

# ══════════════════════════ A. Hilfe & Validierung ══════════════════════════
t "A1 --help"
reset_state
run --help
assert_exit 0
assert_out "Steuererklärung – Proxmox-VE-Installer"
assert_out "--update"
assert_out "--non-interactive"
assert_out "--status"
assert_out "--uninstall"
assert_out "--web-user"

t "A2 ungültiger Port"
reset_state
run --port 80 --yes
assert_nonzero
assert_out "Ungültiger Port"

t "A3 reservierter Port 3000"
reset_state
run --port 3000 --yes
assert_nonzero
assert_out "reserviert"

t "A4 ungültige CT-ID"
reset_state
run --id abc --yes
assert_nonzero
assert_out "muss numerisch"

t "A5 ungültige statische IP"
reset_state
run --ip 192.168.1.50 --yes
assert_nonzero
assert_out "Ungültige statische IP"

t "A6 Gateway ohne IP"
reset_state
run --gateway 192.168.1.1 --yes
assert_nonzero
assert_out "erfordert eine statische IP"

t "A7 unbekannte Option"
reset_state
run --gibtsnicht --yes
assert_nonzero
assert_out "Unbekannte Option"

t "A8 Disk zu klein"
reset_state
run --rootfs 4 --yes
assert_nonzero
assert_out "Disk muss mindestens 8 GB"

t "A9 ungültiger Hostname"
reset_state
run --hostname "Bad_Host" --yes
assert_nonzero
assert_out "Ungültiger Hostname"

t "A10 --update und --uninstall kombiniert"
reset_state
run --update --uninstall
assert_nonzero
assert_out "nicht kombiniert"

t "A11 ungültiger Web-Benutzer"
reset_state
run --web-user "bad user!" --yes
assert_nonzero
assert_out "Ungültiger Web-Benutzer"

t "A12 zu kurzes Web-Passwort"
reset_state
run --web-password "abc" --yes
assert_nonzero
assert_out "Ungültiges Web-Passwort"

t "A13 Port 65535 (kein Platz für klassischen Port)"
reset_state
run --port 65535 --yes
assert_nonzero
assert_out "nicht möglich"

t "A14 Port 2999 kollidiert mit internem Backend-Port"
reset_state
run --port 2999 --yes
assert_nonzero
assert_out "kollidieren"

# ══════════════════════════ B. Status/Uninstall ohne CT ═════════════════════
t "B1 --status ohne Container"
reset_state
run --status
assert_exit 0
assert_out "Kein Container mit Hostname"

t "B2 --uninstall ohne Container"
reset_state
run --uninstall --yes
assert_exit 0
assert_out "nichts zu tun"

# ══════════════════════════ C. Happy-Path-Installation ══════════════════════
t "C1 Installation (Defaults, --yes)"
reset_state
run --yes
assert_exit 0
assert_out "Container 200 erstellt"
assert_calls 1 "pct create 200 local:vztmpl/ubuntu-26.04-standard_26.04-1_amd64.tar.zst"
assert_calls 1 "pveam download local ubuntu-26.04-standard_26.04-1_amd64.tar.zst"
assert_calls 1 "--hostname steuererklaerung"
assert_calls 1 "--cores 2"
assert_calls 1 "--memory 4096"
assert_calls 1 "--swap 1024"
assert_calls 1 "--rootfs local:10"
assert_calls 1 "--net0 name=eth0,bridge=vmbr0,ip=dhcp"
assert_calls 1 "--unprivileged 1"
assert_calls 1 "--features nesting=1,keyctl=1"
assert_calls 1 "--onboot 1"
assert_calls 1 "--start 1"
assert_calls 1 "--password"
assert_calls 1 "--description Steuererklaerung (steuererklaerung)"
assert_no_calls "--ssh-public-keys"
assert_calls 1 "pct push 200"
assert_file "$STATE/pushed/setup-inner.sh"
if bash -n "$STATE/pushed/setup-inner.sh" 2>/dev/null; then
  pass "gepushtes setup-inner.sh syntaktisch gültig"
else
  fail "gepushtes setup-inner.sh hat Syntaxfehler"
fi
assert_fcontains "$STATE/pushed/setup-inner.sh" "apt-get"
assert_fcontains "$STATE/pushed/setup-inner.sh" "gjs libsoup-3.0-0"
assert_fcontains "$STATE/pushed/setup-inner.sh" "install_node24"
assert_fcontains "$STATE/pushed/setup-inner.sh" "nodejs.org/dist/latest-v24.x"
assert_fcontains "$STATE/pushed/setup-inner.sh" "sha256sum -c"
assert_fcontains "$STATE/pushed/setup-inner.sh" 'git clone --depth 1 --branch "$UPSTREAM_VERSION"'
assert_fcontains "$STATE/pushed/setup-inner.sh" "npm install -g --prefix /usr/local"
assert_fcontains "$STATE/pushed/setup-inner.sh" "gjsify install --immutable"
assert_fcontains "$STATE/pushed/setup-inner.sh" "gjsify run build:gjs"
assert_fcontains "$STATE/pushed/setup-inner.sh" "gjsify run build:web"
assert_fcontains "$STATE/pushed/setup-inner.sh" "config init --id meine-steuer"
assert_fcontains "$STATE/pushed/setup-inner.sh" "auth_basic"
assert_fcontains "$STATE/pushed/setup-inner.sh" "htpasswd -bc /etc/nginx/.htpasswd-steuer"
assert_fcontains "$STATE/pushed/setup-inner.sh" "client_max_body_size 100m"
assert_fcontains "$STATE/pushed/setup-inner.sh" "UI_DIR=/opt/steuererklaerung-ui"
assert_fcontains "$STATE/pushed/setup-inner.sh" "UI_ARCHIVE_URL"
assert_fcontains "$STATE/pushed/setup-inner.sh" "ui/dist"
assert_fcontains "$STATE/pushed/setup-inner.sh" "root \${UI_DIR};"
assert_fcontains "$STATE/pushed/setup-inner.sh" "listen \${OLD_PORT} default_server;"
assert_fcontains "$STATE/pushed/setup-inner.sh" "steuererklaerung-klassisch.conf"
assert_fcontains "$STATE/pushed/setup-inner.sh" 'try_files \$uri \$uri/ /index.html;'
assert_fcontains "$STATE/pushed/setup-inner.sh" 'data-app="steuer"'
assert_fcontains "$STATE/pushed/setup-inner.sh" "manifest.webmanifest"
assert_fcontains "$STATE/pushed/setup-inner.sh" "OLD_PORT=\${OLD_PORT}"
assert_fcontains "$STATE/pushed/setup-inner.sh" "ExecStart=/usr/local/bin/steuer web --host 127.0.0.1 --port 3000"
assert_fcontains "$STATE/pushed/setup-inner.sh" "ProtectSystem=strict"
assert_fcontains "$STATE/pushed/setup-inner.sh" "systemctl restart steuererklaerung"
assert_fcontains "$STATE/pushed/setup-inner.sh" "systemctl restart nginx"
assert_fcontains "$STATE/pushed/setup-inner.sh" "HTTP \${code_noauth:-?} ohne Login, erwartet 401"
assert_calls 1 "pct exec 200 -- env PORT=8080 OLD_PORT=8081 INTERNAL_PORT=3000"
assert_calls 1 "TZ_NAME=Europe/Berlin"
assert_calls 1 "UPSTREAM_VERSION=v0.1.9"
assert_calls 1 "UI_ARCHIVE_URL=https://codeload.github.com/HatchetMan111/FairyTaleSteuerServer/tar.gz/refs/heads/main"
assert_calls 1 "WEB_USER=steuer"
assert_out "DNS im Container funktioniert"
assert_out "Service steuererklaerung läuft"
assert_out "CLI-Bundle vorhanden"
assert_out "Web-Build vorhanden"
assert_out "nginx-Basic-Auth aktiv"
assert_out "Web-API mit Login erreichbar"
assert_out "Moderne Web-UI liefert die App-Shell"
assert_out "PWA-Manifest und Service Worker erreichbar"
assert_out "Klassische Oberfläche erreichbar (http://10.120.5.201:8081"
assert_out "Steuererklärung ist bereit!"
assert_out "Web-UI:      http://10.120.5.201:8080  (moderne Oberfläche mit PWA)"
assert_out "Klassisch:   http://10.120.5.201:8081"
assert_out "Login:       Benutzer 'steuer' / Passwort"
assert_out "Version:     v0.1.9 (JumpLink/steuererklaerung)"
assert_out "Ressourcen:  2 vCPU, 4096 MB RAM, 10G Disk (local)"
assert_out "Update:"
assert_out "Deinstall:"
assert_out "ERiC (ELSTER-Validierung/Abgabe) ist NICHT enthalten"
assert_out "Manifest + Service Worker mit"
assert_out "Offline-Cache der App-Hülle (nie von API-Daten)"
assert_out "Moderne Oberfläche vorhanden"
assert_out "PWA-Dateien vorhanden"

t "C2 Custom-Optionen (ID, Port, statische IP, SSH-Key, Web-Login, Version)"
reset_state
KEYFILE="$CASE_DIR/id_test.pub"
echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAItestkey test@example" > "$KEYFILE"
run --yes --id 250 --hostname steuer-test --port 9123 --ip 192.168.1.50/24 --gateway 192.168.1.1 \
    --sshkey "$KEYFILE" --cores 4 --memory 8192 --rootfs 16 --storage local \
    --web-user testuser --web-password "TestPass-1234" --version v0.1.8
assert_exit 0
assert_calls 1 "pct create 250"
assert_calls 1 "--hostname steuer-test"
assert_calls 1 "--cores 4"
assert_calls 1 "--memory 8192"
assert_calls 1 "--rootfs local:16"
assert_calls 1 "--net0 name=eth0,bridge=vmbr0,ip=192.168.1.50/24,gw=192.168.1.1"
assert_calls 1 "--ssh-public-keys"
assert_calls 1 "pct exec 250 -- env PORT=9123 OLD_PORT=9124 INTERNAL_PORT=3000"
assert_calls 1 "UPSTREAM_VERSION=v0.1.8"
assert_calls 1 "WEB_USER=testuser WEB_PASSWORD=TestPass-1234"
assert_out "Web-UI:      http://192.168.1.50:9123"
assert_out "Klassisch:   http://192.168.1.50:9124"
assert_out "Ressourcen:  4 vCPU, 8192 MB RAM, 16G Disk (local)"
assert_out "Version:     v0.1.8 (JumpLink/steuererklaerung)"

t "C3 Template bereits vorhanden → kein Download"
reset_state
echo "local:vztmpl/ubuntu-26.04-standard_26.04-1_amd64.tar.zst    158.43MB" > "$STATE/templates.list"
run --yes
assert_exit 0
assert_no_calls "pveam download"
assert_calls 1 "pct create 200 local:vztmpl/ubuntu-26.04-standard_26.04-1_amd64.tar.zst"

t "C4 arm64-Host → klare Fehlermeldung (Ubuntu 26.04 nur amd64)"
reset_state
mkdir -p "$CASE_DIR/bin"
printf '#!/bin/sh\necho aarch64\n' > "$CASE_DIR/bin/uname"
chmod +x "$CASE_DIR/bin/uname"
OUT="$CASE_DIR/out-$RANDOM.log"
:
PATH="$CASE_DIR/bin:$PATH" "${RUN_PREFIX[@]}" --yes >"$OUT" 2>&1 </dev/null
RC=$?
:
assert_nonzero
assert_out "nur für amd64"
assert_no_calls "pct create"

t "C5 DNS-Fallback bei gestörtem DNS"
reset_state
touch "$STATE/dns-broken"
run --yes
assert_exit 0
assert_out "DNS im Container gestört"
assert_out "DNS-Fallback aktiv"
assert_calls 1 "dhclient-enter-hooks"

# ══════════════════════════ D. Idempotenz & --force ═════════════════════════
t "D1 zweiter Install ohne --force bricht ab"
: > "$STATE/calls.log"
run --yes
assert_nonzero
assert_out "existiert bereits"
assert_no_calls "pct create"

t "D2 --force löscht vorhandenen CT und legt neu an"
: > "$STATE/calls.log"
run --yes --force
assert_exit 0
assert_calls 1 "pct destroy 200 --purge"
assert_calls 1 "pct create 200"
assert_out "Steuererklärung ist bereit!"

# ══════════════════════════ E. --update ═════════════════════════════════════
t "E1 --update nutzt bestehenden CT und behält Port/Version"
printf 'PORT=9123\nINTERNAL_PORT=3000\nUPSTREAM_VERSION=v0.1.8\n' > "$STATE/200.install.env"
printf 'WEB_USER=steuer\nWEB_PASSWORD=geheim1234\n' > "$STATE/200.web-auth.env"
: > "$STATE/calls.log"
run --update --yes
assert_exit 0
assert_out "Update Steuererklärung"
assert_out "Update abgeschlossen"
assert_out "http://10.120.5.201:9123"
assert_calls 1 "pct exec 200 -- env PORT=9123 OLD_PORT=9124 INTERNAL_PORT=3000"
assert_calls 1 "UPSTREAM_VERSION=v0.1.9"
assert_calls 1 "WEB_USER=steuer WEB_PASSWORD=geheim1234"
assert_no_calls "pct create"
assert_no_calls "pveam download"
assert_out "blieben erhalten"

t "E2 --update startet gestoppten CT"
echo "stopped" > "$STATE/200.status"
awk '{if ($1=="200") $2="stopped"; print}' "$STATE/ct.list" > "$STATE/tmp.list" && mv "$STATE/tmp.list" "$STATE/ct.list"
: > "$STATE/calls.log"
run --update --yes
assert_exit 0
assert_calls 1 "pct start 200"
assert_out "Update abgeschlossen"

t "E3 --update ohne Container"
reset_state
run --update --yes
assert_nonzero
assert_out "Kein Container mit Hostname"

t "E4 --update mit --port überschreibt erkannten Port"
reset_state
run --yes
printf 'PORT=9123\nINTERNAL_PORT=3000\nUPSTREAM_VERSION=v0.1.9\n' > "$STATE/200.install.env"
: > "$STATE/calls.log"
run --update --yes --port 9000
assert_exit 0
assert_calls 1 "pct exec 200 -- env PORT=9000 OLD_PORT=9001 INTERNAL_PORT=3000"
assert_out "http://10.120.5.201:9000"

# ══════════════════════════ F. --status ═════════════════════════════════════
t "F1 --status (CT läuft)"
reset_state
run --yes
OUT="$CASE_DIR/status-out.log"
:
"${RUN_PREFIX[@]}" --status >"$OUT" 2>&1 </dev/null
RC=$?
:
assert_exit 0
assert_out "Container:  200 (steuererklaerung) – running"
assert_out "Service:    steuererklaerung läuft"
assert_out "Version:    Steuererklärung v0.1.9"
assert_out "Web-UI:     http://10.120.5.201:8080  (HTTP 401 ohne Login, 200 mit Login 'steuer')"
assert_out "Klassisch:  http://10.120.5.201:8081  (alte Upstream-UI, HTTP 200 mit Login)"
assert_out "Web-Passwort:"
assert_out "Daten:      /var/lib/steuererklaerung (4.0M)"

t "F2 --status (CT gestoppt)"
awk '{if ($1=="200") $2="stopped"; print}' "$STATE/ct.list" > "$STATE/tmp.list" && mv "$STATE/tmp.list" "$STATE/ct.list"
echo "stopped" > "$STATE/200.status"
run --status
assert_exit 0
assert_out "nicht gestartet"
assert_out "pct start 200"

t "F3 --status (Web-Login fehlgeschlagen)"
awk '{if ($1=="200") $2="running"; print}' "$STATE/ct.list" > "$STATE/tmp.list" && mv "$STATE/tmp.list" "$STATE/ct.list"
echo "running" > "$STATE/200.status"
touch "$STATE/auth_fail"
run --status
assert_exit 0
assert_out "Login 'steuer' fehlgeschlagen"

# ══════════════════════════ G. --uninstall ══════════════════════════════════
t "G1 --uninstall ohne --yes (keine Bestätigung)"
rm -f "$STATE/auth_fail"
run --uninstall
assert_nonzero
assert_out "Keine Bestätigung erhalten"
if /bin/grep -q "^200 " "$STATE/ct.list"; then pass "Container nach Abbruch noch vorhanden"; else fail "Container wurde ungefragt gelöscht"; fi

t "G2 --uninstall --yes löscht Container"
: > "$STATE/calls.log"
run --uninstall --yes
assert_exit 0
assert_out "gelöscht"
assert_calls 1 "pct destroy 200 --purge"
run --status
assert_exit 0
assert_out "Kein Container mit Hostname"

# ══════════════════════════ H. Storage-Auswahl ══════════════════════════════
t "H1 Thin-Pool mit Reserve → local-lvm"
reset_state
printf '%s\n' \
  "local dir 71126168 43653008 23814408" \
  "local-lvm lvmthin 165195776 10000000 153000000" > "$STATE/storage.txt"
run --yes
assert_exit 0
assert_out "local-lvm (Thin-Pool"
assert_calls 1 "--rootfs local-lvm:10"

t "H2 alles voll → Abbruch vor pct create"
reset_state
printf '%s\n' \
  "local dir 71126168 70000000 1126168" \
  "local-lvm lvmthin 165195776 164000000 1195776" > "$STATE/storage.txt"
run --yes
assert_nonzero
assert_out "Kein Storage hat genug freien Platz"
assert_no_calls "pct create"

t "H3 expliziter ungültiger Storage bricht ab"
reset_state
run --yes --storage gibt-es-nicht
assert_nonzero
assert_out "existiert nicht oder unterstützt kein rootdir"

t "H4 Template-Storage getrennt vom rootfs-Storage"
reset_state
printf '%s\n' \
  "local dir 71126168 43653008 23814408" \
  "local-lvm lvmthin 165195776 10000000 153000000" > "$STATE/storage.txt"
run --yes
assert_exit 0
assert_calls 1 "pct create 200 local:vztmpl/ubuntu-26.04-standard_26.04-1_amd64.tar.zst"
assert_calls 1 "--rootfs local-lvm:10"

# ══════════════════════════ I. Fehlerkette ══════════════════════════════════
t "I1 Healthcheck schlägt fehl → vollständige Fehlerkette"
reset_state
touch "$STATE/health_fail"
run --yes
assert_nonzero
assert_out "FEHLER"
assert_out "Exit-Code :"
assert_out "Phase     : Verifikation"
assert_out "CTID      : 200"
assert_out "nginx-Basic-Auth-Schutz fehlt oder nginx antwortet nicht"

t "I2 Setup-Script schlägt fehl → Fehlerkette mit Phase"
reset_state
touch "$STATE/setup_fail"
run --yes
assert_nonzero
assert_out "FEHLER"
assert_out "Phase     : App-Installation"
assert_out "CTID      : 200"

t "I3 pct create schlägt fehl"
reset_state
touch "$STATE/create_fail"
run --yes
assert_nonzero
assert_out "FEHLER"
assert_out "pct create 200 fehlgeschlagen"

t "I4 Web-Build fehlt → Verifikation schlägt fehl"
reset_state
touch "$STATE/no_web"
run --yes
assert_nonzero
assert_out "Web-Build fehlt im Container"
assert_out "Phase     : Verifikation"

t "I5 Container startet nach create nicht (falsche Architektur)"
reset_state
touch "$STATE/spawn_fail"
run --yes
assert_nonzero
assert_out "läuft nach pct create nicht"
assert_out "Architektur"

t "I6 moderne UI fehlt → Verifikation schlägt fehl"
reset_state
touch "$STATE/no_ui"
run --yes
assert_nonzero
assert_out "Moderne Oberfläche fehlt im Container"
assert_out "Phase     : Verifikation"

t "I7 PWA-Dateien fehlen → Verifikation schlägt fehl"
reset_state
touch "$STATE/no_ui_pwa"
run --yes
assert_nonzero
assert_out "PWA-Dateien oder Assets fehlen"
assert_out "Phase     : Verifikation"

# ══════════════════════════ J. Debug / non-interaktiv / Einzeiler ═══════════
t "J1 --debug liefert bash -x-Trace"
reset_state
run --status --debug
assert_exit 0
if /bin/grep -qE '^\+ ' "$OUT"; then pass "bash -x-Trace vorhanden"; else fail "kein bash -x-Trace"; fi

t "J2 --non-interactive entspricht --yes"
reset_state
run --non-interactive
assert_exit 0
assert_out "Steuererklärung ist bereit"

t "J3 Trenner -- vor Optionen (direkt)"
reset_state
run -- --status
assert_exit 0
assert_out "Kein Container mit Hostname"

t "J4 bash -c-Muster mit Optionen hinter --"
reset_state
OUT="$CASE_DIR/out-bashc-opts.log"
:
if [[ "$(id -u)" -ne 0 ]] && command -v unshare >/dev/null 2>&1 && unshare -rm true 2>/dev/null; then
  unshare -rm bash -c "$(cat "$INSTALLER")" -- --rootfs 4 >"$OUT" 2>&1 </dev/null
else
  bash -c "$(cat "$INSTALLER")" -- --rootfs 4 >"$OUT" 2>&1 </dev/null
fi
RC=$?
:
assert_nonzero
assert_out "Disk muss mindestens 8 GB"

t "J5 bash -c-Muster ohne Trenner (\$0=--status)"
reset_state
OUT="$CASE_DIR/out-bashc-nodash.log"
:
if [[ "$(id -u)" -ne 0 ]] && command -v unshare >/dev/null 2>&1 && unshare -rm true 2>/dev/null; then
  unshare -rm bash -c "$(cat "$INSTALLER")" --status >"$OUT" 2>&1 </dev/null
else
  bash -c "$(cat "$INSTALLER")" --status >"$OUT" 2>&1 </dev/null
fi
RC=$?
:
assert_exit 0
assert_out "Kein Container mit Hostname"

t "J6 bash -c-Muster mit überzähligem Anführungszeichen"
reset_state
OUT="$CASE_DIR/out-bashc-quote.log"
:
if [[ "$(id -u)" -ne 0 ]] && command -v unshare >/dev/null 2>&1 && unshare -rm true 2>/dev/null; then
  unshare -rm bash -c "$(cat "$INSTALLER")" -- --status '"' >"$OUT" 2>&1 </dev/null
else
  bash -c "$(cat "$INSTALLER")" -- --status '"' >"$OUT" 2>&1 </dev/null
fi
RC=$?
:
assert_exit 0
assert_out "Kein Container mit Hostname"

# ══════════════════════════ Ergebnis ════════════════════════════════════════
echo
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Ergebnis: ${PASS} passed / ${FAIL} failed"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
(( FAIL == 0 ))
