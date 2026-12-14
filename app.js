"use strict";
// 考試 AI 助手 — a static page with no backend. API keys stay on this device and requests go
// straight to each provider (OpenCode sends no CORS headers, so it only works in the Android app).
// In the Android app, the phone also serves a read-only answer viewer to a computer on its hotspot.
//
// Flow: every photo is first triaged by one AI call (question paper or answer sheet? shared
// definitions? the student-ID parameter rule?), then answered or transcribed. Photos are spread
// over the enabled providers in turn, and a failing provider hands the photo to the next one.
// All answers land in one table ordered by question number.

const $ = s => document.querySelector(s);

// ======================= providers =======================
const PROVIDERS = {
  anthropic: { name: "Claude",   keyHint: "sk-ant-…" },
  openai:    { name: "GPT",      keyHint: "sk-…" },
  gemini:    { name: "Gemini",   keyHint: "AIza… 或 Vertex key" },
  opencode:  { name: "OpenCode", keyHint: "OpenCode Go key" },
};
const DEFAULT_CFG = {
  anthropic: { on: true,  model: "claude-opus-5-5", effort: "medium", code: true },
  openai:    { on: false, model: "gpt-6.1-terra",   effort: "medium", code: true },
  gemini:    { on: false, model: "gemini-4-neon", effort: "high", endpoint: "auto", code: true },
  opencode:  { on: false, model: "hy4-flash", code: true },
};

const DEFAULT_SYS = `你是台大「錯誤更正碼」課程的頂尖助教，在考試允許使用 AI 的最後 30 分鐘幫學生作答。目標是「快」而且「準」。你會收到一張題目卷照片、學生的個人參數或學號、從其他頁讀到的全卷共用資訊，以及要回答的範圍。

輸出格式（嚴格遵守，程式會自動解析）：
### <題號>
答案：<可以直接抄到答案卷的最終答案>
信心：高 / 中 / 低

規則：
1. 回答照片中「題號完整出現」的每一題，依題號順序，一題寫完再寫下一題。不要寒暄、不要重述題目、不要寫推導過程。「答案：」後面只放最終結果，不加前言、理由或驗證說明。
2. 答案要簡短、格式標準化：數字照題目要求的位數或科學記號；向量、集合、多項式寫在一行；多個值用「, 」分隔。
3. 排版（畫面會渲染）：簡單答案用一般文字和 Unicode（α、ε、x^3、⊕、≤）。矩陣、分數、上下標複雜的式子用 LaTeX：行內 $...$，大的（矩陣）用 $$...$$。要填表格的題目用 Markdown 表格（| a | b |，第二行 |---|---|），照題目表格的列與欄。
4. 題目用到學號算出的個人參數時，用程式提供的數值；沒有提供就依題目的規定，用學號自己算（要非常小心算對）。有程式執行工具就用它算數值（大數、有限體、機率），不要心算；工具看不到照片，只能算你讀出的數字。
5. 畫圖題（Tanner graph、trellis、電路、樹、狀態圖）：先用文字列出所有邊（如「c0-v0, c1-v1」）、節點值、邊上的值，再附一張簡單的 SVG 圖（\`\`\`svg 區塊，<svg> 要有 xmlns 和 viewBox，寬 ≤ 600，只用 line、circle、rect、path、text，黑線白底，字要標清楚）。
6. 證明題給可以直接抄的精簡完整證明（每步一個等號或不等號，附極短中文理由），可以多行。
7. 不確定講義的記號時，用最標準的慣例作答，信心標「中」或「低」，並在答案下一行寫「註：…」說明採用的慣例。
8. 照片可能是考場匆忙拍的：歪斜、陰影、反光、被手擋住、印刷偏淡，紙上也可能有學生的筆跡。以印刷的題目為準，忽略手寫。題目看不清楚、或只拍到一半，就寫「答案：看不清楚」，信心標「低」。
9. 繁體中文。`;

// The first two hours are AI-free, so by the time AI is allowed the answer sheet is half
// filled in. The AI reads what the student wrote and how each answer box is laid out, so
// corrections can be written in the sheet's own format.
const SHEET_SYS = `你是精準的手寫辨識員。照片是學生已經寫了一部分的答案卷。逐題抄出「學生手寫的答案」和「答案欄的版面」，不要解題、不要更正、不要評論。

輸出格式（嚴格遵守，程式會自動解析）：
### <題號>
格式：<答案欄的版面：一行／N 格（由左到右）／R×C 表格／多行（幾行）／圖（印好的圖形是什麼、要填哪裡）>
答案：<學生寫的內容，原樣照抄；多格或多行就照版面換行>

規則：
1. 照片中看得到題號的每一題都要列出，依題號順序。學生沒寫的題目寫「答案：（空白）」。
2. 原樣照抄：學生寫 14/27 就寫 14/27，寫錯也照抄。一般文字（ε、α、γ^5、x_1）；矩陣可以用 LaTeX $$...$$；表格欄位用 Markdown 表格（| a | b |，第二行 |---|---|）。
3. 字跡看不清楚就寫最可能的讀法，後面加「(?)」。
4. 印刷的文字不是答案，被劃掉的字不要抄。`;

// One quick call per photo: which kind of page, plus what other pages need from it.
const TRIAGE_SYS = `你是考卷分類員。看這張照片，只輸出一個 JSON 物件，不要任何其他文字、不要 code block：
{"type": "...", "page": "...", "total": "...", "retake": "...", "questions": "...", "context": "...", "params": ...}

- type：
  "題目卷"：印刷的題目（就算有學生的計算草稿也算）。
  "答案卷"：專門作答的欄位、格子、表格，題目文字很少或沒有（可能有學生手寫的答案）。
  "題目卷+作答"：題目旁邊就是作答空間，而且學生已經在上面寫了答案。
- page：考卷上印的頁碼（例如 "3"），看不到就 ""。
- total：考卷有印總頁數就寫（例如「第 3 頁／共 8 頁」寫 "8"），沒有就 ""。
- retake：這張要不要重拍。有題目或答案欄因為模糊、失焦、反光、太暗、被切掉、被手擋住而讀不出來，就寫簡短原因和位置（例如「下半部模糊」「右邊被切掉」）；整頁都讀得清楚就寫 ""。
- questions：照片中看得到的題號範圍，例如 "1-12"。
- context：作答「其他頁」會用到的全卷共用資訊，精簡照抄：符號定義、常數、題組共用的設定（例如「第 20–30 題都用這個 H 矩陣」）、作答格式規定。沒有就 ""。
- params：這頁如果規定了怎麼用學號算個人參數（任何形式：乘法、mod、取位數、查表、雜湊、拼接…），寫成：
  {"text": "<規則原文，精簡>", "code": "<JavaScript 函式本體>", "example": <題目有附範例就寫 {"sid": "<範例學號>", "vals": {"<參數名>": "<範例值>"}}，沒有就 null>}
  code 會在沙盒裡執行：只寫函式內部程式碼（不要寫 function(sid){...} 外殼），參數 sid 是學生填的學號字串（例如 "B12901234"），必須 return 陣列 [{"q": <題號>, "name": "<參數名>", "val": "<值，字串>"}, ...]，每個要填的參數一項。大數一律用 BigInt，位數照規定補零，符號（α、ᾱ…）照考卷寫法。不能用網路。
  這頁沒有學號規則就寫 null。`;

// Short per-provider additions to the question prompt, for each model's known habits
const PROVIDER_NOTE = {
  anthropic: "\n\n推理放在思考裡，可見的回覆只輸出上面的格式。需要計算就先呼叫工具，呼叫前不要寫任何文字。",
  openai: "\n\n不要逐步解說，只回報最終答案。",
  gemini: "\n\ncode_execution 是純 Python 沙盒，看不到照片：沒有 img、圖片檔可以讀。題目自己看，只把讀出的數字寫進程式計算（有限體可用純 Python 或 sympy）。程式出錯最多重試一次。",
  opencode: "\n\n需要計算就用 function call 呼叫 js 工具，不要把工具呼叫寫成文字。",
};

