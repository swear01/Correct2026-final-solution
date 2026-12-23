"use strict";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let skew = 0, S = null, filter = "all", tab = "photos";
const post = c => fetch("do", { method: "POST", body: JSON.stringify(c) }).then(r => { if (!r.ok) throw 0; }).catch(() => { $("#off").hidden = false; });
// ᾱ, γ̄: fonts misplace the combining bar, so draw it
const rich = t => ER.rich(t).replace(/\u1fb1/g, "α\u0304").replace(/(\p{L})[\u0304\u0305]/gu, '<span class="ov">$1</span>');
const wide = () => innerWidth >= 900;

function show(t) {
  tab = t; scrollTo(0, 0);
  $("#photos").hidden = t !== "photos"; $("#answers").hidden = t !== "answers";
  $$(".tab").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $("#dock").hidden = t !== "photos";
  if (t === "answers") ER.fit($("#list"));
}
$$(".tab").forEach(b => b.onclick = () => show(b.dataset.tab));

// ---------- upload: shrink on the phone, three at a time, keep trying until it arrives ----------
const ups = new Map(); let active = 0; const waiting = []; let startAfter = false;
async function shrink(file) {
  if (file.type === "application/pdf") return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 2400 / Math.max(w, h));
    const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, "image/jpeg", 0.85)) || file;
  } catch { return file; } finally { URL.revokeObjectURL(url); }
}
function add(files) {
  for (const f of files) {
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    ups.set(id, { url: f.type === "application/pdf" ? "" : URL.createObjectURL(f), err: "" }); waiting.push([id, f]);
  }
  drain(); photos();
}
async function drain() {
  while (active < 3 && waiting.length) {
    const [id, f] = waiting.shift(); active++;
    send(id, f).finally(() => { active--; drain(); });
  }
  if (!active && !waiting.length && startAfter) { startAfter = false; post({ a: "start" }); }
}
async function send(id, f) {
  const blob = await shrink(f), u = ups.get(id);
  for (let n = 0; ; n++) {
    try {
      const r = await fetch("photo/" + id, { method: "PUT", body: blob });
      if (r.ok) { u.sent = true; return photos(); }
      if (r.status < 500) { u.err = await r.text(); return photos(); }
    } catch {}
    await new Promise(r => setTimeout(r, Math.min(5000, 500 * 2 ** n)));
  }
}
$("#cam").onclick = () => $("#fcam").click(); $("#album").onclick = () => $("#falbum").click();
for (const s of ["#fcam", "#falbum"]) $(s).onchange = e => { add([...e.target.files]); e.target.value = ""; };
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); add([...e.dataTransfer.files]); });
addEventListener("paste", e => { if (e.clipboardData.files.length) add([...e.clipboardData.files]); });
function go() { if (active || waiting.length) startAfter = true; else post({ a: "start" }); show("answers"); }
$("#go").onclick = $("#deskgo").onclick = go;

const TYPE = { question: "題目卷", sheet: "答案卷", both: "題目＋答案" };
let picKey = "";
function photos() {
  if (!S) return;
  const have = new Set(S.photos.map(p => p.id));
  for (const [id, u] of ups) if (u.sent && have.has(id)) { if (u.url) URL.revokeObjectURL(u.url); ups.delete(id); }
  const list = [...S.photos.map(p => ({ ...p, src: p.pdf ? "" : "photo/" + p.id })), ...[...ups].filter(([id]) => !have.has(id)).map(([id, u]) => ({ id, src: u.url, st: u.err ? "err" : "up", up: true, msg: u.err }))];
  const key = JSON.stringify(list); if (key === picKey) return; picKey = key;
  $("#pics").innerHTML = list.map((p, i) => `<button class="pic ${p.st === "up" || p.st === "run" ? "busy" : ""} ${p.st === "err" || p.retake ? "bad" : ""}" data-id="${p.id}">` +
    (p.src ? `<img class="im" src="${p.src}" alt="第 ${i + 1} 張" loading="lazy">` : `<div class="im">PDF</div>`) +
    `<b>${p.st === "up" ? "上傳中" : p.st === "run" ? "讀取中" : p.st === "err" ? ER.esc(p.msg || "讀取失敗") : TYPE[p.type] + (p.page ? " " + ER.esc(p.page) : "")}</b>${ER.esc(p.retake || p.qs || "")}</button>`).join("");
  $("#empty").hidden = list.length > 0;
  $$("#pics .pic").forEach((b, i) => b.onclick = () => { const p = list[i]; if (p.up) { if (p.st === "err") { ups.delete(p.id); photos(); } return; } $("#view img").src = p.src || "icon.svg"; $("#view").hidden = false; $("#del").onclick = () => { if (confirm("刪除這張照片？")) { fetch("photo/" + p.id, { method: "DELETE" }); $("#view").hidden = true; } }; });
  const none = !list.length; for (const b of [$("#go"), $("#deskgo")]) { b.disabled = none; b.hidden = !!S.started; }
}
$("#close").onclick = () => { $("#view").hidden = true; };

