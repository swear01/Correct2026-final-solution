// Real-model reading test: drives the actual app (same prompts, tiling, parsing, checking)
// against real APIs, using simulated exam-room photos from tests/sim/gen.py.
//
//   python3 tests/sim/gen.py exam.pdf sim-out 1,4,5,6,9
//   ANTHROPIC_API_KEY=... [OPENAI_API_KEY=... GEMINI_API_KEY=... DEEPSEEK_API_KEY=...] \
//     node tests/readtest.js sim-out [easy|hard]
//
// Pages 1–5 are sent as question paper, 6–10 as "my answer sheet". Reports how well the
// handwriting was transcribed, how many reference answers the AI got, and whether every
// deliberately wrong student answer was flagged.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const dir = process.argv[2], variant = process.argv[3] || "hard";
if (!dir) { console.error("usage: node tests/readtest.js <sim-out-dir> [easy|hard]"); process.exit(2); }
const { truth, student } = JSON.parse(fs.readFileSync(path.join(dir, "truth.json"), "utf8"));
const KEYS = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, gemini: process.env.GEMINI_API_KEY, deepseek: process.env.DEEPSEEK_API_KEY };
if (!Object.values(KEYS).some(Boolean)) { console.error("set at least one of ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / DEEPSEEK_API_KEY"); process.exit(2); }
const SID = "B12901234";

function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, resp) => {
      let f = new URL(req.url, "http://x").pathname; if (f === "/") f = "/index.html";
      const p = path.join(ROOT, path.normalize(f));
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { resp.writeHead(404); return resp.end(); }
      resp.writeHead(200, { "content-type": p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : "application/octet-stream" });
      fs.createReadStream(p).pipe(resp);
    }).listen(0, "127.0.0.1", () => res(srv));
  });
}

(async () => {
  const srv = await serve();
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: process.env.NO_PROXY || process.env.no_proxy || "" } } : {});
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  p.on("pageerror", e => console.log("pageerror:", e.message));
  await p.goto(`http://127.0.0.1:${srv.address().port}/`);
  await p.evaluate(([keys, sid]) => {
    const cfg = {};
    for (const [k, v] of Object.entries(keys)) if (v) { localStorage.setItem("eai_key_" + k, v); cfg[k] = { on: true }; } else cfg[k] = { on: false };
    localStorage.setItem("eai_cfg", JSON.stringify(cfg));
    localStorage.setItem("eai_sid", JSON.stringify(sid));
  }, [KEYS, SID]);
  await p.reload();

  const files = fs.readdirSync(dir).filter(f => new RegExp(`^photo_p\\d+_${variant}\\.jpg$`).test(f)).sort((a, b) => +a.match(/\d+/) - +b.match(/\d+/));
  const t0 = Date.now();
  for (const f of files) {
    const pg = +f.match(/\d+/)[0], sheet = pg >= 6;
    await p.click(`#modeSeg [data-mode="${sheet ? "sheet" : "q"}"]`);
    await p.setInputFiles("#filePick", path.join(dir, f));
    console.log(`sent ${f} as ${sheet ? "my answer sheet" : "question paper"}`);
  }
  await p.click("header [data-tab=answers]");
  await p.waitForFunction(() => document.querySelectorAll("#answersGrid .st.run").length === 0 && document.querySelectorAll("#answersGrid .st").length > 0, null, { timeout: 15 * 60000, polling: 2000 });
  const secs = Math.round((Date.now() - t0) / 1000);

  const res = await p.evaluate(() => ({
    status: groups.map(g => ({ title: g.title, runs: g.runs.map(r => `${PROVIDERS[r.p].name}:${r.status}${r.err ? "(" + r.err + ")" : ""}:${Math.round(((r.t1 || 0) - (r.t0 || 0)) / 1000)}s`) })),
    ai: Object.fromEntries([...aiAnswers()].map(([q, l]) => [q, l.map(a => `${a.p}:${a.ans}`)])),
    stu: Object.fromEntries(groups.filter(g => g.type === "sheet").flatMap(g => [...ER.parseAnswers((g.runs.find(r => r.text) || {}).text || "")].map(([q, a]) => [q, a.ans]))),
    check: groups.filter(g => g.type === "sheet").flatMap(g => buildCheck(g) || []),
  }));
  const eq = (a, b) => p.evaluate(([a, b]) => ER.same(a, b), [a, b]);

  console.log("\n=== runs ==="); res.status.forEach(g => console.log(g.title, g.runs.join("  ")));
  console.log("\n=== handwriting transcription ===");
  let okT = 0, nT = 0;
  for (const [q, want] of Object.entries(student)) {
    if (+q <= 2) continue; nT++;
    const got = res.stu[q]; const ok = got !== undefined && await eq(got, want); okT += ok;
    console.log(`${ok ? "✓" : "✗"} Q${q}: wrote ${want}  read ${got ?? "(missing)"}`);
  }
  console.log("\n=== AI answers vs reference ===");
  let okA = 0, nA = 0;
  for (const [q, want] of Object.entries(truth)) {
    nA++; const got = res.ai[q] || []; const ok = got.length && await eq(got[0].split(":").slice(1).join(":"), want); okA += !!ok;
    console.log(`${ok ? "✓" : "✗"} Q${q}: ref ${want}  AI ${got.join(" | ") || "(none)"}`);
  }
  console.log("\n=== check verdicts ===");
  let okC = 0, nC = 0;
  for (const c of res.check) {
    if (!(c.q in student)) continue;
    const wrong = c.q in truth && !(await eq(student[c.q], truth[c.q]));
    const flagged = c.verdict === "bad" || c.verdict === "unsure";
    nC++; okC += wrong === flagged;
    console.log(`${wrong === flagged ? "✓" : "✗"} Q${c.q}: student ${wrong ? "WRONG" : "right"} → ${c.verdict}`);
  }
  console.log(`\nSUMMARY (${variant}, ${secs}s): transcription ${okT}/${nT}, AI answers ${okA}/${nA}, verdicts ${okC}/${nC}`);
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
