# Steuererklärung – Proxmox-Installer (CLI + Web-UI)

Ein-Klick-Installer für [JumpLink/steuererklaerung](https://github.com/JumpLink/steuererklaerung)
(AGPL-3.0) auf Proxmox VE – als Headless-LXC mit **CLI `steuer`** und **Web-Review-UI** im LAN.

> **Was die App ist:** eine native GNOME-Desktop-App (GTK 4 + libadwaita) für deutsche
> Steuererklärungen (EÜR, USt-VA, GewSt, ESt, Belege, Bank-Import, Rechnungen, ELSTER-XML),
> geschrieben in TypeScript auf **GJS** (gjsify). Dazu liefert sie eine CLI `steuer` und eine
> lokale **Web-Review-UI** (`steuer web`). Die Oberfläche spricht Deutsch/Englisch.
>
> **Wichtig und ehrlich:** Der Installer baut bewusst **nicht** die GNOME-App (kein Display im
> LXC), sondern **CLI + Web-UI**. Die Upstream-Web-UI ist als lokale Review-UI gedacht, hat
> **kein Login** und **keine PWA** (kein Manifest/Service-Worker) – deshalb sitzt davor **nginx
> mit HTTP-Basic-Auth** (LAN-Port 8080, Backend nur auf `127.0.0.1:3000`). Es ist Version 0.x,
> „vibe-coded“ und nur an den Fällen des Maintainers erprobt – jede Erklärung vor dem Abgeben
> prüfen.

![Vorschaubild der Web-UI der Steuererklärung](docs/preview.png)

## Installation (Einzeiler, auf dem Proxmox-Host als root)

```bash
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/Steuererklaerung-Proxmox/main/install/steuererklaerung.sh)"
```

Das Script:

- erstellt einen **unprivilegierten LXC** (Default: **2 vCPU, 4096 MB RAM, 10 GB Disk**,
  `unprivileged=1`, `nesting=1,keyctl=1`, `onboot=1`, Hostname `steuererklaerung`, nächste freie
  CT-ID ab 200 – **CT- und VM-IDs** werden beachtet).
- nutzt **Ubuntu 26.04 LTS** als Template, weil die App **gjs ≥ 1.86** braucht (Regex-`v`-Flag;
  Debian 13 hat nur gjs 1.82) und die Proxmox-Vorlage gibt es derzeit nur für **amd64**.
  Template wird arch-bewusst gewählt und bei Bedarf nach `local` geladen.
- wählt den Storage automatisch: **Thin-Pool zuerst, aber nur mit Reserve** (mind. 25 % bzw.
  5 GB bleiben frei), sonst `dir`/`lvm` mit genug freiem Platz; reicht nirgends genug, bricht es
  **vor** `pct create` ab (`--storage` überschreibt).
- installiert im CT: Basis-Tools + Runtime-Libs (`gjs`, `libsoup3`, `json-glib`, `gnutls`,
  `nghttp2`, `sqlite`, `pango`, `cairo`, `gettext`, `nginx`, `apache2-utils`), **Node.js 24**
  (offizieller Tarball von nodejs.org, **SHA-256-geprüft** – nötig für die gjsify-Toolchain),
  die passende **gjsify-CLI** (Version aus `app/package.json`) und klont das Upstream-Repo
  **gepinnt auf das neueste GitHub-Release** (Fallback `v0.1.9`, mit `--version TAG`
  überschreibbar).
- baut **CLI-Bundle** (`app/dist/steuer.gjs.mjs`) und **Web-Build** (`app/dist/web`) mit
  `gjsify install --immutable` + `gjsify run build:gjs` + `gjsify run build:web`
  (kein `build:app` – die GTK-App wird im LXC nicht gebraucht).
- legt den Dienstbenutzer **`steuer`** und `/var/lib/steuererklaerung` als Daten-/Workspace-
  verzeichnis an: `steuererklaerung.json` (erstes Manifest via `steuer config init`, Entität
  `meine-steuer`/„Meine Steuer“/`privat`), `.env` (aus `app/.env.example`, secrets leer),
  `transactions-data/`, `fints-data/`; `dist` ist auf den Build verlinkt. **Alles hier bleibt
  bei `--update` erhalten.**
- installiert einen **CLI-Wrapper** `/usr/local/bin/steuer` (setzt `STEUER_WORKSPACE`,
  `TRANSACTIONS_DATA_DIR`, `FINTS_DATA_DIR` und die gjsify-Prebuild-Pfade, startet
  `gjs -m app/dist/steuer.gjs.mjs`).
- richtet **systemd** ein (`steuererklaerung.service`, User `steuer`, gehärtet mit
  `ProtectSystem=strict`, `ReadWritePaths=/var/lib/steuererklaerung`, `Restart=always`) –
  startet `steuer web --host 127.0.0.1 --port 3000`.
- richtet **nginx** auf Port **8080** ein: Reverse-Proxy auf `127.0.0.1:3000` mit
  **HTTP-Basic-Auth** (`htpasswd`, Benutzer `steuer`, Passwort generiert oder per
  `--web-password`), `client_max_body_size 100m` für Beleg-Uploads; Default-Site wird entfernt.
- verifiziert: Service aktiv, CLI-/Web-Build vorhanden, nginx liefert **401 ohne Login** und
  **200 mit Login** auf `/api/meta`, Startseite liefert die App-Shell `<bh-app>`.

Am Ende bekommst du (und im Summary auch die Zugangsdaten):

- **Web-UI:** `http://<LXC-IP>:8080` (HTTP Basic Auth, Benutzer `steuer`)
- **CLI:** `pct enter <CTID>` → `steuer --help`
- **Daten:** `/var/lib/steuererklaerung` (im CT)

### Optionen (hinter dem schließenden Anführungszeichen anhängen)

```bash
... " --id 203 --port 8080 --web-user steuer
... " --ip 192.168.1.50/24 --gateway 192.168.1.1      # statische IP
... " --memory 8192 --rootfs 16 --storage local-lvm   # mehr RAM/Disk/anderer Storage
... " --version v0.1.9                                # Upstream-Release-Tag pinnen
... " --web-password 'MeinSicheresPasswort1'           # eigenes Basic-Auth-Passwort
```

| Option | Default | Bedeutung |
|---|---|---|
| `--id ID` | nächste freie ID ab 200 | CT-ID (belegt in `pct` + `qm` wird übersprungen) |
| `--hostname NAME` | `steuererklaerung` | Container-Hostname |
| `--storage NAME` | automatisch | Thin-Pool nur mit Reserve, sonst `dir`/`lvm` |
| `--rootfs GB` | `10` | Disk (min. 8; Ubuntu + Node 24 + gjsify-Build ≈ 3–4 GB real) |
| `--cores N` / `--memory MB` / `--swap MB` | `2` / `4096` / `1024` | vCPU/RAM/Swap (Build braucht ~3–4 GB RAM) |
| `--bridge BR` | `vmbr0` | Netzwerk-Bridge |
| `--ip CIDR` / `--gateway GW` | DHCP | statische IP statt DHCP |
| `--password PW` / `--sshkey PFAD\|URL` | generiert / – | Root-Passwort / SSH-Public-Key für den CT |
| `--port PORT` | `8080` | LAN-Port der nginx-Web-UI (3000 ist intern reserviert) |
| `--web-user USER` | `steuer` | Basic-Auth-Benutzer |
| `--web-password PW` | generiert | Basic-Auth-Passwort (bleibt bei `--update` erhalten) |
| `--version TAG` | neuestes Release | Upstream-Tag (Fallback `v0.1.9`) |
| `--tz ZONE` | `Europe/Berlin` | Zeitzone im Container |
| `--unprivileged` / `--privileged` | unprivileged | Privileged nicht empfohlen |
| `--force` | – | vorhandenen CT gleichen Hostnamens löschen und neu anlegen |
| `--non-interactive` / `--yes` / `-y` | – | keine Rückfragen |
| `--update` / `--uninstall` / `--status` / `--debug` | – | Verwaltungsmodi |

Ressourcen-Tabelle:

| Lastprofil | vCPU | RAM | Disk |
|---|---|---|---|
| Installation/Build (einmalig) | 2 | 4096 MB | 10 GB |
| Betrieb (Web-UI + CLI, kleine Datenbestände) | 2 | 2048–4096 MB | 10–16 GB (Belege/Daten wachsen) |

## Erste Schritte nach der Installation

1. **Web-UI** öffnen: `http://<CT-IP>:8080` → Login mit Benutzer `steuer` und dem im Summary
   angezeigten Passwort. Ansichten: Übersicht, Belege, Buchungen, Rechnungen, Kontakte,
   Auswertungen, Steuer (EÜR, USt-VA, GewSt, ESt), Einstellungen.
2. **Konfiguration** im Container (per `pct enter <CTID>` oder SSH):
   ```bash
   steuer config show                 # Manifest + Entitäten (Secrets redigiert)
   steuer --help                      # alle Kommandos (Aktionen, ELSTER, FinTS, Qonto, …)
   steuer config validate
   ```
3. **Entität anpassen** – das erste Manifest enthält `meine-steuer` („Meine Steuer“, `privat`):
   ```bash
   steuer config rename-entity meine-steuer --name "Max Mustermann" --kind privat
   # weitere Entität (z. B. Einzelunternehmen):
   steuer config add-entity --id firma --name "Meine Firma" --kind einzelunternehmen
   ```
   Das Manifest liegt unter `/var/lib/steuererklaerung/steuererklaerung.json` (Rechte 600).
4. **Secrets eintragen** in `/var/lib/steuererklaerung/.env` (Rechte 600, Dienstuser `steuer`):
   Qonto, Paperless-ngx, FinTS-PINs, optionale LLM-Keys. Vorlage ist `app/.env.example`.
5. **Datenimport** (Beispiele, siehe Upstream-README `app/README.md`):
   ```bash
   steuer transactions import-camt <datei.xml>
   steuer fints sync
   steuer elster euer 2025 --entity meine-steuer     # EÜR berechnen / XML erzeugen
   ```

## ELSTER / ERiC – bitte lesen

Die **ELSTER-ERiC-Bibliothek ist proprietät** (Lizenz des Bayerischen Landesamts für Steuern)
und wird **nicht mitgeliefert**. Ohne ERiC funktioniert alles außer **Validierung und Abgabe**:
Berechnung, Berichte, Belege, Rechnungen, XML- und Review-PDF-Erzeugung. Der Installer baut
auch das native ERiC-Binding (`@steuererklaerung/eric`) nicht – der Loader meldet fehlendes
ERiC als verständliche Meldung statt abzustürzen.

**Praxis-Weg:** XML in der CLI erzeugen und in **Mein ELSTER** (Web-Portal) manuell hochladen.
Wer automatisiert validieren/abgeben will, muss sich im
[ELSTER-Entwicklerbereich](https://www.elster.de/eportal/infoseite/entwickler) registrieren,
ERiC selbst beziehen und das Binding im CT mit `meson`/`valac` bauen (`ERIC_HOME` setzen) –
das ist bewusst nicht Teil dieses Installers. Die offiziellen Desktop-Pakete (Flatpak/.deb/
AppImage) bringen ERiC dagegen mit.

## Sicherheit & Datenschutz

- **Steuerdaten sind hochsensibel** (Steuer-IdNr, IBANs, Einkommen, Belege). Der CT gehört in
  ein vertrauenswürdiges LAN, **nicht** ins Internet.
- Die Upstream-Web-UI hat **kein Login**, keine CSRF-Tokens und keine PWA. Der Installer setzt
  nginx-Basic-Auth davor; **HTTP im LAN ist unverschlüsselt** – Basic-Auth-Zugangsdaten und
  Steuerdaten gehen im Klartext über das LAN. Für mehr Schutz TLS davorschalten (Reverse Proxy
  mit Zertifikat) oder nur per SSH-Tunnel zugreifen (`ssh -L 8080:127.0.0.1:8080 root@…` nach
  `pct enter`/Portfreigabe).
- Der Dienst läuft als eigener Systemuser `steuer` mit gehärteter systemd-Unit; Daten liegen
  in `/var/lib/steuererklaerung` (750, `.env`/Manifest 600).
- **Backups**: Proxmox-Backup des CT bzw. `pct exec <ID> -- tar czf - /var/lib/steuererklaerung`
  regelmäßig sichern. Vor Updates/Änderungen Snapshot anlegen.
- Generierte Web-/Root-Passwörter einmal anzeigen und bei Bedarf ändern
  (`--update --web-password …` bzw. `passwd` im CT).

## Update / Status / Uninstall

Alle Befehle laufen über den veröffentlichten Einzeiler (auf dem Proxmox-Host als root):

```bash
# Update: holt das neueste Upstream-Release, baut neu, behält Konfiguration/Daten/Login
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/Steuererklaerung-Proxmox/main/install/steuererklaerung.sh)" -- --update

# Status (Container, Service, Version, Web-UI, Daten)
... " --status

# Deinstallieren (fragt nach; mit --yes ohne Rückfrage)
... " --uninstall
```

`--update` gibt es auch mit `--version TAG` (bestimmten Upstream-Tag bauen) und/oder
`--port PORT` (nginx-Port ändern). Daten unter `/var/lib/steuererklaerung` (Manifest, `.env`,
`transactions-data`, `fints-data`, Elster-Ausgaben) bleiben erhalten; bestehender Basic-Auth-
Login bleibt erhalten, solange kein neues `--web-password` übergeben wird. Der CT wird gestartet,
falls er gestoppt war.

## Bekannte Stolpersteine

| Thema | Verhalten |
|---|---|
| Template | braucht **Ubuntu 26.04 LTS** (gjs ≥ 1.86). Die Proxmox-Vorlage existiert derzeit nur für **amd64**; auf arm64 bricht der Installer mit klarer Meldung ab. |
| Build-Dauer | Erster Lauf lädt Node 24, die gjsify-CLI, ~800 npm-Pakete und baut CLI+Web – auf langsamer Disk kann das **10–20+ Minuten** dauern (im Log `>>>`-Schritte verfolgen). `--update` ist schneller. |
| Kein GNOME-Fenster | Die native GTK-App aus dem Upstream-Repo wird nicht gebaut/gestartet (headless LXC). Genutzt werden CLI + Web-UI. |
| Web-UI | Upstream „Review-UI“ – Ansichten/Lesen funktioniert vollständig, Schreibaktionen (Belege, Rechnungen, Kontakte, Konten/Settings) sind vorhanden, aber weniger ausgereift als in der Desktop-App; **kein PWA/Offline** (kein Manifest/Service-Worker). |
| Daten | `/var/lib/steuererklaerung` liegt auf dem rootfs des CT. Größere Belegbestände brauchen mehr Disk (`--rootfs`). |
| Web-Passwort | Benutzer/Passwort stehen in `/etc/steuererklaerung/web-auth.env` (CT, 600) und werden in `--status`/Summary angezeigt. |
| DNS | Der Installer prüft DNS im CT (3×) und schreibt bei Bedarf Fallback-Nameserver + DHCP-Schutz. |
| Memory | Build benötigt ~3–4 GB RAM; bei `--memory 1024/2048` kann `gjsify install/build` scheitern (OOM). |

## Live-Test-Nachweis

_Ausstehend – wird nach dem Live-Lauf auf ProxSmartHome mit Datum, Commit, CT-ID, IP,
Exit-Codes, Reboot-/Update-Ergebnis und UI-Check ergänzt._

## Lizenz

MIT (dieser Installer). Upstream `JumpLink/steuererklaerung` steht unter **AGPL-3.0-or-later**;
die ELSTER-ERiC-Bibliothek ist proprietär und nicht Teil dieses Repos.
