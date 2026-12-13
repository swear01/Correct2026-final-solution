"use strict";
// 考試 AI 助手 — a static page with no backend. API keys stay in this browser and
// requests go straight from the device to each provider (all but OpenCode allow browser CORS;
// OpenCode only works inside the Android app).
// In the Android app, the phone also serves a read-only answer viewer to a computer on its hotspot.

const $ = s => document.querySelector(s);

// ======================= providers =======================
const PROVIDERS = {
  anthropic: { name: "Claude",   keyHint: "sk-ant-…" },
  openai:    { name: "GPT",      keyHint: "sk-…" },
  gemini:    { name: "Gemini",   keyHint: "AIza…（AI Studio）或 Vertex key" },
  deepseek:  { name: "DeepSeek", keyHint: "sk-…" },
  // DeepSeek through OpenCode's relay (opencode.ai console key, not an official DeepSeek key).
  opencode:  { name: "DeepSeek (OpenCode)", keyHint: "OpenCode key" },
};
const DEFAULT_CFG = {
  anthropic: { on: true,  model: "claude-opus-5-5", effort: "medium", fast: false, code: true },
  openai:    { on: false, model: "gpt-6.1-terra",   effort: "medium" },
  gemini:    { on: false, model: "gemini-4-neon", endpoint: "auto" },
  deepseek:  { on: false, model: "deepseek-flash" },
  opencode:  { on: false, model: "deepseek-v4.1-flash" },
};

const DEFAULT_SYS = `你是台大「錯誤更正碼」課程的頂尖助教，在考試允許使用 AI 的最後 30 分鐘幫學生作答。目標是「快」而且「準」。你會收到一張題目卷照片、學生的個人參數，以及要回答的範圍。

輸出格式（嚴格遵守，程式會自動解析並和其他 AI 比對）：
### <題號>
答案：<可以直接抄到答案卷的最終答案>
信心：高 / 中 / 低

規則：
1. 回答照片中「題號完整出現」的每一題，依題號順序，一題寫完再寫下一題。不要寒暄、不要重述題目、不要寫推導過程。
2. 答案要簡短、格式標準化，方便和其他 AI 比對：數字照題目要求的位數或科學記號；向量、集合、多項式寫在一行；多個值用「, 」分隔。
3. 題目用到 N、a、b、c、d 等個人參數時，直接用學生提供的數值。姓名、學號、第 3–7 題的個人參數已由程式算好，跳過。
4. 畫圖題（Tanner graph、trellis、電路、樹）把圖改成文字：列出所有邊（如「子0-甲0, 子1-甲1」）、節點值、邊上的機率。
5. 一頁照片可能被切成「上半、下半」兩張圖，中間有重疊；同一題只回答一次，不要重複。
6. 證明題給可以直接抄的精簡完整證明（每步一個等號或不等號，附極短中文理由），可以多行。
7. 不確定講義的記號時，用最標準的慣例作答，信心標「中」或「低」，並在答案下一行寫「註：…」說明採用的慣例。若有課程筆記，以筆記為準。
8. 照片可能是考場匆忙拍的：歪斜、旋轉、有陰影、反光、被手指擋住、印刷偏淡，紙上也可能有學生的手寫筆跡。以印刷的題目為準，忽略手寫。照片看不清楚就照最合理的判讀作答，信心標「低」。題目只拍到一半就跳過並寫「註：題目不完整」。
9. 繁體中文。`;

