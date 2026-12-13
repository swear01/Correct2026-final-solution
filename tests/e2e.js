// End-to-end test of the web app with mocked AI APIs (no keys, no network).
// Run: node tests/e2e.js   (needs the `playwright` package and a Chromium)
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
let fails = 0;
const check = (what, ok, extra = "") => { console.log((ok ? "ok   " : "FAIL ") + what + (ok ? "" : "  " + extra)); if (!ok) fails++; };

// ---------- mocked model output ----------
const Q = { // answers to the question paper
  claude: "### 3\n答案：847372114\n信心：高\n\n### 5\n答案：211012111\n信心：高\n\n### 72\n答案：BSC(13/27)\n信心：高\n\n### 77\n答案：BSC(7/12)\n信心：中\n\n### 89\n答案：0.5734\n信心：高\n\n### 90\n答案：0.5394\n信心：高\n\n### 92\n答案：0.4985\n信心：高\n",
  gpt:    "### 3\n答案：847372114\n信心：高\n### 5\n答案：211012111\n信心：高\n### 72\n答案：BSC(13/27)\n信心：高\n### 77\n答案：BSC(5/12)\n信心：低\n### 89\n答案：0.57340\n信心：高\n### 90\n答案：0.5394\n信心：高\n### 92\n答案：0.4985\n信心：高\n",
};
// what the student wrote (transcription of the answer sheet)
const SHEET = "### 3\n答案：847372114\n\n### 4\n答案：001110110\n\n### 5\n答案：211012121\n\n### 72\n答案：BSC(14/27)\n\n### 77\n答案：BSC(5/12)\n\n### 89\n答案：0.5734\n\n### 90\n答案：（空白）\n\n### 92\n答案：0.4958\n\n### 95\n答案：0.43\n";
const JUDGE = "### 5\n答案：211012111\n信心：高\n註：學生錯\n\n### 72\n答案：BSC(13/27)\n信心：高\n註：學生錯\n\n### 77\n答案：BSC(7/12)\n信心：高\n註：學生錯\n\n### 92\n答案：0.4985\n信心：高\n註：學生錯\n";

const sse = evs => evs.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const CORS = { "access-control-allow-origin": "*", "content-type": "text/event-stream" };
function pick(body, sys, user, who) {
  if (/手寫辨識員/.test(sys)) return SHEET;
  if (/重算/.test(user)) return JUDGE;
  return Q[who];
}
async function mock(ctx, log, opts = {}) {
  let n529 = opts.fail529 ? 1 : 0;
  await ctx.route("https://api.anthropic.com/**", async r => {
    const body = JSON.parse(r.request().postData());
    const user = body.messages[0].content.filter(c => c.type === "text").map(c => c.text).join("\n");
    const sys = typeof body.system === "string" ? body.system : (body.system || []).map(s => s.text).join("");
    log.push({ p: "anthropic", sheet: /手寫辨識員/.test(sys), judge: /重算/.test(user), types: body.messages[0].content.map(c => c.type), speed: body.speed ?? null });
    if (n529-- > 0) return r.fulfill({ status: 529, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' });
    const text = pick(body, sys, user, "claude");
    const evs = [{ type: "message_start", message: { model: body.model } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }];
    for (const ch of text.match(/[\s\S]{1,20}/g)) evs.push({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ch } });
    evs.push({ type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" });
    await r.fulfill({ status: 200, headers: CORS, body: sse(evs) });
  });
  await ctx.route("https://api.openai.com/**", async r => {
    const body = JSON.parse(r.request().postData());
    const sys = body.messages.find(m => m.role === "system" || m.role === "developer");
    const sysText = sys ? (typeof sys.content === "string" ? sys.content : JSON.stringify(sys.content)) : "";
    const u = body.messages.find(m => m.role === "user");
    const user = typeof u.content === "string" ? u.content : u.content.filter(c => c.type === "text").map(c => c.text).join("\n");
    log.push({ p: "openai", sheet: /手寫辨識員/.test(sysText), judge: /重算/.test(user) });
    const text = pick(body, sysText, user, "gpt");
    const s = text.match(/[\s\S]{1,10}/g).map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join("") + "data: [DONE]\n\n";
    await r.fulfill({ status: 200, headers: CORS, body: s });
  });
}

function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, resp) => {
      let f = decodeURIComponent(new URL(req.url, "http://x").pathname); if (f === "/") f = "/index.html";
      const p = path.join(ROOT, path.normalize(f));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { resp.writeHead(404); return resp.end(); }
      resp.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(resp);
    }).listen(0, "127.0.0.1", () => res(srv));
  });
}