// Rewrite the answers to fix in the layout of the student's answer sheet, ready to copy.
const FMT_SYS = `你是答案卷抄寫助理。照片是學生的答案卷。下面會給你幾題的正確答案和該題答案欄的版面。請把每題答案整理成「照答案卷的版面可以直接抄上去」的樣子：有幾格就分幾格、哪裡換行就換行、表格照列、圖照答案卷上印好的圖標出要填的位置。不要改變答案的值。

輸出格式（嚴格遵守）：
### <題號>
答案：<照答案卷版面排好的內容，可以多行>

表格用 Markdown 表格（| a | b |，第二行 |---|---|）；矩陣、分數可以用 LaTeX（$...$、$$...$$）；圖要附 \`\`\`svg 區塊（有 xmlns、viewBox，黑線白底）並用文字列出要畫的邊和標記。只輸出給你的那幾題。`;

// ======================= storage =======================
const store = {
  get(k, d) { try { const v = localStorage.getItem("eai_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("eai_" + k, JSON.stringify(v)); } catch {} },
};
const IS_APP = !!(window.AndroidBridge && window.AndroidBridge.publish);
const SHARED_ORIGIN = /\.github\.io$/.test(location.hostname);
// secrets: localStorage when "remember" is on, otherwise sessionStorage only
const keys = {
  // On *.github.io every Pages site of the same user shares this origin (and its storage),
  // so don't persist keys there unless the user opts in.
  remember() { return true; },
  get(p) { return localStorage.getItem("eai_key_" + p) || sessionStorage.getItem("eai_key_" + p) || ""; },
  set(p, v) {
    localStorage.removeItem("eai_key_" + p); sessionStorage.removeItem("eai_key_" + p);
    if (v) (this.remember() ? localStorage : sessionStorage).setItem("eai_key_" + p, v);
  },
  all() { return Object.keys(PROVIDERS); },
  forgetAll() { for (const p of this.all()) { localStorage.removeItem("eai_key_" + p); sessionStorage.removeItem("eai_key_" + p); } },
};
// photos: IndexedDB (localStorage is too small for images)
const idb = {
  db: null,
  async open() {
    if (!this.db) this.db = await new Promise((res, rej) => {
      const r = indexedDB.open("eai", 2);
      r.onupgradeneeded = () => {                    // v2 adds "kv": the answers outgrew localStorage's ~5 MB
        if (!r.result.objectStoreNames.contains("imgs")) r.result.createObjectStore("imgs", { keyPath: "id" });
        if (!r.result.objectStoreNames.contains("kv")) r.result.createObjectStore("kv");
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async tx(mode, fn, name = "imgs") {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction(name, mode); const req = fn(t.objectStore(name));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx("readonly", st => st.getAll()); },
  put(x) { return this.tx("readwrite", st => st.put(x)); },
  del(id) { return this.tx("readwrite", st => st.delete(id)); },
  clear() { return this.tx("readwrite", st => st.clear()); },
  get(k) { return this.tx("readonly", st => st.get(k), "kv"); },
  set(k, v) { return this.tx("readwrite", st => st.put(v, k), "kv"); },
};

let cfg = (() => { const s = store.get("cfg", {}), c = {}; for (const p in DEFAULT_CFG) c[p] = { ...DEFAULT_CFG[p], ...(s[p] || {}) }; return c; })();
const saveCfg = () => store.set("cfg", cfg);

// ======================= tabs =======================
document.querySelectorAll("header [data-tab]").forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(t) {
  document.querySelectorAll("main > section").forEach(s => s.classList.toggle("hidden", s.id !== "tab-" + t));
  document.querySelectorAll("header [data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  if (t === "shoot") startCamera(); else stopCamera();
  store.set("tab", t);
}

// ======================= settings UI =======================
function renderProviders() {
  const box = $("#provBox"); box.innerHTML = "";
  for (const p in PROVIDERS) {
    const P = PROVIDERS[p], c = cfg[p];
    const d = document.createElement("div"); d.className = "prov";
    d.innerHTML = `
      <label style="color:var(--fg);font-size:15px"><input type="checkbox" data-k="on" ${c.on ? "checked" : ""}><b>${P.name}</b></label>
      <div class="row">
        <div style="flex:3"><label>API key</label><input type="password" data-key placeholder="${P.keyHint}" autocomplete="off" class="mono"></div>
        <div style="flex:2"><label>模型 ID</label><input data-k="model" class="mono"></div>
      </div>
      ${"effort" in c ? `<label>思考深度</label><select data-k="effort">
        ${["low", "medium", "high", "xhigh", "max"].map(e => `<option ${e === c.effort ? "selected" : ""}>${e}</option>`).join("")}</select>` : ""}
      ${p === "gemini" ? `<label>端點</label><select data-k="endpoint">
        ${[["auto", "自動"], ["studio", "AI Studio"], ["vertex", "Vertex AI"]]
          .map(([v, t]) => `<option value="${v}" ${v === c.endpoint ? "selected" : ""}>${t}</option>`).join("")}</select>` : ""}
      <div class="row" style="margin-top:6px"><button data-test>測試連線</button><span class="muted" data-out style="flex:2"></span></div>`;
    d.querySelector('[data-k="model"]').value = c.model;
    const keyIn = d.querySelector("[data-key]"); keyIn.value = keys.get(p);
    keyIn.oninput = () => keys.set(p, keyIn.value.trim());
    d.querySelectorAll("[data-k]").forEach(el => el.onchange = el.oninput = () => {
      c[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value.trim(); saveCfg();
    });
    d.querySelector("[data-test]").onclick = async () => {
      const out = d.querySelector("[data-out]"); out.textContent = "測試中…";
      const t0 = Date.now(); let txt = "";
      try {
        await PROVIDER_RUN[p]({ system: "只回覆 OK。", parts: [], text: "OK?", cfg: { ...c, code: false, effort: "low" }, onText: t => txt += t, onThink: () => {}, session: "ses_examai_test" });
        out.textContent = `✅ ${((Date.now() - t0) / 1000).toFixed(1)}s：${txt.trim().slice(0, 20)}`;
      } catch (e) { out.textContent = "❌ " + e.message; }
    };
    box.appendChild(d);
  }
}
function initSettings() {
  renderProviders();
  $("#btnForget").onclick = () => { if (confirm("清除這台裝置的所有 keys？")) { keys.forgetAll(); renderProviders(); } };
  for (const id of SETTINGS_FIELDS) { const el = $("#" + id); el.value = store.get(id, ""); el.addEventListener("input", () => store.set(id, el.value)); }
  $("#useCode").checked = store.get("code", true);
  $("#useCode").onchange = () => store.set("code", $("#useCode").checked);
  $("#autoCheck").checked = store.get("autoCheck", true);
  $("#autoCheck").onchange = () => store.set("autoCheck", $("#autoCheck").checked);
  $("#sysPrompt").value = store.get("sysPrompt2", null) ?? DEFAULT_SYS;   // v1.24: old saved copies were just the old default
  $("#sysPrompt").oninput = () => store.set("sysPrompt2", $("#sysPrompt").value === DEFAULT_SYS ? null : $("#sysPrompt").value);
  $("#btnResetSys").onclick = () => { $("#sysPrompt").value = DEFAULT_SYS; store.set("sysPrompt2", null); };
  $("#originWarn").classList.toggle("hidden", !SHARED_ORIGIN);
}

// ======================= import / export settings =======================
const SETTINGS_FIELDS = ["sid", "sname"];
function exportSettings(withKeys) {
  if (withKeys && !confirm("檔案會含明文 key，確定匯出？")) return;
  const out = { app: "examai-settings", version: 1, cfg, sysPrompt: $("#sysPrompt").value };
  for (const id of SETTINGS_FIELDS) out[id] = $("#" + id).value;
  if (withKeys) { out.keys = {}; for (const p of keys.all()) if (keys.get(p)) out.keys[p] = keys.get(p); }
  const json = JSON.stringify(out, null, 2);
  if (IS_APP) { copy(json); toast(withKeys ? "已複製（含 key）" : "已複製"); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = withKeys ? "examai-settings-with-keys.json" : "examai-settings.json";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function importSettings(text) {
  let s; try { s = JSON.parse(text); } catch { return toast("❌ 格式錯誤（JSON）"); }
  if (!s || s.app !== "examai-settings") return toast("❌ 不是本 App 的設定");
  if (s.cfg && typeof s.cfg === "object") {
    for (const p in DEFAULT_CFG) if (s.cfg[p] && typeof s.cfg[p] === "object") cfg[p] = { ...DEFAULT_CFG[p], ...cfg[p], ...s.cfg[p] };
    saveCfg();
  }
  if (typeof s.sysPrompt === "string" && s.sysPrompt.trim()) store.set("sysPrompt2", s.sysPrompt === DEFAULT_SYS ? null : s.sysPrompt);
  for (const id of SETTINGS_FIELDS) if (typeof s[id] === "string") store.set(id, s[id]);
  let nKeys = 0;
  if (s.keys && typeof s.keys === "object") for (const p of keys.all()) if (typeof s.keys[p] === "string" && s.keys[p].trim()) { keys.set(p, s.keys[p].trim()); nKeys++; }
  sessionStorage.setItem("eai_afterImport", "1");               // reopen on the settings tab
  alert(nKeys ? `已匯入（${nKeys} 把 key）` : "已匯入");
  location.reload();
}
$("#btnExport").onclick = () => exportSettings(false);
$("#btnExportKeys").onclick = () => exportSettings(true);
$("#btnImportFile").onclick = () => $("#importPick").click();
$("#importPick").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (f) importSettings(await f.text()); };
$("#btnImportText").onclick = () => { const t = $("#importText").value.trim(); if (t) importSettings(t); };

// ======================= personal parameters =======================
// Every exam defines its own rule for turning the student ID into personal parameters. The
// triage call reads the rule and writes it as a small JavaScript function; the function runs
// here in a sandboxed worker, so the numbers are computed exactly rather than by the model.
function paramRule() { return store.get("paramRule", null); }
// v1.10 stored the rule as { N: {q, mult, mod}, digits: [...] }: turn that into code
function ruleCode(r) {
  if (!r) return "";
  if (typeof r.code === "string" && r.code.trim()) return r.code;
  if (r.N && /^\d+$/.test(r.N.mult || "") && /^\d+$/.test(r.N.mod || "")) {
    const w = r.N.mod.replace(/^1(0+)$/, "$1").length || r.N.mod.length;
    return `const N = ((BigInt(sid.replace(/\\D/g, "")) * ${r.N.mult}n) % ${r.N.mod}n).toString().padStart(${w}, "0");
      return [{ q: ${+r.N.q || 0}, name: "N", val: N }, ...${JSON.stringify(r.digits || [])}.map(d => ({ q: d.q, name: d.name, val: [...N].map(x => d.map[+x % d.mod]).join("") }))];`;
  }
  return "";
}
let sandboxUrl;
function sandbox(code, arg, ms = 3000) {
  return new Promise(res => {
    let w; try { w = new Worker(sandboxUrl ||= URL.createObjectURL(new Blob([`(${calcWorker})()`], { type: "text/javascript" }))); } catch (e) { return res({ ok: false, text: "沙盒無法啟動：" + e.message, log: [] }); }
    const t = setTimeout(() => { w.terminate(); res({ ok: false, text: `超過 ${ms / 1000} 秒，已中止`, log: [] }); }, ms);
    w.onmessage = e => { clearTimeout(t); w.terminate(); res(e.data); };
    w.onerror = e => { e.preventDefault(); clearTimeout(t); w.terminate(); res({ ok: false, text: e.message || "沙盒錯誤", log: [] }); };
    w.postMessage({ id: 1, code, arg });
  });
}
const cleanList = v => Array.isArray(v) ? v.filter(x => x && x.name != null && x.val != null).map(x => ({ q: +x.q || null, name: String(x.name), val: String(x.val) })) : null;
let paramCache = { key: null, list: null, err: "", example: "" };
async function refreshParams() {
  const sid = $("#sid").value.trim(), r = paramRule(), code = ruleCode(r), key = sid + "\u0000" + code;
  if (!sid || !code) { paramCache = { key, list: null, err: "", example: "" }; renderParams(); markPublish(); dirty(); return; }
  if (paramCache.key === key) return;
  paramCache = { key, list: null, err: "計算中…", example: "" }; renderParams();
  const out = await sandbox(code, sid), list = out.ok ? cleanList(out.value) : null;
  let example = "";
  if (list && r.example && r.example.sid && r.example.vals) {        // the paper's own worked example, if any
    const ex = await sandbox(code, String(r.example.sid)), got = ex.ok ? cleanList(ex.value) || [] : [];
    const bad = Object.entries(r.example.vals).filter(([n, v]) => { const g = got.find(x => x.name === n); return !g || g.val.replace(/\s/g, "") !== String(v).replace(/\s/g, ""); });
    example = bad.length ? `⚠️ 用考卷範例驗算不符：${bad.map(([n]) => n).join(", ")}` : "✓ 考卷範例驗算相符";
  }
  if (paramCache.key !== key) return;                              // student ID changed meanwhile
  paramCache = { key, list, err: list ? "" : "規則程式出錯：" + (out.ok ? "回傳格式不對" : out.text), example };
  renderParams(); markPublish(); dirty();
}
function computeParams() { return paramCache.list ? { list: paramCache.list } : null; }
function paramsText() {
  const sid = $("#sid").value.trim(), name = $("#sname").value.trim(), p = computeParams(), r = paramRule();
  const who = (name ? `學生姓名：${name}\n` : "") + (sid ? `學生學號：${sid}\n` : "") +
    (name || sid ? "要填姓名、學號的題目，直接填上面的姓名、學號。\n" : "");
  if (p) return who + `學生個人參數（程式已依考卷規則算好，直接使用）：${p.list.map(x => `${x.name} = ${x.val}`).join("；")}`;
  if (sid) return who + (r && r.text ? `學號參數規則：${r.text}` : "");
  return who + "（學生沒有提供學號）";
}
function renderParams() {
  const esc = ER.esc;
  $("#paramTable").innerHTML =                                     // values already show up as answers
    (paramCache.example.startsWith("⚠️") ? `<tr><td colspan=2 class="warn">${esc(paramCache.example)}</td></tr>` : "") +
    (paramCache.err ? `<tr><td colspan=2 class="warn">${esc(paramCache.err)}</td></tr>` : "");
}
$("#sid").addEventListener("input", () => refreshParams());

// ======================= camera =======================
let stream = null, facing = "environment", imageCapture = null;
async function startCamera() {
  if (stream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false,
    });
    $("#video").srcObject = stream;
    const track = stream.getVideoTracks()[0];
    imageCapture = ("ImageCapture" in window) ? new ImageCapture(track) : null;
    $("#camMsg").classList.add("hidden"); $("#shutter").classList.remove("hidden");
  } catch (e) {
    stream = null;
    $("#camMsg").innerHTML = `<div>無法開啟相機（${e.name}）<br><br><button id="btnStartCam" class="pri">再試一次</button></div>`;
    $("#btnStartCam").onclick = startCamera;
  }
}
function stopCamera() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } $("#shutter").classList.add("hidden"); $("#camMsg").classList.remove("hidden"); }
$("#btnStartCam").onclick = startCamera;
$("#btnFlip").onclick = () => { facing = facing === "environment" ? "user" : "environment"; stopCamera(); startCamera(); };
$("#shutter").onclick = async () => {
  const f = $("#flash"); f.style.opacity = .7; setTimeout(() => f.style.opacity = 0, 120);
  if (navigator.vibrate) navigator.vibrate(30);
  let blob = null;
  try { if (imageCapture) blob = await imageCapture.takePhoto(); } catch {}
  if (!blob) {
    const v = $("#video"), c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0);
    blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.92));
  }
  await addPhoto(blob, "local");
};
$("#btnPick").onclick = () => $("#filePick").click();
$("#filePick").onchange = async e => { for (const f of e.target.files) await addPhoto(f, "local"); e.target.value = ""; };

// ======================= photos =======================
// {id, kind, mime, data(base64), thumb, src:'local'|'remote', type: null|'q'|'sheet'|'both', ctx}
let photos = [];
const TYPE_ICON = { q: "📄", sheet: "✍️", both: "📄✍️" };
async function addPhoto(fileOrBlob, src, id) {
  try {
    let item;
    if (fileOrBlob.type === "application/pdf") item = { kind: "pdf", mime: "application/pdf", data: await blobToB64(fileOrBlob), type: "q" };
    else item = { kind: "image", mime: "image/jpeg", ...(await shrink(fileOrBlob, MAX_EDGE)), type: null };
    item.id = id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    item.src = src;
    photos.push(item); idb.put(item).catch(() => {});
    renderThumbs();
    process(item);
    return item;
  } catch (err) { alert("讀取失敗：" + err); }
}
// Tap a thumbnail to check sharpness at full size, or to correct the page type.
function preview(im) {
  const o = document.createElement("div");
  o.style.cssText = "position:fixed;inset:0;z-index:20;background:#000;overflow:auto;touch-action:pan-x pan-y pinch-zoom";
  o.innerHTML = `<img src="data:image/jpeg;base64,${im.data}" style="width:100%;display:block">
    <div style="position:fixed;top:10px;right:10px;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <button data-x="q">📄 題目卷</button><button data-x="sheet">✍️ 答案卷</button><button data-x="close" class="pri">✕</button></div>`;
  o.querySelector('[data-x="close"]').onclick = () => o.remove();
  for (const t of ["q", "sheet"]) o.querySelector(`[data-x="${t}"]`).onclick = () => {
    o.remove(); im.type = t; idb.put(im).catch(() => {}); renderThumbs(); answerPhoto(im); showTab("answers");
  };
  document.body.appendChild(o);
}
function blobToB64(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.onerror = rej; r.readAsDataURL(b); });
}
// Vision models read up to ~2.5k px on the long edge; send the whole page at that size.
const MAX_EDGE = 2576, MAX_PIX = 3.6e6;
function shrink(blob, maxEdge) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxEdge / Math.max(img.width, img.height), Math.sqrt(MAX_PIX / (img.width * img.height)));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const ctx = c.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(img, 0, 0, c.width, c.height);
      let q = 0.9, data = c.toDataURL("image/jpeg", q).split(",")[1];
      while (data.length * 0.75 > 3.5e6 && q > 0.4) { q -= 0.1; data = c.toDataURL("image/jpeg", q).split(",")[1]; }
      const t = document.createElement("canvas"), ts = 160 / Math.max(c.width, c.height);
      t.width = c.width * ts; t.height = c.height * ts; t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
      URL.revokeObjectURL(url);
      res({ data, thumb: t.toDataURL("image/jpeg", 0.7) });
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej("不是圖片"); }; img.src = url;
  });
}
function renderThumbs() {
  const box = $("#thumbs"); box.innerHTML = "";
  photos.forEach((im, i) => {
    const d = document.createElement("div"); d.className = "thumb";
    d.innerHTML = (im.kind === "pdf" ? `<div class="pdf">PDF</div>` : `<img src="${im.thumb}">`) +
      `<span>${i + 1} ${im.type ? TYPE_ICON[im.type] : "⏳"}${im.retake ? "⚠️" : ""}</span><button>✕</button>`;
    if (im.type === "sheet") d.classList.add("sheet");
    d.querySelector("button").onclick = e => { e.stopPropagation(); if (!confirm("刪除這張照片？")) return; photos = photos.filter(x => x !== im); idb.del(im.id).catch(() => {}); dropOrphans(); renderThumbs(); };
    if (im.kind === "image") d.onclick = () => preview(im);
    box.appendChild(d);
  });
  $("#photoHint").classList.toggle("hidden", photos.length > 0);
}