// Transcribing the student's own handwritten answers (the first two hours are AI-free, so by
// 11:30 the answer sheet is already half filled in; there's no time to copy everything, so the
// AI's job becomes checking what's written and filling the gaps).
const SHEET_SYS = `你是精準的手寫辨識員。照片是學生已經寫了一部分的考卷 / 答案卷。逐題抄出「學生手寫的答案」，不要解題、不要更正、不要評論。

輸出格式（嚴格遵守，程式會自動解析並和 AI 答案比對）：
### <題號>
答案：<學生寫的內容，原樣照抄>

規則：
1. 照片中看得到題號的每一題都要列出，依題號順序。學生沒寫的題目寫「答案：（空白）」。
2. 原樣照抄：學生寫 14/27 就寫 14/27，寫錯也照抄。數學符號用一般文字（ε、α、γ^5、x_1）。
3. 字跡看不清楚就寫最可能的讀法，後面加「(?)」。
4. 印刷的題目文字、題目卷上的計算草稿不是答案，不要抄。被劃掉的字不要抄。
5. 一頁可能被切成上下兩張圖，中間有重疊；同一題只列一次。`;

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
  remember() { return store.get("rememberKeys", !SHARED_ORIGIN); },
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
      const r = indexedDB.open("eai", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("imgs", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction("imgs", mode); const req = fn(t.objectStore("imgs"));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx("readonly", st => st.getAll()); },
  put(x) { return this.tx("readwrite", st => st.put(x)); },
  del(id) { return this.tx("readwrite", st => st.delete(id)); },
  clear() { return this.tx("readwrite", st => st.clear()); },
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
      ${"effort" in c ? `<label>思考深度（越低越快）</label><select data-k="effort">
        ${["low", "medium", "high", "xhigh", "max"].map(e => `<option ${e === c.effort ? "selected" : ""}>${e}</option>`).join("")}</select>` : ""}
      ${p === "gemini" ? `<label>端點</label><select data-k="endpoint">
        ${[["auto", "自動（AIza… 開頭走 AI Studio，其他走 Vertex）"], ["studio", "AI Studio（generativelanguage）"], ["vertex", "Vertex AI express（aiplatform）"]]
          .map(([v, t]) => `<option value="${v}" ${v === c.endpoint ? "selected" : ""}>${t}</option>`).join("")}</select>` : ""}
      ${p === "anthropic" ? `
        <label><input type="checkbox" data-k="fast" ${c.fast ? "checked" : ""}>Fast mode（輸出快約 2.5 倍，但價格 2 倍，預設關）</label>
        <label><input type="checkbox" data-k="code" ${c.code ? "checked" : ""}>用 Python 驗算數值題（更準，每組多幾秒）</label>` : ""}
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
        await PROVIDER_RUN[p]({ system: "只回覆 OK。", parts: [], text: "OK?", cfg: { ...c, code: false, effort: "low" }, onText: t => txt += t, onThink: () => {} });
        out.textContent = `✅ ${((Date.now() - t0) / 1000).toFixed(1)}s：${txt.trim().slice(0, 20)}`;
      } catch (e) { out.textContent = "❌ " + e.message; }
    };
    box.appendChild(d);
  }
}
function initSettings() {
  renderProviders();
  $("#rememberKeys").checked = keys.remember();
  $("#splitOn").checked = useSplit();
  $("#splitOn").onchange = () => store.set("split", $("#splitOn").checked);
  $("#rememberKeys").onchange = () => {
    const vals = {}; for (const p of keys.all()) vals[p] = keys.get(p);
    store.set("rememberKeys", $("#rememberKeys").checked);
    for (const p of keys.all()) keys.set(p, vals[p]);
  };
  $("#btnForget").onclick = () => { if (confirm("清除這台裝置的所有 keys 與 token？")) { keys.forgetAll(); renderProviders(); } };
  for (const id of ["tStart", "tEnd", "notes", "sid"]) {
    const el = $("#" + id); const v = store.get(id, null); if (v !== null) el.value = v;
    el.addEventListener("input", () => store.set(id, el.value));
  }
  $("#sysPrompt").value = store.get("sysPrompt", DEFAULT_SYS);
  $("#sysPrompt").oninput = () => store.set("sysPrompt", $("#sysPrompt").value);
  $("#btnResetSys").onclick = () => { $("#sysPrompt").value = DEFAULT_SYS; store.set("sysPrompt", DEFAULT_SYS); };
  $("#originWarn").classList.toggle("hidden", !SHARED_ORIGIN);
}

