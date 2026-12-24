"use strict";
const { test, after } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), net = require("node:net"), http = require("node:http"), path = require("node:path"), { spawn, execFileSync } = require("node:child_process");
const { Exam, makeBatches, range, readSpots, readMarks, gridMarks, bare } = require("./exam"), { tooOld } = require("./claude"), { toText, download } = require("./notes"), Scan = require("./scan");

test("batches keep a question group together", () => {
  const g = q => q >= 4 && q <= 9 ? 4 : q;
  assert.deepEqual(makeBatches([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], g, 5), [[1, 2, 3], [4, 5, 6, 7, 8, 9], [10]]);
  assert.equal(range([3, 1, 2, 7]), "1–3、7");
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "desk-test-")), log = path.join(tmp, "log"), PORT = 18090 + process.pid % 1000;
fs.writeFileSync(log, "");
const srv = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ANTHROPIC_API_KEY: "must-not-leak", OPENAI_API_KEY: "must-not-leak", DESK_CODEX: path.join(__dirname, "fake-codex.js"), DESK_DATA: tmp, DESK_PORT: PORT, DESK_NO_OPEN: "1", DESK_CLAUDE: path.join(__dirname, "fake-claude.js"), FAKE_LOG: log } });
after(async () => { const gone = new Promise(r => srv.once("exit", r)); srv.kill(); await gone; fs.rmSync(tmp, { recursive: true, force: true }); });
const base = `http://localhost:${PORT}`, calls = () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
let cookie;
const req = (p, o = {}) => fetch(base + p, { redirect: "manual", ...o, headers: { cookie } });
const act = c => req("/do", { method: "POST", body: JSON.stringify(c) });
const photo = (id, j) => req("/photo/" + id, { method: "PUT", body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(JSON.stringify(j))]) });
async function until(ok) {
  for (let i = 0; i < 100; i++) {
    const r = (await req("/events")).body.getReader(), s = JSON.parse(new TextDecoder().decode((await r.read()).value).slice(6)); r.cancel();
    if (ok(s)) return s;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail("timed out");
}
const settled = s => s.rows.length && !s.jobs.length && s.rows.every(r => r.st === "done");

test("a restart brings back the student-ID parameters and answers with them", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exam-test-")), file = path.join(dir, "log"), old = { ...process.env };
  fs.writeFileSync(file, ""); fs.writeFileSync(path.join(dir, "x"), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("{}")]));
  Object.assign(process.env, { DESK_CLAUDE: path.join(__dirname, "fake-claude.js"), FAKE_LOG: file });
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ photos: [{ id: "x", mime: "image/jpeg", st: "ok", type: "question", page: "1", qs: [{ q: 2, g: 2 }, { q: 3, g: 3 }] }], rows: { 2: { ans: "old", conf: "高", st: "done" } }, started: 1, params: null, paramRule: "N = sid" }));
  const e = new Exam({ dir, config: { sid: "B1", name: "" }, opts: { workers: 2, batch: 5, check: false }, onChange() {} });
  e.resume();
  for (let i = 0; i < 200 && !(e.rows[2].ans === "A2" && e.rows[3]?.ans === "A3"); i++) await new Promise(r => setTimeout(r, 50));
  const asks = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l).ask);
  assert.equal(asks.length, 2);                                      // the parameters first, then every question once
  assert.match(asks[1], /N = 000000007[\s\S]*請回答第 2–3 題/);
  e.close(); process.env = old; fs.rmSync(dir, { recursive: true, force: true });
});