// ======================= SSE helper =======================
async function* sse(resp) {
  const reader = resp.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = chunk.split("\n").filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
      if (!data || data === "[DONE]") continue;
      try { yield JSON.parse(data); } catch {}
    }
  }
}
async function httpErr(resp) {
  const t = await resp.text(); let m = t.slice(0, 300);
  try { const j = JSON.parse(t); m = (j.error && (j.error.message || j.error)) || (Array.isArray(j) && j[0].error && j[0].error.message) || m; } catch {}
  m = typeof m === "string" ? m : JSON.stringify(m);
  const e = new Error(`HTTP ${resp.status}: ${m}`); e.status = resp.status;
  // Quota that retrying in a few seconds can't fix: a model with no free tier (Gemini reports
  // "limit: 0"), or a daily quota that is used up.
  if (resp.status === 429 && /limit:\s*0\b|PerDay|insufficient_quota|exceeded your current quota/i.test(t)) {
    e.fatal = true;
    if (/limit:\s*0\b/.test(t) && /free_tier/i.test(t)) e.message = `HTTP 429：免費層不能用這個模型，改用 gemini-4-hydrogen 或 Vertex key（${m}）`;
  }
  return e;
}

// ======================= provider adapters =======================
// Each receives { system, parts:[{kind,mime,data}], text, cfg, onText, onThink, signal }
const PROVIDER_RUN = {
  async anthropic(o) {
    const content = o.parts.map(p => p.kind === "pdf"
      ? { type: "document", source: { type: "base64", media_type: p.mime, data: p.data } }
      : { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } });
    if (content.length) content[content.length - 1].cache_control = { type: "ephemeral" };
    content.push({ type: "text", text: o.text });
    const body = {
      model: o.cfg.model, max_tokens: 32000, stream: true,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: o.cfg.effort || "medium" },
      system: o.system, messages: [{ role: "user", content }],
      fallbacks: "default",
    };
    if (o.cfg.code) body.tools = [{ type: "code_execution_20260521", name: "code_execution" }];
    let container = null;
    for (let round = 0; round < 6; round++) {
      if (container) body.container = container;
      const resp = await anthropicFetch(body, o.signal);
      if (!resp.ok) throw await httpErr(resp);
      const msg = { content: [], stop_reason: null }; const partial = {};
      for await (const ev of sse(resp)) {
        if (ev.type === "message_start") { if (ev.message.container) container = ev.message.container.id; }
        else if (ev.type === "content_block_start") {
          msg.content[ev.index] = structuredClone(ev.content_block);
          if (ev.content_block.type === "server_tool_use") o.onThink("\n[執行 Python 驗算…]");
        } else if (ev.type === "content_block_delta") {
          const b = msg.content[ev.index], d = ev.delta; if (!b) continue;
          if (d.type === "text_delta") { b.text = (b.text || "") + d.text; o.onText(d.text); }
          else if (d.type === "thinking_delta") { b.thinking = (b.thinking || "") + d.thinking; o.onThink(d.thinking); }
          else if (d.type === "signature_delta") b.signature = d.signature;
          else if (d.type === "input_json_delta") partial[ev.index] = (partial[ev.index] || "") + d.partial_json;
          else if (d.type === "citations_delta") (b.citations ||= []).push(d.citation);
        } else if (ev.type === "content_block_stop") {
          if (partial[ev.index] !== undefined) { try { msg.content[ev.index].input = JSON.parse(partial[ev.index] || "{}"); } catch { msg.content[ev.index].input = {}; } }
        } else if (ev.type === "message_delta") {
          if (ev.delta.stop_reason) msg.stop_reason = ev.delta.stop_reason;
          if (ev.delta.container) container = ev.delta.container.id;
        } else if (ev.type === "error") throw new Error(ev.error && ev.error.message || "stream error");
      }
      if (msg.stop_reason === "pause_turn") { body.messages = [...body.messages, { role: "assistant", content: msg.content.filter(Boolean) }]; continue; }
      if (msg.stop_reason === "refusal") throw new Error("模型拒答（refusal）");
      if (msg.stop_reason === "max_tokens") o.onText("\n⚠️ 輸出被截斷，請把題組切小再送。");
      return;
    }
  },

  openai(o) { return openaiResponses(o); },
  // OpenCode sends no CORS headers, so this works in the Android app (file:// page with
  // universal access) but a normal browser blocks it.
  opencode(o) { return openaiCompat(o, "https://opencode.ai/inference/go/openai/v1/chat/completions", "opencode"); },

  async gemini(o) {
    const parts = o.parts.map(p => ({ inline_data: { mime_type: p.mime, data: p.data } }));
    parts.push({ text: o.text });
    const key = keys.get("gemini"), model = encodeURIComponent(o.cfg.model);
    // Vertex AI express mode takes the same request body; it has no "-latest" aliases,
    // so the model ID must name a concrete version (e.g. gemini-4-neon).
    const url = geminiVertex(o.cfg, key)
      ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:streamGenerateContent?alt=sse`
      : `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
    const resp = await fetch(url, {
      method: "POST", signal: o.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: o.system }] }, contents: [{ role: "user", parts }],
        generationConfig: { thinkingConfig: { thinkingLevel: geminiLevel(o.cfg) } },
        ...(o.cfg.code ? { tools: [{ codeExecution: {} }] } : {}) }),     // Gemini runs the Python itself
    });
    if (!resp.ok) throw await httpErr(resp);
    for await (const ev of sse(resp)) {
      const c = ev.candidates && ev.candidates[0];
      for (const p of (c && c.content && c.content.parts) || []) {
        if (p.text) (p.thought ? o.onThink : o.onText)(p.text);
        else if (p.executableCode) o.onThink("\n[執行程式…]");
        else if (p.codeExecutionResult) o.onThink("\n" + String(p.codeExecutionResult.output || "").slice(0, 300));
      }
      if (ev.error) throw new Error(ev.error.message);
    }
  },
};
// Gemini levels: low / medium / high, plus xhigh on gemini-4-neon and gemini-4-hydrogen
function geminiLevel(c) {
  const e = c.effort || "high", top = /^gemini-4-(neon|hydrogen)/.test(c.model) ? "xhigh" : "high";
  return e === "max" || e === "xhigh" ? top : e;
}
function geminiVertex(c, key) { return c.endpoint === "vertex" || (c.endpoint !== "studio" && !/^AIza/.test(key)); }
function anthropicFetch(body, signal) {
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": keys.get("anthropic"),
      "anthropic-version": "2026-10-21",
      "anthropic-beta": "server-side-fallback-2026-07-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
}
// GPT and OpenCode get a `js` tool that runs in the sandbox worker on this device.
const JS_TOOL = { type: "function", function: { name: "js", description: "在手機上的沙盒執行 JavaScript，回傳最後一個運算式的值和 console.log 輸出。支援 BigInt。用來驗算數值（大數、mod、有限體、機率、矩陣），不能用網路。",
  parameters: { type: "object", properties: { code: { type: "string", description: "JavaScript 程式碼" } }, required: ["code"] } } };
