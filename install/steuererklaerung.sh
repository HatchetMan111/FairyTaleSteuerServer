#!/usr/bin/env bash
# =============================================================================
#  Steuererklärung – Proxmox-VE-Installer (CLI + Web-UI)
#  Upstream: https://github.com/JumpLink/steuererklaerung
#
#  Erstellt einen unprivilegierten LXC (Ubuntu 26.04 LTS, weil die App gjs >= 1.86
#  braucht) und installiert daraus die Steuererklärung als Headless-Installation:
#    - CLI `steuer` (per SSH / pct enter) inkl. FinTS/CAMT-Import, Auswertungen,
#      ELSTER-XML-Export
#    - Web-Review-UI (Hono auf GJS) auf 127.0.0.1:3000, davor nginx mit HTTP-Basic-
#      Auth auf Port 8080 (die Upstream-UI hat keinerlei Login!)
#    - Daten/Konfiguration in /var/lib/steuererklaerung (bleibt bei --update)
#
#  NICHT enthalten: die proprietäre ELSTER-ERiC-Bibliothek. Ohne ERiC funktioniert
#  alles außer Validierung/Abgabe; Erklärungen werden als XML exportiert und in
#  Mein ELSTER hochgeladen.
#
#  Installation (auf dem Proxmox-Host als root):
#    bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FairyTaleSteuerServer/main/install/steuererklaerung.sh)"
#
#  Update / Status / Deinstall / Debug:
#    ... " --update   |   ... " --status   |   ... " --uninstall   |   ... " --debug
# =============================================================================

# shellcheck disable=SC1111  # deutsche Anführungszeichen sind Absicht
set -Eeuo pipefail

# ── Metadaten ───────────────────────────────────────────────────────────────
INSTALLER_VERSION="1.1.0"
APP_NAME="Steuererklärung"
APP_SLUG="steuererklaerung"
SERVICE_NAME="steuererklaerung"
INSTALL_DIR="/opt/steuererklaerung"
UI_DIR="/opt/steuererklaerung-ui"
DATA_DIR="/var/lib/steuererklaerung"
INTERNAL_PORT="3000"
APP_PORT="${PORT:-8080}"
OLD_PORT=""
PORT_SET="false"
REPO_OWNER="HatchetMan111"
REPO_NAME="FairyTaleSteuerServer"
REPO_BRANCH="main"
RAW_URL="https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/install/steuererklaerung.sh"
UI_ARCHIVE_URL="https://codeload.github.com/${REPO_OWNER}/${REPO_NAME}/tar.gz/refs/heads/${REPO_BRANCH}"
ONE_LINER='bash -c "$(wget --no-cache --no-cookies -qLO - '"${RAW_URL}"')"'
UPSTREAM_OWNER="JumpLink"
UPSTREAM_REPO="steuererklaerung"
UPSTREAM_FALLBACK="v0.1.9"
UPSTREAM_VERSION="${UPSTREAM_VERSION:-}"
WEB_USER="${WEB_USER:-steuer}"
WEB_PASSWORD="${WEB_PASSWORD:-}"
TZ_NAME="${TZ_NAME:-Europe/Berlin}"

# ── Container-Defaults ──────────────────────────────────────────────────────
CT_ID="${CTID:-}"
CT_HOSTNAME="${CT_HOSTNAME:-steuererklaerung}"
CT_STORAGE="${STORAGE:-}"
CT_ROOTFS="${DISK:-10}"
CT_CORES="${CPU:-2}"
CT_MEMORY="${RAM:-4096}"
CT_SWAP="${SWAP:-1024}"
CT_BRIDGE="${BRIDGE:-vmbr0}"
CT_IP="${STATIC_IP:-}"
CT_GATEWAY="${GATEWAY:-}"
CT_PASSWORD="${CT_PASSWORD:-}"
CT_SSHKEY="${SSHKEY:-}"
CT_UNPRIV="${UNPRIV:-1}"

# ── Aktionen / Zustand ──────────────────────────────────────────────────────
UPDATE="false"
UNINSTALL="false"
STATUS_CHECK="false"
FORCE_RECREATE="false"
ASSUME_YES="false"
NON_INTERACTIVE=0
EXISTING_CT_ID=""
SSH_KEY_FILE=""
TMP_DIR=""
CT_IP_ADDR=""
TEMPLATE_VOLID=""
TEMPLATE_STORAGE=""
CURRENT_STAGE="Initialisierung"
ERROR_REPORTED="0"
TMP_DIR=$(mktemp -d /tmp/steuererklaerung-install.XXXXXX)

# ── Farben & Logging ────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
  GN=$'\033[1;32m'; YW=$'\033[1;33m'; RD=$'\033[1;31m'
  BL=$'\033[1;34m'; CY=$'\033[1;36m'; BOLD=$'\033[1m'; CL=$'\033[0m'
else
  GN=""; YW=""; RD=""; BL=""; CY=""; BOLD=""; CL=""
fi
info()  { printf '%s[INFO]%s %s\n' "$BL" "$CL" "$*"; }
ok()    { printf '%s[ OK ]%s %s\n' "$GN" "$CL" "$*"; }
warn()  { printf '%s[WARN]%s %s\n' "$YW" "$CL" "$*" >&2; }
err()   { printf '%s[FAIL]%s %s\n' "$RD" "$CL" "$*" >&2; }
header(){ printf '\n%s━━━ %s ━━━%s\n' "$CY" "$*" "$CL"; }
die() {
  local line="${BASH_LINENO[0]:-$LINENO}"
  err "$*"
  if [[ "${ERROR_REPORTED:-0}" != "1" ]]; then
    on_error 1 "$line" "die: $*"
  fi
  exit 1
}

# ── Aufräumen & vollständige Fehlerkette ────────────────────────────────────
cleanup() {
  if [[ -n "${TMP_DIR:-}" && -d "${TMP_DIR:-}" ]]; then
    rm -rf "$TMP_DIR"
  fi
}

on_error() {
  local exit_code=$1 line=$2 cmd=$3
  ERROR_REPORTED="1"
  trap - ERR
  {
    printf '\n==================== FEHLER ====================\n'
    printf 'Exit-Code : %s\n' "$exit_code"
    printf 'Zeile     : %s\n' "$line"
    printf 'Befehl    : %s\n' "$cmd"
    printf 'Phase     : %s\n' "$CURRENT_STAGE"
    printf 'CTID      : %s\n' "${CT_ID:-<noch nicht gesetzt>}"
    printf '================================================\n'
    if [[ -n "${CT_ID:-}" ]] && command -v pct >/dev/null 2>&1; then
      if pct status "$CT_ID" &>/dev/null; then
        printf '\n--- Container-Diagnose (%s) ---\n' "$CT_ID"
        pct status "$CT_ID" 2>&1 || true
        if pct status "$CT_ID" 2>/dev/null | grep -q running; then
          pct exec "$CT_ID" -- systemctl status "$SERVICE_NAME" --no-pager -l 2>&1 || true
          pct exec "$CT_ID" -- journalctl -u "$SERVICE_NAME" -n 30 --no-pager 2>&1 || true
          pct exec "$CT_ID" -- sh -c 'tail -n 40 /var/log/steuererklaerung-setup.log 2>/dev/null || true' 2>&1 || true
        fi
      fi
    fi
    printf 'Komplette Ausgabe steht oben. Container bleibt zur Inspektion bestehen:\n'
    printf '  pct enter %s\n' "${CT_ID:-<id>}"
    printf 'Für den vollen bash -x-Trace erneut mit --debug starten.\n'
  } >&2
}

on_exit() {
  local ec=$?
  if (( ec != 0 )) && [[ "${ERROR_REPORTED:-0}" != "1" ]]; then
    on_error "$ec" "${BASH_LINENO[0]:-$LINENO}" "(Exit ohne ERR-Trap)"
  fi
  cleanup
}
trap on_exit EXIT
trap 'on_error "$?" "$LINENO" "$BASH_COMMAND"' ERR

# ── Hilfe ───────────────────────────────────────────────────────────────────
usage() {
  cat <<EOF
${APP_NAME} – Proxmox-VE-Installer (v${INSTALLER_VERSION})

  bash steuererklaerung.sh [Optionen]

Aktion (ohne Angabe = Installation):
  --update             Vorhandene Installation aktualisieren (Code neu bauen, Daten bleiben)
  --uninstall          Container stoppen und löschen (Daten gehen verloren)
  --status             Status der Installation anzeigen
  --debug              Bash-Trace (set -x) für vollständige Fehlersuche
  --non-interactive    Keine Rückfragen, Defaults + Umgebungsvariablen verwenden
  --yes, -y            Rückfragen überspringen (z. B. bei --uninstall)

Container:
  --id ID              Container-ID (Default: nächste freie ID ab pvesh nextid, min. 200)
  --hostname NAME      Container-Hostname (Default: ${CT_HOSTNAME})
  --storage NAME       Storage fürs rootfs (Default: automatisch, Thin-Pool mit Reserve)
  --rootfs GB          Disk-Größe in GB (Default: ${CT_ROOTFS}, min. 8)
  --cores N            vCPUs (Default: ${CT_CORES})
  --memory MB          RAM in MB (Default: ${CT_MEMORY})
  --swap MB            Swap in MB (Default: ${CT_SWAP})
  --bridge BR          Netzwerk-Bridge (Default: ${CT_BRIDGE})
  --ip CIDR            Statt DHCP, z. B. 192.168.1.50/24 (+ --gateway 192.168.1.1)
  --gateway GW         Gateway für statische IP
  --password PW        Root-Passwort des CTs (Default: automatisch generiert)
  --sshkey PFAD|URL    Public-Key-Datei oder URL – SSH-Login als root im CT
  --privileged         Privileged Container (nicht empfohlen)
  --unprivileged       Unprivileged Container (Default)
  --force              Vorhandenen CT gleichen Hostnamens löschen und neu anlegen
  --tz ZONE            Zeitzone im Container (Default: ${TZ_NAME})

App:
  --port PORT          LAN-Port der modernen Web-UI (Default: ${APP_PORT}, min. 1024)
                       Klassische Upstream-Oberfläche läuft auf PORT+1
  --web-user USER      Basic-Auth-Benutzer beider Web-Oberflächen (Default: ${WEB_USER})
  --web-password PW    Basic-Auth-Passwort der Web-Oberflächen (Default: generiert, bleibt bei --update)
  --version TAG        Upstream-Release-Tag (Default: neuestes Release, Fallback ${UPSTREAM_FALLBACK})

Umgebungsvariablen: CTID CPU RAM DISK SWAP UNPRIV BRIDGE STATIC_IP GATEWAY
                    STORAGE TEMPLATE_STORAGE CT_PASSWORD SSHKEY PORT TZ_NAME
                    WEB_USER WEB_PASSWORD UPSTREAM_VERSION
EOF
}

# ── Argumente ───────────────────────────────────────────────────────────────
need_val() {
  if (( $2 < 2 )); then
    err "Option $1 braucht einen Wert."
    usage >&2
    exit 1
  fi
}