test("a worker is shown the photos its questions are on and can open the rest; a retake replaces the blurry photo", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exam-test-")), file = path.join(dir, "log"), old = { ...process.env };
  fs.writeFileSync(file, "");
  Object.assign(process.env, { DESK_CLAUDE: path.join(__dirname, "fake-claude.js"), FAKE_LOG: file });
  const e = new Exam({ dir, config: { sid: "", name: "" }, opts: { workers: 1, batch: 1, check: false, notes: path.join(dir, "notes") }, onChange() {} });
  const add = (id, j) => e.addPhoto(id, "image/jpeg", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(JSON.stringify(j))]));
  const until = async ok => { while (!ok()) await new Promise(r => setTimeout(r, 20)); };
  assert.equal(e.notes(e.folder()), "");                              // nothing downloaded
  fs.mkdirSync(path.join(dir, "notes")); assert.equal(e.notes(e.folder()), "");
  for (const f of ["1130.md", "1207.md", ".DS_Store"]) fs.writeFileSync(path.join(dir, "notes", f), "x");
  add("rules", { type: "question", page: "1", questions: [{ q: 1, g: 1 }] });
  add("blurry", { type: "question", page: "2", questions: [{ q: 2, g: 2 }], retake: "glare" });
  add("group", { type: "question", page: "3", questions: [{ q: 3, g: 2 }] });
  add("sheet", { type: "sheet", page: "4", questions: [{ q: 3, g: 3 }] });
  await until(() => e.photos.every(p => p.st === "ok"));
  assert.match(e.view().warn.join(), /重拍/);
  add("sharp", { type: "question", page: "2", questions: [{ q: 2, g: 2 }] });
  await until(() => e.photos.every(p => p.st === "ok"));
  assert.deepEqual(e.photos.map(p => p.id), ["rules", "group", "sheet", "sharp"]);
  assert.deepEqual(e.view().warn, []);
  e.redo([3]);
  await until(() => e.rows[1]?.st === "done" && e.rows[3]?.st === "done");
  const c = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l)).find(c => /請回答第 2–3 題/.test(c.ask));
  assert.equal(c.imgs, 3);                                           // its group's pages and its place on the answer sheet
  assert.deepEqual(c.files, ["1.jpg", "notes"]);
  assert.match(c.ask, /notes：1130\.md、1207\.md（/);
  assert.match(c.ask, /1\.jpg：題目卷 第 1 頁，第 1 題/);
  e.close(); process.env = old; fs.rmSync(dir, { recursive: true, force: true });
});

test("lecture notebooks become text; a broken one is skipped and folders are left out", () => {
  const cells = [{ cell_type: "markdown", source: ["# Trellis\n", "text"] }, { cell_type: "code", source: "f(1)", outputs: [{ text: ["42\n"] }, { data: { "image/png": "xx" } }] }, { cell_type: "code", source: "" }];
  const want = "# Trellis\ntext\n\n```python\nf(1)\n```\n輸出：\n42\n", dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-test-")), repo = path.join(dir, "repo"), out = path.join(dir, "notes");
  assert.equal(toText(JSON.stringify({ cells })), want);
  fs.mkdirSync(path.join(repo, "1213"), { recursive: true });
  for (const f of ["1207.ipynb", "週一.ipynb", "1213/answers.ipynb"]) fs.writeFileSync(path.join(repo, f), JSON.stringify({ cells }));
  fs.writeFileSync(path.join(repo, "bad.ipynb"), "{}");
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { stdio: "ignore" });
  git("init"); git("add", "."); git("commit", "-m", "x");
  assert.equal(download("file://" + repo, out), 2);
  assert.throws(() => download("file://" + path.join(dir, "none"), out));
  assert.deepEqual(fs.readdirSync(out).sort(), ["1207.md", "週一.md"]);      // still there after a failed update
  fs.rmSync(dir, { recursive: true, force: true });
});