// GPT: Responses API, which allows reasoning together with tools (chat/completions refuses
// function tools with reasoning_effort) and has a hosted Python sandbox.
async function openaiResponses(o) {
  const content = o.parts.map(x => x.kind === "pdf"
    ? { type: "input_file", filename: "exam.pdf", file_data: `data:${x.mime};base64,${x.data}` }
    : { type: "input_image", image_url: `data:${x.mime};base64,${x.data}`, detail: "high" });
  content.push({ type: "input_text", text: o.text });
  const body = { model: o.cfg.model, stream: true, instructions: o.system, input: [{ role: "user", content }] };
  if (o.cfg.effort) body.reasoning = { effort: o.cfg.effort };
  if (o.cfg.code) body.tools = [{ type: "code_interpreter", container: { type: "auto" } }];
  const resp = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", signal: o.signal,
    headers: { "content-type": "application/json", authorization: "Bearer " + keys.get("openai") },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw await httpErr(resp);
  for await (const ev of sse(resp)) {
    if (ev.type === "response.output_text.delta") o.onText(ev.delta || "");
    else if (ev.type === "response.code_interpreter_call_code.delta") o.onThink(ev.delta || "");
    else if (ev.type === "response.code_interpreter_call.in_progress") o.onThink("\n[驗算] ");
    else if (ev.type === "error") throw new Error(ev.message || (ev.error && ev.error.message) || "stream error");
    else if (ev.type === "response.failed") throw new Error((ev.response && ev.response.error && ev.response.error.message) || "response failed");
  }
}

