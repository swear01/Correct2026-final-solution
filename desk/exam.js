"use strict";
// The whole exam is one shared state. Each photo is indexed on arrival (which questions, which
// kind of page); then many Claude workers answer a few questions each. A worker is shown every
// photo its questions are on, so a question can span the question paper and the answer sheet;
// the other photos are files in its folder, which it opens itself when it needs them.
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), os = require("node:os");
const { runClaude } = require("./claude"), { list } = require("./notes");
const PROMPT = require("./prompts");

const ER = vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../render.js"), "utf8") + ";ER");

// Consecutive questions, about `size` per batch, without splitting a question group (up to 12).
function makeBatches(qs, groupOf, size) {
  const groups = [];
  for (const q of [...qs].sort((a, b) => a - b)) {
    const g = groupOf(q), last = groups.at(-1);
    if (last && last.g === g && last.qs.length < 12) last.qs.push(q); else groups.push({ g, qs: [q] });
  }
  const out = [];
  for (const { qs } of groups) {
    const last = out.at(-1);
    if (last && last.length + qs.length <= size) last.push(...qs); else out.push([...qs]);
  }
  return out;
}

const range = qs => {
  const out = [];
  for (const q of [...qs].sort((a, b) => a - b)) { const l = out.at(-1); if (l && l[1] === q - 1) l[1] = q; else out.push([q, q]); }
  return out.map(([a, b]) => a === b ? `${a}` : `${a}–${b}`).join("、");
};

const KIND = { question: "題目卷", sheet: "答案卷", both: "題目卷兼答案卷" };

