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
// triage: the test says what the next photo is; page 1 carries the student-ID rule
// the rule comes back as code that the app runs in its sandbox worker (any rule shape works)
const RULE = { text: "N = 學號數字 × 213214321 mod 10^9；a_i = n_i mod 2；b_i = n_i mod 3",
  code: `const N = ((BigInt(sid.replace(/\\D/g, "")) * 213214321n) % 1000000000n).toString().padStart(9, "0");
    return [{ q: 3, name: "N", val: N }, { q: 4, name: "a", val: [...N].map(x => x % 2).join("") }, { q: 5, name: "b", val: [...N].map(x => x % 3).join("") }];`,
  example: { sid: "B00000001", vals: { N: "213214321" } } };
let nextPage = "q";
const TRIAGE = () => JSON.stringify(nextPage === "q"
  ? { type: "題目卷", questions: "1-99", context: "第 70–79 題的通道都是 BSC。", params: RULE }
  : { type: "答案卷", page: "9", retake: "下半部模糊", questions: "1-95", context: "", params: null });
// answers to the question paper (Q3–5 come from the ID rule, not the AI)
const Q = "### 72\n答案：\\(BSC(13/27)\\)\n信心：高\n\n### 77\n答案：BSC(7/12)\n信心：中\n\n### 89\n答案：0.5734\n信心：高\n\n### 90\n答案：0.5394\n信心：高\n\n### 92\n答案：0.4985\n信心：高\n\n### 99\n答案：看不清楚\n信心：低\n";
// what the student wrote (transcription of the answer sheet), with the answer-box layout
const SHEET = "### 3\n格式：9 格\n答案：847372114\n\n### 4\n答案：001110110\n\n### 5\n答案：211012121\n\n### 72\n格式：一行\n答案：BSC(14/27)\n\n### 77\n答案：BSC(5/12)\n\n### 89\n答案：0.5734\n\n### 90\n格式：4 格\n答案：（空白）\n\n### 92\n答案：0.4958\n\n### 95\n答案：0.43\n";
const FMT = "### 72\n答案：BSC( 13/27 )\n\n### 90\n答案：[0][5][3][9][4]\n";
const JUDGE = "### 77\n答案：BSC(5/12)\n信心：高\n註：學生對\n";

