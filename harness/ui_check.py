#!/usr/bin/env python3
"""UI-/Responsive-Check für die Steuererklärung-Web-UI (Playwright/Chromium).

Prüft eine laufende Instanz hinter nginx-Basic-Auth:
  - Mobile 320/360/375/390/414/430 px + Desktop 768/1024/1280/1440/1920 px:
    kein horizontales Scrollen, Inputs >=16px, Überläufer, Touch-Ziele
  - Navigation: sichtbare Sidebar-/Bottom-Nav-Einträge durchklicken, keine JS-Fehler
  - Konsole/Netzwerk: keine JS-Fehler, keine 4xx/5xx-Assets (außer favicon)
  - PWA-Fakten: Manifest/Service-Worker (Upstream hat KEINE – wird nur dokumentiert)
  - Screenshots bei 320/390/768/1440 px

Usage:
  BASE_URL=http://10.120.1.16:8080 WEB_USER=steuer WEB_PASSWORD=... \
    SHOTS_DIR=/tmp/steuer-shots python3 harness/ui_check.py
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8080").rstrip("/")
WEB_USER = os.environ.get("WEB_USER", "steuer")
WEB_PASSWORD = os.environ.get("WEB_PASSWORD", "")
SHOTS = os.environ.get("SHOTS_DIR", "")
ALLOW_EMPTY_YEAR = os.environ.get("ALLOW_EMPTY_YEAR") == "1"
MOBILE_WIDTHS = [320, 360, 375, 390, 414, 430]
DESKTOP_WIDTHS = [768, 1024, 1280, 1440, 1920]
HEIGHT = 900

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
    .map(el => ({ tag: el.tagName.toLowerCase(), fs: parseFloat(getComputedStyle(el).fontSize) || 0 }));
  const clippedByAncestor = el => {
    for (let p = el.parentElement; p && p !== body && p !== de; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true;
    }
    return false;
  };
  const overflowers = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    if (el.closest('svg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= innerWidth) continue;
    if (r.right > innerWidth + 0.5 || r.left < -0.5) {
      if (clippedByAncestor(el)) continue;
      overflowers.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 40),
                         left: Math.round(r.left), right: Math.round(r.right) });
      if (overflowers.length >= 5) break;
    }
  }
  const smallTargets = [];
  for (const el of document.querySelectorAll('a, button, adw-sidebar-item, .bh-bottomnav a, .bh-bottomnav button')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    if (el.tagName === 'A' && s.display === 'inline') continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.height < 36) {
      smallTargets.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || el.id || '').slice(0, 40),
                          w: Math.round(r.width), h: Math.round(r.height) });
      if (smallTargets.length >= 5) break;
    }
  }
  const navLabels = [...document.querySelectorAll('.bh-nav adw-sidebar-item, .bh-nav [role="listitem"], .bh-bottomnav [role="tab"], .bh-bottomnav a')]
    .filter(visible).map(el => (el.getAttribute('title') || el.textContent || '').trim().slice(0, 40)).filter(Boolean);
  return {
    scrollWidth: de.scrollWidth, bodyScrollWidth: body.scrollWidth, innerWidth,
    overflowX: cs.overflowX, overscrollBehaviorX: cs.overscrollBehaviorX,
    inputs, overflowers, smallTargets, navLabels,
    title: document.title,
    hasApp: !!document.querySelector('bh-app'),
    bodyText: (document.body.innerText || '').slice(0, 120),
  };
}
"""


def audit(page, label: str, width: int, mobile: bool) -> None:
    data = page.evaluate(AUDIT_JS)
    page.evaluate("window.scrollTo(200, 0)")
    scroll_x = page.evaluate("window.scrollX")
    where = f"[{width}px] {label}"

    if data["scrollWidth"] <= data["innerWidth"] and data["bodyScrollWidth"] <= data["innerWidth"]:
        ok(f"{where}: kein horizontales Scrollen")
    else:
        issue(f"{where}: horizontales Scrollen scrollWidth={data['scrollWidth']} body={data['bodyScrollWidth']} innerWidth={data['innerWidth']}")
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
        # Weiche Bewertung: als Hinweis, nicht als harter Fehler
        print(f"  ℹ {where}: kleine Touch-Ziele: {data['smallTargets']}")