// ======================= import / export settings =======================
const SETTINGS_FIELDS = ["tStart", "tEnd", "notes", "sid"];
function exportSettings(withKeys) {
  if (withKeys && !confirm("匯出的檔案會含有明文 API key，拿到檔案的人都能用你的額度。確定要匯出？")) return;
  const out = { app: "examai-settings", version: 1, cfg, split: useSplit(), sysPrompt: $("#sysPrompt").value };
  for (const id of SETTINGS_FIELDS) out[id] = $("#" + id).value;
  if (withKeys) { out.keys = {}; for (const p of keys.all()) if (keys.get(p)) out.keys[p] = keys.get(p); }
  const json = JSON.stringify(out, null, 2);
  if (IS_APP) { copy(json); toast(withKeys ? "已複製設定（含 key）到剪貼簿" : "已複製設定到剪貼簿"); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = withKeys ? "examai-settings-with-keys.json" : "examai-settings.json";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function importSettings(text) {
  let s; try { s = JSON.parse(text); } catch { return toast("❌ 不是有效的設定（JSON 格式錯誤）"); }
  if (!s || s.app !== "examai-settings") return toast("❌ 這不是本 App 匯出的設定");
  if (s.cfg && typeof s.cfg === "object") {
    for (const p in DEFAULT_CFG) if (s.cfg[p] && typeof s.cfg[p] === "object") cfg[p] = { ...DEFAULT_CFG[p], ...cfg[p], ...s.cfg[p] };
    saveCfg();
  }
  if (typeof s.split === "boolean") store.set("split", s.split);
  if (typeof s.sysPrompt === "string" && s.sysPrompt.trim()) store.set("sysPrompt", s.sysPrompt);
  for (const id of SETTINGS_FIELDS) if (typeof s[id] === "string") store.set(id, s[id]);
  let nKeys = 0;
  if (s.keys && typeof s.keys === "object") for (const p of keys.all()) if (typeof s.keys[p] === "string" && s.keys[p].trim()) { keys.set(p, s.keys[p].trim()); nKeys++; }
  sessionStorage.setItem("eai_afterImport", "1");               // reopen on the settings tab
  alert(nKeys ? `已匯入設定和 ${nKeys} 把 key。` : "已匯入設定（檔案裡沒有 key，保留這台裝置原本的 key）。");
  location.reload();
}
$("#btnExport").onclick = () => exportSettings(false);
$("#btnExportKeys").onclick = () => exportSettings(true);
$("#btnImportFile").onclick = () => $("#importPick").click();
$("#importPick").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (f) importSettings(await f.text()); };
$("#btnImportText").onclick = () => { const t = $("#importText").value.trim(); if (t) importSettings(t); };

// ======================= personal parameters =======================
function computeParams(sid) {
  const digits = (sid || "").replace(/\D/g, "");
  if (!digits) return null;
  const N = ((BigInt(digits) * 213214321n) % 1000000000n).toString().padStart(9, "0");
  const ds = [...N].map(Number);
  return {
    digits, N,
    a: ds.map(x => x % 2).join(""),
    b: ds.map(x => x % 3).join(""),
    c: ds.map(x => ["0", "1", "α", "ᾱ"][x % 4]).join(""),
    d: ds.map(x => x % 5).join(""),
  };
}
function renderParams() {
  const p = computeParams($("#sid").value);
  $("#paramTable").innerHTML = !p ? "" : `
    <tr><td>3 N</td><td><b>${p.N}</b></td><td>4 a</td><td><b>${p.a}</b></td></tr>
    <tr><td>5 b</td><td><b>${p.b}</b></td><td>6 c</td><td><b>${p.c}</b></td></tr>
    <tr><td>7 d</td><td><b>${p.d}</b></td><td colspan=2 class="muted">用計算機再驗一次 N</td></tr>`;
}
$("#sid").addEventListener("input", () => { renderParams(); markPublish(); });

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
    $("#camMsg").innerHTML = `<div>無法開啟相機（${e.name}）。<br>可以改用「從相簿」，或確認瀏覽器相機權限。<br><br><button id="btnStartCam" class="pri">再試一次</button></div>`;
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
let photos = []; // {id, kind, mime, data(base64), thumb, src:'local'|'remote', sheet}
let shootMode = "q"; // "q": question paper → AI answers;  "sheet": my written answers → AI checks
document.querySelectorAll("#modeSeg button").forEach(b => b.onclick = () => {
  shootMode = b.dataset.mode;
  document.querySelectorAll("#modeSeg button").forEach(x => x.classList.toggle("on", x === b));
  $("#modeHint").classList.toggle("hidden", shootMode !== "sheet");
});
async function addPhoto(fileOrBlob, src, id) {
  try {
    let item;
    if (fileOrBlob.type === "application/pdf") item = { kind: "pdf", mime: "application/pdf", data: await blobToB64(fileOrBlob) };
    else item = { kind: "image", mime: "image/jpeg", ...(await shrink(fileOrBlob, 4000)) };
    item.id = id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    item.src = src; item.sheet = shootMode === "sheet";
    photos.push(item); idb.put(item).catch(() => {});
    renderThumbs();
    answerPhoto(item);
    return item;
  } catch (err) { alert("讀取失敗：" + err); }
}
// Tap a thumbnail to check sharpness at full size before trusting the answers.
function preview(im) {
  const o = document.createElement("div");
  o.style.cssText = "position:fixed;inset:0;z-index:20;background:#000;overflow:auto;touch-action:pan-x pan-y pinch-zoom";
  o.innerHTML = `<img src="data:image/jpeg;base64,${im.data}" style="width:100%;display:block"><div style="position:fixed;top:10px;right:10px;display:flex;gap:8px"><button data-x="redo">🔁 重新作答</button><button data-x="close" class="pri">✕ 關閉</button></div>`;
  o.querySelector('[data-x="close"]').onclick = () => o.remove();
  o.querySelector('[data-x="redo"]').onclick = () => { o.remove(); answerPhoto(im); showTab("answers"); };
  document.body.appendChild(o);
}
function blobToB64(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.onerror = rej; r.readAsDataURL(b); });
}
function shrink(blob, maxEdge) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxEdge / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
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
    d.innerHTML = (im.kind === "pdf" ? `<div class="pdf">PDF</div>` : `<img src="${im.thumb}">`) + `<span>${im.sheet ? "✍️" : ""}${i + 1}</span><button>✕</button>`;
    if (im.sheet) d.classList.add("sheet");
    d.querySelector("button").onclick = e => { e.stopPropagation(); if (!confirm("刪除這張照片？")) return; photos = photos.filter(x => x !== im); idb.del(im.id).catch(() => {}); renderThumbs(); };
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
    if (/limit:\s*0\b/.test(t) && /free_tier/i.test(t)) e.message = `HTTP 429：這個模型在你的方案沒有額度（limit 0）。免費層的 key 請把模型改成 gemini-4-hydrogen、幫 key 的專案綁定 billing，或改用 Vertex API key。原始訊息：${m}`;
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
    if (o.cfg.fast) body.speed = "fast";
    if (o.cfg.code) body.tools = [{ type: "code_execution_20260521", name: "code_execution" }];
    let container = null;
    for (let round = 0; round < 6; round++) {
      if (container) body.container = container;
      let resp = await anthropicFetch(body, o.signal);
      if (!resp.ok && body.speed && [400, 429, 529].includes(resp.status)) {
        delete body.speed; o.onThink("\n[fast mode 不可用，改一般速度]"); resp = await anthropicFetch(body, o.signal);
      }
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

  openai(o) { return openaiCompat(o, "https://api.openai.com/v1/chat/completions", "openai"); },
  deepseek(o) { return openaiCompat(o, "https://api.deepseek.com/chat/completions", "deepseek"); },
  // OpenCode sends no CORS headers, so this works in the Android app (file:// page with
  // universal access) but a normal browser blocks it.
  opencode(o) { return openaiCompat(o, "https://opencode.ai/inference/openai/v1/chat/completions", "opencode"); },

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
      body: JSON.stringify({ systemInstruction: { parts: [{ text: o.system }] }, contents: [{ role: "user", parts }] }),
    });
    if (!resp.ok) throw await httpErr(resp);
    for await (const ev of sse(resp)) {
      const c = ev.candidates && ev.candidates[0];
      for (const p of (c && c.content && c.content.parts) || []) { if (p.text) (p.thought ? o.onThink : o.onText)(p.text); }
      if (ev.error) throw new Error(ev.error.message);
    }
  },
};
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
async function openaiCompat(o, url, p) {
  const content = o.parts.map(x => x.kind === "pdf"
    ? { type: "file", file: { filename: "exam.pdf", file_data: `data:${x.mime};base64,${x.data}` } }
    : { type: "image_url", image_url: { url: `data:${x.mime};base64,${x.data}`, detail: "high" } });
  content.push({ type: "text", text: o.text });
  const body = { model: o.cfg.model, stream: true, messages: [{ role: "system", content: o.system }, { role: "user", content }] };
  if (p === "openai" && o.cfg.effort) body.reasoning_effort = o.cfg.effort;
  if (p === "deepseek" || p === "opencode") content.forEach(c => { if (c.image_url) delete c.image_url.detail; });
  let resp;
  try {
    resp = await fetch(url, {
      method: "POST", signal: o.signal,
      headers: { "content-type": "application/json", authorization: "Bearer " + keys.get(p) },
      body: JSON.stringify(body),
    });
  } catch (e) {
    // a CORS block looks like a dropped connection; don't burn the retries on it
    if (p === "opencode" && !IS_APP && e.name === "TypeError") {
      const x = new Error("OpenCode 不允許瀏覽器網頁直接呼叫（CORS），請改用 Android App"); x.fatal = true; throw x;
    }
    throw e;
  }
  if (!resp.ok) throw await httpErr(resp);
  for await (const ev of sse(resp)) {
    if (ev.error) throw new Error(ev.error.message || "stream error");
    const d = ev.choices && ev.choices[0] && ev.choices[0].delta; if (!d) continue;
    if (d.reasoning_content) o.onThink(d.reasoning_content);
    if (d.content) o.onText(d.content);
  }
}