async function photoPng(b) { // a plain "page" image to upload
  const p = await b.newPage({ viewport: { width: 600, height: 840 } });
  await p.setContent('<body style="margin:0;background:#fff;font:20px serif"><p style="padding:40px">❶ 3. N = ? ❷ 5. b = ?</p></body>');
  const buf = await p.screenshot({ type: "png" }); await p.close(); return buf;
}

(async () => {
  const srv = await serve(), base = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch();
  const img = await photoPng(b);
  const log = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    window.__pub = [];
    window.AndroidBridge = { publish: j => window.__pub.push(j), serverInfo: () => JSON.stringify({ port: 8080, pin: "123456", ips: ["192.168.43.1"], lastSeenMs: 800 }), copy() {} };
  });
  await mock(ctx, log, { fail529: true });
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto(base);
  await p.evaluate(() => {
    localStorage.setItem("eai_key_anthropic", "sk-ant-test"); localStorage.setItem("eai_key_openai", "sk-test");
    localStorage.setItem("eai_cfg", JSON.stringify({ openai: { on: true } }));
    localStorage.setItem("eai_sid", JSON.stringify("B12901234"));
  });
  await p.reload();

  // 1) question paper → both providers answer, compared side by side
  await p.setInputFiles("#filePick", { name: "q.png", mimeType: "image/png", buffer: img });
  await p.click("header [data-tab=answers]");
  await p.waitForFunction(() => document.querySelectorAll("#answersGrid .st.done").length >= 2, null, { timeout: 30000 });
  const rows = await p.$$eval("table.cmp tr", t => t.map(r => r.className + "|" + r.innerText.replace(/\s+/g, " ")));
  check("question paper: 7 questions compared", rows.length === 8, rows.join("\n"));
  check("question paper: Q77 flagged as providers differ", rows.some(r => r.startsWith("differ|77")), rows.join("\n"));
  check("question paper: 0.5734 = 0.57340 counts as agree", rows.some(r => r.startsWith("agree|89")), rows.join("\n"));
  check("529 overloaded was retried automatically", log.filter(l => l.p === "anthropic").length >= 2);
  check("fast mode is off by default", log.filter(l => l.p === "anthropic").every(l => l.speed === null));
  check("page is split into 2 tiles", JSON.stringify(log.find(l => l.p === "anthropic").types) === '["image","image","text"]', JSON.stringify(log[0]));

  // 2) my answer sheet → transcription by one provider → check card
  await p.click("header [data-tab=shoot]");
  await p.click('#modeSeg [data-mode="sheet"]');
  check("sheet-mode hint shown", await p.isVisible("#modeHint"));
  await p.setInputFiles("#filePick", { name: "s.png", mimeType: "image/png", buffer: img });
  check("sheet thumbnail marked ✍️", !!(await p.waitForSelector("#thumbs .thumb.sheet", { timeout: 10000 }).catch(() => null)));
  await p.click("header [data-tab=answers]");
  await p.waitForSelector("table.chk tr.bad", { timeout: 30000 });
  check("transcription used only one provider", log.filter(l => l.sheet).length === 1 && log.find(l => l.sheet).p === "anthropic");
  const chk = Object.fromEntries(await p.$$eval("table.chk tr[class]", t => t.map(r => [r.querySelector(".q").textContent, r.className])));
  const want = { 3: "ok", 4: "ok", 5: "bad", 72: "bad", 77: "unsure", 89: "ok", 90: "blank", 92: "bad", 95: "noai" };
  for (const [q, v] of Object.entries(want)) check(`check Q${q} → ${v}`, chk[q] === v, `got ${chk[q]}`);
  const order = await p.$$eval("table.chk tr[class]", t => t.map(r => r.className));
  check("mistakes listed first", order[0] === "bad" && order.indexOf("ok") > order.lastIndexOf("bad"), order.join(","));
  check("blank row shows the AI answer to copy", (await p.innerText("table.chk tr.blank")).includes("0.5394"));

  // published to the computer viewer, without keys
  await p.waitForTimeout(1300);
  const pub = JSON.parse(await p.evaluate(() => window.__pub[window.__pub.length - 1]));
  const sheetSnap = pub.groups.find(g => g.check);
  check("check card published to computer", !!sheetSnap && sheetSnap.check.length === 9);
  check("no API key in published state", !/sk-ant|sk-test/.test(JSON.stringify(pub)));

  // 3) re-solve the disputed questions (computer command path)
  await p.evaluate(id => window.remoteCmd(JSON.stringify({ action: "judge", id })), sheetSnap.id);
  await p.waitForFunction(() => [...document.querySelectorAll("#answersGrid h2")].some(h => h.textContent.startsWith("🤖")), null, { timeout: 10000 });
  await p.waitForFunction(() => { const c = [...document.querySelectorAll("#answersGrid .card")].find(e => e.querySelector("h2").textContent.startsWith("🤖")); return c && c.querySelectorAll(".st.done").length >= 2; }, null, { timeout: 30000 });
  const judgeReq = log.filter(l => l.judge);
  check("re-solve sent to both providers", judgeReq.length === 2);
  await p.waitForTimeout(600);
  const after = await p.$eval("table.chk", t => Object.fromEntries([...t.querySelectorAll("tr[class]")].map(r => [r.querySelector(".q").textContent, r.className])));
  check("after re-solve Q77 becomes ❌ (both AIs now say 7/12)", after["77"] === "bad", JSON.stringify(after));

  check("no page errors", errs.length === 0, errs.join("\n"));

  // 4) computer viewer renders the same check card (state mocked)
  const pc = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const pcErr = []; pc.on("pageerror", e => pcErr.push(e.message));
  const cmds = [];
  await pc.route("**/state**", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, state: pub }) }));
  await pc.route("**/cmd", r => { cmds.push(r.request().postData()); r.fulfill({ status: 200, body: "ok" }); });
  await pc.goto(base + "viewer.html");
  await pc.fill("#pin", "123456");
  await pc.waitForSelector("table.chk tr.bad", { timeout: 10000 });
  check("viewer shows check card", (await pc.$$eval("table.chk tr.bad", x => x.length)) === 3);
  await pc.click('[data-a="judge"]'); await pc.waitForTimeout(300);
  check("viewer judge button sends command", cmds.some(c => JSON.parse(c).action === "judge"));
  check("viewer has no page errors", pcErr.length === 0, pcErr.join("\n"));

  // 5) DeepSeek through OpenCode answers; Gemini on a model with no free-tier quota (429 limit 0)
  //    fails at once with a clear hint instead of burning the automatic retries
  {
    const c5 = await b.newContext({ viewport: { width: 390, height: 844 } });
    const oc = [];
    await c5.route("https://opencode.ai/**", async r => {
      const body = JSON.parse(r.request().postData());
      oc.push({ url: r.request().url(), auth: r.request().headers()["authorization"], model: body.model, types: body.messages[1].content.map(c => c.type), detail: body.messages[1].content.some(c => c.image_url && "detail" in c.image_url) });
      const s = Q.gpt.match(/[\s\S]{1,10}/g).map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join("") + "data: [DONE]\n\n";
      await r.fulfill({ status: 200, headers: CORS, body: s });
    });
    await c5.route("https://generativelanguage.googleapis.com/**", async r => {
      await r.fulfill({ status: 429, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED",
        message: "You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-4-neon\nPlease retry in 40s." } }) });
    });
    // count at the page's fetch(): Chromium may replay an intercepted request on its own
    await c5.addInitScript(() => { const f = window.fetch; window.__gem = 0; window.fetch = (u, o) => { if (String(u).includes("generativelanguage")) window.__gem++; return f(u, o); }; });
    const p5 = await c5.newPage(); const e5 = []; p5.on("pageerror", e => e5.push(e.message));
    await p5.goto(base);
    await p5.evaluate(() => {
      localStorage.setItem("eai_key_opencode", "oc-test"); localStorage.setItem("eai_key_gemini", "AIza-test");
      localStorage.setItem("eai_cfg", JSON.stringify({ anthropic: { on: false }, opencode: { on: true }, gemini: { on: true } }));
    });
    await p5.reload();
    await p5.setInputFiles("#filePick", { name: "q.png", mimeType: "image/png", buffer: img });
    await p5.click("header [data-tab=answers]");
    await p5.waitForFunction(() => document.querySelectorAll("#answersGrid .st.done").length >= 1 && document.querySelectorAll("#answersGrid .st.err").length >= 1, null, { timeout: 30000 });
    const o = oc[0] || {};
    check("OpenCode: endpoint, bearer key, model", o.url === "https://opencode.ai/inference/openai/v1/chat/completions" && o.auth === "Bearer oc-test" && o.model === "deepseek-v4.1-flash", JSON.stringify(o));
    check("OpenCode: images sent without detail", JSON.stringify(o.types) === '["image_url","image_url","text"]' && !o.detail, JSON.stringify(o));
    await p5.waitForTimeout(500);
    const gemFetches = await p5.evaluate(() => window.__gem);
    check("Gemini 429 limit 0 is not retried", gemFetches === 1, `${gemFetches} fetches`);
    const gErr = await p5.innerText("#answersGrid");
    check("Gemini 429 limit 0 explains the free tier", /gemini-4-hydrogen/.test(gErr), gErr.slice(0, 400));
    // a Vertex AI key (not AIza…) goes to the Vertex express endpoint, same body
    const vx = [];
    await c5.route("https://aiplatform.googleapis.com/**", async r => {
      vx.push({ url: r.request().url(), key: r.request().headers()["x-goog-api-key"] });
      await r.fulfill({ status: 200, headers: CORS, body: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] })}\n\n` });
    });
    const vOut = await p5.evaluate(async () => {
      keys.set("gemini", "AQ.vertex-test"); let t = "";
      await PROVIDER_RUN.gemini({ system: "s", parts: [], text: "OK?", cfg: cfg.gemini, onText: x => t += x, onThink() {} });
      return t;
    });
    check("Vertex key → aiplatform endpoint", vOut === "OK" && vx[0] && vx[0].url === "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse" && vx[0].key === "AQ.vertex-test", JSON.stringify(vx));
    check("no page errors (OpenCode/Gemini)", e5.length === 0, e5.join("\n"));
    await c5.close();
  }

  // 6) settings export (with / without keys) → import on a fresh device
  {
    const c6 = await b.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const p6 = await c6.newPage(); const e6 = []; p6.on("pageerror", e => e6.push(e.message));
    p6.on("dialog", d => d.accept());
    await p6.goto(base);
    await p6.evaluate(() => {
      localStorage.setItem("eai_key_anthropic", "sk-ant-exp"); localStorage.setItem("eai_key_opencode", "oc-exp");
      localStorage.setItem("eai_cfg", JSON.stringify({ gemini: { on: true, model: "gemini-4-hydrogen", endpoint: "vertex" } }));
      localStorage.setItem("eai_sid", JSON.stringify("B12901234")); localStorage.setItem("eai_notes", JSON.stringify("記號依講義"));
    });
    await p6.reload(); await p6.click("header [data-tab=settings]");
    const grab = async btn => { const [d] = await Promise.all([p6.waitForEvent("download"), p6.click(btn)]); return { name: d.suggestedFilename(), json: JSON.parse(fs.readFileSync(await d.path(), "utf8")) }; };
    const plain = await grab("#btnExport"), withK = await grab("#btnExportKeys");
    check("export without keys has no key", !("keys" in plain.json) && !/sk-ant-exp|oc-exp/.test(JSON.stringify(plain.json)), JSON.stringify(plain.json).slice(0, 300));
    check("export keeps settings", plain.json.cfg.gemini.model === "gemini-4-hydrogen" && plain.json.sid === "B12901234" && plain.json.notes === "記號依講義");
    check("export with keys has the keys", withK.json.keys.anthropic === "sk-ant-exp" && withK.json.keys.opencode === "oc-exp" && withK.name.includes("with-keys"), JSON.stringify(withK.json.keys));
    await c6.close();

    const c7 = await b.newContext({ viewport: { width: 390, height: 844 } });
    const p7 = await c7.newPage(); const msgs = []; p7.on("pageerror", e => e6.push(e.message));
    p7.on("dialog", d => { msgs.push(d.message()); d.accept(); });
    await p7.goto(base);
    await p7.evaluate(() => localStorage.setItem("eai_key_openai", "sk-keep"));
    await p7.reload(); await p7.click("header [data-tab=settings]");
    await Promise.all([p7.waitForEvent("load"), p7.setInputFiles("#importPick", { name: "s.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(withK.json)) })]);
    const st = await p7.evaluate(() => ({ a: keys.get("anthropic"), o: keys.get("opencode"), keep: keys.get("openai"), g: cfg.gemini, sid: document.querySelector("#sid").value, notes: document.querySelector("#notes").value, tab: !document.querySelector("#tab-settings").classList.contains("hidden") }));
    check("import reads keys from the file", st.a === "sk-ant-exp" && st.o === "oc-exp" && /2 把 key/.test(msgs.join()), JSON.stringify(st) + msgs.join());
    check("import keeps keys the file doesn't have", st.keep === "sk-keep");
    check("import restores settings", st.g.model === "gemini-4-hydrogen" && st.g.endpoint === "vertex" && st.g.on && st.sid === "B12901234" && st.notes === "記號依講義" && st.tab, JSON.stringify(st));
    await p7.fill("#importText", "{nope"); await p7.click("#btnImportText");
    check("bad pasted settings rejected", /JSON/.test(await p7.innerText("body")));
    check("no page errors (settings)", e6.length === 0, e6.join("\n"));
    await c7.close();
  }

  await b.close(); srv.close();
  console.log(fails ? `${fails} failed` : "all e2e tests passed");
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