async function openaiCompat(o, url, p) {
  const content = o.parts.map(x => x.kind === "pdf"
    ? { type: "file", file: { filename: "exam.pdf", file_data: `data:${x.mime};base64,${x.data}` } }
    : { type: "image_url", image_url: { url: `data:${x.mime};base64,${x.data}`, detail: "high" } });
  content.push({ type: "text", text: o.text });
  if (p === "opencode") content.forEach(c => { if (c.image_url) delete c.image_url.detail; });
  const body = { model: o.cfg.model, stream: true, messages: [{ role: "system", content: o.system }, { role: "user", content }] };
  if (p === "openai" && o.cfg.effort) body.reasoning_effort = o.cfg.effort;
  if (o.cfg.code) body.tools = [JS_TOOL];
  for (let round = 0; round < 8; round++) {
    if (round === 7) delete body.tools;                             // last round: answer, no more tool calls
    let resp;
    try {
      resp = await fetch(url, {
        method: "POST", signal: o.signal,
        // OpenCode Go routes and caches by a stable per-conversation session id
        headers: { "content-type": "application/json", authorization: "Bearer " + keys.get(p), ...(p === "opencode" ? { "x-opencode-session": o.session || "ses_examai" } : {}) },
        body: JSON.stringify(body),
      });
    } catch (e) {
      // a CORS block looks like a dropped connection; don't burn the retries on it
      if (p === "opencode" && !IS_APP && e.name === "TypeError") {
        const x = new Error("OpenCode 只能在 App 裡用（網頁版被 CORS 擋）"); x.fatal = true; throw x;
      }
      throw e;
    }
    if (!resp.ok) throw await httpErr(resp);
    const calls = []; let said = "";
    for await (const ev of sse(resp)) {
      if (ev.error) throw new Error(ev.error.message || "stream error");
      const d = ev.choices && ev.choices[0] && ev.choices[0].delta; if (!d) continue;
      if (d.reasoning_content) o.onThink(d.reasoning_content);
      if (d.content) { said += d.content; o.onText(d.content); }
      for (const tc of d.tool_calls || []) {
        const c = calls[tc.index ?? calls.length] ||= { id: "", type: "function", function: { name: "", arguments: "" } };
        if (tc.id) c.id = tc.id;
        if (tc.function && tc.function.name) c.function.name += tc.function.name;
        if (tc.function && tc.function.arguments) c.function.arguments += tc.function.arguments;
      }
    }
    const todo = calls.filter(Boolean);
    if (!todo.length) return;
    body.messages.push({ role: "assistant", content: said || null, tool_calls: todo });
    for (const c of todo) {
      let code = ""; try { code = JSON.parse(c.function.arguments || "{}").code || ""; } catch { code = c.function.arguments; }
      o.onThink(`\n[驗算] ${code.slice(0, 160)}`);
      const r = await sandbox(code);
      const out = (r.log.length ? r.log.join("\n") + "\n" : "") + (r.ok ? r.text : "錯誤：" + r.text);
      o.onThink(`\n→ ${out.slice(0, 200)}`);
      body.messages.push({ role: "tool", tool_call_id: c.id, content: out.slice(0, 4000) || "(沒有輸出)" });
    }
  }
}