// ======================= answering =======================
// One group per photo (plus follow-up questions). Each group runs on every enabled
// provider in parallel; answers are parsed per question and compared side by side.
let groups = store.get("groups", []).map(g => ({ ...g, runs: g.runs.map(r => r.status === "run" ? { ...r, status: "err", err: "中斷了，按 🔁 重送" } : r) }));
let seq = groups.reduce((m, g) => Math.max(m, g.id), 0);
const saveGroups = debounce(() => store.set("groups", groups.map(g => ({ ...g, runs: g.runs.map(({ ctrl, ...r }) => r) }))), 1000);

function userText(scope) {
  const p = computeParams($("#sid").value);
  let t = p ? `學生個人參數（已確認，直接使用）：N = ${p.N}；a1…a9 = ${p.a}；b1…b9 = ${p.b}；c1…c9 = ${p.c}（α、ᾱ ∈ F4）；d1…d9 = ${p.d}\n\n`
            : "（學生沒有提供學號）\n\n";
  const notes = $("#notes").value.trim();
  if (notes) t += `課程筆記（以此為準）：\n${notes}\n\n`;
  return t + scope;
}
function enabledProviders() { return Object.keys(PROVIDERS).filter(p => cfg[p].on && keys.get(p)); }

function answerPhoto(item) {
  const provs = enabledProviders();
  if (!provs.length) { toast("⚙️ 還沒設定 API key"); return; }
  const n = photos.indexOf(item) + 1;
  // one provider is enough to read handwriting; the checking itself uses every provider's answers
  if (item.sheet) return addGroup(`✍️ 核對：第 ${n} 張（我寫的）`, [item.id], "請逐題抄出這張照片上學生手寫的答案。", provs.slice(0, 1), { type: "sheet", sys: SHEET_SYS });
  addGroup(`第 ${n} 張`, [item.id], item.kind === "pdf" ? "請回答這份 PDF 裡的所有題目。" : "請回答這張照片裡的題目。", provs);
}
$("#btnAsk").onclick = () => {
  const q = $("#askText").value.trim(); if (!q) return;
  const provs = enabledProviders(); if (!provs.length) return toast("⚙️ 還沒設定 API key");
  addGroup("追問：" + q.slice(0, 30), photos.map(p => p.id), `附上全部 ${photos.length} 張題目照片。${q}\n（照輸出格式回答）`, provs);
  $("#askText").value = "";
};
function addGroup(title, photoIds, scope, provs, extra = {}) {
  const g = { id: ++seq, title, photoIds, scope, runs: provs.map(p => ({ p })), ...extra };
  groups.push(g); renderAnswers();
  g.runs.forEach(r => start(g, r));
}
// Exam-room conditions: flaky Wi-Fi/4G, overloaded APIs (429/5xx/529), and streams that
// silently hang. Each run retries transient failures with backoff and aborts a stream that
// has been silent for too long, so nobody has to babysit the retry button.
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
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    r.ctrl = new AbortController();
    let last = Date.now(), stalled = false;
    const watch = setInterval(() => { if (Date.now() - last > STALL_MS) { stalled = true; r.ctrl.abort(); } }, 2000);
    const bump = () => { last = Date.now(); };
    try {
      const parts = (await Promise.all(items.map(x => toParts(x, items.length)))).flat();
      r.text = ""; r.think = "";
      await PROVIDER_RUN[r.p]({
        system: g.sys || $("#sysPrompt").value, parts, text: userText(g.scope), cfg: cfg[r.p], signal: r.ctrl.signal,
        onText: t => { bump(); r.text += t; dirty(g); }, onThink: t => { bump(); r.think += t; dirty(g); },
      });
      clearInterval(watch);
      if (myRun !== r.runId) return;
      r.status = "done"; r.note = ""; groups.forEach(x => x.type === "sheet" && dirty(x)); break;
    } catch (e) {
      clearInterval(watch);
      if (myRun !== r.runId) return;                               // superseded by a manual retry
      if (stalled) { e = new Error("超過 " + STALL_MS / 1000 + " 秒沒有回應"); e.stalled = true; }
      else if (e.name === "AbortError") { r.status = "err"; r.err = "已停止"; break; }
      if (attempt < MAX_TRIES && transient(e)) {
        r.note = `第 ${attempt} 次失敗（${String(e.message).slice(0, 60)}），${attempt * 3} 秒後自動重試…`; dirty(g);
        await new Promise(s => setTimeout(s, attempt * 3000));
        if (myRun !== r.runId) return;
        continue;
      }
      r.status = "err"; r.err = e.message; break;           // not retryable (bad key, no quota…)
    }
  }
  r.t1 = Date.now(); dirty(g);
}