const sse = evs => evs.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const CORS = { "access-control-allow-origin": "*", "content-type": "text/event-stream" };
function pick(sys, user) {
  if (/考卷分類員/.test(sys)) return ["triage", TRIAGE()];
  if (/手寫辨識員/.test(sys)) return ["sheet", SHEET];
  if (/抄寫助理/.test(sys)) return ["fmt", FMT];
  if (/重算/.test(user)) return ["judge", JUDGE];
  return ["q", Q];
}
const chat = text => text.match(/[\s\S]{1,10}/g).map(t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join("") + "data: [DONE]\n\n";
async function mock(ctx, log, opts = {}) {
  let n529 = opts.fail529 ? 1 : 0;
  await ctx.route("https://api.anthropic.com/**", async r => {
    const body = JSON.parse(r.request().postData());
    const user = body.messages[0].content.filter(c => c.type === "text").map(c => c.text).join("\n");
    const sys = typeof body.system === "string" ? body.system : (body.system || []).map(s => s.text).join("");
    const [kind, text] = pick(sys, user);
    log.push({ p: "anthropic", kind, user, types: body.messages[0].content.map(c => c.type) });
    if (kind !== "triage" && n529-- > 0) { log.push({ p: "anthropic", kind: "529:" + kind }); return r.fulfill({ status: 529, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' }); }
    const evs = [{ type: "message_start", message: { model: body.model } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }];
    for (const ch of text.match(/[\s\S]{1,20}/g)) evs.push({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ch } });
    evs.push({ type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" });
    await r.fulfill({ status: 200, headers: CORS, body: sse(evs) });
  });
  await ctx.route("https://api.openai.com/**", async r => {
    const body = JSON.parse(r.request().postData());
    const u = body.input[0];
    const user = u.content.filter(c => c.type === "input_text").map(c => c.text).join("\n");
    const [kind, text] = pick(body.instructions, user);
    log.push({ p: "openai", kind, user, url: r.request().url(), effort: body.reasoning && body.reasoning.effort, tools: (body.tools || []).map(t => t.type), types: u.content.map(c => c.type) });
    const evs = [{ type: "response.created" }, { type: "response.code_interpreter_call.in_progress" }, { type: "response.code_interpreter_call_code.delta", delta: "print(1)" }];
    for (const ch of text.match(/[\s\S]{1,10}/g)) evs.push({ type: "response.output_text.delta", delta: ch });
    evs.push({ type: "response.completed", response: {} });
    await r.fulfill({ status: 200, headers: CORS, body: sse(evs) });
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
const rowsOf = p => p.evaluate(() => Object.fromEntries(boardState().rows.map(r => [r.q, r])));
const idle = p => p.waitForFunction(() => photos.every(x => x.type) && groups.length && !groups.some(g => g.runs.some(r => r.status === "run")), null, { timeout: 30000 });

(async () => {
  const srv = await serve(), base = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch();
  const img = await photoPng(b);
  const log = [];
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    window.__pub = [];
    window.AndroidBridge = { publish: j => window.__pub.push(j), serverInfo: () => JSON.stringify({ port: 8080, pin: "123456", ips: ["192.168.43.1", "10.61.12.241"], ifs: ["ap0", "wlan0"], kinds: ["ap", "wifi"], lastSeenMs: 800 }), copy() {} };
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

  // 1) question paper: triaged as such, ID rule read off the page, answered, one table by question number
  check("no mode buttons on the camera tab", !(await p.$("#modeSeg")));
  nextPage = "q";
  await p.setInputFiles("#filePick", { name: "q.png", mimeType: "image/png", buffer: img });
  await p.click("header [data-tab=answers]");
  await idle(p);
  let rows = await rowsOf(p);
  check("photo triaged as question paper", await p.evaluate(() => photos[0].type === "q"));
  check("ID rule read off the page → N computed exactly", rows[3] && rows[3].ans === "847372114" && rows[4].ans === "001110110" && rows[5].ans === "211012111", JSON.stringify(rows[3]));
  check("params table shows only the values, no rule text", !/213214321|規則|驗算/.test(await p.innerText("#paramTable")), await p.innerText("#paramTable"));
  check("answers in question order", JSON.stringify(Object.keys(rows).map(Number)) === "[3,4,5,72,77,89,90,92,99]", Object.keys(rows).join(","));
  check("LaTeX kept in answers, compared as text", rows[72].ans === "\\(BSC(13/27)\\)" && await p.evaluate(a => ER.plain(a), rows[72].ans) === "BSC(13/27)", rows[72].ans);
  check("unreadable question marked", rows[99].unclear);
  check("page sent whole (no split)", log.filter(l => l.types).every(l => /^\["(input_)?image","(input_)?text"\]$/.test(JSON.stringify(l.types))), JSON.stringify(log.filter(l => l.types).map(l => l.types)));
  const qReq = log.find(l => l.kind === "q");
  const gq = log.find(l => l.p === "openai" && l.kind === "q");
  check("GPT: Responses API with reasoning + code interpreter", gq && gq.url === "https://api.openai.com/v1/responses" && gq.effort === "medium" && gq.tools.join() === "code_interpreter" && gq.types.join() === "input_image,input_text", JSON.stringify(gq && { ...gq, user: "" }));
  check("question request carries params and shared context", /847372114/.test(qReq.user) && /都是 BSC/.test(qReq.user), qReq.user.slice(0, 200));

  // 2) answer sheet: same shutter, triaged as a sheet → transcription → verdicts → auto formatting
  await p.click("header [data-tab=shoot]");
  nextPage = "sheet";
  await p.setInputFiles("#filePick", { name: "s.png", mimeType: "image/png", buffer: img });
  check("sheet thumbnail marked ✍️", !!(await p.waitForSelector("#thumbs .thumb.sheet", { timeout: 10000 }).catch(() => null)));
  await p.click("header [data-tab=answers]");
  await p.waitForFunction(() => groups.some(g => g.type === "fmt" && g.runs[0].status === "done"), null, { timeout: 30000 });
  await p.waitForTimeout(400);
  rows = await rowsOf(p);
  const want = { 3: "ok", 4: "ok", 5: "bad", 72: "bad", 77: "bad", 89: "ok", 90: "blank", 92: "bad", 95: "noai" };
  for (const [q, v] of Object.entries(want)) check(`check Q${q} → ${v}`, rows[q] && rows[q].verdict === v, `got ${rows[q] && rows[q].verdict}`);
  const hit = log.find(l => /^529:/.test(l.kind)), k529 = hit && hit.kind.slice(4);
  check("529 overloaded was retried automatically", hit && log.some(l => l.p === "anthropic" && l.kind === k529), log.map(l => l.p + ":" + l.kind).join(","));
  check("transcription used one provider call", log.filter(l => l.kind === "sheet").length === 1);
  check("fixes rewritten in the answer-sheet layout", rows[90].copy === "[0][5][3][9][4]" && rows[72].copy === "BSC( 13/27 )", JSON.stringify(rows[90]));
  const fmtReq = log.find(l => l.kind === "fmt");
  check("format request lists the box layout", fmtReq && /4 格/.test(fmtReq.user) && /0\.5394/.test(fmtReq.user), fmtReq && fmtReq.user);
  check("photos spread over both providers", new Set(log.filter(l => l.kind !== "fmt").map(l => l.p)).size === 2, JSON.stringify(log.map(l => l.p + ":" + l.kind)));
  const rt = (await p.$$eval("#answersGrid .retake", xs => xs.map(x => x.innerText))).join("\n");
  check("unreadable page flagged for retake, with its printed page number", /重拍 答案卷 第 9 頁.*下半部模糊/.test(rt), rt);
  const miss = await p.evaluate(() => { const keep = photos.map(p => [p.page, p.total]); photos.forEach(p => { if (p.type === "q") { p.page = "3"; p.total = 4; } });
    const m = missingPages(); photos.forEach((p, i) => { [p.page, p.total] = keep[i]; }); return m; });
  check("question pages not photographed are listed", JSON.stringify(miss) === "[1,2,4]", JSON.stringify(miss));
  const keep = await p.evaluate(() => { const box = $("#answersGrid"), wide = "|" + "a|".repeat(80) + "\n|" + "---|".repeat(80) + "\n|" + "1|".repeat(80);
    ER.swap(box, `<table class="cmp"><tr><td class="q">5</td><td><div class="rx" style="max-width:200px">${ER.rich(wide)}</div></td></tr></table>`);
    box.querySelector(".rx").scrollLeft = 300;
    ER.swap(box, `<table class="cmp"><tr><td class="q">5</td><td><div class="rx" style="max-width:200px">${ER.rich(wide)}</div> </td></tr></table>`);
    const x = box.querySelector(".rx").scrollLeft; box.dataset.html = ""; renderAnswers(); return x; });
  check("a wide table keeps its scroll position when the board redraws", keep === 300, keep);
  const dis = await p.evaluate(() => { const q = boardState().rows.find(r => r.ans && !r.sid && r.conf === "高");
    if (!q) return "none";
    groups.push({ id: 998, title: "🔍 1", photoIds: [photos[0].id], photo: photos[0].id, override: true, runs: [{ status: "done", text: `### ${q.q}\n答案：不同的答案\n信心：高` }] });
    const r = boardState().rows.find(r => r.q === q.q); groups.pop(); return r.ans + "|" + r.conf; });
  check("an answer the second AI changed is marked medium (yellow)", dis === "不同的答案|中", dis);
  const fig = await p.evaluate(() => { const f = ER.edgeFig("00→00: 0；00→10: −4；01→00: 5；state 10 = −4"); return [(f.match(/<line/g) || []).length, /−4<\/tspan>/.test(f)]; });
  check("edge-list answers get a diagram", fig[0] === 3 && fig[1], JSON.stringify(fig));
  const multi = await p.evaluate(() => { const q = photos.find(x => x.type === "q"), keep = q.page; q.page = "3";
    const twin = { ...q, id: "twin", retake: "" }; photos.push(twin); const n = groups.length;
    answerPhoto(twin); const g = groups[n]; groups.splice(n); photos.pop(); q.page = keep;
    return g && g.photoIds.length === 2 && g.override && /同一頁/.test(g.scope) && /另一個 AI 的答案/.test(g.scope); });
  check("a second shot of the same page goes in one request with the first, plus its answers", multi);
  const gapHtml = await p.evaluate(() => ER.boardHTML({ rows: [1, 2, 5, 6, 9].map(q => ({ q, ans: "x" })), jobs: [], raw: [], retake: [], missing: [] }));
  check("skipped question numbers are listed", /沒有答案：3–4、7–8</.test(gapHtml), gapHtml.slice(0, 200));
  const shown = await p.evaluate(() => boardState().rows.filter(r => r.ans || r.copy).length);
  check("board lists only answered questions, no student column", (await p.$$("#answersGrid table.cmp tr")).length === shown && !(await p.$("#answersGrid td.stu")), shown);
  check("a question the student got wrong is shown in red", (await p.$$("#answersGrid tr.wrong")).length === (await p.evaluate(() => boardState().rows.filter(r => r.verdict === "bad" && (r.ans || r.copy)).length)) && (await p.$$("#answersGrid tr.wrong")).length > 0);
  const who = await p.evaluate(() => { $("#sname").value = "王小明"; return paramsText(); });
  check("name and ID go to the AI for the name/ID questions", /學生姓名：王小明/.test(who) && /學生學號：/.test(who), who);
  const rich = await p.evaluate(() => {
    const d = document.createElement("div");
    d.innerHTML = ER.rich("| s | e |\n|---|---|\n| 101 | $e_1$ |\n| 011 | 00100 |\n$$H=\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}$$\n```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><script>window.__x=1</script><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>\n```\n<img src=x onerror=\"window.__x=2\">");
    document.body.append(d);
    return { th: d.querySelectorAll("table.md th").length, td: d.querySelectorAll("table.md td").length, mtable: !!d.querySelector("math mtable"), fig: !!d.querySelector("img.fig"), raw: d.querySelectorAll("img").length, script: !!d.querySelector("script") };
  });
  await p.waitForTimeout(300);
  check("Markdown table, LaTeX matrix and SVG figure rendered", rich.th === 2 && rich.td === 4 && rich.mtable && rich.fig, JSON.stringify(rich));
  const sup = await p.evaluate(() => ER.rich("γ^12 + x^{n-1}"));
  check("γ^12 shown as a superscript", sup === "γ<sup>12</sup> + x<sup>n-1</sup>", sup);
  // answers are saved in IndexedDB and come back after a restart
  await p.waitForTimeout(1500);
  const saved = await p.evaluate(async () => [((await idb.get("groups")) || []).length, groups.length, !!localStorage.getItem("eai_groups")]);
  check("answers saved in IndexedDB, not localStorage", saved[0] === saved[1] && saved[0] > 0 && !saved[2], JSON.stringify(saved));
  const orphan = await p.evaluate(() => { const n = groups.length; groups.push({ id: 999, title: "📄 0", photoIds: ["gone"], runs: [{ status: "err" }] }); dropOrphans(); return groups.length === n; });
  check("a job whose photo was deleted is dropped", orphan);
  check("answer HTML is escaped, SVG cannot run script", rich.raw === 1 && !rich.script && !(await p.evaluate(() => window.__x)));

  // published to the computer viewer, without keys
  await p.waitForTimeout(1300);
  const pub = JSON.parse(await p.evaluate(() => window.__pub[window.__pub.length - 1]));
  check("board published to computer", pub.rows && pub.rows.length === 10 && pub.sheet);
  check("no API key in published state", !/sk-ant|sk-test/.test(JSON.stringify(pub)));
  check("server shows only the hotspot URL", /192\.168\.43\.1:8080/.test(await p.innerText("#pcDot")) && !/10\.61/.test(await p.innerText("#pcDot")));

  // 3) re-solve the disputed questions (computer command path); the re-solve overrides
  await p.evaluate(() => window.remoteCmd(JSON.stringify({ action: "judge" })));
  await p.waitForFunction(() => groups.some(g => g.override && g.runs[0].status === "done"), null, { timeout: 30000 });
  const jReq = log.find(l => l.kind === "judge");
  check("re-solve skips the ID-rule questions", jReq && !/第 5 題/.test(jReq.user) && /第 77 題/.test(jReq.user), jReq && jReq.user);
  rows = await rowsOf(p);
  check("after re-solve Q77 becomes ✓ (AI now agrees with the student)", rows[77].verdict === "ok", JSON.stringify(rows[77]));
  // the sandbox can't reach the network and gets stopped when it loops forever
  const sb = await p.evaluate(async () => [
    await sandbox("typeof fetch"),
    await sandbox("while(true){}", undefined, 500),
    await sandbox("return sid.length", "B1"),
    await sandbox("function(sid) { return sid.length; }", "B12"),
    await sandbox("function calc(sid) { return sid.length; }", "B123"),
    await sandbox("(sid) => sid.length", "B1234"),
    await sandbox("```js\nreturn function(sid) { return sid.length; };\n```", "B12345"),
  ]);
  check("sandbox: no network, infinite loop stopped, function mode", sb[0].text === "undefined" && !sb[1].ok && sb[2].text === "2" && sb[3].text === "3" && sb[4].text === "4" && sb[5].text === "5" && sb[6].text === "6", JSON.stringify(sb));
  // a rule saved by v1.10 (multiplier form) still works
  const old = await p.evaluate(async () => { store.set("paramRule", { N: { q: 3, mult: "213214321", mod: "1000000000" }, digits: [{ q: 4, name: "a", mod: 2, map: ["0", "1"] }] }); await refreshParams(); return computeParams().list; });
  check("v1.10 rule format still computed", old[0].val === "847372114" && old[1].val === "001110110", JSON.stringify(old));
  check("no page errors", errs.length === 0, errs.join("\n"));

  // 4) computer viewer renders the same board (state mocked)
  const pc = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const pcErr = []; pc.on("pageerror", e => pcErr.push(e.message));
  const cmds = [];
  await pc.route("**/state**", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, state: pub }) }));
  await pc.route("**/cmd", r => { cmds.push(r.request().postData()); r.fulfill({ status: 200, body: "ok" }); });
  await pc.goto(base + "viewer.html");
  await pc.waitForSelector("table.cmp tr", { timeout: 10000 });
  check("viewer shows the board", (await pc.$$eval("table.cmp tr", x => x.length)) === pub.rows.filter(r => r.ans || r.copy).length);
  check("viewer has no page errors", pcErr.length === 0, pcErr.join("\n"));

  // 5) OpenCode Go (endpoint, session header); Gemini with no free-tier quota (429 limit 0)
  //    fails at once and the job moves on to the next provider
  {
    const c5 = await b.newContext({ viewport: { width: 390, height: 844 } });
    const oc = [];
    await c5.route("https://opencode.ai/**", async r => {
      const body = JSON.parse(r.request().postData());
      const sys = body.messages[0].content, user = body.messages[1].content.filter(c => c.type === "text").map(c => c.text).join("");
      const toolMsg = body.messages.find(m => m.role === "tool");
      oc.push({ url: r.request().url(), auth: r.request().headers()["authorization"], session: r.request().headers()["x-opencode-session"], model: body.model, types: body.messages[1].content.map(c => c.type), detail: body.messages[1].content.some(c => c.image_url && "detail" in c.image_url), tools: (body.tools || []).map(t => t.function.name), toolResult: toolMsg && toolMsg.content });
      const [kind, text] = pick(sys, user);
      if (kind === "q" && body.tools && !toolMsg) {   // first round: ask to run code
        const call = { index: 0, id: "call_1", type: "function", function: { name: "js", arguments: JSON.stringify({ code: "12901234n * 317171717n % 1000000000n" }) } };
        return r.fulfill({ status: 200, headers: CORS, body: `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] })}\n\ndata: [DONE]\n\n` });
      }
      await r.fulfill({ status: 200, headers: CORS, body: chat(text) });
    });
    await c5.addInitScript(() => { const f = window.fetch; window.__gem = 0; window.fetch = (u, o) => { if (String(u).includes("generativelanguage")) window.__gem++; return f(u, o); }; });
    await c5.route("https://generativelanguage.googleapis.com/**", async r => {
      await r.fulfill({ status: 429, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED",
        message: "You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-4-neon\nPlease retry in 40s." } }) });
    });
    const p5 = await c5.newPage(); const e5 = []; p5.on("pageerror", e => e5.push(e.message));
    await p5.goto(base);
    await p5.evaluate(() => {
      localStorage.setItem("eai_key_opencode", "oc-test"); localStorage.setItem("eai_key_gemini", "AIza-test");
      localStorage.setItem("eai_cfg", JSON.stringify({ anthropic: { on: false }, opencode: { on: true }, gemini: { on: true } }));
    });
    await p5.reload();
    nextPage = "q";
    await p5.setInputFiles("#filePick", { name: "q.png", mimeType: "image/png", buffer: img });
    await idle(p5);
    const o = oc.find(x => x.types.length) || {};
    check("OpenCode Go: endpoint, bearer key, model, session header", o.url === "https://opencode.ai/inference/go/openai/v1/chat/completions" && o.auth === "Bearer oc-test" && o.model === "hy4-flash" && /^ses_examai_/.test(o.session || ""), JSON.stringify(o));
    const tr = oc.find(x => x.toolResult);
    check("OpenCode's js tool ran in the sandbox", tr && tr.toolResult === "539198778", JSON.stringify(oc.map(x => [x.tools, x.toolResult])));
    check("OpenCode: image sent whole, without detail", JSON.stringify(o.types) === '["image_url","text"]' && !o.detail, JSON.stringify(o));
    const st = await p5.evaluate(() => ({ done: groups.every(g => g.runs[0].status === "done"), gem: window.__gem, rows: boardState().rows.length }));
    check("Gemini 429 limit 0: not retried, job moved to OpenCode", st.done && st.rows > 0 && st.gem <= 2, JSON.stringify(st));
    // a Vertex AI key (not AIza…) goes to the Vertex express endpoint, same body
    const vx = [];
    await c5.route("https://aiplatform.googleapis.com/**", async r => {
      vx.push({ url: r.request().url(), key: r.request().headers()["x-goog-api-key"], body: r.request().postData() || "" });
      await r.fulfill({ status: 200, headers: CORS, body: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] })}\n\n` });
    });
    const vOut = await p5.evaluate(async () => {
      keys.set("gemini", "AQ.vertex-test"); let t = "";
      await PROVIDER_RUN.gemini({ system: "s", parts: [], text: "OK?", cfg: cfg.gemini, onText: x => t += x, onThink() {} });
      return t;
    });
    check("Vertex key → aiplatform endpoint", vOut === "OK" && vx[0] && vx[0].url === "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse" && vx[0].key === "AQ.vertex-test", JSON.stringify(vx));
    // 🔁 re-run: goes to the other provider (Gemini, as OpenCode answered), carries the previous
    // answers, and the old answers stay on screen meanwhile
    const before = await p5.evaluate(() => boardState().rows.length);
    vx.length = 0;
    await p5.click("header [data-tab=answers]");
    await p5.click('[data-a="rerun"]');
    const during = await p5.evaluate(() => boardState().rows.length);
    await idle(p5);
    const rq = vx.find(x => /另一個 AI 的答案/.test(x.body));
    check("re-run: other provider, previous answers sent, old answers kept", rq && /\\n\d+\. /.test(rq.body) && during === before && before > 0, JSON.stringify({ before, during, n: vx.length, b: (vx[0] || {}).body && vx[0].body.slice(-300) }));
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
      localStorage.setItem("eai_sid", JSON.stringify("B12901234"));
    });
    await p6.reload(); await p6.click("header [data-tab=settings]");
    const grab = async btn => { const [d] = await Promise.all([p6.waitForEvent("download"), p6.click(btn)]); return { name: d.suggestedFilename(), json: JSON.parse(fs.readFileSync(await d.path(), "utf8")) }; };
    const plain = await grab("#btnExport"), withK = await grab("#btnExportKeys");
    check("export without keys has no key", !("keys" in plain.json) && !/sk-ant-exp|oc-exp/.test(JSON.stringify(plain.json)), JSON.stringify(plain.json).slice(0, 300));
    check("export keeps settings", plain.json.cfg.gemini.model === "gemini-4-hydrogen" && plain.json.sid === "B12901234");
    check("export with keys has the keys", withK.json.keys.anthropic === "sk-ant-exp" && withK.json.keys.opencode === "oc-exp" && withK.name.includes("with-keys"), JSON.stringify(withK.json.keys));
    await c6.close();

    const c7 = await b.newContext({ viewport: { width: 390, height: 844 } });
    const p7 = await c7.newPage(); const msgs = []; p7.on("pageerror", e => e6.push(e.message));
    p7.on("dialog", d => { msgs.push(d.message()); d.accept(); });
    await p7.goto(base);
    await p7.evaluate(() => localStorage.setItem("eai_key_openai", "sk-keep"));
    await p7.reload(); await p7.click("header [data-tab=settings]");
    await Promise.all([p7.waitForEvent("load"), p7.setInputFiles("#importPick", { name: "s.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(withK.json)) })]);
    const st = await p7.evaluate(() => ({ a: keys.get("anthropic"), o: keys.get("opencode"), keep: keys.get("openai"), g: cfg.gemini, sid: document.querySelector("#sid").value, tab: !document.querySelector("#tab-settings").classList.contains("hidden") }));
    check("import reads keys from the file", st.a === "sk-ant-exp" && st.o === "oc-exp" && /2 把 key/.test(msgs.join()), JSON.stringify(st) + msgs.join());
    check("import keeps keys the file doesn't have", st.keep === "sk-keep");
    check("import restores settings", st.g.model === "gemini-4-hydrogen" && st.g.endpoint === "vertex" && st.g.on && st.sid === "B12901234" && st.tab, JSON.stringify(st));
    await p7.fill("#importText", "{nope"); await p7.click("#btnImportText");
    check("bad pasted settings rejected", /JSON/.test(await p7.innerText("body")));
    check("no page errors (settings)", e6.length === 0, e6.join("\n"));
    await c7.close();
  }

  await b.close(); srv.close();
  console.log(fails ? `${fails} failed` : "all e2e tests passed");
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