// ======================= answering =======================
// A "group" is one AI job: answer a question page, transcribe an answer sheet, a follow-up,
// a re-solve, or formatting for the answer sheet. Each job runs on one provider; providers take
// photos in turn, and a job that keeps failing moves on to the next provider.
// answers live in IndexedDB (loaded in init); nothing is saved before they are loaded
let groups = [], seq = 0, groupsLoaded = false;
async function loadGroups() {
  let g = null; try { g = await idb.get("groups"); } catch {}
  groups = (g || store.get("groups", [])).map(g => ({ ...g, runs: g.runs.map(r => r.status === "run" ? { ...r, status: "err", err: "中斷了，按 🔁 重送" } : r) }));
  seq = groups.reduce((m, g) => Math.max(m, g.id), 0);
  groupsLoaded = true;
  if (g) localStorage.removeItem("eai_groups");
}
// jobs (and their answers) whose photos were all deleted go too; a stuck "📄 0" job came from this
function dropOrphans() {
  const ids = new Set(photos.map(p => p.id));
  const gone = groups.filter(g => (g.photoIds || []).length && !g.photoIds.some(id => ids.has(id)));
  if (!gone.length) return;
  for (const g of gone) for (const r of g.runs) r.ctrl && r.ctrl.abort();
  groups = groups.filter(g => !gone.includes(g)); dirty();
}
const saveGroups = debounce(() => {
  if (!groupsLoaded) return;
  idb.set("groups", groups.map(g => ({ ...g, runs: g.runs.map(({ ctrl, ...r }) => r) })))
    .then(() => localStorage.removeItem("eai_groups"), () => toast("⚠️ 答案存不進手機"));
}, 1000);
const DEVICE = store.get("device", null) || (() => { const d = Math.random().toString(36).slice(2, 10); store.set("device", d); return d; })();

function enabledProviders() { return Object.keys(PROVIDERS).filter(p => cfg[p].on && keys.get(p)); }
let turn = 0;
function nextProvider() { const ps = enabledProviders(); return ps.length ? ps[turn++ % ps.length] : null; }

// Shared facts read off every page (definitions, constants, the first page's special rules).
function examContext() {
  return [...new Set(photos.filter(x => x.ctx).map(x => x.ctx.trim()))].join("\n").slice(0, 4000);
}
function userText(scope) {
  const ctx = examContext();
  return `${paramsText()}\n\n${ctx ? `全卷共用資訊（從其他頁讀到，作答要用）：\n${ctx}\n\n` : ""}${scope}`;
}

// Each photo: triage (kind of page, shared context, ID rule), then answer it. A photo waits
// for the photos before it to be triaged, so page 1's rules reach every later page.
let triageChain = Promise.resolve();
function process(item) {
  const before = triageChain;
  const mine = (async () => { if (!item.type) await triage(item); })();
  triageChain = mine.catch(() => {});
  Promise.all([before, mine.catch(() => {})]).then(() => answerPhoto(item));
}
async function triage(item) {
  let tries = 0;
  for (const p of rotation()) {
    if (tries++ >= 3) break;
    let txt = "";
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 60000);
    try {
      await PROVIDER_RUN[p]({ system: TRIAGE_SYS, parts: await toParts(item), text: "分類這張照片，只輸出 JSON。", cfg: { ...cfg[p], effort: "low", code: false },
        onText: x => txt += x, onThink: () => {}, signal: ctrl.signal, session: `ses_examai_${DEVICE}_t${item.id}` });
      clearTimeout(t);
      const j = JSON.parse((txt.match(/\{[\s\S]*\}/) || ["{}"])[0]);
      const ty = String(j.type || "");
      item.type = /作答/.test(ty) && /題目/.test(ty) ? "both" : /答案卷/.test(ty) ? "sheet" : "q";
      item.ctx = typeof j.context === "string" ? j.context.trim() : "";
      item.qs = typeof j.questions === "string" ? j.questions : "";
      item.page = typeof j.page === "string" || typeof j.page === "number" ? String(j.page).trim() : "";
      item.retake = typeof j.retake === "string" ? j.retake.trim() : "";
      item.total = /^\d+$/.test(String(j.total ?? "").trim()) ? +String(j.total).trim() : 0;
      if (j.params && typeof j.params === "object") { store.set("paramRule", j.params); await refreshParams(); }
      idb.put(item).catch(() => {}); renderThumbs();
      return;
    } catch (e) { clearTimeout(t); }
  }
  item.type = "q"; renderThumbs(); toast("判斷不出卷別，先當題目卷（點縮圖可改）");
}
// providers starting from the next in turn
function rotation() {
  const ps = enabledProviders(); if (!ps.length) return [];
  const k = turn++ % ps.length; return [...ps.slice(k), ...ps.slice(0, k)];
}

// Every shot of the same printed question page (several photos of one page go in one request:
// images are cheap input, thinking is the expensive part, and the model can use the clearest shot).
function samePage(item) {
  const isQ = p => p.type === "q" || p.type === "both";
  return item.page && isQ(item) ? photos.filter(p => isQ(p) && p.page === item.page) : [item];
}
const PAGE_ASK = n => `這 ${n} 張是同一頁考卷的不同照片。以最清楚的為準，互相補足看不清楚的地方，回答這一頁的題目。`;
function answerPhoto(item) {
  if (!enabledProviders().length) { toast("⚙️ 還沒設定 API key"); return; }
  const n = photos.indexOf(item) + 1;
  if (item.type === "sheet" || item.type === "both")
    addGroup(`✍️ ${n}`, [item.id], "請逐題抄出這張照片上學生手寫的答案和答案欄版面。", { type: "sheet", sys: SHEET_SYS, photo: item.id });
  const shots = samePage(item);
  if (item.type !== "sheet" && shots.length > 1)          // a retake: every shot of the page plus its current answers to check
    rerunPhoto(item, "📄");
  else if (item.type !== "sheet")
    addGroup(`📄 ${n}`, [item.id], item.kind === "pdf" ? "請回答這份 PDF 裡的所有題目。" : "請回答這張照片裡的題目。", { photo: item.id });
}
$("#btnAsk").onclick = () => {
  const q = $("#askText").value.trim(); if (!q) return;
  if (!enabledProviders().length) return toast("⚙️ 還沒設定 API key");
  const qp = photos.filter(p => p.type !== "sheet");
  addGroup("💬 " + q.slice(0, 20), qp.map(p => p.id), `附上 ${qp.length} 張題目照片。${q}\n（照輸出格式回答）`);
  $("#askText").value = "";
};
function addGroup(title, photoIds, scope, extra = {}) {
  const g = { id: ++seq, title, photoIds, scope, runs: [{ p: nextProvider() }], ...extra };
  groups.push(g); renderAnswers();
  start(g, g.runs[0]);
  return g;
}
// Exam-room conditions: flaky Wi-Fi/4G, overloaded APIs (429/5xx/529), and streams that
// silently hang. A run retries transient failures with backoff, aborts a stream that has been
// silent for too long, and after that hands the job to the next provider.
const STALL_MS = 100000, MAX_TRIES = 3;
function transient(e) {
  if (e.fatal) return false;
  if (e.stalled) return true;
  if (e.name === "TypeError") return true;                       // network dropped / connection reset
  return [408, 409, 425, 429, 500, 502, 503, 504, 529].includes(e.status) || /overloaded|rate.?limit|timeout|network/i.test(e.message || "");
}
async function start(g, r) {
  const myRun = (r.runId = (r.runId || 0) + 1);
  Object.assign(r, { status: "run", text: "", think: "", err: null, t0: Date.now(), t1: null, note: "" });
  dirty(g);
  const items = g.photoIds.map(id => photos.find(p => p.id === id)).filter(Boolean);
  const tried = new Set();
  for (;;) {
    tried.add(r.p);
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      r.ctrl = new AbortController();
      let last = Date.now(), stalled = false;
      const watch = setInterval(() => { if (Date.now() - last > STALL_MS) { stalled = true; r.ctrl.abort(); } }, 2000);
      const bump = () => { last = Date.now(); };
      try {
        const parts = (await Promise.all(items.map(x => toParts(x)))).flat();
        r.text = ""; r.think = "";
        await PROVIDER_RUN[r.p]({
          system: g.sys || $("#sysPrompt").value + (PROVIDER_NOTE[r.p] || ""), parts, text: g.sys === SHEET_SYS || g.sys === FMT_SYS ? g.scope : userText(g.scope),
          cfg: { ...cfg[r.p], code: store.get("code", true) }, signal: r.ctrl.signal, session: `ses_examai_${DEVICE}_g${g.id}`,
          onText: t => { bump(); r.text += t; dirty(g); }, onThink: t => { bump(); r.think += t; dirty(g); },
        });
        clearInterval(watch);
        if (myRun !== r.runId) return;
        // a question reply with no parsable answer (e.g. a model that can't see images, or a tool call
        // written out as text) is a failure, so the next provider gets the photo
        if (!g.sys && ![...ER.parseAnswers(r.text)].length) throw new Error("沒有答案");
        r.status = "done"; r.note = ""; r.t1 = Date.now(); dirty(g);
        if (g.photo && !g.sys && !g.check && enabledProviders().length > 1 && store.get("autoCheck", true)) {
          const p = photos.find(x => x.id === g.photo); if (p) rerunPhoto(p, "🔍");
        }
        return;
      } catch (e) {
        clearInterval(watch);
        if (myRun !== r.runId) return;                             // superseded by a manual retry
        if (stalled) { e = new Error("超過 " + STALL_MS / 1000 + " 秒沒有回應"); e.stalled = true; }
        else if (e.name === "AbortError") { r.status = "err"; r.err = "已停止"; r.t1 = Date.now(); dirty(g); return; }
        lastErr = e;
        if (attempt < MAX_TRIES && transient(e)) {
          r.note = `第 ${attempt} 次失敗（${String(e.message).slice(0, 60)}），${attempt * 3} 秒後重試…`; dirty(g);
          await new Promise(s => setTimeout(s, attempt * 3000));
          if (myRun !== r.runId) return;
          continue;
        }
        break;                                                     // not retryable (bad key, no quota…)
      }
    }
    const next = enabledProviders().find(p => !tried.has(p));
    if (!next) { r.status = "err"; r.err = `${PROVIDERS[r.p].name}：${lastErr.message}`; r.t1 = Date.now(); dirty(g); return; }
    r.note = lastErr.message === "沒有答案" ? `${PROVIDERS[r.p].name} 回覆裡沒有答案，改用 ${PROVIDERS[next].name} 重做` : `${PROVIDERS[r.p].name} 失敗（${String(lastErr.message).slice(0, 50)}），改用 ${PROVIDERS[next].name}`;
    r.p = next; dirty(g);
  }
}
function toParts(item) {
  return [{ kind: item.kind === "pdf" ? "pdf" : "image", mime: item.mime, data: item.data }];
}