// ---------- image tiling for reading accuracy ----------
// Claude's high-res vision reads up to 2576 px on the long edge and ~4784 visual tokens
// (~3.6 MP) per image; bigger images are downscaled. A whole A4/A3 page in one image ends
// up around 190 dpi, where subscripts and small digits get misread. Splitting a portrait
// page into overlapping top/bottom halves roughly doubles the pixels per character.
const MAX_EDGE = 2576, MAX_PIX = 3.5e6;
const tileCache = new Map();
function useSplit() { return store.get("split", true); }
async function toParts(item, nItems) {
  if (item.kind === "pdf") return [{ kind: "pdf", mime: item.mime, data: item.data }];
  const key = item.id + (useSplit() ? ":s" : ":w") + (nItems > 10 ? ":m" : "");
  if (!tileCache.has(key)) tileCache.set(key, makeTiles(item, nItems > 10 ? 1900 : MAX_EDGE));
  return (await tileCache.get(key)).map(data => ({ kind: "image", mime: "image/jpeg", data }));
}
async function makeTiles(item, maxEdge) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = "data:image/jpeg;base64," + item.data; });
  const W = img.width, H = img.height;
  const boxes = useSplit() && H > W * 1.15
    ? [[0, 0, W, Math.round(H * 0.56)], [0, Math.round(H * 0.44), W, H - Math.round(H * 0.44)]]   // top / bottom, 12% overlap
    : useSplit() && W > H * 1.15
    ? [[0, 0, Math.round(W * 0.56), H], [Math.round(W * 0.44), 0, W - Math.round(W * 0.44), H]]   // landscape (e.g. A3 spread)
    : [[0, 0, W, H]];
  return boxes.map(([x, y, w, h]) => {
    const s = Math.min(1, maxEdge / Math.max(w, h), Math.sqrt(MAX_PIX / (w * h)));
    const c = document.createElement("canvas");
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    const ctx = c.getContext("2d"); ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  });
}

