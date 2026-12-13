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
    window.__exports = [];
    window.AndroidBridge = { publish: j => window.__pub.push(j), serverInfo: () => JSON.stringify({ port: 8080, pin: "123456", ips: ["192.168.43.1"], lastSeenMs: 800 }), copy() {}, exportSettings: (name, json) => window.__exports.push({ name, json }) };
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

  // 3.5) settings export / import (including keys) + Vertex AQ. key routing
  await p.click("header [data-tab=settings]");
  await p.click('#tab-settings details summary:has-text("課程筆記")');
  await p.fill("#notes", "G_N row order note");
  await p.fill("#tStart", "11:25");
  await p.fill("#tEnd", "11:55");
  await p.click("#btnExportSettings");
  const exported = await p.evaluate(() => window.__exports[window.__exports.length - 1]);
  check("settings export passes filename & json", !!exported && exported.name === "exam-ai-settings.json");
  const parsedExport = exported ? JSON.parse(exported.json) : {};
  check("exported settings contain keys, cfg, sid, notes, times", parsedExport.format === "exam-ai-settings" && parsedExport.keys && parsedExport.keys.anthropic === "sk-ant-test" && parsedExport.keys.openai === "sk-test" && parsedExport.cfg && parsedExport.cfg.openai && parsedExport.cfg.openai.on === true && parsedExport.sid === "B12901234" && parsedExport.notes === "G_N row order note" && parsedExport.tStart === "11:25" && parsedExport.tEnd === "11:55", exported ? exported.json : "(none)");

  // clear keys & settings, verify invalid JSON doesn't clobber existing state
  await p.evaluate(() => {
    localStorage.setItem("eai_key_anthropic", "keep-me");
    localStorage.removeItem("eai_key_openai");
    localStorage.setItem("eai_sid", JSON.stringify(""));
    localStorage.setItem("eai_notes", JSON.stringify("before-import"));
    localStorage.setItem("eai_tStart", JSON.stringify("10:00"));
    localStorage.setItem("eai_tEnd", JSON.stringify("10:30"));
    localStorage.setItem("eai_cfg", JSON.stringify({ openai: { on: false } }));
  });
  await p.reload();
  await p.click("header [data-tab=settings]");
  await p.setInputFiles("#settingsFile", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{not valid") });
  await p.waitForFunction(() => document.body.textContent.includes("設定檔格式錯誤"), null, { timeout: 5000 });
  check("invalid JSON keeps existing key", await p.evaluate(() => localStorage.getItem("eai_key_anthropic")) === "keep-me");

  // dismiss overwrite confirm keeps existing keys and settings untouched
  if (exported) {
    p.once("dialog", d => d.dismiss());
    await p.setInputFiles("#settingsFile", { name: "exam-ai-settings.json", mimeType: "application/json", buffer: Buffer.from(exported.json) });
    await p.waitForFunction(() => document.body.textContent.includes("已取消匯入"), null, { timeout: 5000 });
    const kept = await p.evaluate(() => ({
      ant: localStorage.getItem("eai_key_anthropic"),
      notes: $("#notes").value,
      cfgOpenaiOn: JSON.parse(localStorage.getItem("eai_cfg")).openai.on,
    }));
    check("declining overwrite keeps existing keys and settings", kept.ant === "keep-me" && kept.notes === "before-import" && kept.cfgOpenaiOn === false, JSON.stringify(kept));

    // import valid exported JSON (confirm overwrite) and verify all fields restored
    p.once("dialog", d => d.accept());
    await p.setInputFiles("#settingsFile", { name: "exam-ai-settings.json", mimeType: "application/json", buffer: Buffer.from(exported.json) });
    await p.waitForFunction(() => document.querySelector("#notes") && document.querySelector("#notes").value === "G_N row order note", null, { timeout: 5000 });
  }
  const restored = await p.evaluate(() => ({
    ant: localStorage.getItem("eai_key_anthropic"),
    oai: localStorage.getItem("eai_key_openai"),
    sid: $("#sid").value,
    notes: $("#notes").value,
    tStart: $("#tStart").value,
    tEnd: $("#tEnd").value,
    params: $("#paramTable").innerText,
    cfgOpenaiOn: JSON.parse(localStorage.getItem("eai_cfg")).openai.on,
  }));
  check("imported settings restore keys, cfg, sid, params, notes, times", restored.ant === "sk-ant-test" && restored.oai === "sk-test" && restored.cfgOpenaiOn === true && restored.sid === "B12901234" && restored.notes === "G_N row order note" && restored.tStart === "11:25" && restored.tEnd === "11:55" && restored.params.includes("3 N"), JSON.stringify(restored));

  // Vertex AQ. key routes to aiplatform.googleapis.com
  const vertexReqs = [];
  await ctx.route("https://aiplatform.googleapis.com/**", async r => {
    vertexReqs.push({ url: r.request().url(), key: r.request().headers()["x-goog-api-key"] });
    const ev = { candidates: [{ content: { role: "model", parts: [{ text: "OK" }] } }] };
    await r.fulfill({ status: 200, headers: CORS, body: `data: ${JSON.stringify(ev)}\n\n` });
  });
  const gemCard = p.locator("#provBox .prov", { hasText: "Gemini" });
  await gemCard.locator("[data-key]").fill("AQ.vertex-test-key");
  await gemCard.locator("[data-test]").click();
  await p.waitForFunction(() => [...document.querySelectorAll("#provBox .prov [data-out]")].some(e => e.textContent.includes("✅")), null, { timeout: 10000 });
  const vertexModel = vertexReqs.length === 1 ? (vertexReqs[0].url.match(/\/models\/([^:?]+)/) || [])[1] : "";
  const expectedModel = parsedExport.cfg && parsedExport.cfg.gemini ? parsedExport.cfg.gemini.model : undefined;
  check("Gemini AQ. key calls aiplatform.googleapis.com", vertexReqs.length === 1 && vertexReqs[0].url.startsWith("https://aiplatform.googleapis.com/v1/publishers/google/models/") && !!expectedModel && vertexModel === expectedModel && vertexReqs[0].url.includes(":streamGenerateContent?alt=sse") && !vertexReqs[0].url.includes("generativelanguage.googleapis.com") && vertexReqs[0].key === "AQ.vertex-test-key", JSON.stringify(vertexReqs));
  check("no page errors after settings & vertex tests", errs.length === 0, errs.join("\n"));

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

  await b.close(); srv.close();
  console.log(fails ? `${fails} failed` : "all e2e tests passed");
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
