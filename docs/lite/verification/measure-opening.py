"""Measure the initial website with a fresh browser context on every navigation."""
import argparse
import json
import math
from collections import Counter
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("url")
parser.add_argument("--samples", type=int, default=30)
parser.add_argument("--constrained", action="store_true", help="40 ms latency, 10 Mbit/s download, CPU slowed 4x")
args = parser.parse_args()

init = """
window.opening = { longTasks: [], composer: null };
new PerformanceObserver(list => opening.longTasks.push(...list.getEntries().map(e => [e.startTime, e.duration]))).observe({type:"longtask", buffered:true});
function track() {
  const field = document.querySelector('textarea[aria-label="訊息"],[data-component="prompt-input"][contenteditable="true"],[data-component="prompt-input"] [contenteditable="true"]');
  if (field && !field.disabled) {
    const r = field.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
    if (hit && (field===hit || field.contains(hit)) && r.width && r.height) {
      opening.composer = performance.now();
      return;
    }
  }
  requestAnimationFrame(track)
}
requestAnimationFrame(track);
"""
with sync_playwright() as p:
    browser = p.chromium.launch()
    rows = []
    for i in range(args.samples):
        ctx = browser.new_context(viewport={"width":1440, "height":900}, locale="zh-TW")
        ctx.add_init_script(init)
        page = ctx.new_page()
        cdp = ctx.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.setCacheDisabled", {"cacheDisabled":True})
        if args.constrained:
            cdp.send("Network.emulateNetworkConditions", {"offline":False,"latency":40,
                     "downloadThroughput":1_250_000,"uploadThroughput":625_000})
            cdp.send("Emulation.setCPUThrottlingRate", {"rate":4})
        requests = Counter()
        def request(r):
            from urllib.parse import urlparse
            requests[urlparse(r.url).path] += 1
        page.on("request", request)
        page.goto(args.url, wait_until="commit")
        page.wait_for_timeout(1300 if not args.constrained else 2200)
        result = page.evaluate("""() => {
          const r=performance.getEntriesByType("resource");
          return {firstPaintMs: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime) || null,
              composerMs: opening.composer===null ? null : Math.round(opening.composer),
              bytes: r.reduce((t,r)=>t+r.transferSize,0), requests:r.length,
              longTasks: opening.longTasks.length, blockingMs:Math.round(opening.longTasks.reduce((t,x)=>t+Math.max(0,x[1]-50),0))};
        }""")
        if result["composerMs"] is not None:
            field = page.locator('textarea[aria-label="訊息"],[data-component="prompt-input"][contenteditable="true"],[data-component="prompt-input"] [contenteditable="true"]').first
            field.click(timeout=1800)
            page.keyboard.insert_text("draft-驗證")
            page.wait_for_timeout(150)
            retained = field.evaluate('e=>(e.value??e.textContent).includes("draft-驗證")')
            if not retained:raise RuntimeError("first draft lost")
        result["catalogRequests"] = requests["/provider"] + requests["/config/providers"]
        rows.append(result)
        ctx.close()
    summary = {}
    for key in rows[0]:
        x=sorted(row[key] for row in rows if row[key] is not None)
        summary[key]={"count":len(x), "p50":x[math.ceil(.50*len(x))-1] if x else None,
                       "p95":x[math.ceil(.95*len(x))-1] if x else None}
    print(json.dumps({"browser":browser.version, "constrained": args.constrained,"samples":args.samples,
                      "summary":summary, "rows":rows}, indent=2))
    browser.close()