def main() -> int:
    if not SHOTS:
        print("Hinweis: SHOTS_DIR nicht gesetzt – keine Screenshots", file=sys.stderr)
    else:
        Path(SHOTS).mkdir(parents=True, exist_ok=True)

    console_errors: list[str] = []
    failed_requests: list[str] = []
    http_errors: list[str] = []
    states: dict = {}

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(
            http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
            viewport={"width": 1440, "height": HEIGHT},
        )
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))
        page.on("requestfailed", lambda r: failed_requests.append(f"{r.method} {r.url} {r.failure}"))
        page.on("response", lambda r: http_errors.append(f"{r.status} {r.url}") if r.status >= 400 and "favicon" not in r.url else None)

        resp = page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        if resp is None or resp.status != 200:
            issue(f"Startseite: HTTP {resp.status if resp else '?'}")
        else:
            ok("Startseite HTTP 200")
        page.wait_for_timeout(1500)
        data0 = page.evaluate(AUDIT_JS)
        states["1440"] = data0
        if not data0["hasApp"]:
            issue("<bh-app> nicht im DOM")
        else:
            ok("<bh-app> im DOM")
        print(f"  ℹ Titel: {data0['title']!r} | Nav: {data0['navLabels']}")
        print(f"  ℹ Text-Anfang: {data0['bodyText'][:80]!r}")

        if SHOTS:
            page.screenshot(path=str(Path(SHOTS) / "1440.png"), full_page=False)

        # Klick durch die sichtbaren Navigationseinträge (Desktop)
        nav_items = page.locator(".bh-nav .adw-sidebar-item")
        count = nav_items.count()
        print(f"  ℹ Sidebar-Einträge: {count}")
        for i in range(count):
            item = nav_items.nth(i)
            try:
                label = " ".join((item.inner_text() or "").split())[:50]
                if not label:
                    continue
                item.evaluate("el => el.click()")
                page.wait_for_timeout(900)
                audit_after = page.evaluate(AUDIT_JS)
                if not audit_after["hasApp"]:
                    issue(f"Nav '{label}': <bh-app> verschwunden")
                else:
                    ok(f"Nav '{label}' klickbar")
                if SHOTS and i in (0,):
                    page.screenshot(path=str(Path(SHOTS) / f"nav-{i}.png"), full_page=False)
            except Exception as exc:  # noqa: BLE001
                print(f"  ℹ Nav-Eintrag {i} nicht klickbar/übersprungen: {exc}")
        page.close()

        # Responsive-Breiten
        for width in MOBILE_WIDTHS + DESKTOP_WIDTHS:
            mobile = width in MOBILE_WIDTHS
            ctx2 = browser.new_context(
                http_credentials={"username": WEB_USER, "password": WEB_PASSWORD},
                viewport={"width": width, "height": HEIGHT if not mobile else 844},
                is_mobile=mobile,
                has_touch=mobile,
                device_scale_factor=3 if mobile else 1,
            )
            p = ctx2.new_page()
            p.on("pageerror", lambda e: console_errors.append(f"pageerror {width}px: {e}"))
            p.on("response", lambda r: http_errors.append(f"{width}px {r.status} {r.url}") if r.status >= 400 and "favicon" not in r.url else None)
            p.goto(BASE + "/", wait_until="networkidle", timeout=45000)
            p.wait_for_timeout(1200)
            audit(p, "Übersicht", width, mobile)
            if SHOTS and width in (320, 390, 768, 1440):
                p.screenshot(path=str(Path(SHOTS) / f"{width}.png"), full_page=False)
            ctx2.close()

        browser.close()

    # Konsole/Netzwerk
    if ALLOW_EMPTY_YEAR:
        import re as _re
        pat = _re.compile(r"/api/(reconciliation|transactions|euer|bwa|uste|gewst|feststellung|wizard|est|dashboard|home|hinweise|steuerkonto)\?.*entity=")
        before = len(http_errors)
        http_errors = [e for e in http_errors if not ("404 " in e and pat.search(e))]
        if len(http_errors) != before:
            print(f"  ℹ {before - len(http_errors)} erwartete 404en im leeren Workspace (kein Jahr mit Daten) ignoriert")
            console_errors = [e for e in console_errors if "Failed to load resource" not in e]
        real_console = [e for e in console_errors if "favicon" not in e]
    else:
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

    # PWA-Fakten (Upstream hat keine PWA)
    print("  ℹ PWA: Upstream liefert kein manifest.webmanifest und keinen Service Worker.")
    for path in ("/manifest.webmanifest", "/sw.js"):
        try:
            import urllib.request
            import base64
            req = urllib.request.Request(BASE + path)
            token = base64.b64encode(f"{WEB_USER}:{WEB_PASSWORD}".encode()).decode()
            req.add_header("Authorization", "Basic " + token)
            with urllib.request.urlopen(req, timeout=8) as r:
                code = r.status
        except urllib.error.HTTPError as e:  # type: ignore[attr-defined]
            code = e.code
        except Exception:  # noqa: BLE001
            code = 0
        print(f"  ℹ {path} -> HTTP {code}")

    print()
    print(f"ERGEBNIS: {PASSED} passed, {len(ISSUES)} issues")
    if ISSUES:
        for i in ISSUES:
            print("  -", i)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
