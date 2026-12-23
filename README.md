# Steuererklärung – Proxmox-Installer (moderne Web-UI + CLI)

Ein-Klick-Installer für [JumpLink/steuererklaerung](https://github.com/JumpLink/steuererklaerung)
(AGPL-3.0) auf Proxmox VE – als Headless-LXC mit **CLI `steuer`**, einer **modernen
React/Vite-Oberfläche** (eigenes Design, PWA-fähig) und der **klassischen Upstream-Review-UI**
als Fallback.

> **Was die App ist:** eine native GNOME-Desktop-App (GTK 4 + libadwaita) für deutsche
> Steuererklärungen (EÜR, USt-VA, GewSt, ESt, Belege, Bank-Import, Rechnungen, ELSTER-XML),
> geschrieben in TypeScript auf **GJS** (gjsify). Dazu liefert sie eine CLI `steuer` und eine
> lokale **Web-Review-UI** (`steuer web`). Der Installer baut bewusst **nicht** die GNOME-App
> (kein Display im LXC), sondern **CLI + Web-Backend**.
>
> **Moderne Oberfläche (in diesem Repo unter [`ui/`](ui/)):** React 19 + Vite + TypeScript mit
> eigenem Designsystem (hell/dunkel, mobile Bottom-Navigation), PWA-Manifest, Icons und
> Service Worker. Sie läuft auf **Port 8080**, proxied `/api/` an das Backend auf
> `127.0.0.1:3000` und deckt die Kernaufgaben ab: **Übersicht, Buchungen, Belege, Steuer,
> Konten, Einstellungen**. Die Upstream-UI bleibt als **klassische Oberfläche auf Port 8081**
> (jeweils `PORT+1`) erreichbar – für Funktionen, die die moderne Oberfläche (MVP) noch nicht
> abbildet (z. B. Rechnungen, Kontakte, Assistent).
>
> **Wichtig und ehrlich:** Beide Oberflächen sitzen hinter **nginx mit HTTP-Basic-Auth**.
> Das Upstream-Backend ist Version 0.x, „vibe-coded“ und nur an den Fällen des Maintainers
> erprobt – jede Erklärung vor dem Abgeben prüfen. **ERiC** (ELSTER-Validierung/Abgabe) ist
> proprietär und **nicht** enthalten. Einige Detailtexte liefert das Backend auf Englisch
> (die Web-API bindet keinen gettext-Katalog); die moderne Oberfläche übersetzt feste Muster,
> Rohdaten und Einzelfalltexte können englisch bleiben.

![Vorschaubild der modernen Web-UI](docs/preview.png)

<details>
<summary>Mobile Ansicht (390 × 844) und Steuer-Ansicht</summary>

![Mobile Vorschau der modernen Web-UI](docs/preview-mobile.png)

![Steuer-Ansicht mit Prüfschritten und Exporten](docs/preview-steuer.png)

</details>

> Die Vorschaubilder entstanden im **Demo-Modus** der App (fiktive „Fischer & Weber GbR“,
> Banner „Demodaten – fiktive Beispieldaten“), damit keine echten Steuerdaten zu sehen sind.

## Installation (Einzeiler, auf dem Proxmox-Host als root)

```bash
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FairyTaleSteuerServer/main/install/steuererklaerung.sh)"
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
- holt die **moderne Oberfläche**: lädt das Archiv dieses Installer-Repos
  (`codeload.github.com/HatchetMan111/FairyTaleSteuerServer/tar.gz/refs/heads/main`), entpackt
  das mitcommittete `ui/dist` (vorgebaut, kein Node nötig) nach **`/opt/steuererklaerung-ui`**
  und prüft `index.html`, `assets/`, `manifest.webmanifest` und `sw.js`.
- legt den Dienstbenutzer **`steuer`** und `/var/lib/steuererklaerung` als Daten-/Workspace-
  verzeichnis an: `steuererklaerung.json` (erstes Manifest via `steuer config init`, Entität
  `meine-steuer`/„Meine Steuer“/`privat`), `.env` (aus `app/.env.example`, Secrets leer),
  `transactions-data/`, `fints-data/`; `dist` ist auf den Build verlinkt. **Alles hier bleibt
  bei `--update` erhalten.**
- installiert einen **CLI-Wrapper** `/usr/local/bin/steuer` (setzt `STEUER_WORKSPACE`,
  `TRANSACTIONS_DATA_DIR`, `FINTS_DATA_DIR` und die gjsify-Prebuild-Pfade, startet
  `gjs -m app/dist/steuer.gjs.mjs`).
- richtet **systemd** ein (`steuererklaerung.service`, User `steuer`, gehärtet mit
  `ProtectSystem=strict`, `ReadWritePaths=/var/lib/steuererklaerung`, `Restart=always`) –
  startet `steuer web --host 127.0.0.1 --port 3000`.
- richtet **nginx** ein, beide Ports mit **HTTP-Basic-Auth** (`htpasswd`, Benutzer `steuer`,
  Passwort generiert oder per `--web-password`), `client_max_body_size 100m`:
  - **`:8080`** (bzw. `--port`) serviert die moderne Oberfläche aus `/opt/steuererklaerung-ui`
    (SPA-Fallback auf `index.html`), proxied `/api/` an `127.0.0.1:3000`, setzt
    `Cache-Control` (HTML/Manifest/`sw.js` `no-cache`, `/assets/` immutable) und Sicherheits-Header.
  - **`:8081`** (`PORT+1`) proxied die klassische Upstream-Review-UI vollständig an
    `127.0.0.1:3000`. Default-Site wird entfernt.
- verifiziert: Service aktiv, CLI-/Web-Build + moderne UI + PWA-Dateien vorhanden, nginx liefert
  **401 ohne Login** und **200 mit Login** auf `/api/meta`, die moderne App-Shell
  (`data-app="steuer"`, `/assets/`) sowie Manifest/Service Worker (je 200) und die klassische
  App-Shell (`<bh-app>` auf `PORT+1`).

Am Ende bekommst du (und im Summary auch die Zugangsdaten):

- **Moderne Web-UI:** `http://<LXC-IP>:8080` (HTTP Basic Auth, Benutzer `steuer`)
- **Klassische Oberfläche:** `http://<LXC-IP>:8081` (gleicher Login, Fallback)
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
| `--port PORT` | `8080` | LAN-Port der **modernen** UI; klassische UI läuft auf `PORT+1` (max. 65534, nicht 2999) |
| `--web-user USER` | `steuer` | Basic-Auth-Benutzer beider Oberflächen |
| `--web-password PW` | generiert | Basic-Auth-Passwort beider Oberflächen (bleibt bei `--update` erhalten) |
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

1. **Moderne Web-UI** öffnen: `http://<CT-IP>:8080` → Login mit Benutzer `steuer` und dem im
   Summary angezeigten Passwort. Die Oberfläche bietet:
   - **Übersicht:** Gewinn/Überschuss, Einnahmen/Ausgaben, Jahresverlauf (interaktiv), Steuer-
     schätzung, nächste Frist, Fristen/Formulare, Kontostände, Belegabgleich, Kategorien und
     offene Punkte (deutsch aufbereitet).
   - **Buchungen:** Suche, Filter (Art, Status, Kategorie), Sortierung, mobile Kartenansicht,
     Detail-Drawer mit Beträgen, Kz, Regel/Quelle, Beleg und Rohdaten.
   - **Belege:** Liste mit Filtern, **Upload** (PDF/Bild/XML, Drag & Drop), Detail-Drawer mit
     Datei öffnen, OCR/AI-Hinweis und **Verknüpfen mit einer Buchung**.
   - **Steuer:** Abgabebereitschaft, Prüfschritte, Gegenprüfungen, Formularvorschauen mit
     **PDF-Prüfblättern**, ESt-Berechnung (Wasserfall + Themenkarten bei `privat`), EÜR-
     Aufstellung/Kennzahlen, USt-Jahr, GewSt, Feststellung, USt-VA mit XML-Export.
   - **Konten:** Kontenübersicht, **Import** (CAMT XML, PayPal CSV, Qonto XLSX, Amazon CSV),
     **Live-Sync** (Qonto/FinTS) und Zugangsdaten-Formulare.
   - **Einstellungen:** Assistent (falls verfügbar), Lernmodus, MCP-Gruppen/Schreibzugriff,
     automatischer Sync, Darstellung (hell/dunkel), Entitäten, Link zur klassischen UI.
   - **Leerer Workspace:** Solange keine Buchungen importiert sind, zeigt die moderne UI ein
     **Onboarding** mit den drei Schritten Kontoauszug importieren, Belege ergänzen, Steuer
     prüfen – statt der Upstream-Meldung „Jahr … ist nicht geladen“. Konten und Einstellungen
     funktionieren sofort. Nach dem ersten Import erscheint das Jahr automatisch.
   - **Mobil:** Bottom-Navigation, Safe-Area-Abstände, Inputs ≥ 16 px, kein horizontales Scrollen
     ab 320 px; Hell/Dunkel-Umschalter.
   - **Klassische Oberfläche:** `http://<CT-IP>:8081` (gleicher Login) – alle Upstream-Ansichten
     inkl. Rechnungen, Kontakte und Assistent. Dort gilt weiterhin: ohne importierte Buchungen
     fehlt der Entität ein „Jahr mit Daten“ (Übersicht/Buchungen zeigen dann
     „Jahr … ist nicht geladen“); Konten/Einstellungen gehen.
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
   steuer transactions import <camt.xml>       # CAMT.052/053-Kontoauszug importieren
   steuer transactions sync                    # Qonto/FinTS (Qonto ohne TAN, FinTS mit TAN)
   steuer elster euer report --year 2025 --by transactions   # EÜR/Kennzahlen
   steuer elster ustva generate-xml --year 2025 --quarter 1  # USt-VA-XML für Mein ELSTER
   ```
   Nach dem ersten Import erscheint das Jahr auch in der Web-Übersicht.

## Moderne Oberfläche entwickeln (`ui/`)

Die Oberfläche ist eine eigenständige React-19/Vite-7-App mit TypeScript und **ohne externe
Laufzeit-Assets** (keine CDNs, keine Webfonts, keine Analytics). Das **gebaute `ui/dist` ist
mitcommittet**, weil der Installer es direkt aus dem Repo-Archiv nach `/opt/steuererklaerung-ui`
entpackt (im Container wird kein Node für die UI gebraucht).

```bash
cd ui
npm install
npm run dev        # Vite auf :5173, /api → http://127.0.0.1:3000
VITE_API_TARGET=http://10.120.1.20:3101 npm run preview   # gebautes dist gegen Demo-API testen
npm run build      # tsc --noEmit + vite build → ui/dist (danach mitcommitten!)
```

- **Struktur:** `src/views/` (Dashboard, Transactions, Documents, Taxes, Accounts, Settings,
  EmptyYear), `src/components/` (Charts, Drawer, Icon, Logo, UI-Primitives), `src/lib/`
  (API-Client, Typen, Formatierung, Textübersetzung, Hooks), `public/` (Manifest, `sw.js`,
  Icons, Favicon), `dist/` (Build-Artefakt).
- **Designsystem:** Tokens in `src/styles.css` (`:root` hell, `:root[data-theme="dark"]` dunkel),
  Serifen-Display für Titel/Zahlen, Tabellen mit Tabular Figures, Fokusringe,
  `prefers-reduced-motion`, `overflow-x: clip`, Inputs ≥ 16 px.
- **PWA:** `manifest.webmanifest` (Name, Icons 192/512 + maskable, `start_url: /`), Apple-Touch-
  Icon 180, `sw.js` cached **nur die App-Hülle** (HTML, gehashte Assets, Icons/Manifest), **nie
  `/api/*`** – Finanzdaten bleiben online. Browser aktivieren Service Worker nur in **sicheren
  Kontexten** (HTTPS oder localhost); über `http://<LAN-IP>:8080` läuft die Oberfläche normal
  online, Offline-Cache/Install-Prompt erst hinter HTTPS (z. B. TLS-Reverse-Proxy).
- **Test:** `harness/ui_check.py` prüft eine laufende Instanz (Basic Auth) mit Playwright auf
  allen Breiten, Navigation, Drawer, Konsole/HTTP-Fehler und PWA-Fakten:
  ```bash
  BASE_URL=http://10.120.1.20:8080 WEB_USER=steuer WEB_PASSWORD=… \
    SHOTS_DIR=/tmp/steuer-shots python3 harness/ui_check.py
  ```
- **Installer-Test:** `bash harness/run.sh` (Mock-Harness ohne Proxmox-Host, prüft Installer,
  nginx-Konfiguration, UI-/PWA-Verifikation, Update/Status/Uninstall).

## ELSTER / ERiC – bitte lesen

Die **ELSTER-ERiC-Bibliothek ist proprietär** (Lizenz des Bayerischen Landesamts für Steuern)
und wird **nicht mitgeliefert**. Ohne ERiC funktioniert alles außer **Validierung und Abgabe**:
Berechnung, Berichte, Belege, Rechnungen, XML- und Review-PDF-Erzeugung. Der Installer baut
auch das native ERiC-Binding (`@steuererklaerung/eric`) nicht – der Loader meldet fehlendes
ERiC als verständliche Meldung statt abzustürzen.

**Praxis-Weg:** XML in der CLI erzeugen (oder in der modernen Steuer-Ansicht USt-VA-XML bzw.
PDF-Prüfblätter laden) und in **Mein ELSTER** (Web-Portal) manuell hochladen.
Wer automatisiert validieren/abgeben will, muss sich im
[ELSTER-Entwicklerbereich](https://www.elster.de/eportal/infoseite/entwickler) registrieren,
ERiC selbst beziehen und das Binding im CT mit `meson`/`valac` bauen (`ERIC_HOME` setzen) –
das ist bewusst nicht Teil dieses Installers. Die offiziellen Desktop-Pakete (Flatpak/.deb/
AppImage) bringen ERiC dagegen mit.

## Sicherheit & Datenschutz

- **Steuerdaten sind hochsensibel** (Steuer-IdNr, IBANs, Einkommen, Belege). Der CT gehört in
  ein vertrauenswürdiges LAN, **nicht** ins Internet.
- **Beide Oberflächen** sind über nginx-Basic-Auth geschützt (eigenes Login, kein Login im
  Backend). **HTTP im LAN ist unverschlüsselt** – Basic-Auth-Zugangsdaten und Steuerdaten gehen
  im Klartext über das LAN. Für mehr Schutz TLS davorschalten (Reverse Proxy mit Zertifikat)
  oder nur per SSH-Tunnel zugreifen (`ssh -L 8080:127.0.0.1:8080 root@…` nach
  `pct enter`/Portfreigabe). HTTPS ist zugleich Voraussetzung für Service Worker/Offline-Cache.
- Die moderne Oberfläche lädt **keine externen Ressourcen** (keine CDNs/Fonts/Analytics); der
  Service Worker cacht **keine API-Antworten** und keine Steuerdaten, sondern nur die App-Hülle.
  Der nginx-Block setzt `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` und
  `Referrer-Policy: same-origin`; HTML/Manifest/`sw.js` werden mit `no-cache` ausgeliefert.
- Der Dienst läuft als eigener Systemuser `steuer` mit gehärteter systemd-Unit; Daten liegen
  in `/var/lib/steuererklaerung` (750, `.env`/Manifest 600). Qonto-/FinTS-Zugangsdaten werden
  nur serverseitig gespeichert (Formulare in der modernen UI senden sie an das Backend).
- **Backups**: Proxmox-Backup des CT bzw. `pct exec <ID> -- tar czf - /var/lib/steuererklaerung`
  regelmäßig sichern. Vor Updates/Änderungen Snapshot anlegen.
- Generierte Web-/Root-Passwörter einmal anzeigen und bei Bedarf ändern
  (`--update --web-password …` bzw. `passwd` im CT).

## Update / Status / Uninstall

Alle Befehle laufen über den veröffentlichten Einzeiler (auf dem Proxmox-Host als root):

```bash
# Update: holt das neueste Upstream-Release, baut neu, holt das aktuelle ui/dist,
# behält Konfiguration/Daten/Login/Port
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FairyTaleSteuerServer/main/install/steuererklaerung.sh)" -- --update

# Status (Container, Service, Version, moderne + klassische Web-UI, Daten)
... " --status

# Deinstallieren (fragt nach; mit --yes ohne Rückfrage)
... " --uninstall
```

`--update` gibt es auch mit `--version TAG` (bestimmten Upstream-Tag bauen) und/oder
`--port PORT` (Port der modernen UI ändern; die klassische folgt auf `PORT+1`). Daten unter
`/var/lib/steuererklaerung` (Manifest, `.env`, `transactions-data`, `fints-data`,
Elster-Ausgaben) bleiben erhalten; bestehender Basic-Auth-Login bleibt erhalten, solange kein
neues `--web-password` übergeben wird. Der CT wird gestartet, falls er gestoppt war.

## Bekannte Stolpersteine

| Thema | Verhalten |
|---|---|
| Template | braucht **Ubuntu 26.04 LTS** (gjs ≥ 1.86). Die Proxmox-Vorlage existiert derzeit nur für **amd64**; auf arm64 bricht der Installer mit klarer Meldung ab. |
| Build-Dauer | Erster Lauf lädt Node 24, die gjsify-CLI, ~800 npm-Pakete und baut CLI+Web – auf langsamer Disk kann das **10–20+ Minuten** dauern (im Log `>>>`-Schritte verfolgen). `--update` ist schneller. |
| Kein GNOME-Fenster | Die native GTK-App aus dem Upstream-Repo wird nicht gebaut/gestartet (headless LXC). Genutzt werden CLI + Web-Oberflächen. |
| Umfang der modernen UI | **MVP:** Übersicht, Buchungen, Belege (Upload/Verknüpfen), Steuer (Prüfung/EÜR/ESt/USt/GewSt/Feststellung/USt-VA-Export), Konten (Import/Sync/Connectoren), Einstellungen. Rechnungen, Kontakte, Serienrechnungen und der KI-Assistent bleiben (noch) der klassischen Oberfläche auf `PORT+1`. |
| Klassische Oberfläche | Upstream-Review-UI: ohne importierte Buchungen fehlt ein „Jahr mit Daten“ → Übersicht/Buchungen zeigen „Jahr … ist nicht geladen“; die moderne UI zeigt dort ihr Onboarding. |
| Sprache | Das Upstream-Backend liefert Web-API-Texte auf Englisch (nur die Desktop-App bindet den deutschen gettext-Katalog). Die moderne UI übersetzt die wichtigsten Muster (Prüfschritte, Gegenprüfungen, Aufgaben, Formularlabels); einzelne Detailtexte bleiben englisch. |
| PWA/Offline | Manifest + Service Worker sind eingebaut. Browser aktivieren den Service Worker nur in **sicheren Kontexten** (HTTPS oder localhost). Über `http://<LAN-IP>:8080` funktioniert alles online; Offline-Cache der App-Hülle (nie API-Daten) und Install-Prompt erst hinter HTTPS. |
| Ports | Moderne UI = `PORT` (Default 8080), klassische = `PORT+1` (Default 8081); `3000` ist intern reserviert. Maximal `65534`, `2999` kollidiert mit dem Backend. |
| DHCP | Der CT nutzt standardmäßig DHCP – die IP kann sich nach Neuinstallation/Reboot ändern (im Test `.20` → `.248`). Für feste Erreichbarkeit DHCP-Reservierung im Router oder `--ip/--gateway` nutzen. |
| Daten | `/var/lib/steuererklaerung` liegt auf dem rootfs des CT. Größere Belegbestände brauchen mehr Disk (`--rootfs`). |
| Web-Passwort | Benutzer/Passwort stehen in `/etc/steuererklaerung/web-auth.env` (CT, 600) und werden in `--status`/Summary angezeigt. |
| DNS | Der Installer prüft DNS im CT (3×) und schreibt bei Bedarf Fallback-Nameserver + DHCP-Schutz. |
| Memory | Build benötigt ~3–4 GB RAM; bei `--memory 1024/2048` kann `gjsify install/build` scheitern (OOM). |

## Live-Test-Nachweis

**Datum:** 2026-12-23 · **Host:** ProxSmartHome (PVE **9.1.1**) · **Upstream:**
`JumpLink/steuererklaerung` **v0.1.9** · **Installer:** v1.1.0 · **Repo:**
`HatchetMan111/FairyTaleSteuerServer` (Script/UI-Commit `0c996bf`) ·
**Live-Instanz:** **CT 203**, Hostname `steuererklaerung`, **http://10.120.1.248:8080**
(moderne Oberfläche), **http://10.120.1.248:8081** (klassisch)

> **Getestet über den veröffentlichten GitHub-Einzeiler** (Raw-URL HTTP 200, SHA-256 identisch
> zum Commit; UI-Archiv von codeload HTTP 200 mit `ui/dist`). Reihenfolge: (1) `--update` auf dem
> bestehenden CT 203 (v1.0.0 → v1.1.0), (2) frischer Lauf mit `-- --non-interactive --force`
> (neuer CT 203, neue DHCP-IP `.248`), (3) `--update` auf der frischen Installation,
> (4) Reboot, (5) `--status`.

| Prüfpunkt | Ergebnis |
|---|---|
| Update v1.0.0 → v1.1.0 (veröffentlichter Einzeiler) | `-- --update --non-interactive`: Exit 0; Upstream neu gebaut; `ui/dist` aus dem Repo-Archiv nach `/opt/steuererklaerung-ui` entpackt (2 Assets); alle Verifikationen grün (inkl. moderne + klassische UI, Manifest/Service Worker) |
| Frische Installation (veröffentlichter Einzeiler) | `-- --non-interactive --force`: Exit 0; CT 203 gelöscht und neu erstellt; IP **10.120.1.248**; Template `ubuntu-26.04-standard_26.04-1_amd64.tar.zst` (kein Download), Storage `local`; `unprivileged: 1`, `onboot: 1`, `features: nesting=1,keyctl=1`, 2 vCPU, 4096 MB RAM, 1024 MB Swap, 10 GB Disk; ASCII-`description`; alle 10 Verifikationsschritte grün |
| Build | gjs **1.88.0**, Node **v24.24.0**, gjsify **0.64.48**, `gjsify install --immutable` (632 Pakete), `build:gjs` + `build:web` erfolgreich; danach 2,7 GB / 9,8 GB belegt (`/opt/steuererklaerung` 888 MB, `/opt/steuererklaerung-ui` 544 KB, `/var/lib/steuererklaerung` 408 KB) |
| Service / Ports | `steuererklaerung.service` + `nginx` active; Backend `127.0.0.1:3000`; nginx lauscht auf **8080** (modern) und **8081** (klassisch), beide mit Basic-Auth; Default-Site entfernt |
| Auth / Header | ohne Login: `/api/meta` auf 8080 → **401**, `/` auf 8081 → **401**; mit Login: `/api/meta` → **200**, `/` modern → **200** (`data-app="steuer"` + `/assets/`), `/` klassisch → **200** (`<bh-app>`). Header: HTML/Manifest/`sw.js` `Cache-Control: no-cache`, `/assets/*` `public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`, Manifest `Content-Type: application/manifest+json`, `sw.js` mit `Service-Worker-Allowed: /` |
| PWA live | `/manifest.webmanifest`, `/sw.js`, `/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/icon-maskable-512.png`, `/apple-touch-icon.png`, `/favicon.svg` → **HTTP 200**; Manifest mit Name, `start_url`, Icons 192/512 + maskable; `sw.js` cachet `steuer-shell-v1` und überspringt `/api/*` |
| UI-Check live (Playwright/Chromium) | Leerer Workspace: Onboarding erkannt, Jahresauswahl deaktiviert; alle Ansichten (Übersicht, Buchungen, Belege, Steuer, Konten, Einstellungen) auf 390 px mobil + 1440 px Desktop, Breiten 320–1920 px: kein horizontales Scrollen, Inputs ≥ 16 px, keine Überläufer, keine JS-/Netzwerkfehler → **161 passed / 0 issues** (auch nach Update und nach Reboot) |
| UI-Check Demo-Modus (lokal) | Gegen die Upstream-Demo-API (`STEUER_DEMO=1`, fiktive Fischer & Weber GbR): Entitätswechsel inkl. `privat`, Buchungs-Drawer + Filter, alle Ansichten → **171 passed / 0 issues**; keine 404en, keine Konsolenfehler |
| Service Worker (localhost) | Auf `http://127.0.0.1` (sicherer Kontext): SW registriert und kontrolliert die Seite; Cache `steuer-shell-v1` enthält nur App-Hülle/Icons/Manifest, **keine `/api/`-Einträge**; Offline-Neuladen liefert die gecachte Shell (Backend-Fehler wird sauber angezeigt). Über `http://10.120.1.248:8080` ist `isSecureContext=false` → keine SW-Registrierung, keine Fehler |
| Interaktionen (Demo) | Beleg-Upload (PDF) inkl. Cache-Rebuild, Beleg mit Buchung verknüpfen, Buchungs-Drawer per Escape schließen, Filter „Nur unklassifizierte“, Einstellungen speichern (Toast), Theme-Umschalter hell/dunkel |
| Update-Test auf frischer Installation | `-- --update --non-interactive`: Exit 0; Hashes vor/nach identisch: `steuererklaerung.json` `180bfb…`, `.env` `44f8ab…`, `web-auth.env` `51aaa6…`, `/opt/steuererklaerung-ui/index.html` `f1b64a…`; `install.env` enthält `PORT=8080`, `OLD_PORT=8081`, `UI_DIR=/opt/steuererklaerung-ui` |
| Reboot-Test | `pct reboot 203` → Service `active`, Backend 200, moderne UI 200, klassische UI 200, IP unverändert `10.120.1.248`; anschließender UI-Check **161/0** |
| Status-Test | `-- --status`: Exit 0; Container running, Service läuft (Backend 3000, moderne UI 8080, klassisch 8081), Version v0.1.9, Web-UI 401/200, klassische UI 200, Daten 408 KB |
| Mock-Harness | `bash harness/run.sh`: **232 passed / 0 failed** (inkl. neuer Fälle: Portgrenzen, UI-Archiv/nginx/App-Shell/PWA, klassische UI, fehlende UI/PWA-Dateien); `shellcheck -S warning` für Installer + Harness ohne Warnungen |
| Vorschaubilder | `docs/preview.png` (1440×900), `docs/preview-mobile.png` (390×844 @3x) und `docs/preview-steuer.png` (1440×900) aus dem **Demo-Modus** (fiktive Fischer & Weber GbR, Banner „Demodaten“) |
| Host-Aufräumen | Temporärer Demo-nginx/-Server auf dem Host entfernt (durch Neuinstallation ohnehin weg); **CT 203 bleibt als Live-Instanz** (`http://10.120.1.248:8080` / `:8081`) |

## Lizenz

MIT (dieser Installer inkl. `ui/`). Upstream `JumpLink/steuererklaerung` steht unter
**AGPL-3.0-or-later**; die ELSTER-ERiC-Bibliothek ist proprietär und nicht Teil dieses Repos.