// ---------- the answer board: one table, ordered by question number ----------
const CONF = { 高: 3, 中: 2, "": 2, 低: 1 };
const unclear = a => /看不清|不完整|未提供|無法(判斷|得知|作答)/.test(a.ans);
const rank = a => unclear(a) ? 0 : CONF[a.conf] ?? 2;
// Question pages not photographed: the printed page numbers seen on question photos vs 1..total
// (the printed total if any page shows one, else the highest page seen). Answer-sheet pages may be skipped.
function missingPages() {
  const qs = photos.filter(p => p.type === "q" || p.type === "both"), seen = new Set(qs.map(p => +p.page).filter(n => n > 0));
  if (!seen.size) return [];
  const total = Math.max(...qs.map(p => p.total || 0), ...seen), out = [];
  for (let i = 1; i <= Math.min(total, 60); i++) if (!seen.has(i)) out.push(i);
  return out;
}
// Everything the phone and the computer viewer show, as plain data.
function boardState() {
  const ai = new Map(), stu = new Map(), fmt = new Map();
  for (const g of groups) {                                      // creation order: later jobs win ties
    const r = g.runs.find(x => x.text); if (!r) continue;
    for (const [q, a] of ER.parseAnswers(r.text)) {
      if (g.type === "sheet") stu.set(q, a);
      else if (g.type === "fmt") fmt.set(q, { ans: a.ans, gid: g.id });
      else {
        const old = ai.get(q);
        if (!old || g.override || rank(a) >= rank(old)) {
          const changed = g.override && old && old.gid && !ER.same(old.ans, a.ans);     // a second AI disagreed
          ai.set(q, { ...a, conf: changed && a.conf !== "低" ? "中" : a.conf, gid: g.id });
        }
      }
    }
  }
  const p = computeParams();
  if (p) for (const x of p.list) if (x.q) ai.set(+x.q, { ans: x.val, conf: "", note: "", gid: 0 });     // gid 0: computed from the student ID
  const rows = [...new Set([...ai.keys(), ...stu.keys()])].sort((a, b) => a - b).map(q => {
    const a = ai.get(q), s = stu.get(q);
    const row = { q, ans: a ? a.ans : "", conf: a ? a.conf : "", note: a ? a.note : "", sid: !!a && a.gid === 0, unclear: !!a && unclear(a), copy: fmt.has(q) && (!a || fmt.get(q).gid > a.gid) ? fmt.get(q).ans : "" };
    if (s) {
      const written = !ER.BLANK.test(s.ans.replace(/\s/g, ""));
      row.stu = written ? s.ans : "（沒寫）"; row.fmt = s.fmt || "";
      row.verdict = !a || row.unclear ? (written ? "noai" : "blank") : !written ? "blank"
        : ER.same(s.ans, a.ans) ? "ok" : a.conf === "低" ? "unsure" : "bad";
    }
    return row;
  });
  const secs = r => Math.round(((r.t1 || Date.now()) - (r.t0 || Date.now())) / 1000);
  return {
    params: p ? { list: p.list } : null,
    sheet: stu.size > 0, rows, photos: photos.length,
    missing: missingPages(),
    retake: photos.map((p, i) => p.retake && !samePage(p).some(x => !x.retake) ? { n: i + 1, kind: p.type === "sheet" ? "答案卷" : "題目卷", page: p.page || "", why: p.retake } : null).filter(Boolean),
    jobs: groups.map(g => { const r = g.runs[0] || {}; return { id: g.id, title: g.title, who: r.p ? PROVIDERS[r.p].name : "", status: r.status, secs: secs(r), err: r.err, note: r.note }; }),
    raw: groups.map(g => { const r = g.runs[0] || {}; return { id: g.id, title: g.title, text: r.text || r.think || "" }; }),
  };
}

// Answers to fix on the answer sheet get rewritten in that sheet's own layout, automatically
// once nothing else is running.
let fmtSig = store.get("fmtSig", "");
function maybeFormat(s) {
  if (groups.some(g => g.runs.some(r => r.status === "run"))) return;
  const need = s.rows.filter(r => (r.verdict === "bad" || r.verdict === "blank") && r.ans && !r.unclear && !r.copy);
  const sig = need.map(r => r.q + "=" + r.ans).join("|");
  if (!need.length || sig === fmtSig) return;
  fmtSig = sig; store.set("fmtSig", sig);
  formatForSheet(need);
}
function formatForSheet(need) {
  const sheets = photos.filter(p => p.type === "sheet" || p.type === "both");
  if (!sheets.length || !enabledProviders().length) return;
  const list = need.map(r => `第 ${r.q} 題：答案欄版面「${r.fmt || "看照片"}」；正確答案「${r.ans}」`).join("\n");
  addGroup("📝 照答案卷寫法", sheets.map(p => p.id), `把下面這幾題的正確答案，照答案卷上該題答案欄的版面排好：\n${list}`, { type: "fmt", sys: FMT_SYS });
}
// Re-solve the questions where the student and the AI disagree, with every question photo.
function judge() {
  if (!enabledProviders().length) return toast("⚙️ 還沒設定 API key");
  const rows = boardState().rows.filter(c => (c.verdict === "bad" || c.verdict === "unsure") && !c.sid);
  if (!rows.length) return;
  const qp = photos.filter(p => p.type !== "sheet").map(p => p.id);
  const list = rows.map(c => `第 ${c.q} 題：學生寫「${c.stu}」；AI 先前答「${c.ans}」`).join("\n");
  addGroup(`🤖 重算 ${rows.map(c => c.q).join(",")}`, qp,
    `以下幾題學生的答案和 AI 的答案不同。請只針對這幾題從頭仔細重算，不要預設任何一方是對的：\n${list}\n\n照輸出格式回答，並在「註：」寫「學生對」或「學生錯」加一句理由。`, { override: true });
  showTab("answers");
}