parse_args() {
  # ECHTES bash -c-Muster: Optionen hinter dem schließenden Anführungszeichen
  # landen als $0 beim Script – wieder einsortieren. Bei `bash -c "..." --
  # --update` ist $0 dagegen der Trenner "--" (Optionen stehen schon in $@).
  if [[ "${0:-}" == --* && "${0:-}" != "--" ]]; then
    set -- "$0" "$@"
  fi

  local -a norm=()
  local a
  for a in "$@"; do
    case "$a" in
      ""|'"'|"'") continue ;;
    esac
    if [[ "$a" == --*=* ]]; then
      norm+=("${a%%=*}" "${a#*=}")
    else
      norm+=("$a")
    fi
  done
  set -- ${norm[@]+"${norm[@]}"}

  while (($#)); do
    case "$1" in
      --id|--ctid)       need_val "$1" "$#"; CT_ID="$2"; shift 2 ;;
      --hostname)        need_val "$1" "$#"; CT_HOSTNAME="$2"; shift 2 ;;
      --storage)         need_val "$1" "$#"; CT_STORAGE="$2"; shift 2 ;;
      --rootfs)          need_val "$1" "$#"; CT_ROOTFS="$2"; shift 2 ;;
      --cores)           need_val "$1" "$#"; CT_CORES="$2"; shift 2 ;;
      --memory)          need_val "$1" "$#"; CT_MEMORY="$2"; shift 2 ;;
      --swap)            need_val "$1" "$#"; CT_SWAP="$2"; shift 2 ;;
      --bridge)          need_val "$1" "$#"; CT_BRIDGE="$2"; shift 2 ;;
      --ip)              need_val "$1" "$#"; CT_IP="$2"; shift 2 ;;
      --gateway)         need_val "$1" "$#"; CT_GATEWAY="$2"; shift 2 ;;
      --password)        need_val "$1" "$#"; CT_PASSWORD="$2"; shift 2 ;;
      --sshkey)          need_val "$1" "$#"; CT_SSHKEY="$2"; shift 2 ;;
      --port)            need_val "$1" "$#"; APP_PORT="$2"; PORT_SET="true"; shift 2 ;;
      --web-user)        need_val "$1" "$#"; WEB_USER="$2"; shift 2 ;;
      --web-password)    need_val "$1" "$#"; WEB_PASSWORD="$2"; shift 2 ;;
      --version)         need_val "$1" "$#"; UPSTREAM_VERSION="$2"; shift 2 ;;
      --tz)              need_val "$1" "$#"; TZ_NAME="$2"; shift 2 ;;
      --privileged)      CT_UNPRIV="0"; shift ;;
      --unprivileged)    CT_UNPRIV="1"; shift ;;
      --force)           FORCE_RECREATE="true"; shift ;;
      --yes|-y)          ASSUME_YES="true"; shift ;;
      --non-interactive) NON_INTERACTIVE=1; ASSUME_YES="true"; shift ;;
      --update)          UPDATE="true"; shift ;;
      --uninstall)       UNINSTALL="true"; shift ;;
      --status)          STATUS_CHECK="true"; shift ;;
      --debug|-x)        set -x; shift ;;
      --)                shift ;;
      -h|--help)         usage; exit 0 ;;
      -*)                err "Unbekannte Option: $1"; usage >&2; exit 1 ;;
      *)                 err "Unerwartetes Argument: $1"; usage >&2; exit 1 ;;
    esac
  done
}