// ---------- answers: only rows that changed are redrawn, so scrolling and copying are not disturbed ----------
const drawn = new Map();
const unclear = r => /看不清/.test(r.ans);
const level = r => r.st === "err" ? "err" : r.st === "wait" || r.st === "run" ? r.st : r.conf === "低" || unclear(r) ? "low" : r.conf === "中" ? "mid" : "done";
const doubt = r => ["err", "low", "mid"].includes(level(r)) || r.cmp === "不同";
const visible = r => filter === "all" || (filter === "todo" ? !r.ok : doubt(r));
const cls = r => `${level(r)} ${r.st === "check" ? "run" : ""} ${r.ok ? "ok" : ""} ${r.cmp === "不同" ? "wrong" : ""}`;
function answers() {
  const list = $("#list"), keep = new Set(); let at = list.firstElementChild;
  for (const r of S.rows.filter(visible)) {
    keep.add(r.q);
    let d = drawn.get(r.q);
    if (!d) { const el = document.createElement("div"); el.id = "q" + r.q; d = { el, key: "" }; drawn.set(r.q, d); }
    const key = r.ans + "\0" + r.note + "\0" + (r.ans ? "" : r.st);
    if (key !== d.key) {
      d.key = key;
      d.el.innerHTML = `<button class="q" aria-label="第 ${r.q} 題抄好了">${r.q}</button><div class="b">${r.ans ? `<div class="ans rx">${rich(r.ans)}</div>${/<svg/.test(r.ans) ? "" : ER.edgeFig(r.ans)}` : `<span class="dots">${r.st === "err" ? "沒算完" : "…"}</span>`}${r.note ? `<div class="note">${rich(r.note)}</div>` : ""}</div><button class="redo" aria-label="重算第 ${r.q} 題">↻</button>`;
      d.el.querySelector(".q").onclick = () => post({ a: "copied", q: r.q, ok: !S.rows.find(x => x.q === r.q).ok });
      d.el.querySelector(".redo").onclick = () => post({ a: "redo", qs: [r.q] });
      d.fresh = true;
    }
    d.el.className = "row " + cls(r); d.el.querySelector(".redo").hidden = ["wait", "run", "check"].includes(r.st) || !!r.param;
    if (d.el !== at) list.insertBefore(d.el, at); else at = at.nextElementSibling;
    if (d.fresh) { d.fresh = false; ER.fit(d.el); }
  }
  for (const [q, d] of drawn) if (!keep.has(q)) { d.el.remove(); drawn.delete(q); }
  const map = S.rows.map(r => `<button class="${cls(r)}" data-q="${r.q}">${r.q}</button>`).join("");
  if ($("#map").dataset.k !== map) { $("#map").dataset.k = map; $("#map").innerHTML = map; }
  $("#redoall").hidden = !S.rows.some(r => doubt(r) && !r.param);
  const a = S.asks.map(x => `<div class="ask"><b>${ER.esc(x.q)}</b><div class="rx">${x.ans ? rich(x.ans) : x.st === "err" ? "沒算完" : "…"}</div></div>`).join("");
  if ($("#asks").dataset.k !== a) { $("#asks").dataset.k = a; $("#asks").innerHTML = a; }
}
$("#map").onclick = e => { const q = e.target.dataset.q; if (!q) return; if (!drawn.has(+q)) setFilter("all"); $("#q" + q).scrollIntoView({ block: wide() ? "center" : "start" }); };
function setFilter(f) { filter = f; $$("[data-f]").forEach(b => b.classList.toggle("on", b.dataset.f === f)); answers(); }
$$("[data-f]").forEach(b => b.onclick = () => setFilter(b.dataset.f));
$("#redoall").onclick = () => post({ a: "redo", qs: S.rows.filter(r => doubt(r) && !r.param && !["wait", "run", "check"].includes(r.st)).map(r => r.q) });
$("#askbar").onsubmit = e => { e.preventDefault(); const t = $("#ask").value.trim(); if (t) { post({ a: "ask", text: t }); $("#ask").value = ""; } };

$("#sid").onchange = e => post({ a: "sid", sid: e.target.value });
$("#fresh").onclick = () => { if (confirm("換一份新的考卷？目前這份會留在電腦上。")) post({ a: "new" }).then(() => show("photos")); };

function status() {
  if (!S) return;
  const n = S.rows.length, done = S.rows.filter(r => r.st === "done" || r.st === "check").length, copied = S.rows.filter(r => r.ok).length;
  const reading = S.photos.filter(p => p.st === "run").length + ups.size;
  const t = S.jobs.filter(j => j.t0).map(j => j.t0), secs = t.length ? Math.round((Date.now() + skew - Math.min(...t)) / 1000) : 0;
  $("#status").textContent = reading ? `讀照片，剩 ${reading} 張` : S.started && done < n ? `${done}/${n} 題　${secs} 秒` : S.jobs.length ? `${S.jobs[0].title}　${secs} 秒` : n ? `已抄 ${copied}/${n}` : S.photos.length ? `${S.photos.length} 張` : "";
  $("#prog").style.width = n && done < n ? `${100 * done / n}%` : "0";
}
setInterval(status, 1000);

function draw() {
  const w = S.warn.map(x => `<div>${ER.esc(x)}</div>`).join(""); if ($("#warn").innerHTML !== w) $("#warn").innerHTML = w;
  if (document.activeElement !== $("#sid")) $("#sid").value = S.config.sid || "";
  photos(); answers(); status();
}
(function listen() {
  const es = new EventSource("events");
  es.onmessage = e => { $("#off").hidden = true; S = JSON.parse(e.data); skew = S.now - Date.now(); draw(); };
  es.onerror = () => { $("#off").hidden = false; if (es.readyState === 2) setTimeout(listen, 2000); };
})();
fetch("connect").then(r => r.json()).then(l => { $("#connect").innerHTML = l.map(x => `${x.qr}<p>${ER.esc(x.url)}</p>`).join("") || "<p>電腦沒有連上手機熱點或 Wi-Fi</p>"; });
if (navigator.wakeLock) { const k = () => navigator.wakeLock.request("screen").catch(() => {}); k(); document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && k()); }
