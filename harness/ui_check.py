#!/usr/bin/env python3
"""UI-/Responsive-Check für die moderne Steuererklärung-Oberfläche (Playwright/Chromium).

Prüft eine laufende Instanz hinter nginx-Basic-Auth:
  - Startseite, App-Shell, Navigation durch alle Ansichten (Desktop + Mobil)
  - Leer-Workspace-Onboarding (falls die Entität noch kein Jahr mit Daten hat)
  - Mobile 320/360/375/390/414/430 px + Desktop 768/1024/1280/1440/1920 px:
    kein horizontales Scrollen, Inputs >=16px, Überläufer, kleine Touch-Ziele (Hinweis)
  - Interaktion (populated): Buchungszeile → Detail-Drawer → Escape schließt
  - Konsole/Netzwerk: keine JS-Fehler, keine 4xx/5xx-Antworten (außer favicon)
  - PWA-Fakten: Manifest, Icons, Service Worker; SW cacht niemals /api/*
  - Screenshots bei 320/390/768/1440 px (wenn SHOTS_DIR gesetzt)

Usage:
  BASE_URL=http://10.120.1.20:8080 WEB_USER=steuer WEB_PASSWORD=... \\
    SHOTS_DIR=/tmp/steuer-shots python3 harness/ui_check.py

Hinweis: Für eine Demo-Instanz mit Beispieldaten (Anleitung im README) sind
die Interaktions- und Datenprüfungen automatisch aktiv.
"""
from __future__ import annotations

import base64
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8080").rstrip("/")
WEB_USER = os.environ.get("WEB_USER", "steuer")
WEB_PASSWORD = os.environ.get("WEB_PASSWORD", "")
SHOTS = os.environ.get("SHOTS_DIR", "")
MOBILE_WIDTHS = [320, 360, 375, 390, 414, 430]
DESKTOP_WIDTHS = [768, 1024, 1280, 1440, 1920]
VIEWS = ["dashboard", "bookings", "documents", "taxes", "accounts", "settings"]
VIEW_TITLES = {
    "dashboard": "Übersicht",
    "bookings": "Buchungen",
    "documents": "Belege",
    "taxes": "Steuer",
    "accounts": "Konten",
    "settings": "Einstellungen",
}
MOBILE_NAV = {
    "dashboard": "mobile-dashboard",
    "bookings": "mobile-bookings",
    "documents": "mobile-documents",
    "taxes": "mobile-taxes",
    "accounts": "mobile-accounts",
    "settings": "settings-mobile",
}

ISSUES: list[str] = []
PASSED = 0


def ok(msg: str) -> None:
    global PASSED
    PASSED += 1
    if os.environ.get("UI_VERBOSE"):
        print(f"  ✔ {msg}")


def issue(msg: str) -> None:
    ISSUES.append(msg)
    print(f"  ✘ {msg}")


AUDIT_JS = r"""
() => {
  const de = document.documentElement, body = document.body;
  const cs = getComputedStyle(de);
  const visible = el => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
  };
  const inputs = [...document.querySelectorAll('input, select, textarea')]
    .filter(visible)
    .map(el => ({ tag: el.tagName.toLowerCase(), fs: parseFloat(getComputedStyle(el).fontSize) || 0,
                  cls: String(el.className || '').slice(0, 28) }));
  const clippedByAncestor = el => {
    for (let p = el.parentElement; p && p !== body && p !== de; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true;
    }
    return false;
  };
  const overflowers = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || el.closest('svg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= innerWidth) continue;
    if (r.right > innerWidth + 0.5 || r.left < -0.5) {
      if (clippedByAncestor(el)) continue;
      overflowers.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 44),
                         left: Math.round(r.left), right: Math.round(r.right) });
      if (overflowers.length >= 5) break;
    }
  }
  const smallTargets = [];
  for (const el of document.querySelectorAll('a, button')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    if (el.tagName === 'A' && s.display === 'inline') continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.height < 36) {
      smallTargets.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || el.id || '').slice(0, 40),
                          w: Math.round(r.width), h: Math.round(r.height) });
      if (smallTargets.length >= 6) break;
    }
  }
  return {
    scrollWidth: de.scrollWidth, bodyScrollWidth: body.scrollWidth, innerWidth,
    overflowX: cs.overflowX, overscrollBehaviorX: cs.overscrollBehaviorX,
    inputs, overflowers, smallTargets,
    title: document.title,
    h1: (document.querySelector('h1')?.innerText || '').trim(),
    hasShell: !!document.querySelector('.app-shell'),
    hasRoot: !!document.querySelector('#root[data-app="steuer"]'),
    onboarding: !!document.querySelector('.onboarding'),
    theme: de.dataset.theme || '',
    bodyTextLen: (document.body.innerText || '').trim().length,
  };
}
"""


