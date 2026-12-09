"""Looks at the running interface the way a person would, in a real browser.

    python3 scripts/review/ui-check.py [app url] [--screenshots docs/img]

For every page, at desktop, tablet and phone width, it reports:
  - errors and warnings in the browser console (a blocked script or style under the
    Content-Security-Policy shows up here);
  - whether the page scrolls sideways (it must not; wide tables scroll inside their own box).
With --screenshots it also retakes the pictures used in the README.

Needs Python with Playwright and a Chrome or Chromium (CHROME=/path/to/chrome if it is not the
one Playwright installs). Expects the default simulated season: `docker compose up`.
"""
import os
import sys

from playwright.sync_api import sync_playwright

args = [a for a in sys.argv[1:] if not a.startswith("--")]
app = args[0] if args else "http://localhost:8080"
shots = sys.argv[sys.argv.index("--screenshots") + 1] if "--screenshots" in sys.argv else None
RACE = "/races/sim-race-04"
PAGES = ["/", RACE, "/timers", "/season"]
failed = False

with sync_playwright() as p:
    chrome = os.environ.get("CHROME")
    browser = p.chromium.launch(executable_path=chrome, args=["--no-sandbox"]) if chrome else p.chromium.launch()

    for width in (1240, 1024, 390):
        page = browser.new_page(viewport={"width": width, "height": 800})
        problems = []
        page.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        for path in PAGES:
            page.goto(app + path)
            page.wait_for_timeout(700)
            if path == RACE:
                page.locator("tr.clickable").first.click()  # open the explanation of a result
            sideways = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")
            rows = page.locator("tbody tr").count()
            print(f"{width:>5}px {path:<20} rows: {rows:<4} page scrolls sideways: {sideways}")
            failed = failed or sideways or rows == 0
        page.get_by_role("button", name="English").click()
        page.wait_for_timeout(200)
        print(f"{width:>5}px console problems: {problems or 'none'}")
        failed = failed or bool(problems)
        page.close()

    if shots:
        page = browser.new_page(viewport={"width": 1240, "height": 760})
        page.goto(app + RACE)
        page.wait_for_timeout(900)
        page.locator("tr.clickable").first.click()
        page.wait_for_timeout(200)
        page.screenshot(path=os.path.join(shots, "race.png"))
        page.goto(app + "/timers")
        page.wait_for_timeout(900)
        page.screenshot(path=os.path.join(shots, "clocks.png"))
        page.goto(app + "/season")
        page.wait_for_timeout(900)
        page.get_by_role("button", name="втратами").click()
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(shots, "season.png"))
        print("screenshots written to", shots)

    browser.close()

sys.exit(1 if failed else 0)