class Exam {
  constructor({ dir, config, opts, onChange }) {
    this.dir = dir; this.config = config; this.opts = opts; this.onChange = onChange;
    this.cwd = fs.mkdtempSync(path.join(os.tmpdir(), "exam-desk-"));
    this.photos = []; this.rows = {}; this.asks = []; this.jobs = []; this.queue = []; this.running = 0; this.seq = 0;
    this.started = 0; this.params = null; this.paramRule = ""; this.dirtyQs = new Set();
    fs.mkdirSync(dir, { recursive: true });
    try { Object.assign(this, JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"))); } catch {}
    for (const r of Object.values(this.rows)) if (r.st !== "done") Object.assign(r, { st: "err", job: 0 });
    for (const a of this.asks) if (a.st === "run") a.st = "err";
  }
  // Work interrupted by a restart picks up again
  resume() {
    for (const p of this.photos) if (p.st !== "ok") this.index(p);
    if (this.paramRule && !this.params) this.solveParams();
    if (this.started) { for (const p of this.photos) for (const { q } of p.qs) if (!this.rows[q]) this.dirtyQs.add(q); for (const [q, r] of Object.entries(this.rows)) if (r.st === "err") this.dirtyQs.add(+q); this.pump(); }
  }
  changed() {
    if (this.closed) return;
    this.onChange();
    clearTimeout(this.saveT); this.saveT = setTimeout(() => this.save(), 400);
  }
  save() {
    const { photos, rows, asks, started, params, paramRule, seq } = this, f = path.join(this.dir, "state.json");
    fs.writeFileSync(f + ".tmp", JSON.stringify({ photos, rows, asks, started, params, paramRule, seq })); fs.renameSync(f + ".tmp", f);
  }
  close() {
    this.closed = true; clearTimeout(this.saveT); clearTimeout(this.pumpT);
    for (const j of this.jobs) j.ctrl.abort();
    this.save(); fs.rmSync(this.cwd, { recursive: true, force: true });
  }

  // ---------- Claude jobs ----------
  job(title, run, urgent) {
    const j = { id: ++this.seq, title, ctrl: new AbortController(), t0: 0 };
    return new Promise((res, rej) => {
      this.jobs.push(j);
      this.queue[urgent ? "unshift" : "push"]({ j, run, res, rej });
      this.next();
    });
  }
  next() {
    while (this.running < this.opts.workers && this.queue.length) {
      const { j, run, res, rej } = this.queue.shift();
      this.running++; j.t0 = Date.now();
      (async () => {
        for (let n = 1; ; n++) {
          try { return await run(j); }
          catch (e) {
            const busy = /rate.?limit|temporar|overload/i.test(e.message);       // too many at once, not a used-up plan
            if (j.ctrl.signal.aborted || n >= (busy ? 5 : 3) || (!busy && /limit|login|authenticat|找不到|請更新/i.test(e.message))) throw e;
            await new Promise(r => setTimeout(r, n * (busy ? 3000 : 1500)));
          }
        }
      })().then(res, rej).finally(() => { console.log(`${j.title}：${((Date.now() - j.t0) / 1000).toFixed(1)} 秒`); this.running--; this.jobs = this.jobs.filter(x => x !== j); this.next(); this.changed(); });
    }
    this.changed();
  }
  file(p) { return path.join(this.dir, p.id); }
  block(p) {
    this.b64 ??= new Map();                                             // every worker sends every photo
    if (!this.b64.has(p.id)) this.b64.set(p.id, fs.readFileSync(this.file(p)).toString("base64"));
    const data = this.b64.get(p.id);
    return { type: p.mime === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: p.mime, data } };
  }
  // The photos these questions need. Sending all of them to every worker is slow on a phone hotspot.
  pick(qs) {
    const want = new Set(qs), groups = new Set();
    for (const p of this.photos) for (const x of p.qs) if (want.has(x.q)) groups.add(x.g);
    return this.photos.filter(p => p.qs.some(x => want.has(x.q) || groups.has(x.g)));
  }
  // The rest of the exam goes into the worker's folder, with a list of what is where.
  rest(photos, dir) {
    const list = this.photos.flatMap((p, i) => {
      if (photos.includes(p)) return [];
      const name = `${i + 1}.${p.mime.split("/")[1].replace("jpeg", "jpg")}`;
      fs.copyFileSync(this.file(p), path.join(dir, name), fs.constants.COPYFILE_FICLONE);
      return `${name}：${KIND[p.type] || "未分類"}${p.page ? ` 第 ${p.page} 頁` : ""}，${p.qs.length ? `第 ${range(new Set(p.qs.map(x => x.q)))} 題` : "沒有題號"}`;
    });
    return list.length ? `其他照片（在 ${dir}）：\n${list.join("\n")}\n\n` : "";
  }
  // Same bytes first, so workers with the same pages hit the prompt cache.
  images(photos = this.photos) {
    const out = photos.flatMap(p => [{ type: "text", text: `照片 ${this.photos.indexOf(p) + 1}：${KIND[p.type] || "未分類"}${p.page ? ` 第 ${p.page} 頁` : ""}` }, this.block(p)]);
    if (out.length) out.at(-1).cache_control = { type: "ephemeral" };
    return out;
  }
  // The lecture notes from notes.js, if any: a worker searches them when the photos are not enough.
  notes(dir) {
    const to = path.join(dir, "notes");
    try { fs.cpSync(this.opts.notes, to, { recursive: true }); } catch { return ""; }   // none downloaded: answer without them
    return list(to).length ? `課程講義的文字檔在 ${to}：${list(to).join("、")}（檔名是上課日期）。${PROMPT.NOTES}\n\n` : "";
  }
  // Each worker gets its own scratch folder: they all like to write a.py
  folder() { return fs.mkdtempSync(path.join(this.cwd, "w")); }
  claude(j, o) { return runClaude({ model: this.opts.model, effort: this.opts.effort, signal: j.ctrl.signal, ...o, cwd: o.cwd || this.folder() }); }

  // ---------- photos ----------
  addPhoto(id, mime, buf) {
    if (this.photos.some(p => p.id === id)) return;                       // an upload retried after a lost reply
    fs.writeFileSync(path.join(this.dir, id), buf);
    const p = { id, mime, st: "run", type: "", page: "", retake: "", qs: [] };
    this.photos.push(p); this.index(p);
  }
  removePhoto(id) {
    const p = this.photos.find(x => x.id === id); if (!p) return;
    this.photos = this.photos.filter(x => x !== p); fs.rmSync(this.file(p), { force: true }); this.b64?.delete(id);
    this.changed(); this.pump();
  }
  reread(id) { const p = this.photos.find(x => x.id === id && x.st === "err"); if (p) this.index(p); }
  async index(p) {
    p.st = "run"; this.changed();
    try {
      const f = await this.job("讀照片", j => this.claude(j, { system: PROMPT.INDEX, model: this.opts.indexModel, effort: "low", stallMs: 30000, content: [this.block(p), { type: "text", text: "只輸出 JSON。" }] })
        .then(r => { try { return JSON.parse(r.text.match(/\{[\s\S]*\}/)[0]); } catch { throw new Error("讀不出題號"); } }), true);
      p.type = ["question", "sheet", "both"].includes(f.type) ? f.type : "question";
      p.page = /^\d{1,2}$/.test(f.page) ? String(+f.page) : ""; p.retake = String(f.retake ?? "");
      p.qs = (Array.isArray(f.questions) ? f.questions : []).map(x => ({ q: +x.q, g: +x.g || +x.q })).filter(x => Number.isInteger(x.q) && x.q > 0 && x.q < 1000);
      p.st = "ok";
      if (!this.photos.includes(p)) return;
      // a page taken again replaces the unreadable one
      if (!p.retake) for (const o of this.photos.filter(o => o !== p && o.retake && o.type === p.type && o.page === p.page && (o.qs.length || o.page) && o.qs.every(x => p.qs.some(y => y.q === x.q)))) this.removePhoto(o.id);
      if (f.params && !this.paramRule.includes(f.params)) { this.paramRule += (this.paramRule ? "\n" : "") + f.params; this.solveParams(); }
      for (const { q } of p.qs) this.dirtyQs.add(q);
      // a late page may be the figure or definition an answer was missing, even with no question number on it
      if (this.started) for (const [q, r] of Object.entries(this.rows)) if (!r.param && r.st === "done" && (r.conf === "低" || /看不清/.test(r.ans))) this.dirtyQs.add(+q);
    } catch (e) { p.st = "err"; p.err = e.message; }
    this.changed(); this.pump();
  }
  // Personal parameters start as soon as the rule is seen, usually before the last photo is taken.
  async solveParams() {
    if (!this.paramRule) return;
    if (!this.config.sid) {                                             // the ID was cleared: its parameters are gone too
      this.paramRun = this.params = null; this.paramErr = "";
      for (const [q, r] of Object.entries(this.rows)) if (r.param) delete this.rows[q];
      return this.changed();
    }
    const run = this.paramRun = {};
    this.params = null; this.paramErr = ""; this.changed();
    try {
      const r = await this.job("學號參數", j => this.claude(j, { system: PROMPT.PARAMS, effort: "low", bash: true,
        content: [...this.images(), { type: "text", text: `學號：${this.config.sid}\n規則：\n${this.paramRule}` }] }), true);
      if (this.paramRun !== run) return;
      this.params = [...ER.parseAnswers(r.text)].map(([q, a]) => ({ q, ans: a.ans, conf: a.conf }));
      if (!this.params.length) throw new Error("算不出學號參數");
      if (this.started) this.markAll();                                 // answers so far did not have these parameters
      for (const a of this.params) this.rows[a.q] = { ans: a.ans, conf: a.conf, note: "", cmp: "", st: "done", job: 0, param: true, ok: this.rows[a.q]?.ok };
    } catch (e) { if (this.paramRun !== run) return; this.paramErr = e.message; }
    this.paramRun = null; this.changed(); this.pump();
  }
  setConfig(c) {
    const old = { ...this.config }; Object.assign(this.config, c);
    // answers that spell out the old name or ID, or had none to use
    const changed = [["name", /自己填|姓名/], ["sid", /自己填|學號/]].filter(([k]) => this.config[k] !== old[k]);
    if (this.started && changed.length) this.redo(Object.keys(this.rows).map(Number).filter(q => changed.some(([k, re]) => re.test(this.rows[q].ans) || (old[k] && this.rows[q].ans.includes(old[k])))));
    if (this.config.sid === old.sid) return this.changed();
    // every answer may depend on the parameters
    if (this.paramRule) { if (this.started) this.markAll(); this.solveParams(); }
    this.changed();
  }

  // ---------- answering ----------
  markAll() { for (const p of this.photos) for (const { q } of p.qs) this.dirtyQs.add(q); }
  start() { if (!this.started) { this.started = Date.now(); this.markAll(); } this.pump(); this.changed(); }
  redo(qs) { if (!this.started) this.started = Date.now(); qs.forEach(q => this.dirtyQs.add(q)); if (this.paramErr) this.solveParams(); this.pump(); }
  // Photos arriving close together are answered together.
  pump() { clearTimeout(this.pumpT); if (!this.closed) this.pumpT = setTimeout(() => this.dispatch(), 300); }
  dispatch() {
    if (!this.started || this.photos.some(p => p.st === "run") || this.paramRun) return;
    const paramQs = new Set((this.params || []).map(x => x.q));
    if (!this.photos.length) return;
    const qs = [...this.dirtyQs].filter(q => !paramQs.has(q)); this.dirtyQs.clear();
    if (!qs.length) return;
    const g = new Map();
    for (const kind of ["sheet", "both", "question"]) for (const p of this.photos) if (p.type === kind) for (const x of p.qs) g.set(x.q, x.g);
    for (const b of makeBatches(qs, q => g.get(q) ?? q, this.opts.batch)) this.solve(b);
  }
  async solve(qs, check = false) {
    const prev = new Map(qs.map(q => [q, this.rows[q]]));
    const mine = {};                                                    // later jobs for a question win
    this.owner ??= new Map(); qs.forEach(q => this.owner.set(q, mine));
    const own = q => this.owner.get(q) === mine;
    for (const q of qs) this.rows[q] = { ans: "", conf: "", note: "", cmp: "", ...prev.get(q), st: check ? "check" : "wait" };
    const sid = (this.config.name ? `姓名：${this.config.name}\n` : "") + (this.config.sid ? `學號：${this.config.sid}\n` : "");
    const params = this.params ? `${sid}學生的個人參數（已算好，直接用）：\n${this.params.map(p => `第 ${p.q} 題：${p.ans}`).join("\n")}\n\n` : sid;
    const known = check ? `\n\n前一次的答案如下。請從頭獨立重算，再和它比較；它可能是錯的：\n${qs.map(q => `第 ${q} 題：${prev.get(q).ans}`).join("\n")}` : "";
    let shown = 0;
    const take = (text, final) => {
      const found = [...ER.parseAnswers(text)];
      if (!final) found.pop();                                          // the last one is still being written
      for (const [q, a] of found) {
        if (!qs.includes(q) || !own(q)) continue;
        const old = prev.get(q), body = text.match(new RegExp(`^\\s*#{2,4}\\s*(?:第\\s*)?${q}(?!\\d)[\\s\\S]*?(?=^\\s*#{2,4}\\s|(?![\\s\\S]))`, "m"))?.[0] || "";
        const moved = check && old?.ans && !ER.same(old.ans, a.ans);
        this.rows[q] = { ans: a.ans.replace(/\n\s*對照\s*[:：][\s\S]*$/, ""), conf: moved && a.conf === "高" ? "中" : a.conf, note: (body.match(/^\s*註\s*[:：]\s*([^\n]*)/m) || [])[1] || "",
          cmp: (body.match(/對照\s*[:：]\s*(相同|不同|沒寫)/) || [])[1] || "", st: "done", checked: check, ok: !!this.rows[q].ok && (!old?.ans || ER.same(old.ans, a.ans)) };
      }
    };
    try {
      const r = await this.job(`${check ? "複查" : "作答"} ${range(qs)}`, j => {
        for (const q of qs) if (own(q) && this.rows[q].st === "wait") this.rows[q].st = "run";
        this.changed();
        const photos = this.pick(qs), cwd = this.folder();
        return this.claude(j, { cwd, system: PROMPT.SOLVE, bash: true, effort: check ? this.opts.checkEffort : this.opts.effort,
          content: [...this.images(photos), { type: "text", text: `${this.rest(photos, cwd)}${this.notes(cwd)}${params}請回答第 ${range(qs)} 題。${known}` }], onText: t => { if (Date.now() - shown < 200) return; shown = Date.now(); take(t, false); this.changed(); } });
      });
      take(r.text, true);
    } catch (e) { this.lastErr = e.message; }
    if (this.closed) return;
    for (const q of qs) if (own(q) && this.rows[q].st !== "done") {
      this.rows[q].st = "err";                                          // a failed recheck keeps the first answer
    }
    this.changed();
    if (!check) this.recheck(qs.filter(own));
  }
  // Unsure answers get one independent second look, after every first answer is out of the queue.
  recheck(qs) {
    const need = qs.filter(q => { const r = this.rows[q]; return r.st === "done" && !r.checked && /[中低]/.test(r.conf) && !/看不清/.test(r.ans); });
    if (need.length && this.opts.check) this.solve(need, true);
  }
  async ask(text) {
    const a = { id: ++this.seq, q: text, ans: "", st: "run" }; this.asks.push(a);
    try {
      const board = Object.entries(this.rows).filter(([, r]) => r.ans).map(([q, r]) => `第 ${q} 題：${r.ans}`).join("\n");
      const r = await this.job("追問", (j, cwd = this.folder()) => this.claude(j, { cwd, system: PROMPT.SOLVE + "\n這次是學生的追問：直接簡短回答問題，不用上面的輸出格式。", bash: true,
        content: [...this.images(), { type: "text", text: `${this.notes(cwd)}目前的答案：\n${board}\n\n追問：${text}` }], onText: t => { a.ans = t; this.changed(); } }), true);
      a.ans = r.text; a.st = "done";
    } catch (e) { a.st = "err"; a.ans = e.message; }
    this.changed();
  }
  setCopied(q, ok) { if (this.rows[q]) { this.rows[q].ok = !!ok; this.changed(); } }

  // ---------- what the browser sees ----------
  view() {
    const onQ = new Set(), onSheet = new Set();
    for (const p of this.photos) for (const { q } of p.qs) { if (p.type !== "sheet") onQ.add(q); if (p.type !== "question") onSheet.add(q); }
    const reading = this.photos.some(p => p.st === "run");
    // Exams skip numbers on purpose, so what counts as missing is a printed page, not a number.
    const pages = new Set(this.photos.map(p => +p.page).filter(n => n > 0)), missing = [];
    for (let n = 1; n < Math.max(0, ...pages); n++) if (!pages.has(n)) missing.push(n);
    const lone = onQ.size ? [...onSheet].filter(q => !onQ.has(q)) : [];
    const warn = this.photos.flatMap((p, i) => p.st === "err" ? [`第 ${i + 1} 張讀取失敗：${p.err}`] : p.retake ? [`重拍第 ${i + 1} 張：${p.retake}`] : []);
    if (!reading && missing.length) warn.push(`沒拍到第 ${range(missing)} 頁`);
    if (!reading && lone.length) warn.push(`沒拍到題目：${range(lone)}`);
    const photoWarn = [...warn];                                         // the phone shows only these
    if (this.paramRule && !this.config.sid) warn.push("這份考卷要用學號算參數，請填學號");
    if (this.paramErr) warn.push(`學號參數沒算出來，按任一題的 ↻ 重試：${this.paramErr}`);
    if (Object.values(this.rows).some(r => r.st === "err")) warn.push(`有題目沒算完${this.lastErr ? `：${this.lastErr}` : ""}`);
    return {
      photoWarn,
      now: Date.now(), config: this.config, started: this.started, warn, asks: this.asks,
      photos: this.photos.map(({ id, mime, st, type, page, retake, qs, err }) => ({ id, msg: st === "err" ? err : "", pdf: mime === "application/pdf", st, type, page, retake, qs: range(new Set(qs.map(x => x.q))) })),
      rows: Object.entries(this.rows).map(([q, r]) => ({ q: +q, ...r })).sort((a, b) => a.q - b.q),
      jobs: this.jobs.map(j => ({ title: j.title, t0: j.t0 })),
    };
  }
}

module.exports = { Exam, makeBatches, range };