def auth_header() -> dict[str, str]:
    token = base64.b64encode(f"{WEB_USER}:{WEB_PASSWORD}".encode()).decode()
    return {"Authorization": "Basic " + token}


def http_get(path: str) -> tuple[int, bytes]:
    try:
        req = urllib.request.Request(BASE + path, headers=auth_header())
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:  # type: ignore[attr-defined]
        return e.code, b""
    except Exception:  # noqa: BLE001
        return 0, b""


def eval_click(locator) -> None:
    locator.evaluate("el => el.click()")


def audit(page, label: str, width: int, mobile: bool) -> dict:
    data = page.evaluate(AUDIT_JS)
    page.evaluate("window.scrollTo(200, 0)")
    scroll_x = page.evaluate("window.scrollX")
    where = f"[{width}px] {label}"

    if data["scrollWidth"] <= data["innerWidth"] and data["bodyScrollWidth"] <= data["innerWidth"]:
        ok(f"{where}: kein horizontales Scrollen")
    else:
        issue(
            f"{where}: horizontales Scrollen scrollWidth={data['scrollWidth']} "
            f"body={data['bodyScrollWidth']} innerWidth={data['innerWidth']}"
        )
    if scroll_x == 0:
        ok(f"{where}: scrollX bleibt 0")
    else:
        issue(f"{where}: scrollX={scroll_x}")
    bad_inputs = [i for i in data["inputs"] if i["fs"] < 16]
    if not bad_inputs:
        ok(f"{where}: Inputs >=16px ({len(data['inputs'])} sichtbar)")
    else:
        issue(f"{where}: Inputs <16px: {bad_inputs}")
    if not data["overflowers"]:
        ok(f"{where}: keine Überläufer")
    else:
        issue(f"{where}: Überläufer: {data['overflowers']}")
    if mobile and data["smallTargets"]:
        print(f"  ℹ {where}: kleine Touch-Ziele: {data['smallTargets']}")
    if data["h1"]:
        ok(f"{where}: H1 sichtbar")
    else:
        issue(f"{where}: keine sichtbare H1")
    if data["bodyTextLen"] > 20:
        ok(f"{where}: Inhalt gerendert")
    else:
        issue(f"{where}: Seite wirkt leer")
    return data


def navigate(page, view: str, mobile: bool) -> None:
    if view == "dashboard":
        if mobile:
            eval_click(page.locator('.bottomnav [data-nav="mobile-dashboard"]'))
        else:
            eval_click(page.locator('.sidebar [data-nav="dashboard"]'))
    elif mobile:
        eval_click(page.locator(f'[data-nav="{MOBILE_NAV[view]}"]'))
    else:
        eval_click(page.locator(f'.sidebar [data-nav="{view}"]'))
    page.wait_for_timeout(950)


