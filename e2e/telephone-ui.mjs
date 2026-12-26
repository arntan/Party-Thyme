// Browser test of the real screens: phones in portrait and landscape, the host/TV screen, drawing, reveal, results.
// Needs a running Worker (npx wrangler dev --port 8799) and Playwright. usage: node e2e/telephone-ui.mjs [baseUrl] [outDir]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.argv[2] || "http://127.0.0.1:8799", OUT = process.argv[3] || "/home/claude/tools/shots";
import { mkdirSync } from "node:fs"; mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [], errors = [];
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) problems.push(msg); };
const browser = await chromium.launch();
const { code, hostToken } = await (await fetch(BASE + "/api/rooms", { method: "POST", body: JSON.stringify({ gameId: "telephone-pictionary" }) })).json();
const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && !/ERR_TUNNEL|cdnjs/.test(m.text()) && errors.push(m.text())); return p; };

const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await hostCtx.addInitScript(([c, t]) => localStorage.setItem("pt-host-" + c, t), [code, hostToken]);
const host = await newPage(hostCtx);
await host.goto(`${BASE}/host/${code}`);
const sizes = [["portrait", 390, 844], ["landscape", 844, 390], ["landscape", 740, 360]];
const players = [];
for (const [i, [label, w, h]] of sizes.entries()) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
  const p = await newPage(ctx); p.label = label + " " + w + "x" + h; p.w = w; p.h = h;
  await p.goto(`${BASE}/j/${code}`); await p.fill("input", "Phone" + (i + 1)); await p.click("text=Join game");
  players.push(p);
}
await host.waitForSelector("text=Players (3)");
for (let i = 0; i < 3; i++) await host.click("text=Add a bot (for testing)");
await host.waitForSelector("text=Players (6)");
await host.waitForSelector("text=Host mode");
check((await host.innerText("body")).includes("Host only"), "lobby shows host mode (Host only: no player is the host)");
check(/about \d+ min/.test(await host.innerText("body")), "lobby shows an estimated time for each pacing preset");
const bg = await host.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
check(bg === "rgb(15, 42, 61)", "host screen uses the game's own palette (" + bg + ")");
await host.screenshot({ path: OUT + "/host-lobby.png" });
await players[0].screenshot({ path: OUT + "/player-lobby-portrait.png" });
await host.click("button:has-text('Start game')");
await sleep(1500);

const noScroll = async (p, what) => { const s = await p.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight, document.documentElement.scrollWidth, window.innerWidth]); check(s[0] <= s[1] + 2 && s[2] <= s[3] + 2, `${p.label}: ${what} fits the screen with no scrolling (${s[0]}/${s[1]} x ${s[2]}/${s[3]})`); };
let shot = {}, seen = new Set();
async function act(p) {
  if (await p.locator(".tp-form").count()) {
    const kind = (await p.locator(".tp-badge").first().innerText()).trim();
    const key = p.label + kind + (await p.locator("body").innerText()).length;
    if (!shot[p.label + "w" + kind]) { shot[p.label + "w" + kind] = 1; await noScroll(p, kind + " form"); await p.screenshot({ path: `${OUT}/${p.w}x${p.h}-${kind}.png` }); }
    const inputs = p.locator(".tp-form input");
    if ((await inputs.nth(0).inputValue()) === "") { const w = ["tiny", "cat", "chasing", "a", "mouse"]; for (let i = 0; i < 5; i++) { if (await inputs.nth(i).evaluate((e) => e.readOnly)) continue; await inputs.nth(i).fill(w[i]); } }
    await p.locator("button.go").click().catch(() => {});
    seen.add(p.label + " wrote");
  } else if (await p.locator(".tp-tools").count()) {
    if (!shot[p.label + "draw"]) {
      shot[p.label + "draw"] = 1;
      const cv = p.locator(".tp-draw canvas").first(), b = await cv.boundingBox();
      check(b.width > 150 && b.height > 100, `${p.label}: drawing canvas is usable (${Math.round(b.width)}x${Math.round(b.height)})`);
      await noScroll(p, "drawing screen");
      for (let s = 0; s < 3; s++) { await p.mouse.move(b.x + b.width * 0.2, b.y + b.height * (0.3 + s * 0.2)); await p.mouse.down(); for (let k = 1; k <= 12; k++) await p.mouse.move(b.x + b.width * (0.2 + k * 0.05), b.y + b.height * (0.3 + s * 0.2) + (k % 2) * 12); await p.mouse.up(); }
      await p.click("text=Undo"); await p.click("text=Redo"); await p.click("text=Eraser");
      await p.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.3); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.3); await p.mouse.up();
      await p.screenshot({ path: `${OUT}/${p.w}x${p.h}-drawing.png` });
    }
    await p.locator("button.go").click().catch(() => {});
    seen.add(p.label + " drew");
  }
}
let end = Date.now() + 240000, sawReveal = false, sawHostPlay = false, sawSummary = false, skips = 0;
while (Date.now() < end) {
  const txt = await host.innerText("body");
  if (/Waiting for:|Done:/.test(txt) && !sawHostPlay) { sawHostPlay = true; await host.screenshot({ path: OUT + "/host-play.png" }); const s = await host.evaluate(() => [document.documentElement.scrollHeight, innerHeight]); check(s[0] <= s[1] + 2, "host screen fits 16:9 without scrolling during play (" + s.join("/") + ")"); }
  if (/Chain \d+ of \d+/.test(txt) && !sawReveal) { sawReveal = true; await host.screenshot({ path: OUT + "/host-reveal.png" }); await players[1].screenshot({ path: OUT + "/player-reveal-landscape.png" }); }
  if (/Final result\b/.test(txt) && !/Final results/.test(txt) && !sawSummary) { sawSummary = true; await host.screenshot({ path: OUT + "/host-reveal-summary.png" }); await players[1].screenshot({ path: OUT + "/player-reveal-summary-landscape.png" }); await players[0].screenshot({ path: OUT + "/player-reveal-summary-portrait.png" }); }
  if (sawReveal && /Chain \d+ of \d+/.test(txt) && sawSummary) { await host.click("text=Skip chain").catch(() => {}); }
  if (/Final results/.test(txt)) break;
  for (const p of players) await act(p);
  await sleep(700);
}
await host.screenshot({ path: OUT + "/host-final-or-last.png" });
check(sawHostPlay, "host saw the live round screen");
check(["portrait 390x844 wrote", "landscape 844x390 wrote", "landscape 740x360 wrote"].every((k) => seen.has(k)), "all three phones wrote phrases");
check(seen.has("portrait 390x844 drew") || seen.has("landscape 844x390 drew") || seen.has("landscape 740x360 drew"), "phones drew pictures");
check(sawReveal, "the reveal played");
check(/Final results/.test(await host.innerText("body")), "the game ended on the final leaderboard");
await players[0].screenshot({ path: OUT + "/player-final.png" });
const pt = await host.innerText("body");
check(/Rematch/.test(pt), "host sees a Rematch button");
check(errors.length === 0, "no browser errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
await browser.close();
if (problems.length) { console.log("\n" + problems.length + " problem(s)"); process.exit(1); }
console.log("\nAll good");
