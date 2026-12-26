// Browser test for the simple party games: a host/TV screen, phones (portrait and landscape) and bots play a whole game.
// Needs a running Worker (npx wrangler dev --port 8799) and Playwright.
// usage: node e2e/party-ui.mjs <gameId> [bots] [baseUrl] [outDir]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const GAME = process.argv[2], BOTS = Number(process.argv[3] || 3), BASE = process.argv[4] || "http://127.0.0.1:8799", OUT = process.argv[5] || "/home/claude/tools/shots";
import { mkdirSync } from "node:fs"; mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [], errors = [];
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) problems.push(msg); };
const WANT_BG = { "most-likely-to": "rgb(38, 38, 43)", "comeback-kings": "rgb(61, 10, 58)", "alien-among-us": "rgb(14, 18, 64)", "doodle-fibs": "rgb(42, 22, 8)", "munch-mob": "rgb(5, 5, 15)" }[GAME];

// How a phone plays one step of each game through the real buttons and boxes. Returns true when it did something.
const AUTO = {
  "most-likely-to": async (p) => { const b = p.locator(".pk-opts button:not([disabled])"); if (await b.count() && !(await p.locator(".pk-opts button.sel").count())) { await b.first().click(); return true; } return false; },
  "alien-among-us": async (p) => {
    const inp = p.locator(".pk input[type=text], .pk input:not([type])");
    if (await inp.count()) { await inp.first().fill("shiny"); await p.locator("button:has-text('Send clue')").first().click(); return true; }
    const b = p.locator(".pk-opts button:not([disabled])");
    if (await b.count() && !(await p.locator(".pk-opts button.sel").count())) { await b.first().click(); return true; }
    return false;
  },
  "doodle-fibs": async (p) => {
    const cv = p.locator(".df-padrow canvas");
    if (await cv.count()) {
      await p.screenshot({ path: "/home/claude/tools/shots/doodle-pad-" + p.viewportSize().width + ".png" });
      const bb = await cv.first().boundingBox();
      await p.mouse.move(bb.x + bb.width * 0.2, bb.y + bb.height * 0.3); await p.mouse.down();
      await p.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height * 0.6, { steps: 8 }); await p.mouse.up();
      await p.locator("button:has-text('Hand in drawing')").first().click(); await p.waitForTimeout(300); return true;
    }
    const inp = p.locator(".pk input[type=text], .pk input:not([type])");
    if (await inp.count()) { await inp.first().fill("A lonely moustache"); await p.locator("button:has-text('Send fib')").first().click(); return true; }
    const b = p.locator(".pk-opts button:not([disabled])");
    if (await b.count() && !(await p.locator(".pk-opts button.sel").count())) { await b.first().click(); return true; }
    return false;
  },
  "munch-mob": async (p) => {
    const b = p.locator(".mm-pad button");
    if (await b.count()) { await b.nth(Math.floor(Math.random() * 4)).click(); return true; }
    return false;
  },
  "comeback-kings": async (p) => {
    const ta = p.locator(".pk textarea");
    if (await ta.count()) { const t = ta.first(); if (!(await t.inputValue())) await t.fill("A very confused llama"); await p.locator("button:has-text('Submit answer')").first().click(); return true; }
    const b = p.locator(".pk-opts button:not([disabled])");
    if (await b.count() && !(await p.locator(".pk-opts button.sel").count())) { await b.first().click(); return true; }
    return false;
  },
};

const browser = await chromium.launch();
const { code, hostToken } = await (await fetch(BASE + "/api/rooms", { method: "POST", body: JSON.stringify({ gameId: GAME }) })).json();
const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && !/ERR_TUNNEL|cdnjs|workers.cloudflare/.test(m.text()) && errors.push(m.text())); return p; };
const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await hostCtx.addInitScript(([c, t]) => localStorage.setItem("pt-host-" + c, t), [code, hostToken]);
const host = await newPage(hostCtx);
await host.goto(`${BASE}/host/${code}`);
const sizes = [["portrait", 390, 844], ["landscape", 844, 390]];
const phones = [];
for (const [i, [label, w, h]] of sizes.entries()) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
  const p = await newPage(ctx); p.label = label + w; p.w = w; p.h = h;
  await p.goto(`${BASE}/j/${code}`); await p.fill("input", "Phone" + (i + 1)); await p.click("text=Join game");
  phones.push(p);
}
await host.waitForSelector("text=Players (2)");
for (let i = 0; i < BOTS; i++) await host.click("text=Add a bot (for testing)");
await host.waitForSelector(`text=Players (${2 + BOTS})`);
const bg = await host.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
check(bg === WANT_BG, `host screen uses the game's own palette (${bg})`);
await host.screenshot({ path: `${OUT}/${GAME}-host-lobby.png` });
await phones[0].screenshot({ path: `${OUT}/${GAME}-phone-lobby.png` });
const startBtn = host.locator("button:has-text('Start game')");
check(await startBtn.isEnabled(), "start button enabled with enough players");
await startBtn.click();

const fits = async (p, what) => { const s = await p.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight, document.documentElement.scrollWidth, window.innerWidth]); check(s[3] >= s[2] - 1, `${what}: no sideways scrolling`); return s; };
const shots = new Map(); let hostChecked = 0;
const end = Date.now() + 280000;
let final = false;
while (Date.now() < end && !final) {
  for (const p of phones) {
    try {
      const acted = await (AUTO[GAME] || (async () => false))(p);
      const key = p.label + "|" + (await p.locator("h2").first().innerText().catch(() => "")) + "|" + (await p.locator(".pk-big, canvas").count());
      const n = [...shots.keys()].filter((k) => k.startsWith(p.label)).length;
      if (!shots.has(key) && n < 8) { shots.set(key, 1); await fits(p, `${p.label} phone screen "${key.split("|")[1]}"`); await p.screenshot({ path: `${OUT}/${GAME}-${p.label}-${n}.png` }); }
      if (acted) await sleep(150);
    } catch (e) { if (!/Target closed|context or browser/.test(String(e))) errors.push(String(e).slice(0, 200)); }
  }
  const t = await host.innerText("body").catch(() => "");
  const k = "host|" + (await host.locator("h2").first().innerText().catch(() => ""));
  if (!shots.has(k) && [...shots.keys()].filter((x) => x.startsWith("host")).length < 8) {
    shots.set(k, 1);
    const s = await host.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
    check(s[0] <= s[1] + 2, `host screen "${k.split("|")[1]}" fits 16:9 without scrolling (${s[0]}/${s[1]})`);
    await host.screenshot({ path: `${OUT}/${GAME}-host-${[...shots.keys()].filter((x) => x.startsWith("host")).length}.png` });
  }
  if (/Final results/.test(t)) final = true;
  await sleep(300);
}
check(final, "the game ended on the final leaderboard");
await sleep(500);
check((await host.innerText("body")).includes("Rematch"), "host sees a Rematch button");
await host.screenshot({ path: `${OUT}/${GAME}-host-final.png` });
await phones[0].screenshot({ path: `${OUT}/${GAME}-phone-final.png` });
check(errors.length === 0, "no browser errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
await browser.close();
console.log(problems.length ? "\nPROBLEMS: " + problems.length : "\nAll good");
process.exit(problems.length ? 1 : 0);