test("positions that make no sense are dropped", () => {
  assert.deepEqual(readSpots("1 字 10 20 30 40\n2 圖 50 50 50 60\n9 字 1 1 2 2\n3 格 1 1 2 2", [1, 2, 3]), { 1: { fig: false, box: [10, 20, 30, 40] } });
  assert.deepEqual(readSpots("4 格 2 2 100 100 300 100 300 200 100 220", [4]), { 4: { fig: true, box: [100, 100, 300, 220], grid: [2, 2, 100, 100, 300, 100, 300, 200, 100, 220] } });
  assert.deepEqual(readMarks('ok {"t":[[1,2,"a"],[1,"?","b"],[1,2,""]],"l":[[1,2,3]],"o":null}'), { t: [[1, 2, "a"]], l: [], o: [] });
  for (const bad of ["no", '{"t":[]}']) assert.throws(() => readMarks(bad));
});

test("a photographed page is found, straightened and evened out", () => {
  const q = [[0.2, 0.1], [0.9, 0.2], [0.8, 0.9], [0.1, 0.8]], unit = [[0, 0], [1, 0], [1, 1], [0, 1]], to = Scan.quadMap(q, unit), back = Scan.quadMap(unit, q);
  q.forEach((p, i) => to(...p).forEach((v, k) => assert.ok(Math.abs(v - unit[i][k]) < 1e-9)));
  to(...back(0.3, 0.6)).forEach((v, k) => assert.ok(Math.abs(v - [0.3, 0.6][k]) < 1e-9));
  assert.ok(Scan.good(q) && !Scan.good([q[0], q[2], q[1], q[3]]) && !Scan.good(null) && !Scan.good([[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]]));
  const w = 100, h = 140, g = Uint8Array.from({ length: w * h }, (_, i) => { const x = i % w, y = Math.floor(i / w); return x >= 20 && x < 80 && y >= 14 && y < 126 ? 200 : 60; });
  Scan.findPaper(g, w, h).flat().forEach((v, i) => assert.ok(Math.abs(v - [0.2, 0.1, 0.8, 0.1, 0.8, 0.9, 0.2, 0.9][i]) < 0.02));
  const px = new Uint8ClampedArray(200 * 100 * 4).fill(255); for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) px.fill((x === 50 || x === 150 ? 0.2 : 1) * (240 - x * 0.4), (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
  Scan.whiten(px, 200, 100); const at = x => px[(50 * 200 + x) * 4];
  assert.ok([10, 100, 190].every(x => at(x) > 235) && at(50) < 30 && at(150) < 30);      // the shadowed side is as white, ink stays dark
});

test("an answer does not repeat the question", () => {
  assert.equal(bare("最早可解出的 packet = 第 5 個"), "第 5 個");
  for (const s of ["N = 5", "第 5 個", "$x=1$ 時 y = 2", "甲 = 1\n乙 = 2", "若 n = 1 時成立"]) assert.equal(bare(s), s);
});

test("a table is put into its printed grid", () => {
  // photographed from the side: the middle of the sheet is nearer to the small, far end
  const far = gridMarks("| a | b |\n|---|---|\n| 1 | 2 |", [1, 2, 0, 0, 900, 300, 900, 600, 0, 900]).t;
  assert.ok(far[0][0] > 300 && far[1][0] > 740 && far.every(p => Math.abs(p[1] - 450) < 1), JSON.stringify(far));
  const at = [2, 2, 100, 100, 300, 100, 300, 200, 100, 200], put = a => gridMarks(a, at)?.t;
  assert.deepEqual(put("| | |\n|---|---|\n| 0 | −i |\n| i | 0 |"), [[150, 125, "0"], [250, 125, "−i"], [150, 175, "i"], [250, 175, "0"]]);
  assert.deepEqual(put("| 1 | **3** |\n|---|---|\n| **4** | 0 |"), [[250, 125, "3"], [150, 175, "4"]]);      // the rest is printed
  assert.deepEqual(put("| | x | y |\n|---|---|---|\n| a | 1 | 2 |\n| b | 3 | 4 |").map(t => t[2]), ["1", "2", "3", "4"]);
  for (const no of ["7", "| 1 | 2 |\n|---|---|", "| 1 | 2 |\n| 3 | 4 |\nand\n| 1 | 2 |"]) assert.equal(put(no), undefined);
});

test("a claude without the sandbox settings is refused", () => {
  assert.deepEqual(["2.1.353", "1.9.999", undefined, "2.1.354", "2.2.0", "3.0.0"].map(tooOld), [true, true, true, false, false, false]);
});

test("one exam, start to finish", async () => {
  await new Promise(r => srv.stdout.once("data", r));
  const key = JSON.parse(fs.readFileSync(path.join(tmp, "config.json"))).key;
  assert.equal((await fetch(base + "/")).status, 403);
  assert.equal((await fetch(base + "/?k=wrong")).status, 403);
  const login = c => fetch(base + "/login", { method: "POST", redirect: "manual", body: new URLSearchParams({ c }) });
  assert.equal((await login("nope")).status, 403);
  const { code } = JSON.parse(fs.readFileSync(path.join(tmp, "config.json")));
  const opened = await fetch(`${base}/?k=${key}`), typed = await login(code);
  assert.equal(opened.status, 200); assert.equal(typed.status, 303);
  cookie = opened.headers.get("set-cookie").split(";")[0];
  assert.equal(typed.headers.get("set-cookie").split(";")[0], cookie);
  assert.equal((await req("/")).status, 200);
  assert.equal((await req("/photo/notimage1", { method: "PUT", body: "hello" })).status, 415);

  // Another device is a camera: it can send photos, but gets no answers and no controls.
  const ip = Object.values(os.networkInterfaces()).flat().find(a => a.family === "IPv4" && !a.internal)?.address;
  if (ip) {
    const asPhone = (method, p, body) => new Promise((ok, no) => http.request({ host: "127.0.0.1", localAddress: ip, port: PORT, path: p, method, headers: { cookie } }, r => {
      let s = ""; r.on("data", d => { s += d; if (p === "/events") { ok([r.statusCode, s]); r.destroy(); } }); r.on("end", () => ok([r.statusCode, s])); r.on("error", no);
    }).on("error", no).end(body));
    assert.match((await asPhone("GET", "/"))[1], /phone\.js/);
    assert.deepEqual(Object.keys(JSON.parse((await asPhone("GET", "/events"))[1].slice(6))), ["photos", "warn"]);
    assert.equal((await asPhone("POST", "/do", '{"a":"start"}'))[0], 403);
    for (const p of ["/connect", "/desk.js"]) assert.equal((await asPhone("GET", p))[0], 403);
    assert.equal((await asPhone("PUT", "/photo/from-phone", Buffer.from([0xff, 0xd8, 0xff, 0x7b, 0x7d])))[0], 204);
    await until(s => s.photos[0]?.id === "from-phone" && s.photos[0].st !== "run");
    assert.equal((await asPhone("DELETE", "/photo/from-phone"))[0], 204);
  }
  assert.match(await (await req("/")).text(), /desk\.js/);

  await act({ a: "me", sid: "B1", name: "王小明" });
  // question 3 is described on the question paper and its grid is on the answer sheet
  await photo("photo-1", { type: "question", page: "1", questions: [{ q: 1, g: 1 }, { q: 2, g: 2 }, { q: 3, g: 3 }], params: "N = sid" });
  await photo("photo-2", { type: "sheet", page: "3", questions: [{ q: 1 }, { q: 2 }, { q: 3 }, { q: 5 }] });
  await photo("photo-2", {});                                     // a retried upload is not a second photo
  let s = await until(s => s.photos.length === 2 && s.photos.every(p => p.st === "ok") && s.rows.length);
  assert.deepEqual(s.warn, ["沒拍到第 2 頁", "沒拍到題目：5"]);
  await act({ a: "start" });
  s = await until(s => settled(s) && s.rows.length === 4);
  const solve = calls().filter(c => !c.index && /請回答/.test(c.ask));
  assert.ok(solve.length && solve.every(c => (c.imgs === 2 || /第 5 題/.test(c.ask)) && c.ask.includes("N = 000000007") && c.ask.includes("姓名：王小明")));    // question paper and answer sheet together
  // what Claude refuses is done by Codex, without the user's own settings or an API key
  const cx = calls().filter(c => c.codex); assert.equal(cx.length, 2);      // the first one fails and is tried again
  assert.deepEqual([cx[1].imgs, cx[1].sandbox, cx[1].alone, cx[1].key, cx[1].web, cx[1].shell], [1, true, true, false, false, false]); assert.match(cx[1].ask, /第 3 題/);
  assert.ok(calls().filter(c => !c.codex).every(c => !c.key && c.sandbox.enabled && c.sandbox.failIfUnavailable && !c.sandbox.allowUnsandboxedCommands && c.sandbox.filesystem.denyRead.includes(os.homedir())));
  assert.equal(s.rows.find(r => r.q === 1).ans, "N = 000000007");
  assert.equal(s.rows.find(r => r.q === 3).cmp, "不同");
  // each answer has its place on the answer sheet; the one with a printed grid is drawn into it
  assert.deepEqual(s.rows.map(r => [r.q, r.at.photo, r.at.fig, r.at.box[1]]), [[1, "photo-2", false, 100], [2, "photo-2", false, 200], [3, "photo-2", true, 300], [5, "photo-2", false, 500]]);
  assert.deepEqual(s.rows.map(r => r.marks), [null, null, { st: "done", t: [[200, 350, "7"]], l: [[200, 350, 1000, 350]], o: [] }, null]);
  const r5 = s.rows.find(r => r.q === 5);
  assert.deepEqual([r5.ans, r5.conf, r5.checked], ["A5x", "中", true]);         // unsure → second look

  // the missing page arrives late: only its questions are answered again, now with both of their pages
  const before = calls().length;
  await photo("photo-3", { type: "question", page: "2", questions: [{ q: 5, g: 5 }, { q: 6, g: 6 }] });
  s = await until(s => settled(s) && s.rows.length === 5);
  assert.deepEqual(s.warn, []);
  assert.match(calls().slice(before).find(c => !c.index).ask, /請回答第 5–6 題/);
  assert.equal(calls().slice(before).find(c => !c.index).imgs, 2);

  await act({ a: "ask", text: "why?" });
  s = await until(s => s.asks[0]?.st === "done");
  assert.equal(s.asks[0].ans, "reply");
  await act({ a: "me", sid: "", name: "王小明" });                    // no ID: its parameters go away
  s = await until(s => settled(s) && !s.rows.some(r => r.param));
  assert.match(s.warn.join(), /請填學號/);
  const raw = net.connect(PORT, "localhost"); raw.end("GET // HTTP/1.1\r\nHost: x\r\n\r\n");
  await new Promise(r => raw.on("close", r).resume());
  assert.equal((await req("/")).status, 200);                         // a broken request does not stop the server

  for (let i = 0; i < 3; i++) await act({ a: "new" });               // within one second: still separate exams
  s = await until(s => !s.photos.length);
  assert.equal(s.rows.length, 0);
});

test("long formulas are split only where they can wrap", () => {
  const seen = [], vm = require("node:vm"), ctx = vm.createContext({ katex: { renderToString: s => { seen.push(s); return ""; } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../render.js"), "utf8") + ";globalThis.ER = ER", ctx);
  const parts = t => { seen.length = 0; ctx.ER.rich(`$${t}$`); return seen.map(s => s.replace(/^\{\}/, "").trim()); };
  assert.deepEqual(parts("a+b=c"), ["a", "+b", "=c"]);
  assert.deepEqual(parts("2\\pi+1"), ["2\\pi", "+1"]);
  for (const whole of ["W^+", "W^-", "x\\not\\equiv y", "-1", "f(a=b)", "\\left\\|a=b\\right\\|"]) assert.deepEqual(parts(whole), [whole]);
});