validate_args() {
  local pair name val
  if ! [[ "$APP_PORT" =~ ^[0-9]+$ ]] || (( APP_PORT < 1024 || APP_PORT > 65535 )); then
    die "Ungültiger Port: '$APP_PORT' (1024–65535 erwartet; der Dienst läuft als non-root)."
  fi
  if [[ "$APP_PORT" == "$INTERNAL_PORT" ]]; then
    die "Port ${APP_PORT} ist im Container für das Web-Backend reserviert – bitte einen anderen LAN-Port wählen."
  fi
  if (( APP_PORT > 65534 )); then
    die "Port ${APP_PORT} nicht möglich: die klassische Oberfläche benötigt Port $((APP_PORT + 1)) (max. 65534 erlaubt)."
  fi
  OLD_PORT=$((APP_PORT + 1))
  if [[ "$OLD_PORT" == "$INTERNAL_PORT" ]]; then
    die "Port ${APP_PORT} würde mit dem internen Web-Backend (${INTERNAL_PORT}) kollidieren – bitte anderen LAN-Port wählen."
  fi
  for pair in "CPU:$CT_CORES" "RAM:$CT_MEMORY" "Disk:$CT_ROOTFS" "Swap:$CT_SWAP"; do
    name="${pair%%:*}"
    val="${pair#*:}"
    if ! [[ "$val" =~ ^[0-9]+$ ]] || (( val < 1 )); then
      die "Ungültiger Wert für ${name}: '${val}' (positive Zahl erwartet)."
    fi
  done
  if (( CT_ROOTFS < 8 )); then
    die "Disk muss mindestens 8 GB groß sein (ist: ${CT_ROOTFS}). Node 24 + gjsify-Build brauchen Platz."
  fi
  if [[ "$CT_UNPRIV" != "0" && "$CT_UNPRIV" != "1" ]]; then
    die "UNPRIV muss 0 oder 1 sein (ist: '$CT_UNPRIV')."
  fi
  if ! [[ "$CT_HOSTNAME" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
    die "Ungültiger Hostname '$CT_HOSTNAME' (nur a–z, 0–9 und -; max. 63 Zeichen)."
  fi
  if [[ ${#CT_HOSTNAME} -gt 63 ]]; then
    die "Hostname zu lang (max. 63 Zeichen)."
  fi
  if ! [[ "$CT_BRIDGE" =~ ^[A-Za-z0-9._-]+$ ]]; then
    die "Ungültige Bridge '$CT_BRIDGE'."
  fi
  if [[ -n "$CT_IP" ]]; then
    if ! [[ "$CT_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; then
      die "Ungültige statische IP '$CT_IP' (CIDR erwartet, z. B. 192.168.1.50/24)."
    fi
    if [[ -n "$CT_GATEWAY" ]] && ! [[ "$CT_GATEWAY" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
      die "Ungültiges Gateway '$CT_GATEWAY' (IPv4 erwartet)."
    fi
  elif [[ -n "$CT_GATEWAY" ]]; then
    die "--gateway erfordert eine statische IP (--ip CIDR)."
  fi
  if [[ -n "$CT_ID" ]] && ! [[ "$CT_ID" =~ ^[0-9]+$ ]]; then
    die "CT-ID muss numerisch sein (ist: '$CT_ID')."
  fi
  if [[ -n "$TZ_NAME" ]] && ! [[ "$TZ_NAME" =~ ^[A-Za-z0-9_+./-]+$ ]]; then
    die "Ungültige Zeitzone '${TZ_NAME}'."
  fi
  if [[ -n "$WEB_USER" ]] && ! [[ "$WEB_USER" =~ ^[A-Za-z0-9._-]{1,32}$ ]]; then
    die "Ungültiger Web-Benutzer '${WEB_USER}' (a–z, A–Z, 0–9, . _ -; max. 32 Zeichen)."
  fi
  if [[ -n "$WEB_PASSWORD" ]] && ! [[ "$WEB_PASSWORD" =~ ^[A-Za-z0-9._@+-]{6,128}$ ]]; then
    die "Ungültiges Web-Passwort (6–128 Zeichen aus a–z, A–Z, 0–9, . _ @ + -)."
  fi
  if [[ -n "$UPSTREAM_VERSION" ]] && ! [[ "$UPSTREAM_VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    die "Ungültiger Upstream-Version-Tag '${UPSTREAM_VERSION}'."
  fi
}

require_root() {
  if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
    die "Bitte als root ausführen (Proxmox-Shell oder sudo -i)."
  fi
}

require_pct() {
  if ! command -v pct >/dev/null 2>&1; then
    die "pct nicht gefunden – das Script muss auf einem Proxmox-VE-Host laufen."
  fi
}

# ── Proxmox-Helfer ──────────────────────────────────────────────────────────
id_in_use() {
  local id="$1"
  if pct status "$id" &>/dev/null; then return 0; fi
  if qm status "$id" &>/dev/null; then return 0; fi
  if pct list 2>/dev/null | awk -v id="$id" 'NR>1 && $1==id {found=1} END {exit !found}'; then return 0; fi
  if qm list 2>/dev/null | awk -v id="$id" '$1==id {found=1} END {exit !found}'; then return 0; fi
  return 1
}

find_ct_id_by_hostname() {
  local id="" cid=""
  id=$(pct list 2>/dev/null | awk -v h="$CT_HOSTNAME" 'NR>1 && $1 ~ /^[0-9]+$/ && $NF == h {print $1; exit}' || true)
  if [[ -z "$id" ]]; then
    while read -r cid; do
      [[ "$cid" =~ ^[0-9]+$ ]] || continue
      if pct config "$cid" 2>/dev/null | grep -qx "hostname: $CT_HOSTNAME"; then
        id="$cid"
        break
      fi
    done < <(pct list 2>/dev/null | awk 'NR>1 && $1 ~ /^[0-9]+$/ {print $1}' || true)
  fi
  printf '%s\n' "$id"
}

find_free_id() {
  local id=""
  id=$(pvesh get /cluster/nextid --output-format json 2>/dev/null | tr -d '"[:space:]' || true)
  if ! [[ "$id" =~ ^[0-9]+$ ]] || (( id < 200 )); then id=200; fi
  while id_in_use "$id"; do id=$((id + 1)); done
  printf '%s\n' "$id"
}

ctid_problem() {
  local id="$1"
  if ! [[ "$id" =~ ^[0-9]+$ ]]; then echo "muss numerisch sein"; return 0; fi
  if (( id < 100 || id > 999999999 )); then echo "muss zwischen 100 und 999999999 liegen"; return 0; fi
  if [[ -n "${EXISTING_CT_ID:-}" && "$id" == "$EXISTING_CT_ID" && "$FORCE_RECREATE" == "true" ]]; then
    return 0
  fi
  if id_in_use "$id"; then echo "ist bereits belegt (CT oder VM)"; return 0; fi
  return 0
}

validate_ctid_for_install() {
  local id="$1" problem=""
  problem=$(ctid_problem "$id")
  if [[ -n "$problem" ]]; then
    die "Ungültige CT-ID '${id}': ${problem}."
  fi
}

get_ct_ip() {
  local id="$1"
  if [[ -n "${CT_IP_ADDR:-}" ]]; then echo "$CT_IP_ADDR"; return 0; fi
  if [[ -n "$CT_IP" ]]; then echo "${CT_IP%%/*}"; return 0; fi
  pct exec "$id" -- hostname -I 2>/dev/null | awk '{print $1}' || true
}

get_ct_port() {
  local id="$1" out="" p=""
  out=$(pct exec "$id" -- sh -c 'cat /etc/steuererklaerung/install.env 2>/dev/null' 2>/dev/null || true)
  p=$(printf '%s\n' "$out" | sed -n 's/^PORT=//p')
  p=$(printf '%s' "$p" | tr -d '[:space:]')
  if [[ "$p" =~ ^[0-9]+$ ]]; then echo "$p"; fi
}

get_ct_version() {
  local id="$1" v=""
  v=$(pct exec "$id" -- sh -c 'cat /opt/steuererklaerung/.version 2>/dev/null' 2>/dev/null | tr -d '[:space:]' || true)
  if [[ -n "$v" ]]; then echo "$v"; fi
}

read_ct_web_creds() {
  local id="$1" out="" u="" p=""
  out=$(pct exec "$id" -- sh -c 'cat /etc/steuererklaerung/web-auth.env 2>/dev/null' 2>/dev/null || true)
  u=$(printf '%s\n' "$out" | sed -n 's/^WEB_USER=//p')
  p=$(printf '%s\n' "$out" | sed -n 's/^WEB_PASSWORD=//p')
  u=$(printf '%s' "$u" | tr -d '[:space:]')
  p=$(printf '%s' "$p" | tr -d '[:space:]')
  if [[ -n "$u" ]]; then WEB_USER="$u"; fi
  if [[ -n "$p" ]]; then WEB_PASSWORD="$p"; fi
}

wait_for_ct_ip() {
  CURRENT_STAGE="Container-Start"
  local id="$1" i ip=""
  for ((i = 1; i <= 60; i++)); do
    if pct status "$id" 2>/dev/null | grep -q running; then
      if [[ -n "$CT_IP" ]]; then
        ip="${CT_IP%%/*}"
        break
      fi
      ip=$(pct exec "$id" -- hostname -I 2>/dev/null | awk '{print $1}' || true)
      if [[ -n "$ip" ]]; then break; fi
    fi
    sleep 1
  done
  if [[ -z "$ip" ]]; then
    pct status "$id" 2>&1 || true
    pct exec "$id" -- ip addr 2>&1 || true
    die "Container ${id} läuft nicht oder hat keine IPv4-Adresse erhalten."
  fi
  CT_IP_ADDR="$ip"
  ok "Container-IP: ${ip}"
}

verify_ct_started() {
  CURRENT_STAGE="Container-Start"
  local id="$1" i state=""
  for ((i = 1; i <= 20; i++)); do
    state=$(pct status "$id" 2>/dev/null || true)
    if [[ "$state" == *running* ]]; then
      ok "Container ${id} läuft"
      return 0
    fi
    sleep 1
  done
  die "Container ${id} läuft nach pct create nicht (Status: ${state:-unbekannt}).
  Häufigste Ursache: falsche Architektur des Templates (Host: $(uname -m), Template: ${TEMPLATE_VOLID:-unbekannt}).
  Prüfe: pct config ${id} | grep -E 'rootfs|arch' && pveam list local"
}

verify_ct_dns() {
  CURRENT_STAGE="DNS-Prüfung"
  local id="$1" ok_count=0 tries=0 host_ns="" ns_list=""
  info "Prüfe DNS im Container (3x hintereinander) ..."
  while true; do
    if pct exec "$id" -- getent hosts github.com >/dev/null 2>&1; then
      ok_count=$((ok_count + 1))
      if (( ok_count >= 3 )); then
        ok "DNS im Container funktioniert (3x bestätigt)"
        return 0
      fi
    else
      ok_count=0
    fi
    tries=$((tries + 1))
    if (( tries >= 10 )); then break; fi
    sleep 2
  done

  host_ns=$(grep -h '^nameserver' /etc/resolv.conf 2>/dev/null | awk '{print $2}' | grep -v '^127\.' | head -n1 || true)
  ns_list="1.1.1.1 8.8.8.8 9.9.9.9"
  if [[ -n "$host_ns" ]]; then ns_list="${host_ns} ${ns_list}"; fi
  warn "DNS im Container gestört – schreibe Fallback-Nameserver (${ns_list}) nach /etc/resolv.conf"
  # shellcheck disable=SC2086  # ns_list ist eine bewusst leerzeichengetrennte Liste
  pct exec "$id" -- sh -c "printf 'nameserver %s\n' ${ns_list} > /etc/resolv.conf"
  pct exec "$id" -- bash -c 'mkdir -p /etc/dhcp/dhclient-enter-hooks.d && printf "make_resolv_conf() { :; }\n" > /etc/dhcp/dhclient-enter-hooks.d/no-dns' || true
  if pct exec "$id" -- getent hosts github.com >/dev/null 2>&1; then
    ok "DNS-Fallback aktiv und gegen DHCP-Überschreiben geschützt – Auflösung funktioniert"
    return 0
  fi
  die "DNS im Container weiterhin ohne Funktion (auch mit Fallback).
  Prüfe: pct exec ${id} -- cat /etc/resolv.conf && pct exec ${id} -- ping -c2 1.1.1.1
  Firewall/Router: ausgehende DNS-Anfragen (Port 53) am Bridge-Netz erlauben."
}

ensure_ct_running() {
  local id="$1" state=""
  state=$(pct status "$id" 2>/dev/null || echo "unknown")
  if [[ "$state" == *running* ]]; then return 0; fi
  warn "Container ${id} läuft nicht (Status: ${state}) – starte ihn ..."
  if ! pct start "$id"; then
    die "Container ${id} konnte nicht gestartet werden. Manuell prüfen: pct start ${id}"
  fi
  CT_IP_ADDR=""
  wait_for_ct_ip "$id"
}

resolve_ct_id_or_die() {
  if [[ -n "$CT_ID" ]]; then
    if ! [[ "$CT_ID" =~ ^[0-9]+$ ]]; then
      die "CT-ID '${CT_ID}' ist nicht numerisch."
    fi
    if ! id_in_use "$CT_ID"; then
      die "Container ${CT_ID} existiert nicht."
    fi
  else
    CT_ID=$(find_ct_id_by_hostname || true)
    if [[ -z "$CT_ID" ]]; then
      die "Kein Container mit Hostname '${CT_HOSTNAME}' gefunden.
  Installieren: ${ONE_LINER}"
    fi
  fi
}

resolve_sshkey() {
  if [[ -z "$CT_SSHKEY" ]]; then return 0; fi
  local src="$CT_SSHKEY"
  if [[ "$src" == http://* || "$src" == https://* ]]; then
    info "Lade SSH-Public-Key herunter ..."
    if ! curl -fsSL --retry 3 "$src" -o "$TMP_DIR/sshkey.pub"; then
      die "SSH-Key-URL nicht ladbar: ${src}"
    fi
  elif [[ -f "$src" ]]; then
    if ! cp "$src" "$TMP_DIR/sshkey.pub"; then
      die "SSH-Key-Datei nicht lesbar: ${src}"
    fi
  else
    die "SSH-Key-Datei nicht gefunden: ${src}"
  fi
  if [[ ! -s "$TMP_DIR/sshkey.pub" ]]; then
    die "SSH-Key-Datei ist leer: ${src}"
  fi
  SSH_KEY_FILE="$TMP_DIR/sshkey.pub"
  ok "SSH-Public-Key wird in den Container installiert (ssh-key-Login als root)"
}

resolve_upstream_version() {
  CURRENT_STAGE="Upstream-Version"
  if [[ -n "$UPSTREAM_VERSION" ]]; then
    ok "Upstream-Version (vorgegeben): ${UPSTREAM_VERSION}"
    return 0
  fi
  local tag=""
  tag=$(curl -fsSL --max-time 20 -H 'Accept: application/vnd.github+json' \
        -H 'User-Agent: steuererklaerung-proxmox-installer' \
        "https://api.github.com/repos/${UPSTREAM_OWNER}/${UPSTREAM_REPO}/releases/latest" 2>/dev/null \
        | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' || true)
  tag=$(printf '%s' "$tag" | tr -d '[:space:]')
  if [[ -z "$tag" ]] || ! [[ "$tag" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    tag="$UPSTREAM_FALLBACK"
    warn "GitHub-Release-API nicht erreichbar – nutze Fallback ${tag}"
  fi
  UPSTREAM_VERSION="$tag"
  ok "Upstream-Version: ${UPSTREAM_VERSION}"
}

# ── Storage: Thin-Pools zuerst, aber nur mit Reserve ────────────────────────
select_storage() {
  CURRENT_STAGE="Storage-Auswahl"
  local listing="" names="" name="" type=""
  listing=$(pvesm status --content rootdir 2>/dev/null || true)
  if [[ -z "$listing" ]]; then
    die "pvesm status --content rootdir lieferte keine Storage-Liste. Läuft das Script auf einem Proxmox-Host?"
  fi
  names=$(awk 'NR>1 {print $1}' <<< "$listing")

  if [[ -n "$CT_STORAGE" ]]; then
    if [[ $'\n'"$names"$'\n' != *$'\n'"$CT_STORAGE"$'\n'* ]]; then
      die "Storage '${CT_STORAGE}' existiert nicht oder unterstützt kein rootdir (pvesm status --content rootdir).
  Verfügbar: $(tr '\n' ' ' <<< "$names")"
    fi
    warn "Storage '${CT_STORAGE}' explizit vorgegeben – Platz/Reserve selbst geprüft?"
    return 0
  fi

  # pvesm status: Name Type Status Total Used Available %. PVE 9 druckt KiB
  # (Header enthält "KiB"), ältere Versionen Bytes – der Header verrät die Einheit.
  local -a rows=()
  mapfile -t rows < <(LC_ALL=C awk '
    NR==1 { kib = ($0 ~ /KiB/) ? 1 : 0; next }
    $3 != "active" { next }
    {
      total = $4 + 0
      avail = $(NF-1) + 0
      div = kib ? 1048576 : 1073741824
      printf "%s %s %.1f %.1f\n", $1, $2, total / div, avail / div
    }' <<< "$listing")

  local thin_pick="" thin_avail="" other_pick="" other_avail=""
  local row total_gb avail_gb reserve_gb fits
  for row in ${rows[@]+"${rows[@]}"}; do
    read -r name type total_gb avail_gb <<< "$row"
    case "$type" in
      lvmthin|zfspool|btrfs)
        # Thin-Pool nur wählen, wenn nach der Disk mind. 25 % (min. 5 GB) frei bleiben.
        reserve_gb=$(LC_ALL=C awk -v t="$total_gb" 'BEGIN { r = (t + 0) * 0.25; if (r < 5) r = 5; printf "%.1f", r }')
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$CT_ROOTFS" -v r="$reserve_gb" \
          'BEGIN { a += 0; d += 0; r += 0; print (a - d >= r) ? "1" : "0" }')
        if [[ "$fits" == "1" && -z "$thin_pick" ]]; then thin_pick="$name"; thin_avail="$avail_gb"; fi
        ;;
      dir|lvm)
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$CT_ROOTFS" 'BEGIN { a += 0; d += 0; print (a >= d) ? "1" : "0" }')
        if [[ "$fits" == "1" && -z "$other_pick" ]]; then other_pick="$name"; other_avail="$avail_gb"; fi
        ;;
    esac
  done

  if [[ -n "$thin_pick" ]]; then
    CT_STORAGE="$thin_pick"
    ok "Storage automatisch gewählt: ${CT_STORAGE} (Thin-Pool, ${thin_avail} GB frei)"
  elif [[ -n "$other_pick" ]]; then
    CT_STORAGE="$other_pick"
    ok "Storage automatisch gewählt: ${CT_STORAGE} (${other_avail} GB frei)"
    info "Hinweis: Thin-Pool hatte nicht genug Platz/Reserve – daher ${CT_STORAGE}."
  else
    die "Kein Storage hat genug freien Platz für ${CT_ROOTFS} GB (Thin-Pool zusätzlich mit 25 %/min. 5 GB Reserve).
  pvesm status prüfen, aufräumen, kleineres Disk wählen oder STORAGE/--storage explizit setzen."
  fi
}

choose_template_storage() {
  local listing="" names="" name=""
  listing=$(pvesm status --content vztmpl 2>/dev/null || true)
  if [[ -z "$listing" ]]; then
    die "Kein Storage mit vztmpl-Unterstützung gefunden (pvesm status --content vztmpl).
  Lege Templates auf 'local' ab oder ergänze einen passenden Storage."
  fi
  names=$(awk 'NR>1 {print $1}' <<< "$listing")
  if [[ $'\n'"$names"$'\n' == *$'\n'"local"$'\n'* ]]; then
    printf 'local\n'
    return 0
  fi
  name=$(awk 'NR>1 {print $1; exit}' <<< "$listing")
  printf '%s\n' "$name"
}

# ── Template (arch-bewusst, Ubuntu 26.04 LTS wegen gjs >= 1.86) ─────────────
host_arch() {
  local m=""
  m=$(uname -m 2>/dev/null || echo x86_64)
  case "$m" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    *) echo "$m" ;;
  esac
}

select_template() {
  CURRENT_STAGE="Template"
  local arch="" existing="" avail="" tpl="" list=""
  arch=$(host_arch)
  info "Host-Architektur: ${arch}"
  TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-$(choose_template_storage)}"
  info "Template-Storage: ${TEMPLATE_STORAGE}"

  if [[ "$arch" != "amd64" ]]; then
    die "Dieser Installer braucht die Ubuntu-26.04-LTS-Vorlage (gjs >= 1.86) und die gibt es im Proxmox-Index nur für amd64 (Host: ${arch}).
  Alternative: Debian-13-Template + gjs selbst bauen (nicht Teil dieses Installers)."
  fi

  # Vorhandenes Ubuntu-26.04-Template bevorzugen (kein Download).
  list=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null || true)
  existing=$(awk '{print $1}' <<< "$list" \
    | grep -E "ubuntu-26\.04[^ ]*standard[^ ]*_${arch}\.tar" | sort -V | tail -n1 || true)
  if [[ -n "$existing" ]]; then
    TEMPLATE_VOLID="$existing"
    ok "Template (vorhanden): ${TEMPLATE_VOLID}"
    return 0
  fi

  info "Aktualisiere Template-Liste (pveam update)"
  pveam update >/dev/null 2>&1 || true
  avail=$(pveam available --section system 2>/dev/null || true)
  if [[ -z "$avail" ]]; then
    avail=$(pveam available 2>/dev/null || true)
  fi

  tpl=$(awk '{print $2}' <<< "$avail" \
    | grep -E "ubuntu-26\.04[^ ]*standard[^ ]*_${arch}\.tar\.zst" | sort -V | tail -n1 || true)
  if [[ -z "$tpl" ]]; then
    die "Kein Ubuntu-26.04-Template für Architektur '${arch}' in pveam available gefunden.
  Prüfe: pveam available --section system | grep ubuntu-26.04
  (Kein Fallback auf fremde Architektur – ein arm64-Template startet auf x86_64 nicht.)"
  fi

  info "Lade Template ${tpl} nach ${TEMPLATE_STORAGE} ..."
  pveam download "$TEMPLATE_STORAGE" "$tpl" >/dev/null 2>&1 || true
  list=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null || true)
  TEMPLATE_VOLID=$(awk -v t="$tpl" 'index($0, t) {print $1; exit}' <<< "$list" || true)
  if [[ -z "$TEMPLATE_VOLID" ]]; then
    die "Template ${tpl} wurde nach dem Download nicht in '${TEMPLATE_STORAGE}' gefunden (pveam list)."
  fi
  ok "Template geladen: ${TEMPLATE_VOLID}"
}

# ── Interaktive Abfragen ────────────────────────────────────────────────────
ask_text() {
  local prompt="$1" default="$2" __var="$3" answer=""
  if [[ -n "$default" ]]; then
    read -r -p "${prompt} [${default}]: " answer || answer=""
  else
    read -r -p "${prompt}: " answer || answer=""
  fi
  printf -v "$__var" '%s' "${answer:-$default}"
}

ask_positive_int() {
  local prompt="$1" default="$2" __var="$3" min="$4" max="$5" answer=""
  while true; do
    read -r -p "${prompt} [${default}]: " answer || answer=""
    answer="${answer:-$default}"
    if [[ "$answer" =~ ^[0-9]+$ ]] && (( answer >= min && answer <= max )); then
      printf -v "$__var" '%s' "$answer"
      return 0
    fi
    warn "Bitte eine Zahl zwischen ${min} und ${max} eingeben."
  done
}

ask_yes_no() {
  local prompt="$1" default="${2:-y}" answer=""
  while true; do
    read -r -p "${prompt} [j/N, Standard: ${default}]: " answer || answer=""
    answer="${answer:-$default}"
    case "${answer,,}" in
      j|ja|y|yes) return 0 ;;
      n|nein|no) return 1 ;;
      *) warn "Bitte j oder n eingeben." ;;
    esac
  done
}

prompt_install_options() {
  if (( NON_INTERACTIVE > 0 )) || [[ "$ASSUME_YES" == "true" ]] || [[ ! -t 0 ]]; then
    return 0
  fi
  header "Einstellungen (Enter = Standardwert)"
  local input="" problem=""

  ask_text "Container-ID" "$CT_ID" input
  while true; do
    problem=$(ctid_problem "$input")
    if [[ -z "$problem" ]]; then CT_ID="$input"; break; fi
    warn "CT-ID '${input}': ${problem}"
    ask_text "Container-ID" "$CT_ID" input
  done

  ask_positive_int "CPU-Kerne" "$CT_CORES" CT_CORES 1 64
  ask_positive_int "RAM in MB" "$CT_MEMORY" CT_MEMORY 1024 65536
  ask_positive_int "Disk in GB" "$CT_ROOTFS" CT_ROOTFS 8 512

  if ask_yes_no "Unprivileged Container (empfohlen)?" "j"; then
    CT_UNPRIV="1"
  else
    CT_UNPRIV="0"
    warn "Privileged Container: mehr Rechte im Host-Kernel. Nur wenn die App es zwingend braucht."
  fi

  ask_text "Statische IP in CIDR (leer = DHCP)" "${CT_IP:-}" CT_IP
  if [[ -n "$CT_IP" ]]; then
    ask_text "Gateway" "${CT_GATEWAY:-}" CT_GATEWAY
  fi

  ask_text "Root-Passwort für den Container (leer = generieren)" "" input
  if [[ -n "$input" ]]; then CT_PASSWORD="$input"; fi

  ask_positive_int "LAN-Port der Web-UI (nginx)" "$APP_PORT" APP_PORT 1024 65535
  ask_text "Web-Login Benutzer" "$WEB_USER" WEB_USER
  ask_text "Web-Passwort (leer = generieren)" "" input
  if [[ -n "$input" ]]; then WEB_PASSWORD="$input"; fi
  validate_args
}

# ── Container ───────────────────────────────────────────────────────────────
create_container() {
  CURRENT_STAGE="Container-Erstellung"
  local ip_opt="dhcp" net="" desc=""
  if [[ -n "$CT_IP" ]]; then
    ip_opt="$CT_IP"
    if [[ -n "$CT_GATEWAY" ]]; then ip_opt+=",gw=${CT_GATEWAY}"; fi
  fi
  net="name=eth0,bridge=${CT_BRIDGE},ip=${ip_opt}"
  desc="Steuererklaerung (${APP_SLUG}) - CLI + Web-Review-UI (JumpLink/steuererklaerung)"

  local -a args=(
    "$CT_ID" "$TEMPLATE_VOLID"
    --hostname "$CT_HOSTNAME"
    --cores "$CT_CORES"
    --memory "$CT_MEMORY"
    --swap "$CT_SWAP"
    --rootfs "${CT_STORAGE}:${CT_ROOTFS}"
    --net0 "$net"
    --unprivileged "$CT_UNPRIV"
    --features "nesting=1,keyctl=1"
    --onboot 1
    --start 1
    --password "$CT_PASSWORD"
    --description "$desc"
  )
  if [[ -n "${SSH_KEY_FILE:-}" ]]; then
    args+=(--ssh-public-keys "$SSH_KEY_FILE")
  fi

  info "Erstelle Container ${CT_ID}: ${CT_CORES} vCPU, ${CT_MEMORY} MB RAM, ${CT_ROOTFS} GB Disk auf ${CT_STORAGE}, unprivileged=${CT_UNPRIV}"
  if ! pct create "${args[@]}"; then
    if pct status "$CT_ID" &>/dev/null; then
      pct destroy "$CT_ID" --purge >/dev/null 2>&1 || true
    fi
    die "pct create ${CT_ID} fehlgeschlagen."
  fi
  # PVE 9 setzt onboot nicht zuverlässig aus --onboot → explizit setzen und prüfen.
  pct set "$CT_ID" --onboot 1 >/dev/null 2>&1 || true
  ok "Container ${CT_ID} erstellt und gestartet"
}

# ── In-Container-Setup-Script (idempotent) ─────────────────────────────────
# QUOTETER Heredoc ('INNEREOF') – nichts wird vom HOST-Script expandiert.
# Alle dynamischen Werte kommen als Umgebungsvariablen via `pct exec -- env …`.
write_inner_script() {
  cat > "$TMP_DIR/setup-inner.sh" <<'INNEREOF'
#!/usr/bin/env bash
# =============================================================================
# Steuererklaerung – In-Container-Setup (idempotent, safe für Update & Re-Run)
# Variablen via env: PORT, OLD_PORT, INTERNAL_PORT, TZ_NAME, UPSTREAM_VERSION,
#                    UI_ARCHIVE_URL, WEB_USER, WEB_PASSWORD (leer = bestehende behalten)
# Daten in /var/lib/steuererklaerung bleiben bei einem Update unberührt.
# =============================================================================
set -Eeuo pipefail
trap 'echo "✘ Setup-Fehler: exit $? in Zeile $LINENO: $BASH_COMMAND" >&2' ERR
export DEBIAN_FRONTEND=noninteractive
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export LANG=C.UTF-8

err()  { echo "✘ $1" >&2; }
die()  { err "$1"; exit 1; }

: "${PORT:?PORT fehlt (env)}"
: "${OLD_PORT:?OLD_PORT fehlt (env)}"
: "${INTERNAL_PORT:=3000}"
: "${TZ_NAME:=Europe/Berlin}"
: "${UPSTREAM_VERSION:?UPSTREAM_VERSION fehlt (env)}"
: "${UI_ARCHIVE_URL:?UI_ARCHIVE_URL fehlt (env)}"
: "${WEB_USER:=steuer}"
WEB_PASSWORD="${WEB_PASSWORD:-}"

INSTALL_DIR=/opt/steuererklaerung
UI_DIR=/opt/steuererklaerung-ui
DATA_DIR=/var/lib/steuererklaerung
APP_USER=steuer
UPSTREAM_GIT="https://github.com/JumpLink/steuererklaerung.git"
SERVICE_NAME=steuererklaerung

apt_get() {
  apt-get "$@" || apt-get -o APT::Sandbox::User=root "$@"
}

echo ">>> Pakete installieren (gjs >= 1.86, nginx, Basis-Tools, Runtime-Libs) ..."
export DEBIAN_FRONTEND=noninteractive
apt_get update -qq
apt_get install -y -qq --no-install-recommends \
  ca-certificates curl git xz-utils tar findutils tzdata openssl \
  nginx apache2-utils gettext \
  gjs libsoup-3.0-0 gir1.2-soup-3.0 libjson-glib-1.0-0 gir1.2-json-1.0 \
  libgnutls30t64 libnghttp2-14 libsqlite3-0 \
  libpango-1.0-0 gir1.2-pango-1.0 libcairo2 >/dev/null
for pkg in gjs nginx git curl openssl; do
  dpkg -s "$pkg" >/dev/null 2>&1 || die "Paket ${pkg} fehlt nach apt-Installation"
done

echo ">>> Zeitzone setzen (${TZ_NAME}) ..."
if command -v timedatectl >/dev/null 2>&1; then
  timedatectl set-timezone "${TZ_NAME}" >/dev/null 2>&1 || true
else
  ln -sf "/usr/share/zoneinfo/${TZ_NAME}" /etc/localtime 2>/dev/null || true
fi

echo ">>> gjs-Version prüfen (>= 1.86 erforderlich) ..."
gjs_ver=$(gjs --version 2>/dev/null | awk '{print $2}')
[[ -n "$gjs_ver" ]] || die "gjs nicht ausführbar"
major=${gjs_ver%%.*}
rest=${gjs_ver#*.}
minor=${rest%%.*}
if (( major < 1 || (major == 1 && minor < 86) )); then
  die "gjs ${gjs_ver} ist zu alt (>= 1.86 erforderlich). Falsches Template (Ubuntu 26.04 erwartet)?"
fi
echo "    gjs ${gjs_ver}"

echo ">>> Node.js 24 installieren (für die gjsify-Toolchain) ..."
install_node24() {
  local nver="" arch="" base="" sums="" tarball=""
  nver=$(node -v 2>/dev/null || true)
  if [[ "$nver" == v24.* ]]; then
    echo "    Node ${nver} bereits vorhanden"
    return 0
  fi
  arch=$(dpkg --print-architecture)
  case "$arch" in
    amd64) arch=x64 ;;
    arm64) arch=arm64 ;;
    *) die "Node-24-Installation: unbekannte Architektur '${arch}'" ;;
  esac
  base="https://nodejs.org/dist/latest-v24.x"
  sums=/tmp/node-SHASUMS256.txt
  curl -fsSL --retry 3 --retry-delay 2 "$base/SHASUMS256.txt" -o "$sums" || die "Node-SHASUMS256.txt nicht ladbar"
  tarball=$(awk -v a="linux-${arch}.tar.xz" '{ n=length(a); if (substr($2, length($2)-n+1) == a) { print $2; exit } }' "$sums")
  [[ -n "$tarball" ]] || die "Kein Node-24-Tarball für linux-${arch} in SHASUMS256.txt"
  echo "    lade ${tarball} ..."
  curl -fsSL --retry 3 --retry-delay 2 "$base/$tarball" -o "/tmp/$tarball" || die "Node-24-Download fehlgeschlagen"
  ( cd /tmp && awk -v t="$tarball" '$2 == t { print }' "$sums" | sha256sum -c - >/dev/null ) \
    || die "Node-Tarball-Prüfsumme stimmt nicht (${tarball})"
  tar -xJf "/tmp/$tarball" -C /usr/local --strip-components=1 || die "Node-Tarball konnte nicht entpackt werden"
  rm -f "/tmp/$tarball" "$sums"
  hash -r
  nver=$(node -v 2>/dev/null || true)
  [[ "$nver" == v24.* ]] || die "Node 24 nach Installation nicht aktiv (node -v: ${nver:-fehlt})"
  echo "    Node ${nver} installiert"
}
install_node24
npm -v >/dev/null 2>&1 || die "npm nicht verfügbar"

echo ">>> Quellcode Steuererklärung ${UPSTREAM_VERSION} holen ..."
if [[ -d "$INSTALL_DIR/.git" ]]; then
  git config --global --add safe.directory "$INSTALL_DIR" >/dev/null 2>&1 || true
  git -C "$INSTALL_DIR" remote set-url origin "$UPSTREAM_GIT" || true
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$UPSTREAM_VERSION" \
    || die "Upstream-Version ${UPSTREAM_VERSION} konnte nicht geladen werden (Git-Tag prüfen)"
  git -C "$INSTALL_DIR" checkout -f --detach FETCH_HEAD \
    || die "Checkout ${UPSTREAM_VERSION} fehlgeschlagen"
else
  rm -rf "$INSTALL_DIR"
  git clone --depth 1 --branch "$UPSTREAM_VERSION" "$UPSTREAM_GIT" "$INSTALL_DIR" \
    || die "git clone ${UPSTREAM_VERSION} fehlgeschlagen"
fi
[[ -f "$INSTALL_DIR/app/package.json" && -f "$INSTALL_DIR/app/vite.config.ts" && -f "$INSTALL_DIR/gjsify-lock.json" ]] \
  || die "Unerwartete Repo-Struktur in ${INSTALL_DIR} (app/package.json, app/vite.config.ts oder gjsify-lock.json fehlt)"
printf '%s\n' "$UPSTREAM_VERSION" > "$INSTALL_DIR/.version"

echo ">>> gjsify-CLI passend zum Repo installieren ..."
GJSIFY_VERSION=$(node -p "require('${INSTALL_DIR}/app/package.json').devDependencies['@gjsify/cli']" 2>/dev/null || true)
[[ -n "$GJSIFY_VERSION" && "$GJSIFY_VERSION" != "undefined" ]] || die "gjsify-Version in app/package.json nicht gefunden"
installed_ver=""
if [[ -f /usr/local/lib/node_modules/@gjsify/cli/package.json ]]; then
  installed_ver=$(node -p "require('/usr/local/lib/node_modules/@gjsify/cli/package.json').version" 2>/dev/null || true)
fi
if [[ "$installed_ver" != "$GJSIFY_VERSION" || ! -x /usr/local/bin/gjsify ]]; then
  echo "    npm install -g @gjsify/cli@${GJSIFY_VERSION} ..."
  if ! npm install -g --prefix /usr/local --no-audit --no-fund "@gjsify/cli@${GJSIFY_VERSION}" > /tmp/npm-gjsify.log 2>&1; then
    tail -n 40 /tmp/npm-gjsify.log >&2 || true
    die "gjsify-CLI konnte nicht installiert werden"
  fi
fi
hash -r
[[ -x /usr/local/bin/gjsify ]] || die "gjsify nicht unter /usr/local/bin/gjsify gefunden"
installed_ver=$(node -p "require('/usr/local/lib/node_modules/@gjsify/cli/package.json').version" 2>/dev/null || true)
[[ "$installed_ver" == "$GJSIFY_VERSION" ]] || die "gjsify-Version ${installed_ver:-?} passt nicht zu app/package.json (${GJSIFY_VERSION})"

echo ">>> Abhängigkeiten auflösen (gjsify install --immutable) ..."
cd "$INSTALL_DIR"
gjsify install --immutable || die "gjsify install --immutable fehlgeschlagen"

echo ">>> CLI- und Web-Bundle bauen ..."
rm -rf "$INSTALL_DIR/app/dist"
cd "$INSTALL_DIR/app"
gjsify run build:gjs || die "gjsify run build:gjs fehlgeschlagen"
gjsify run build:web || die "gjsify run build:web fehlgeschlagen"
[[ -f "$INSTALL_DIR/app/dist/steuer.gjs.mjs" ]] || die "CLI-Bundle fehlt: app/dist/steuer.gjs.mjs"
[[ -f "$INSTALL_DIR/app/dist/web/index.html" ]] || die "Web-Build fehlt: app/dist/web/index.html"

missing=""
for d in "$INSTALL_DIR/node_modules/@gjsify/http-soup-bridge-linux-x64/prebuilds/linux-x64" \
         "$INSTALL_DIR/node_modules/@gjsify/sqlite-native-linux-x64/prebuilds/linux-x64"; do
  [[ -d "$d" ]] || missing="${missing} $d"
done
[[ -z "$missing" ]] || die "Native gjsify-Prebuilds fehlen:${missing}"

echo ">>> Moderne Oberfläche holen (ui/dist aus ${REPO_NAME:-FairyTaleSteuerServer}) ..."
UI_TMP=$(mktemp -d /tmp/steuer-ui.XXXXXX)
if ! curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 10 --max-time 180 \
      -o "$UI_TMP/ui.tar.gz" "$UI_ARCHIVE_URL"; then
  rm -rf "$UI_TMP"
  die "UI-Archiv konnte nicht geladen werden (${UI_ARCHIVE_URL})"
fi
if ! tar -xzf "$UI_TMP/ui.tar.gz" -C "$UI_TMP"; then
  rm -rf "$UI_TMP"
  die "UI-Archiv konnte nicht entpackt werden"
fi
UI_SRC=$(find "$UI_TMP" -maxdepth 4 -type d -path '*/ui/dist' -print -quit 2>/dev/null || true)
if [[ -z "$UI_SRC" || ! -f "$UI_SRC/index.html" || ! -d "$UI_SRC/assets" ]]; then
  rm -rf "$UI_TMP"
  die "ui/dist (index.html + assets) nicht im UI-Archiv gefunden"
fi
rm -rf "${UI_DIR}.new"
mkdir -p "${UI_DIR}.new"
cp -a "$UI_SRC/." "${UI_DIR}.new/"
rm -rf "$UI_TMP"
rm -rf "$UI_DIR"
mv "${UI_DIR}.new" "$UI_DIR"
chown -R root:root "$UI_DIR"
chmod -R a+rX "$UI_DIR"
echo "    Oberfläche nach ${UI_DIR} entpackt ($(find "$UI_DIR/assets" -type f | wc -l | tr -d ' ') Assets)"

echo ">>> Dienstbenutzer, Datenverzeichnis und Workspace ..."
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
fi
mkdir -p "$DATA_DIR/transactions-data" "$DATA_DIR/fints-data"
ln -sfn "$INSTALL_DIR/app/dist" "$DATA_DIR/dist"

if [[ ! -f "$DATA_DIR/.env" ]]; then
  cp "$INSTALL_DIR/app/.env.example" "$DATA_DIR/.env"
  echo "    .env aus app/.env.example angelegt (Secrets dort eintragen)"
fi

# CLI-Wrapper (setzt Data-Dir, Manifest und die gjsify-Prebuild-Pfade).
cat > /usr/local/bin/steuer <<'WRAP'
#!/bin/sh
set -eu
INSTALL_DIR=/opt/steuererklaerung
DATA_DIR=/var/lib/steuererklaerung
export STEUER_WORKSPACE="${STEUER_WORKSPACE:-$DATA_DIR/steuererklaerung.json}"
export TRANSACTIONS_DATA_DIR="${TRANSACTIONS_DATA_DIR:-$DATA_DIR/transactions-data}"
export FINTS_DATA_DIR="${FINTS_DATA_DIR:-$DATA_DIR/fints-data}"
_gi=""
for _d in \
  "$INSTALL_DIR/node_modules/@gjsify/http-soup-bridge-linux-x64/prebuilds/linux-x64" \
  "$INSTALL_DIR/node_modules/@gjsify/sqlite-native-linux-x64/prebuilds/linux-x64" \
  "$INSTALL_DIR/node_modules/@steuererklaerung/eric/prebuilds/linux-x86_64"; do
  if [ -d "$_d" ]; then
    if [ -n "$_gi" ]; then _gi="$_gi:$_d"; else _gi="$_d"; fi
  fi
done
if [ -n "$_gi" ]; then
  export GI_TYPELIB_PATH="$_gi${GI_TYPELIB_PATH:+:$GI_TYPELIB_PATH}"
  export LD_LIBRARY_PATH="$_gi${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
cd "$DATA_DIR" 2>/dev/null || true
exec /usr/bin/gjs -m "$INSTALL_DIR/app/dist/steuer.gjs.mjs" "$@"
WRAP
chmod 0755 /usr/local/bin/steuer

if [[ ! -f "$DATA_DIR/steuererklaerung.json" && ! -f "$DATA_DIR/buchhaltung.json" ]]; then
  echo ">>> Erstes Manifest anlegen (kann später umbenannt/ergänzt werden) ..."
  STEUER_WORKSPACE="$DATA_DIR/steuererklaerung.json" \
  TRANSACTIONS_DATA_DIR="$DATA_DIR/transactions-data" \
  FINTS_DATA_DIR="$DATA_DIR/fints-data" \
  /usr/local/bin/steuer config init --id meine-steuer --name "Meine Steuer" --kind privat \
    || die "steuer config init fehlgeschlagen"
fi

chown -R root:root "$INSTALL_DIR"
chmod -R a+rX "$INSTALL_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"
chmod 600 "$DATA_DIR/.env" 2>/dev/null || true
chown "$APP_USER:$APP_USER" "$DATA_DIR/steuererklaerung.json" 2>/dev/null || true
chmod 600 "$DATA_DIR/steuererklaerung.json" 2>/dev/null || true

echo ">>> systemd-Unit schreiben ..."
cat > /etc/systemd/system/steuererklaerung.service <<'UNIT'
[Unit]
Description=Steuererklaerung (CLI + Web-Review-UI)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=steuer
Group=steuer
WorkingDirectory=/var/lib/steuererklaerung
Environment=HOME=/var/lib/steuererklaerung
Environment=LANG=C.UTF-8
ExecStart=/usr/local/bin/steuer web --host 127.0.0.1 --port 3000
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/steuererklaerung

[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 /etc/systemd/system/steuererklaerung.service

echo ">>> nginx + Basic-Auth einrichten ..."
mkdir -p /etc/steuererklaerung
CRED_FILE=/etc/steuererklaerung/web-auth.env
if [[ -f "$CRED_FILE" && -z "${WEB_PASSWORD:-}" ]]; then
  # Bestehende Zugangsdaten behalten (Update ohne --web-password).
  file_user=$(sed -n 's/^WEB_USER=//p' "$CRED_FILE" | tr -d '[:space:]' || true)
  file_pass=$(sed -n 's/^WEB_PASSWORD=//p' "$CRED_FILE" | tr -d '[:space:]' || true)
  if [[ -n "$file_user" ]]; then WEB_USER="$file_user"; fi
  if [[ -n "$file_pass" ]]; then WEB_PASSWORD="$file_pass"; fi
fi
if [[ -z "${WEB_PASSWORD:-}" ]]; then
  WEB_PASSWORD=$(openssl rand -hex 10 2>/dev/null || true)
fi
[[ -n "$WEB_PASSWORD" ]] || die "Kein Web-Passwort verfügbar/generierbar"
printf 'WEB_USER=%s\nWEB_PASSWORD=%s\n' "$WEB_USER" "$WEB_PASSWORD" > "$CRED_FILE"
chmod 600 "$CRED_FILE"
htpasswd -bc /etc/nginx/.htpasswd-steuer "$WEB_USER" "$WEB_PASSWORD" >/dev/null 2>&1 \
  || die "htpasswd konnte nicht geschrieben werden"
chown root:www-data /etc/nginx/.htpasswd-steuer
chmod 640 /etc/nginx/.htpasswd-steuer

cat > /etc/steuererklaerung/install.env <<ENV
PORT=${PORT}
OLD_PORT=${OLD_PORT}
INTERNAL_PORT=${INTERNAL_PORT}
UPSTREAM_VERSION=${UPSTREAM_VERSION}
UI_DIR=${UI_DIR}
ENV
chmod 600 /etc/steuererklaerung/install.env

cat > /etc/nginx/sites-available/steuererklaerung.conf <<NGINX
server {
    listen ${PORT} default_server;
    server_name _;

    root ${UI_DIR};
    index index.html;
    client_max_body_size 100m;

    auth_basic "Steuererklaerung";
    auth_basic_user_file /etc/nginx/.htpasswd-steuer;

    location /api/ {
        proxy_pass http://127.0.0.1:${INTERNAL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    location = /manifest.webmanifest {
        default_type application/manifest+json;
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        try_files \$uri =404;
    }

    location = /sw.js {
        add_header Cache-Control "no-cache" always;
        add_header Service-Worker-Allowed "/" always;
        add_header X-Content-Type-Options "nosniff" always;
        try_files \$uri =404;
    }

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Content-Type-Options "nosniff" always;
        try_files \$uri =404;
    }

    location / {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header Referrer-Policy "same-origin" always;
        try_files \$uri \$uri/ /index.html;
    }
}
NGINX
ln -sfn /etc/nginx/sites-available/steuererklaerung.conf /etc/nginx/sites-enabled/steuererklaerung.conf

# Klassische Upstream-Review-UI als Fallback auf PORT+1 (gleiche Basic-Auth).
cat > /etc/nginx/sites-available/steuererklaerung-klassisch.conf <<NGINXOLD
server {
    listen ${OLD_PORT} default_server;
    server_name _;

    client_max_body_size 100m;

    auth_basic "Steuererklaerung";
    auth_basic_user_file /etc/nginx/.htpasswd-steuer;

    location / {
        proxy_pass http://127.0.0.1:${INTERNAL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
NGINXOLD
ln -sfn /etc/nginx/sites-available/steuererklaerung-klassisch.conf /etc/nginx/sites-enabled/steuererklaerung-klassisch.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t >/dev/null 2>&1 || { nginx -t || true; die "nginx-Konfiguration ungültig"; }

echo ">>> Services aktivieren und starten ..."
systemctl daemon-reload
systemctl enable steuererklaerung >/dev/null 2>&1 || true
systemctl restart steuererklaerung
systemctl enable nginx >/dev/null 2>&1 || true
systemctl restart nginx

echo ">>> Auf Web-Backend warten (Port ${INTERNAL_PORT}) ..."
BACKEND_OK=""
for _ in $(seq 1 120); do
  if curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${INTERNAL_PORT}/api/meta"; then
    BACKEND_OK=1
    break
  fi
  sleep 1
done
if [[ -z "$BACKEND_OK" ]]; then
  ss -tlnp 2>/dev/null | grep -E "[:.]${INTERNAL_PORT}" || true
  journalctl -u steuererklaerung -n 40 --no-pager 2>/dev/null || true
  die "steuererklaerung web antwortet nicht auf 127.0.0.1:${INTERNAL_PORT} (journalctl -u steuererklaerung -e)"
fi

echo ">>> Basic-Auth-Schutz prüfen (Port ${PORT}) ..."
code_noauth=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${PORT}/api/meta" || true)
[[ "$code_noauth" == "401" ]] || die "nginx-Auth-Schutz fehlt (HTTP ${code_noauth:-?} ohne Login, erwartet 401)"
code_auth=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://127.0.0.1:${PORT}/api/meta" || true)
[[ "$code_auth" == "200" ]] || die "Web-UI hinter nginx antwortet nicht (HTTP ${code_auth:-?} mit Login)"
body_root=$(curl -fsSL --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://127.0.0.1:${PORT}/" || true)
[[ "$body_root" == *'data-app="steuer"'* ]] || die "Moderne Oberfläche liefert nicht die erwartete App-Shell (data-app=\"steuer\")"
code_manifest=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://127.0.0.1:${PORT}/manifest.webmanifest" || true)
[[ "$code_manifest" == "200" ]] || die "PWA-Manifest nicht erreichbar (HTTP ${code_manifest:-?})"
code_sw=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://127.0.0.1:${PORT}/sw.js" || true)
[[ "$code_sw" == "200" ]] || die "Service Worker nicht erreichbar (HTTP ${code_sw:-?})"
body_old=$(curl -fsSL --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://127.0.0.1:${OLD_PORT}/" || true)
[[ "$body_old" == *"<bh-app"* ]] || die "Klassische Oberfläche auf Port ${OLD_PORT} liefert nicht die erwartete App-Shell (<bh-app>)"

rm -f /tmp/npm-gjsify.log
echo ">>> Setup abgeschlossen: Steuererklärung ${UPSTREAM_VERSION} (moderne UI http://127.0.0.1:${PORT}, klassisch :${OLD_PORT}, Login ${WEB_USER})."
INNEREOF
}

run_inner_setup() {
  CURRENT_STAGE="App-Installation"
  local ct_id="$1"
  header "Installiere Steuererklärung im Container ${ct_id} (${UPSTREAM_VERSION})"
  write_inner_script
  pct push "$ct_id" "$TMP_DIR/setup-inner.sh" /root/setup-inner.sh
  # set -o pipefail: ein Crash im Inner-Script darf nicht durch `tee` maskiert werden.
  pct exec "$ct_id" -- env PORT="$APP_PORT" OLD_PORT="$OLD_PORT" INTERNAL_PORT="$INTERNAL_PORT" \
      TZ_NAME="$TZ_NAME" UPSTREAM_VERSION="$UPSTREAM_VERSION" \
      UI_ARCHIVE_URL="$UI_ARCHIVE_URL" \
      WEB_USER="$WEB_USER" WEB_PASSWORD="$WEB_PASSWORD" \
      bash -c 'set -o pipefail; bash /root/setup-inner.sh 2>&1 | tee /var/log/steuererklaerung-setup.log'
}

# ── Verifikation ───────────────────────────────────────────────────────────
verify_installation() {
  CURRENT_STAGE="Verifikation"
  local ct_id="$1" tries=0 code="" ct_ip="" body="" diag=""

  header "Verifikation"

  while true; do
    if pct exec "$ct_id" -- systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
      ok "Service ${SERVICE_NAME} läuft (Backend 127.0.0.1:${INTERNAL_PORT}, moderne UI :${APP_PORT}, klassisch :${OLD_PORT})"
      break
    fi
    tries=$((tries + 1))
    if (( tries >= 120 )); then
      diag=$(pct exec "$ct_id" -- sh -c "journalctl -u ${SERVICE_NAME} -n 30 --no-pager 2>/dev/null || true" 2>/dev/null || true)
      die "Service ${SERVICE_NAME} läuft nicht.
${diag}
  Debug: pct exec ${ct_id} -- journalctl -u ${SERVICE_NAME} -e"
    fi
    sleep 1
  done

  if pct exec "$ct_id" -- test -f /opt/steuererklaerung/app/dist/steuer.gjs.mjs 2>/dev/null; then
    ok "CLI-Bundle vorhanden (dist/steuer.gjs.mjs)"
  else
    die "CLI-Bundle fehlt im Container.
  Debug: pct exec ${ct_id} -- tail -n 50 /var/log/steuererklaerung-setup.log"
  fi

  if pct exec "$ct_id" -- test -f /opt/steuererklaerung/app/dist/web/index.html 2>/dev/null; then
    ok "Web-Build vorhanden (dist/web/index.html)"
  else
    die "Web-Build fehlt im Container.
  Debug: pct exec ${ct_id} -- tail -n 50 /var/log/steuererklaerung-setup.log"
  fi

  if pct exec "$ct_id" -- test -f "${UI_DIR}/index.html" 2>/dev/null; then
    ok "Moderne Oberfläche vorhanden (${UI_DIR}/index.html)"
  else
    die "Moderne Oberfläche fehlt im Container (${UI_DIR}/index.html).
  Debug: pct exec ${ct_id} -- tail -n 80 /var/log/steuererklaerung-setup.log"
  fi

  local ui_pwa_ok="1" ui_part=""
  for ui_part in manifest.webmanifest sw.js assets; do
    if ! pct exec "$ct_id" -- test -e "${UI_DIR}/${ui_part}" 2>/dev/null; then
      ui_pwa_ok="0"
    fi
  done
  if [[ "$ui_pwa_ok" == "1" ]]; then
    ok "PWA-Dateien vorhanden (manifest.webmanifest, sw.js, assets/)"
  else
    die "PWA-Dateien oder Assets fehlen in ${UI_DIR}.
  Debug: pct exec ${ct_id} -- ls -la ${UI_DIR}"
  fi

  if [[ -z "${WEB_PASSWORD:-}" || -z "${WEB_USER:-}" ]]; then
    read_ct_web_creds "$ct_id"
  fi
  [[ -n "${WEB_PASSWORD:-}" ]] || die "Basic-Auth-Zugangsdaten nicht ermittelbar (pct exec ${ct_id} -- cat /etc/steuererklaerung/web-auth.env)"

  ct_ip=$(get_ct_ip "$ct_id")
  [[ -n "$ct_ip" ]] || die "Container-IP nicht ermittelbar."

  tries=0
  while true; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://${ct_ip}:${APP_PORT}/api/meta" 2>/dev/null || true)
    if [[ "$code" == "401" ]]; then
      ok "nginx-Basic-Auth aktiv (HTTP 401 ohne Login auf http://${ct_ip}:${APP_PORT}/api/meta)"
      break
    fi
    tries=$((tries + 1))
    if (( tries >= 60 )); then
      die "nginx-Basic-Auth-Schutz fehlt oder nginx antwortet nicht (letzter HTTP-Code: ${code:-000}).
  Debug: pct exec ${ct_id} -- nginx -t && pct exec ${ct_id} -- systemctl status nginx --no-pager"
    fi
    sleep 1
  done

  tries=0
  while true; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -u "${WEB_USER}:${WEB_PASSWORD}" \
           "http://${ct_ip}:${APP_PORT}/api/meta" 2>/dev/null || true)
    if [[ "$code" == "200" ]]; then
      ok "Web-API mit Login erreichbar (http://${ct_ip}:${APP_PORT}/api/meta → HTTP 200)"
      break
    fi
    tries=$((tries + 1))
    if (( tries >= 90 )); then
      code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -u "${WEB_USER}:${WEB_PASSWORD}" \
             "http://${ct_ip}:${APP_PORT}/api/meta" 2>/dev/null || true)
      diag=$(pct exec "$ct_id" -- sh -c "
          echo '--- Listener (ss -tlnp) ---'
          ss -tlnp 2>/dev/null | grep -E '[:.](3000|${APP_PORT})' || echo '  (kein Listener)'
          echo '--- journalctl -u ${SERVICE_NAME} ---'
          journalctl -u ${SERVICE_NAME} --no-pager 2>/dev/null | tail -n 15 || true" 2>/dev/null || true)
      die "Web-UI antwortet mit Login nicht (letzter HTTP-Code: ${code:-000}).
${diag}"
    fi
    sleep 1
  done

  body=$(curl -fsSL --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://${ct_ip}:${APP_PORT}/" 2>/dev/null || true)
  if [[ "$body" == *'data-app="steuer"'* && "$body" == *"/assets/"* ]]; then
    ok "Moderne Web-UI liefert die App-Shell (data-app=\"steuer\", /assets/)"
  else
    die "Moderne Web-UI liefert nicht die erwartete App-Shell (index.html mit data-app=\"steuer\" und /assets/).
  Debug: curl -su ${WEB_USER}:… http://${ct_ip}:${APP_PORT}/ | head"
  fi

  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" \
         "http://${ct_ip}:${APP_PORT}/manifest.webmanifest" 2>/dev/null || true)
  [[ "$code" == "200" ]] || die "PWA-Manifest nicht erreichbar (HTTP ${code:-000} auf /manifest.webmanifest)."
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" \
         "http://${ct_ip}:${APP_PORT}/sw.js" 2>/dev/null || true)
  [[ "$code" == "200" ]] || die "Service Worker nicht erreichbar (HTTP ${code:-000} auf /sw.js)."
  body_sw=$(curl -fsSL --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://${ct_ip}:${APP_PORT}/sw.js" 2>/dev/null || true)
  if [[ "$body_sw" == *"steuer-shell-"* ]]; then
    ok "PWA-Manifest und Service Worker erreichbar (HTTP 200, Cache nur App-Hülle)"
  else
    die "Service Worker hat nicht den erwarteten Inhalt (steuer-shell-Cache fehlt)."
  fi

  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://${ct_ip}:${OLD_PORT}/" 2>/dev/null || true)
  [[ "$code" == "401" ]] || die "Klassische Oberfläche auf Port ${OLD_PORT} hat keinen Basic-Auth-Schutz (HTTP ${code:-000} ohne Login, erwartet 401)."
  body_old=$(curl -fsSL --max-time 10 -u "${WEB_USER}:${WEB_PASSWORD}" "http://${ct_ip}:${OLD_PORT}/" 2>/dev/null || true)
  if [[ "$body_old" == *"<bh-app"* ]]; then
    ok "Klassische Oberfläche erreichbar (http://${ct_ip}:${OLD_PORT}, App-Shell mit <bh-app>)"
  else
    die "Klassische Oberfläche auf Port ${OLD_PORT} liefert nicht die erwartete App-Shell (index.html mit <bh-app>).
  Debug: curl -su ${WEB_USER}:… http://${ct_ip}:${OLD_PORT}/ | head"
  fi
}

# ── Zusammenfassung ────────────────────────────────────────────────────────
print_summary() {
  header "Steuererklärung ist bereit!"

  local ct_ip="" installed_version="" storage_info="" cfg="" cores="" memory="" rootfs_size=""
  if [[ -z "${WEB_PASSWORD:-}" || -z "${WEB_USER:-}" ]]; then
    read_ct_web_creds "$CT_ID" || true
  fi
  ct_ip=$(get_ct_ip "$CT_ID")
  if [[ -z "$ct_ip" ]]; then ct_ip="<IP-ADRESSE>"; fi
  installed_version=$(get_ct_version "$CT_ID" || true)
  if [[ -z "$installed_version" ]]; then installed_version="${UPSTREAM_VERSION:-$UPSTREAM_FALLBACK}"; fi

  cfg=$(pct config "$CT_ID" 2>/dev/null || true)
  storage_info=$(printf '%s\n' "$cfg" | awk -F': ' '/^rootfs/ {split($2, a, ":"); print a[1]; exit}' || true)
  if [[ -z "$storage_info" ]]; then storage_info="$CT_STORAGE"; fi
  rootfs_size=$(printf '%s\n' "$cfg" | sed -n 's/.*size=\([^,]*\).*/\1/p')
  if [[ -z "$rootfs_size" ]]; then rootfs_size="${CT_ROOTFS}G"; fi
  cores=$(printf '%s\n' "$cfg" | awk -F': ' '/^cores/ {print $2; exit}')
  memory=$(printf '%s\n' "$cfg" | awk -F': ' '/^memory/ {print $2; exit}')
  if [[ -z "$cores" ]]; then cores="$CT_CORES"; fi
  if [[ -z "$memory" ]]; then memory="$CT_MEMORY"; fi

  echo ""
  echo -e "  ${GN}${BOLD}════════════════════════════════════════════════════════════${CL}"
  echo -e "  ${GN}  🌐 Web-UI:      http://${ct_ip}:${APP_PORT}  (moderne Oberfläche mit PWA)${CL}"
  echo -e "  ${GN}  🗂  Klassisch:   http://${ct_ip}:${OLD_PORT}  (Upstream-Review-UI als Fallback)${CL}"
  echo -e "  ${GN}  🔐 Login:       Benutzer '${WEB_USER}' / Passwort '${WEB_PASSWORD}' (HTTP Basic Auth, beide Ports)${CL}"
  echo -e "  ${GN}  🐚 CLI:         pct enter ${CT_ID}  →  steuer --help${CL}"
  echo -e "  ${GN}  🐚 Terminal:    pct enter ${CT_ID}${CL}"
  if [[ -n "$CT_PASSWORD" ]]; then
    echo -e "  ${GN}  🔑 Root-PW:     ${CT_PASSWORD}${CL}"
  fi
  echo -e "  ${GN}  📦 Version:     ${installed_version} (${UPSTREAM_OWNER}/${UPSTREAM_REPO})${CL}"
  echo -e "  ${GN}  📊 Ressourcen:  ${cores} vCPU, ${memory} MB RAM, ${rootfs_size} Disk (${storage_info})${CL}"
  echo -e "  ${GN}  📁 App:         ${INSTALL_DIR}${CL}"
  echo -e "  ${GN}  💾 Daten:       ${DATA_DIR} (Manifest steuererklaerung.json, .env, transactions-data; bleibt bei --update)${CL}"
  echo -e "  ${GN}  🔧 Installer:   v${INSTALLER_VERSION}${CL}"
  echo -e "  ${GN}${BOLD}════════════════════════════════════════════════════════════${CL}"
  echo ""
  echo -e "  ${CY}Erste Schritte:${CL}"
  echo "  1. http://${ct_ip}:${APP_PORT} im Browser öffnen und mit '${WEB_USER}' + Passwort anmelden"
  echo "     (klassische Oberfläche bei Bedarf: http://${ct_ip}:${OLD_PORT})"
  echo "  2. Konfiguration im Container: pct enter ${CT_ID} → steuer config show"
  echo "     (Manifest: ${DATA_DIR}/steuererklaerung.json, Secrets: ${DATA_DIR}/.env)"
  echo "  3. Entität umbenennen/ergänzen: steuer config rename-entity meine-steuer --name \"…\" --kind einzelunternehmen"
  echo ""
  echo -e "  ${YW}Wichtig:${CL}"
  echo "  - ERiC (ELSTER-Validierung/Abgabe) ist NICHT enthalten (proprietär). Ohne ERiC werden"
  echo "    Erklärungen als XML exportiert und in Mein ELSTER hochgeladen."
  echo "  - Beide Oberflächen sind über nginx-Basic-Auth geschützt. Die moderne Oberfläche bringt"
  echo "    Manifest + Service Worker mit; Browser aktivieren den Service Worker nur in sicheren"
  echo "    Kontexten (HTTPS oder localhost). Über http://<IP>:${APP_PORT} funktioniert alles normal,"
  echo "    der Offline-Cache der App-Hülle (nie von API-Daten) erst hinter HTTPS."
  echo "    HTTP ist im LAN unverschlüsselt – nicht ins Internet öffnen (besser TLS davorschalten)."
  echo "  - Finanzdaten (Steuer-IdNr, IBANs, Belege) liegen im Container – Backups einplanen."
  echo ""
  echo -e "  ${CY}Nützliche Befehle (exakt kopierbar):${CL}"
  echo "  Status:    ${ONE_LINER} --status"
  echo "  Update:    ${ONE_LINER} --update"
  echo "  Deinstall: ${ONE_LINER} --uninstall"
  echo "  Logs:      pct exec ${CT_ID} -- journalctl -u ${SERVICE_NAME} -f"
}

# ── Install ────────────────────────────────────────────────────────────────
do_install() {
  header "Installiere Steuererklärung (LXC, CLI + Web-UI)"
  info "Installer-Version: v${INSTALLER_VERSION}"
  require_root
  require_pct
  validate_args

  local existing=""
  existing=$(find_ct_id_by_hostname || true)
  if [[ -n "$existing" ]]; then
    if [[ "$FORCE_RECREATE" == "true" ]]; then
      warn "Container ${existing} (${CT_HOSTNAME}) existiert – --force: wird vor der Neuinstallation gelöscht."
      EXISTING_CT_ID="$existing"
      if [[ -z "$CT_ID" ]]; then CT_ID="$existing"; fi
    else
      die "Container ${existing} mit Hostname '${CT_HOSTNAME}' existiert bereits.
  Update:         ${ONE_LINER} --update
  Neu aufsetzen:  ${ONE_LINER} --force"
    fi
  fi

  if [[ -z "$CT_ID" ]]; then
    CT_ID=$(find_free_id)
    info "Nächste freie CT-ID: ${CT_ID}"
  fi

  prompt_install_options
  validate_ctid_for_install "$CT_ID"

  if [[ -z "$CT_PASSWORD" ]]; then
    CT_PASSWORD=$(openssl rand -base64 12 2>/dev/null | tr -d '/+=' | cut -c1-16 || true)
    if [[ -z "$CT_PASSWORD" ]]; then CT_PASSWORD="steuer-$(date +%s)"; fi
  fi
  if [[ -z "$WEB_PASSWORD" ]]; then
    WEB_PASSWORD=$(openssl rand -hex 10 2>/dev/null || true)
    if [[ -z "$WEB_PASSWORD" ]]; then WEB_PASSWORD="steuer-$(date +%s)"; fi
  fi
  validate_args
  resolve_sshkey

  if [[ -n "$EXISTING_CT_ID" && "$FORCE_RECREATE" == "true" ]]; then
    if id_in_use "$EXISTING_CT_ID"; then
      warn "Lösche vorhandenen Container ${EXISTING_CT_ID} (--force) ..."
      pct stop "$EXISTING_CT_ID" >/dev/null 2>&1 || true
      pct destroy "$EXISTING_CT_ID" --purge || die "Vorhandener Container ${EXISTING_CT_ID} konnte nicht gelöscht werden."
    fi
    if [[ "$CT_ID" != "$EXISTING_CT_ID" ]]; then
      validate_ctid_for_install "$CT_ID"
    fi
  fi

  resolve_upstream_version
  select_storage
  select_template
  create_container
  verify_ct_started "$CT_ID"
  wait_for_ct_ip "$CT_ID"
  verify_ct_dns "$CT_ID"
  run_inner_setup "$CT_ID"
  verify_installation "$CT_ID"
  print_summary
}

# ── Update ─────────────────────────────────────────────────────────────────
do_update() {
  CURRENT_STAGE="Update"
  header "Update Steuererklärung"
  require_root
  require_pct
  validate_args
  resolve_ct_id_or_die
  ensure_ct_running "$CT_ID"

  if [[ "$PORT_SET" != "true" ]]; then
    local detected=""
    detected=$(get_ct_port "$CT_ID")
    if [[ -n "$detected" ]]; then APP_PORT="$detected"; fi
  fi
  if ! [[ "$APP_PORT" =~ ^[0-9]+$ ]] || (( APP_PORT < 1024 || APP_PORT > 65535 )); then
    APP_PORT="8080"
  fi
  validate_args
  WEB_PASSWORD="${WEB_PASSWORD:-}"
  read_ct_web_creds "$CT_ID" || true

  resolve_upstream_version
  verify_ct_dns "$CT_ID"
  run_inner_setup "$CT_ID"
  verify_installation "$CT_ID"
  ok "Update abgeschlossen – Daten und Konfiguration unter ${DATA_DIR} blieben erhalten."
  print_summary
}

# ── Uninstall ──────────────────────────────────────────────────────────────
do_uninstall() {
  CURRENT_STAGE="Deinstallation"
  header "Deinstalliere Steuererklärung"
  require_root
  require_pct

  if [[ -n "$CT_ID" ]]; then
    if ! [[ "$CT_ID" =~ ^[0-9]+$ ]]; then
      die "CT-ID '${CT_ID}' ist nicht numerisch."
    fi
    if ! id_in_use "$CT_ID"; then
      warn "Container ${CT_ID} existiert nicht – nichts zu tun."
      return 0
    fi
  else
    CT_ID=$(find_ct_id_by_hostname || true)
    if [[ -z "$CT_ID" ]]; then
      warn "Kein Container mit Hostname '${CT_HOSTNAME}' gefunden – nichts zu tun."
      return 0
    fi
  fi

  warn "Container ${CT_ID} (${CT_HOSTNAME}) wird GESTOPPT und GELÖSCHT."
  warn "Alle Steuer-/Buchhaltungsdaten (Manifest, .env, transactions-data) im Container gehen verloren."
  if [[ "$ASSUME_YES" != "true" ]]; then
    local answer=""
    if ! read -r -t 60 -p "Wirklich löschen? (ja/NEIN): " answer; then
      die "Keine Bestätigung erhalten (nicht-interaktiv?) – nichts gelöscht.
  Erzwingen: ${ONE_LINER} --uninstall --yes"
    fi
    if [[ "${answer,,}" != "ja" && "${answer,,}" != "j" ]]; then
      info "Abgebrochen – nichts gelöscht."
      return 0
    fi
  fi

  pct stop "$CT_ID" >/dev/null 2>&1 || true
  if ! pct destroy "$CT_ID" --purge; then
    die "Container ${CT_ID} konnte nicht gelöscht werden."
  fi
  ok "Container ${CT_ID} gelöscht."
}

# ── Status ─────────────────────────────────────────────────────────────────
do_status() {
  CURRENT_STAGE="Status"
  header "Status Steuererklärung"
  info "Installer-Version: v${INSTALLER_VERSION}"
  require_root
  require_pct

  local ct_id=""
  if [[ -n "$CT_ID" ]]; then
    if ! [[ "$CT_ID" =~ ^[0-9]+$ ]]; then
      die "CT-ID '${CT_ID}' ist nicht numerisch."
    fi
    if ! id_in_use "$CT_ID"; then
      warn "Container ${CT_ID} existiert nicht."
      return 0
    fi
    ct_id="$CT_ID"
  else
    ct_id=$(find_ct_id_by_hostname || true)
    if [[ -z "$ct_id" ]]; then
      warn "Kein Container mit Hostname '${CT_HOSTNAME}' gefunden."
      info "Installieren: ${ONE_LINER}"
      return 0
    fi
  fi
  CT_ID="$ct_id"

  local state=""
  state=$(pct status "$ct_id" 2>/dev/null | awk '{print $2}' || true)
  pct list 2>/dev/null | awk -v id="$ct_id" -v st="$state" -v hn="$CT_HOSTNAME" \
    '$1==id {print "Container:  " $1 " (" hn ") – " st}' || true

  if [[ "$state" != "running" ]]; then
    warn "Container ${ct_id} ist nicht gestartet (${state:-unbekannt}) – Service/Version/Web-UI ohne Start nicht prüfbar."
    info "Starten:    pct start ${ct_id}"
    return 0
  fi

  local port="" old_port=""
  port=$(get_ct_port "$ct_id")
  if [[ -z "$port" ]]; then port="$APP_PORT"; fi
  old_port=$((port + 1))

  if pct exec "$ct_id" -- systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
    ok "Service:    ${SERVICE_NAME} läuft (Backend 127.0.0.1:${INTERNAL_PORT}, moderne UI :${port}, klassisch :${old_port})"
  else
    err "Service:    ${SERVICE_NAME} läuft NICHT"
    info "Logs:       pct exec ${ct_id} -- journalctl -u ${SERVICE_NAME} -e"
  fi

  local installed_version=""
  installed_version=$(get_ct_version "$ct_id" || true)
  if [[ -n "$installed_version" ]]; then
    info "Version:    Steuererklärung ${installed_version}"
  else
    warn "Version:    nicht ermittelbar (Build installiert?)"
  fi

  read_ct_web_creds "$ct_id" || true
  local ct_ip=""
  ct_ip=$(get_ct_ip "$ct_id")
  if [[ -n "$ct_ip" ]]; then
    local code=""
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://${ct_ip}:${port}/api/meta" || true)
    if [[ "$code" == "401" ]]; then
      local code_auth=""
      code_auth=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -u "${WEB_USER}:${WEB_PASSWORD}" \
                  "http://${ct_ip}:${port}/api/meta" || true)
      if [[ "$code_auth" == "200" ]]; then
        ok "Web-UI:     http://${ct_ip}:${port}  (HTTP 401 ohne Login, 200 mit Login '${WEB_USER}')"
        info "Web-Passwort: ${WEB_PASSWORD}"
      else
        warn "Web-UI:     http://${ct_ip}:${port}  (Auth-Probe HTTP ${code_auth:-000} – Login '${WEB_USER}' fehlgeschlagen?)"
      fi
    else
      warn "Web-UI:     http://${ct_ip}:${port}  (HTTP ${code:-000} ohne Login – erwartet 401; nginx-Auth prüfen)"
    fi

    local code_old=""
    code_old=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -u "${WEB_USER}:${WEB_PASSWORD}" \
               "http://${ct_ip}:${old_port}/" || true)
    if [[ "$code_old" == "200" ]]; then
      ok "Klassisch:  http://${ct_ip}:${old_port}  (alte Upstream-UI, HTTP 200 mit Login)"
    else
      warn "Klassisch:  http://${ct_ip}:${old_port}  (HTTP ${code_old:-000} – alte Oberfläche nicht erreichbar?)"
    fi
  fi

  local data_info=""
  data_info=$(pct exec "$ct_id" -- sh -c 'du -sh /var/lib/steuererklaerung 2>/dev/null | awk "{print \$1}"' 2>/dev/null | tr -d '[:space:]' || true)
  if [[ -n "$data_info" ]]; then
    info "Daten:      ${DATA_DIR} (${data_info})"
  fi
  return 0
}

# ── Main ────────────────────────────────────────────────────────────────────
parse_args "$@"

if [[ "$UPDATE" == "true" && "$UNINSTALL" == "true" ]]; then
  die "--update und --uninstall können nicht kombiniert werden."
fi

if [[ "$STATUS_CHECK" == "true" ]]; then
  do_status
elif [[ "$UNINSTALL" == "true" ]]; then
  do_uninstall
elif [[ "$UPDATE" == "true" ]]; then
  do_update
else
  do_install
fi
