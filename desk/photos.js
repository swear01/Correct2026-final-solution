"use strict";
// Shared by the answer page (desk.js) and the phone page (phone.js): uploads, the photo grid and
// the live connection. The page itself defines draw(), called after every change once S is there.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let S = null;

// ---------- upload: shrink on the phone, three at a time, keep trying until it arrives ----------
const ups = new Map(); let active = 0; const waiting = []; let whenSent = null;
async function shrink(file) {
  if (file.type === "application/pdf") return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 2000 / Math.max(w, h));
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
  drain(); changed();
}
async function drain() {
  while (active < 3 && waiting.length) {
    const [id, f] = waiting.shift(); active++;
    send(id, f).finally(() => { active--; drain(); });
  }
  if (!active && !waiting.length && whenSent) { const f = whenSent; whenSent = null; f(); }
}
async function send(id, f) {
  const blob = await shrink(f), u = ups.get(id);
  // A lost connection is retried until it is back; an error on the computer only a few times.
  for (let n = 0, fails = 0; ; n++) {
    try {
      const r = await fetch("photo/" + id, { method: "PUT", body: blob, signal: AbortSignal.timeout(60000) });   // a phone that changed network can hang
      if (r.ok) { u.sent = true; return changed(); }
      if (r.status < 500 || ++fails >= 4) { u.err = await r.text() || "上傳失敗"; return changed(); }
    } catch {}
    await new Promise(r => setTimeout(r, Math.min(5000, 500 * 2 ** n)));
  }
}
$("#album").onclick = () => $("#falbum").click();
$$("input[type=file]").forEach(i => i.onchange = () => { add([...i.files]); i.value = ""; });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); add([...e.dataTransfer.files]); });
addEventListener("paste", e => { if (e.clipboardData.files.length) add([...e.clipboardData.files]); });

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
    `<b>${p.st === "up" ? "上傳中" : p.st === "run" ? "讀取中" : p.st === "err" ? esc(p.msg || "讀取失敗") : TYPE[p.type] + (p.page ? " " + esc(p.page) : "")}</b>${esc(p.retake || p.qs || "")}</button>`).join("");
  $$("#pics .pic").forEach((b, i) => b.onclick = () => { const p = list[i]; if (p.up) { if (p.st === "err") { URL.revokeObjectURL(p.src); ups.delete(p.id); changed(); } return; } $("#view img").src = p.src || "icon.svg"; $("#view").hidden = false; $("#again").hidden = p.st !== "err"; $("#again").onclick = () => { fetch("photo/" + p.id, { method: "POST" }); $("#view").hidden = true; }; $("#del").onclick = () => { if (confirm("刪除這張照片？")) { fetch("photo/" + p.id, { method: "DELETE" }); $("#view").hidden = true; } }; });
}
$("#close").onclick = () => { $("#view").hidden = true; };
function changed() { if (S) { photos(); draw(); } }                     // new state from the server, or an upload moved on
function showWarn() { const w = S.warn.map(x => `<div>${esc(x)}</div>`).join(""); if ($("#warn").innerHTML !== w) $("#warn").innerHTML = w; }

// ---------- connection ----------
// A phone that slept or changed network can hold a dead connection without an error, so silence counts as one.
let es, heard = 0;
function listen() {
  es?.close(); es = new EventSource("events"); heard = Date.now();
  const alive = () => { heard = Date.now(); $("#off").hidden = true; };
  es.onmessage = e => { alive(); S = JSON.parse(e.data); S.skew = S.now - Date.now(); showWarn(); changed(); };
  es.addEventListener("ping", alive);
  es.onerror = () => { $("#off").hidden = false; };
}
addEventListener("DOMContentLoaded", listen);                          // once the page has defined draw()
setInterval(() => { if (es && (Date.now() - heard > 20000 || (es.readyState === 2 && Date.now() - heard > 2000))) { $("#off").hidden = false; listen(); } }, 2000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - heard > 9000) listen(); });
addEventListener("online", listen);
if (navigator.wakeLock) { const k = () => navigator.wakeLock.request("screen").catch(() => {}); k(); document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && k()); }