// ---------- rendering ----------
const pending = new Set();
function dirty(g) { pending.add(g); }
setInterval(() => {
  if (pending.size) { for (const g of pending) renderGroup(g); pending.clear(); saveGroups(); updateCount(); markPublish(); }
  publish();
  tick();
}, 250);
setInterval(() => groups.forEach(g => g.runs.some(r => r.status === "run") && dirty(g)), 1000);

const esc = ER.esc;
function renderAnswers() {
  const box = $("#answersGrid"); box.innerHTML = "";
  for (const g of [...groups].reverse()) { const el = document.createElement("div"); el.className = "card"; el.id = "g" + g.id; box.appendChild(el); renderGroup(g); }
  $("#noAns").classList.toggle("hidden", groups.length > 0);
  updateCount(); markPublish();
}
function updateCount() {
  const run = groups.filter(g => g.runs.some(r => r.status === "run")).length;
  $("#ansCount").textContent = groups.length ? (run ? `${run}⏳` : `${groups.length}`) : "";
}
// AI answers per question, from every question-paper / follow-up group, all providers.
// Later groups (retries, re-solves, follow-ups) override earlier ones for the same question.
function aiAnswers() {
  const by = new Map();
  for (const g of groups) {
    if (g.type === "sheet") continue;
    const got = new Map();
    for (const r of g.runs) {
      if (!r.text) continue;
      for (const [q, a] of ER.parseAnswers(r.text)) {
        if (!got.has(q)) got.set(q, []);
        got.get(q).push({ ans: a.ans, conf: a.conf, p: PROVIDERS[r.p].name });
      }
    }
    for (const [q, list] of got) by.set(q, list);
  }
  // Q3–7 are the personal parameters: computed exactly from the student ID, no AI needed
  const p = computeParams($("#sid").value);
  if (p) [p.N, p.a, p.b, p.c, p.d].forEach((v, i) => by.set(3 + i, [{ ans: v, conf: "", p: "學號計算" }]));
  return by;
}
function buildCheck(g) {
  const r = g.runs.find(x => x.text); if (!r) return null;
  const stu = ER.parseAnswers(r.text), ai = aiAnswers(), out = [];
  for (const [q, s] of stu) {
    const list = ai.get(q) || [];
    const written = !ER.BLANK.test(s.ans.replace(/\s/g, ""));
    // majority answer among providers (ties: first, i.e. the provider listed first in settings)
    let best = null, bestN = 0;
    for (const a of list) { const k = list.filter(b => ER.same(b.ans, a.ans)).length; if (k > bestN) { best = a; bestN = k; } }
    const alts = list.filter(a => best && !ER.same(a.ans, best.ans)).map(a => `${a.p}: ${a.ans}`).join("；");
    let verdict;
    if (!written) verdict = list.length ? "blank" : "noai";
    else if (!list.length) verdict = "noai";
    else if (list.some(a => ER.same(s.ans, a.ans))) verdict = ER.same(s.ans, best.ans) && !alts ? "ok" : "unsure";
    else verdict = alts ? "unsure" : "bad";
    out.push({ q, stu: written ? s.ans : "（沒寫）", ai: best ? best.ans + (best.conf ? `（信心${best.conf}）` : "") : "", alts, verdict });
  }
  return out;
}
// Re-solve only the questions where the student and the AI disagree, with every question photo.
function judge(g) {
  const provs = enabledProviders(); if (!provs.length) return toast("⚙️ 還沒設定 API key");
  const rows = (buildCheck(g) || []).filter(c => c.verdict === "bad" || c.verdict === "unsure");
  if (!rows.length) return;
  let qp = photos.filter(p => !p.sheet).map(p => p.id); if (!qp.length) qp = photos.map(p => p.id);
  const list = rows.map(c => `第 ${c.q} 題：學生寫「${c.stu}」；AI 先前答「${c.ai}」${c.alts ? `（其他 AI：${c.alts}）` : ""}`).join("\n");
  addGroup(`🤖 重解 ${rows.map(c => c.q).join(", ")}`, qp,
    `以下幾題學生的答案和 AI 的答案不同。請針對這幾題（只做這幾題）從頭仔細重算，不要預設任何一方是對的：\n${list}\n\n照輸出格式回答，並在「註：」寫「學生對」或「學生錯」加一句理由。`, provs);
  showTab("answers");
}

