// Browser smoke test. Needs a running server: `npx wrangler dev --port 8799`, then `node e2e/smoke.mjs [baseUrl]`.
// Not part of `npm test` because it needs Playwright and a running Worker.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.argv[2] || "http://127.0.0.1:8799";
const problems = [];
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) problems.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const errors = [];
async function newPage(ctx) { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && !/ERR_TUNNEL|cdnjs/.test(m.text()) && errors.push(m.text())); return p; }

const { code, hostToken } = await (await fetch(BASE + "/api/rooms", { method: "POST", body: JSON.stringify({ gameId: "contract-check" }) })).json();
const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await hostCtx.addInitScript(([c, t]) => localStorage.setItem("pt-host-" + c, t), [code, hostToken]);
const host = await newPage(hostCtx);
await host.goto(`${BASE}/host/${code}`);

async function join(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const p = await newPage(ctx);
  await p.goto(`${BASE}/j/${code}`);
  await p.fill("input", name); await p.click("text=Join game");
  return p;
}
const ps = [await join("Ann"), await join("Ben"), await join("Cat")];
await host.waitForSelector("text=Players (3)");
check(true, "3 players joined in lobby");

// platform lobby theme: host lobby is the purple game theme, campaign panel is beige/green
const bg = await host.evaluate(() => getComputedStyle(document.body).backgroundColor);
check(bg === "rgb(42, 26, 74)", "host lobby body is the game purple (" + bg + ")");
await host.click("text=Campaign settings");
const dlg = await host.evaluate(() => getComputedStyle(document.querySelector(".campaign-dialog-panel")).backgroundColor);
check(dlg === "rgb(243, 235, 221)", "campaign dialog is platform beige (" + dlg + ")");
await host.click("text=Start campaign");
await host.waitForSelector("text=Next up: game 1 of 3");
check(true, "campaign label before game 1 reads 'Next up: game 1 of 3'");
await host.click("button:has-text('Start game')");
await ps[0].waitForSelector("text=+1 point");
for (let i = 0; i < 3; i++) { await ps[1].click("text=+1 point"); await ps[2].click("text=+1 point"); }
for (let i = 0; i < 10; i++) await ps[0].click("text=+1 point");
await host.waitForSelector("text=Test game results");
await sleep(400);
const panelText = await host.locator(".platform-panel.ctl").innerText();
check(/Game 1 of 3 finished/.test(panelText), "final screen label says 'Game 1 of 3 finished'");
check(!/undefined/.test(panelText), "no 'undefined' in standings");
check(/1\. Ann.*150/.test(panelText) && /2\. Ben.*145/.test(panelText) && /2\. Cat.*145/.test(panelText), "tie shares rank 2 and the averaged 145 points");
check(!/undefined/.test(await ps[0].innerText("body")), "player standings have no 'undefined'");

// host picks the next game from the platform panel
await host.selectOption(".platform-panel select", "inconvenient-truths");
await host.click("button:has-text('Next game')");
await host.waitForSelector("text=Next up: game 2 of 3");
check(true, "after Next game the label says 'Next up: game 2 of 3'");
check(await host.locator("text=Inconvenient Truths").count() > 0, "host lobby switched to Inconvenient Truths");

// late joiner gets median, then game 2 starts
const late = await join("Dee");
await host.waitForSelector("text=Players (4)");
await host.click("text=Add a bot (for testing)");
await host.click("button:has-text('Start game')");
await host.waitForSelector("text=Write a fake secret about", { timeout: 15000 }).catch(() => {});
await sleep(800);
const hostTxt = await host.innerText("body");
check(/Round 1 of/.test(hostTxt), "Inconvenient Truths host screen renders (Round 1 of ...)");
const lateTxt = await late.innerText("body");
check(/Game 2 of 3/.test(lateTxt), "player sees 'Game 2 of 3' while game 2 runs");
check(/Dee/.test(lateTxt) || /Dee/.test(await ps[0].innerText("body")), "late joiner is listed in standings");
await host.screenshot({ path: "/home/claude/tools/host-it.png" });
await ps[0].screenshot({ path: "/home/claude/tools/player-it.png" });
check(errors.length === 0, "no browser console/page errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
await browser.close();
if (problems.length) { console.log("\n" + problems.length + " problem(s)"); process.exit(1); }
console.log("\nAll good");