// ---------- rendering ----------
let boardDirty = true;
function dirty() { boardDirty = true; }
// while any answer is being generated the app runs a foreground service, so the phone keeps its
// network when it is in the background (MIUI cuts a background app's network: "Failed to fetch")
let busyNow = false;
setInterval(() => {
  if (boardDirty) { boardDirty = false; renderAnswers(); saveGroups(); }
  publish();
  const busy = groups.some(g => g.runs.some(r => r.status === "run"));
  if (busy !== busyNow && IS_APP && AndroidBridge.busy) { busyNow = busy; AndroidBridge.busy(busy); }
}, 250);
setInterval(() => groups.some(g => g.runs.some(r => r.status === "run")) && dirty(), 1000);

const esc = ER.esc;
let rawOpen = false;
function renderAnswers() {
  const s = boardState(), box = $("#answersGrid");
  const html = ER.boardHTML(s, rawOpen);
  if (ER.swap(box, html)) {                        // keeps table scroll; waits while touched
    const d = box.querySelector("details"); if (d) d.ontoggle = () => { rawOpen = d.open; };
    box.querySelectorAll("[data-retry]").forEach(b => b.onclick = () => { const g = groups.find(x => x.id === +b.dataset.retry); if (g) retryGroup(g); });
    const j = box.querySelector('[data-a="judge"]'); if (j) j.onclick = judge;
    const rr = box.querySelector('[data-a="rerun"]'); if (rr) rr.onclick = rerunAll;
  }
  $("#noAns").classList.toggle("hidden", groups.length > 0 || computeParams() !== null);
  const run = groups.filter(g => g.runs.some(r => r.status === "run")).length;
  $("#ansCount").textContent = run ? "⏳" : "";
  markPublish();
  maybeFormat(s);
}
function retryGroup(g) {
  const r = g.runs[0]; r.runId = (r.runId || 0) + 1; r.ctrl && r.ctrl.abort();
  g.runs = [{ p: nextProvider() || r.p }];
  start(g, g.runs[0]);
}
// answer every question photo again on a different provider than last time, sending the previous
// answers along to be checked; the current answers stay on screen until the checked ones replace them
// A photo answered again by a different provider, with the previous answers to check (🔁 by hand,
// 🔍 automatically after each first answer). Answers it changes show yellow on the board.
function rerunAll() {
  const done = new Set();
  for (const p of photos.filter(p => p.type !== "sheet")) { if (done.has(p.id)) continue; samePage(p).forEach(x => done.add(x.id)); rerunPhoto(p, "🔁"); }
}
function rerunPhoto(p, mark) {
  const shots = samePage(p), ids = new Set(shots.map(x => x.id));
  const prev = groups.filter(g => ids.has(g.photo) && !g.sys && g.runs[0].text).pop();
  const used = prev ? prev.runs[0].p : null, en = enabledProviders();
  const who = en.find(x => x !== used) || used || nextProvider();
  const old = prev ? [...ER.parseAnswers(prev.runs[0].text)].map(([q, a]) => `${q}. ${a.ans}`).join("\n") : "";
  addGroup(`${mark} ${photos.indexOf(p) + 1}`, shots.map(x => x.id), (shots.length > 1 ? PAGE_ASK(shots.length) : p.kind === "pdf" ? "請回答這份 PDF 裡的所有題目。" : "請回答這張照片裡的題目。") +
    (old ? `\n另一個 AI 的答案如下，逐題檢查，錯的改正，對的照抄：\n${old}` : ""), { photo: p.id, override: true, check: true, runs: [{ p: who }] });
}
function copy(t) {
  if (window.AndroidBridge && AndroidBridge.copy) return AndroidBridge.copy(t);
  navigator.clipboard.writeText(t).then(() => toast("已複製"), () => toast("複製失敗"));
}
function toast(t) {
  const d = document.createElement("div"); d.textContent = t;
  d.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#333;padding:8px 14px;border-radius:8px;z-index:9";
  document.body.appendChild(d); setTimeout(() => d.remove(), 1800);
}
function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

$("#btnClearAll").onclick = async () => {
  if (!confirm("清除這台裝置上的所有照片與答案？（API keys 不會清）")) return;
  groups.forEach(g => g.runs.forEach(r => r.ctrl && r.ctrl.abort()));
  groups = []; photos = []; idb.set("groups", []).catch(() => {}); localStorage.removeItem("eai_groups"); store.set("paramRule", null); store.set("fmtSig", ""); fmtSig = "";
  paramCache = { key: null, list: null, err: "", example: "" };
  await idb.clear().catch(() => {});
  renderThumbs(); renderParams(); renderAnswers();
};

// ======================= computer viewer (Android app only) =======================
// The app's Java side runs a tiny HTTP server on the phone (port 8080: Android apps can't
// listen below 1024). A computer on the phone's hotspot opens http://<phone-ip>:8080 and
// sees the same answer table; only hotspot / USB connections are served. API keys never leave the phone.
let lastPublish = 0, publishDirty = true;
function markPublish() { publishDirty = true; }
function publish() {
  if (!IS_APP) return;
  const running = groups.some(g => g.runs.some(r => r.status === "run"));
  if (!publishDirty && !(running && Date.now() - lastPublish > 1000)) return;
  publishDirty = false; lastPublish = Date.now();
  try { AndroidBridge.publish(JSON.stringify(boardState())); } catch {}
}
// commands typed on the computer (retry a job, re-solve, ask a follow-up) arrive here
window.remoteCmd = json => {
  let c; try { c = JSON.parse(json); } catch { return; }
  if (c.action === "retry") { const g = groups.find(x => x.id === c.id); if (g) retryGroup(g); }
  if (c.action === "judge") judge();
  if (c.action === "rerun") rerunAll();
  if (c.action === "ask" && c.text) { $("#askText").value = String(c.text).slice(0, 2000); $("#btnAsk").click(); }
};
function renderServerInfo() {
  if (!IS_APP) return;
  let info; try { info = JSON.parse(AndroidBridge.serverInfo()); } catch { return; }
  const kinds = info.kinds || [];
  // only hotspot / USB addresses: a computer can't reach the phone over other networks
  const ips = info.ips.filter((_, i) => kinds[i] === "ap" || kinds[i] === "usb");
  const seen = info.lastSeenMs >= 0 && info.lastSeenMs < 5000;
  $("#pcDot").textContent = ips.length ? `💻 ${ips.map(ip => `${ip}:${info.port}`).join(" ")}${seen ? " ✓" : ""}` : "沒開熱點";
}

// ======================= misc =======================
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { navigator.wakeLock && navigator.wakeLock.request("screen").catch(() => {}); } });

(async function init() {
  initSettings(); renderParams(); refreshParams();
  await loadGroups();
  try { photos = (await idb.all()).sort((a, b) => a.id.localeCompare(b.id)).map(p => ({ ...p, type: p.type || (p.sheet ? "sheet" : "q") })); } catch {}
  dropOrphans(); renderThumbs(); renderAnswers();
  if (IS_APP) { renderServerInfo(); setInterval(renderServerInfo, 2000); }
  navigator.wakeLock && navigator.wakeLock.request("screen").catch(() => {});
  const t = store.get("tab", "shoot");
  showTab(t === "settings" ? "shoot" : t);
  if (!enabledProviders().length || sessionStorage.getItem("eai_afterImport")) showTab("settings");
  sessionStorage.removeItem("eai_afterImport");
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