// Plain snapshot of a group: what both the phone and the computer viewer render.
function snap(g) {
  const ph = g.photoIds.length === 1 && photos.find(p => p.id === g.photoIds[0]);
  return {
    id: g.id, title: g.title, thumb: ph && ph.thumb, check: g.type === "sheet" ? buildCheck(g) : undefined,
    runs: g.runs.map(r => ({
      name: PROVIDERS[r.p].name, status: r.status, text: r.text || "", think: (r.think || "").slice(-200),
      err: r.err, note: r.note, secs: Math.round(((r.t1 || Date.now()) - (r.t0 || Date.now())) / 1000),
    })),
  };
}
function renderGroup(g) {
  const el = document.getElementById("g" + g.id); if (!el) return;
  const openRaw = [...el.querySelectorAll("details[open]")].map(d => d.dataset.p);
  el.innerHTML = ER.groupHTML(snap(g), openRaw);
  el.querySelector('[data-a="copy"]').onclick = () => copy(g.runs.map(r => `【${PROVIDERS[r.p].name}】\n${r.text}`).join("\n\n"));
  el.querySelector('[data-a="retry"]').onclick = () => retryGroup(g);
  const j = el.querySelector('[data-a="judge"]'); if (j) j.onclick = () => judge(g);
}
function retryGroup(g) {
  const provs = enabledProviders();
  g.runs.forEach(r => { r.runId = (r.runId || 0) + 1; r.ctrl && r.ctrl.abort(); });
  g.runs = (provs.length ? (g.type === "sheet" ? provs.slice(0, 1) : provs) : g.runs.map(r => r.p)).map(p => ({ p }));
  g.runs.forEach(r => start(g, r));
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
  groups = []; photos = []; store.set("groups", []); await idb.clear().catch(() => {});
  renderThumbs(); renderAnswers();
};