def main() -> int:
    if not SHOTS:
        print("Hinweis: SHOTS_DIR nicht gesetzt – keine Screenshots", file=sys.stderr)
    else:
        Path(SHOTS).mkdir(parents=True, exist_ok=True)

    console_errors: list[str] = []
    failed_requests: list[str] = []
    http_errors: list[str] = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)

        # ── Startseite + Desktop-Navigation ────────────────────────────────
        ctx = browser.new_context(
            http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
            viewport={"width": 1440, "height": 900},
        )
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))
        page.on("requestfailed", lambda r: failed_requests.append(f"{r.method} {r.url} {r.failure}"))
        page.on(
            "response",
            lambda r: http_errors.append(f"{r.status} {r.url}")
            if r.status >= 400 and "favicon" not in r.url
            else None,
        )

        resp = page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        if resp is None or resp.status != 200:
            issue(f"Startseite: HTTP {resp.status if resp else '?'}")
        else:
            ok("Startseite HTTP 200")
        page.wait_for_timeout(1000)
        d0 = page.evaluate(AUDIT_JS)
        if not d0["hasRoot"]:
            issue("#root[data-app=steuer] nicht im DOM")
        else:
            ok("#root[data-app=steuer] im DOM")
        if not d0["hasShell"]:
            issue("App-Shell (.app-shell) nicht gerendert – JS-Fehler?")
        else:
            ok("App-Shell gerendert")
        populated = not d0["onboarding"]
        print(f"  ℹ Titel: {d0['title']!r} | H1: {d0['h1']!r} | Workspace: {'Daten' if populated else 'leer (Onboarding)'}")
        if populated:
            if page.locator(".hero-card").count() == 0:
                issue("Daten-Workspace: Dashboard-Hero (.hero-card) fehlt")
            else:
                ok("Dashboard-Hero gerendert")
        else:
            steps = page.locator(".onboarding-step").count()
            if steps >= 3:
                ok(f"Leer-Workspace-Onboarding mit {steps} Schritten")
            else:
                issue(f"Leer-Workspace-Onboarding unvollständig ({steps} Schritte)")
            if page.locator("#year-select").is_disabled():
                ok("Jahresauswahl im leeren Workspace deaktiviert")
            else:
                issue("Jahresauswahl im leeren Workspace sollte deaktiviert sein")

        if SHOTS and populated:
            page.screenshot(path=str(Path(SHOTS) / "1440.png"), full_page=False)

        for view in VIEWS:
            navigate(page, view, mobile=False)
            d = audit(page, VIEW_TITLES[view], 1440, False)
            if d["h1"] != VIEW_TITLES[view]:
                issue(f"Desktop {view}: H1 {d['h1']!r} statt {VIEW_TITLES[view]!r}")
            if not populated:
                if view in ("dashboard",):
                    if not d["onboarding"]:
                        issue(f"Desktop {view}: Onboarding fehlt im leeren Workspace")
                elif view in ("bookings", "documents", "taxes"):
                    if page.locator(".state-box--empty").count() == 0:
                        issue(f"Desktop {view}: Leer-Zustand (.state-box--empty) fehlt")
                elif view == "accounts":
                    if page.locator(".state-box--empty").count() == 0:
                        issue("Desktop accounts: Leer-Zustand fehlt")
                elif view == "settings":
                    if page.locator(".panel").count() == 0:
                        issue("Desktop settings: Einstellungen nicht gerendert")
            if SHOTS and view != "dashboard":
                page.screenshot(path=str(Path(SHOTS) / f"view-{view}.png"), full_page=False)
            # Interaktion nur mit Daten
            if populated and view == "bookings":
                rows = page.locator(".tx-table tbody tr")
                if rows.count() > 0:
                    eval_click(rows.first)
                    page.wait_for_timeout(350)
                    if page.locator(".drawer-panel").count() == 1:
                        ok("Buchungs-Detail-Drawer öffnet")
                        if not (page.locator(".drawer-title").inner_text() or "").strip():
                            issue("Drawer-Titel leer")
                        if SHOTS:
                            page.screenshot(path=str(Path(SHOTS) / "drawer-buchung.png"), full_page=False)
                        page.keyboard.press("Escape")
                        page.wait_for_timeout(300)
                        if page.locator(".drawer-panel").count() == 0:
                            ok("Escape schließt den Drawer")
                        else:
                            issue("Drawer schließt nicht mit Escape")
                    else:
                        issue("Buchungs-Detail-Drawer öffnet nicht")
                    # Filter testen (nur unklassifizierte, falls angeboten)
                    btn = page.get_by_role("button", name="Nur unklassifizierte")
                    if btn.count() > 0 and btn.first.is_visible():
                        eval_click(btn.first)
                        page.wait_for_timeout(300)
                        if page.locator(".segmented-btn.is-active").count() and "Alle anzeigen" in page.locator("body").inner_text():
                            ok("Filter 'Nur unklassifizierte' aktiv")
                        else:
                            issue("Filter 'Nur unklassifizierte' ohne sichtbare Wirkung")
                else:
                    print("  ℹ Desktop bookings: keine Buchungen vorhanden")
            if populated and view == "accounts":
                cards = page.locator(".account-card").count()
                if cards == 0:
                    print("  ℹ Desktop accounts: keine Konten (Leerzustand)")
        ctx.close()

        # ── Mobile Navigation (390 px) ──────────────────────────────────────
        ctxm = browser.new_context(
            http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            device_scale_factor=2,
        )
        pm = ctxm.new_page()
        pm.on("pageerror", lambda e: console_errors.append(f"pageerror mobil: {e}"))
        pm.on(
            "response",
            lambda r: http_errors.append(f"mobil {r.status} {r.url}")
            if r.status >= 400 and "favicon" not in r.url
            else None,
        )
        pm.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        pm.wait_for_timeout(900)
        if SHOTS:
            pm.screenshot(path=str(Path(SHOTS) / "390.png"), full_page=False)
        audit(pm, "Übersicht", 390, True)
        for view in VIEWS:
            navigate(pm, view, mobile=True)
            audit(pm, VIEW_TITLES[view], 390, True)
            if SHOTS and view == "taxes":
                pm.screenshot(path=str(Path(SHOTS) / "390-steuer.png"), full_page=False)
        ctxm.close()

        # ── Responsive-Breiten auf der Übersicht ────────────────────────────
        for width in MOBILE_WIDTHS + DESKTOP_WIDTHS:
            mobile = width in MOBILE_WIDTHS
            ctx2 = browser.new_context(
                http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
                viewport={"width": width, "height": 900 if not mobile else 844},
                is_mobile=mobile,
                has_touch=mobile,
                device_scale_factor=1,
            )
            p = ctx2.new_page()
            p.on("pageerror", lambda e: console_errors.append(f"pageerror {width}px: {e}"))
            p.on(
                "response",
                lambda r: http_errors.append(f"{width}px {r.status} {r.url}")
                if r.status >= 400 and "favicon" not in r.url
                else None,
            )
            p.goto(BASE + "/", wait_until="networkidle", timeout=45000)
            p.wait_for_timeout(900)
            audit(p, "Übersicht", width, mobile)
            if SHOTS and width in (320, 768, 1440):
                p.screenshot(path=str(Path(SHOTS) / f"{width}.png"), full_page=False)
            ctx2.close()

        # ── Weitere Entität (falls mehrere vorhanden, z. B. Demo „privat“) ──
        ctxt2 = browser.new_context(
            http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
            viewport={"width": 1440, "height": 900},
        )
        pe = ctxt2.new_page()
        pe.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        pe.on("pageerror", lambda e: console_errors.append(f"pageerror Entität: {e}"))
        pe.on(
            "response",
            lambda r: http_errors.append(f"Entität {r.status} {r.url}")
            if r.status >= 400 and "favicon" not in r.url
            else None,
        )
        pe.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        pe.wait_for_timeout(700)
        ent_opts = pe.locator("#entity-select option")
        if ent_opts.count() > 1:
            last_val = ent_opts.last.get_attribute("value")
            if last_val:
                pe.select_option("#entity-select", last_val)
                pe.wait_for_timeout(900)
                navigate(pe, "taxes", mobile=False)
                de = pe.evaluate(AUDIT_JS)
                if de["onboarding"]:
                    print(f"  ℹ Entität {last_val}: leerer Workspace (übersprungen)")
                elif pe.locator(".state-box--error").count() > 0:
                    issue(f"Entität {last_val}: Steuer-Ansicht zeigt Fehler")
                else:
                    audit(pe, f"Steuer ({last_val})", 1440, False)
                    if pe.locator(".wizard-step").count() > 0:
                        ok(f"Entität {last_val}: Prüfschritte gerendert")
                    else:
                        issue(f"Entität {last_val}: keine Prüfschritte gerendert")
                    if pe.locator(".waterfall-row").count() > 0:
                        ok(f"Entität {last_val}: ESt-Berechnung (Wasserfall) gerendert")
                ctxe_state = pe.locator("#year-select").is_disabled()
                if ctxe_state:
                    print(f"  ℹ Entität {last_val}: kein Jahr geladen")
        else:
            print("  ℹ Nur eine Entität vorhanden – Entitätswechsel übersprungen")
        ctxt2.close()

        # ── Theme-Umschalter (Desktop) ──────────────────────────────────────
        ctxt = browser.new_context(
            http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
            viewport={"width": 1280, "height": 800},
        )
        pt = ctxt.new_page()
        pt.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        pt.wait_for_timeout(600)
        before = pt.evaluate("document.documentElement.dataset.theme")
        eval_click(pt.locator(".theme-btn"))
        pt.wait_for_timeout(250)
        after = pt.evaluate("document.documentElement.dataset.theme")
        if before in ("light", "dark") and after in ("light", "dark") and before != after:
            ok(f"Theme-Umschalter ({before} → {after})")
        else:
            issue(f"Theme-Umschalter ohne Wirkung ({before!r} → {after!r})")
        ctxt.close()

        browser.close()

    # ── Konsole/Netzwerk ───────────────────────────────────────────────────
    real_console = [e for e in console_errors if "favicon" not in e]
    if real_console:
        issue(f"JS-Konsole: {real_console[:5]}")
    else:
        ok("keine JS-Fehler in der Konsole")
    failed_requests = [f for f in failed_requests if "net::ERR_ABORTED" not in f]
    if failed_requests:
        issue(f"fehlgeschlagene Requests: {failed_requests[:5]}")
    else:
        ok("keine fehlgeschlagenen Requests (ERR_ABORTED durch Navigation ignoriert)")
    if http_errors:
        issue(f"HTTP-Fehler (>=400): {http_errors[:5]}")
    else:
        ok("keine 4xx/5xx-Antworten (außer favicon)")

    # ── PWA-Fakten ─────────────────────────────────────────────────────────
    code, body = http_get("/manifest.webmanifest")
    manifest = None
    if code == 200:
        try:
            manifest = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            manifest = None
    if manifest and manifest.get("name") and manifest.get("start_url") and manifest.get("icons"):
        sizes = {i.get("sizes") for i in manifest.get("icons", [])}
        purposes = {i.get("purpose", "any") for i in manifest.get("icons", [])}
        if "192x192" in sizes and "512x512" in sizes and "maskable" in purposes:
            ok("PWA-Manifest: Name, start_url, Icons 192/512 + maskable")
        else:
            issue(f"PWA-Manifest unvollständige Icons: sizes={sizes} purposes={purposes}")
    else:
        issue(f"PWA-Manifest nicht erreichbar/ungültig (HTTP {code})")

    code, sw_body = http_get("/sw.js")
    sw = sw_body.decode("utf-8", "replace")
    if code == 200 and "steuer-shell-" in sw and "/api/" in sw:
        if "url.pathname.startsWith('/api/')" in sw or "startsWith('/api/')" in sw:
            ok("Service Worker erreichbar und überspringt /api/*")
        else:
            issue("Service Worker: /api/*-Skip nicht erkennbar")
    else:
        issue(f"Service Worker nicht erreichbar/erwarteter Inhalt fehlt (HTTP {code})")

    for path in ("/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png", "/apple-touch-icon.png", "/favicon.svg"):
        code, _ = http_get(path)
        if code == 200:
            ok(f"{path} → HTTP 200")
        else:
            issue(f"{path} → HTTP {code}")

    code, html_body = http_get("/")
    html = html_body.decode("utf-8", "replace")
    if 'rel="manifest"' in html and "apple-touch-icon" in html and 'data-app="steuer"' in html:
        ok("index.html verlinkt Manifest + Apple-Touch-Icon und enthält die App-Wurzel")
    else:
        issue("index.html: Manifest-/Apple-Touch-Link oder data-app fehlt")

    print()
    print(f"ERGEBNIS: {PASSED} passed, {len(ISSUES)} issues")
    if ISSUES:
        for i in ISSUES:
            print("  -", i)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