// ======================= computer viewer (Android app only) =======================
// The app's Java side runs a tiny HTTP server on the phone (port 8080). A computer on the
// phone's hotspot opens http://<phone-ip>:8080, types the 6-digit PIN, and sees these same
// answer cards. API keys never leave the phone; the computer only gets the answers.
let lastPublish = 0, publishDirty = true;
function markPublish() { publishDirty = true; }
function publish() {
  if (!IS_APP) return;
  const running = groups.some(g => g.runs.some(r => r.status === "run"));
  if (!publishDirty && !(running && Date.now() - lastPublish > 1000)) return;
  publishDirty = false; lastPublish = Date.now();
  const p = computeParams($("#sid").value);
  try { AndroidBridge.publish(JSON.stringify({ params: p, groups: [...groups].reverse().map(snap), photos: photos.length })); } catch {}
}
// commands typed on the computer (retry a card, ask a follow-up) arrive here
window.remoteCmd = json => {
  let c; try { c = JSON.parse(json); } catch { return; }
  if (c.action === "retry") { const g = groups.find(x => x.id === c.id); if (g) retryGroup(g); }
  if (c.action === "judge") { const g = groups.find(x => x.id === c.id); if (g) judge(g); }
  if (c.action === "ask" && c.text) { $("#askText").value = String(c.text).slice(0, 2000); $("#btnAsk").click(); }
};
function renderServerInfo() {
  if (!IS_APP) return;
  let info; try { info = JSON.parse(AndroidBridge.serverInfo()); } catch { return; }
  const box = $("#pcLink"); box.classList.remove("hidden");
  const urls = info.ips.length ? info.ips.map(ip => `http://${ip}:${info.port}`).join("<br>") : "（先開手機熱點，再看這裡）";
  const seen = info.lastSeenMs >= 0 && info.lastSeenMs < 5000;
  box.innerHTML = `<div class="row"><div style="flex:3">💻 電腦連手機熱點後打開<br><b class="mono">${urls}</b></div>
    <div style="flex:1;text-align:right">PIN<br><b class="mono" style="font-size:22px">${info.pin}</b></div></div>
    <div class="muted">${seen ? "✅ 電腦已連線" : "電腦尚未連線"}</div>`;
  $("#pcDot").textContent = seen ? "💻✓" : "";
}

// ======================= timer / misc =======================
function tick() {
  const now = new Date();
  const at = hm => { const [h, m] = (hm || "0:0").split(":").map(Number); const d = new Date(now); d.setHours(h, m, 0, 0); return d; };
  const s = at($("#tStart").value), e = at($("#tEnd").value);
  const fmt = ms => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  $("#timer").textContent = now < s && s - now < 3 * 3600e3 ? "AI 開放 " + fmt(s - now) : now >= s && now < e ? "剩 " + fmt(e - now) : "";
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { navigator.wakeLock && navigator.wakeLock.request("screen").catch(() => {}); } });

(async function init() {
  initSettings(); renderParams(); tick();
  try { photos = (await idb.all()).sort((a, b) => a.id.localeCompare(b.id)); } catch {}
  renderThumbs(); renderAnswers();
  if (IS_APP) { renderServerInfo(); setInterval(renderServerInfo, 2000); }
  navigator.wakeLock && navigator.wakeLock.request("screen").catch(() => {});
  const t = store.get("tab", "shoot");
  showTab(t === "settings" ? "shoot" : t);
  if (!enabledProviders().length || sessionStorage.getItem("eai_afterImport")) showTab("settings");
  sessionStorage.removeItem("eai_afterImport");
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
