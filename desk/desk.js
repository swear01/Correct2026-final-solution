"use strict";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let skew = 0, S = null, filter = "all";
const post = c => fetch("do", { method: "POST", body: JSON.stringify(c) }).then(r => { if (!r.ok) throw 0; }).catch(() => { $("#off").hidden = false; });
// ᾱ, γ̄: fonts misplace the combining bar, so draw it
const rich = t => ER.rich(t).replace(/\u1fb1/g, "α\u0304").replace(/(\p{L})[\u0304\u0305]/gu, '<span class="ov">$1</span>');
// A table or formula that is too wide first gets the whole row's width, then shrinks on its own;
// if even that is not enough it scrolls, and its edge fades so nobody copies half of it.
function fit(box) {
  for (const rx of box.querySelectorAll(".ans")) {
    const row = rx.closest(".row"), els = [...rx.querySelectorAll("table.md, math")], over = () => rx.scrollWidth > rx.clientWidth + 1;
    row.classList.remove("wide"); rx.classList.remove("more"); els.forEach(el => { el.style.zoom = ""; });
    if (!rx.clientWidth || !over()) continue;
    row.classList.add("wide");
    for (const el of els) { const k = (rx.clientWidth - 3) / el.getBoundingClientRect().width; if (k < 1) el.style.zoom = Math.max(0.6, k - 0.005).toFixed(3); }
    rx.classList.toggle("more", over());
    rx.onscroll = () => rx.classList.toggle("more", rx.scrollLeft + rx.clientWidth < rx.scrollWidth - 2);
  }
}
let fitT; addEventListener("resize", () => { clearTimeout(fitT); fitT = setTimeout(() => fit($("#list")), 150); });
const wide = () => innerWidth >= 1000;

function show(t) {
  scrollTo(0, 0);
  $("#photos").hidden = t !== "photos"; $("#answers").hidden = t !== "answers";
  $$(".tab").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $("#dock").hidden = t !== "photos";
  if (t === "answers") fit($("#list"));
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
  // A lost connection is retried until it is back; an error on the computer only a few times.
  for (let n = 0, fails = 0; ; n++) {
    try {
      const r = await fetch("photo/" + id, { method: "PUT", body: blob });
      if (r.ok) { u.sent = true; return photos(); }
      if (r.status < 500 || ++fails >= 4) { u.err = await r.text() || "上傳失敗"; return photos(); }
    } catch {}
    await new Promise(r => setTimeout(r, Math.min(5000, 500 * 2 ** n)));
  }
}
$("#cam").onclick = () => $("#fcam").click(); $("#album").onclick = $("#add").onclick = () => $("#falbum").click();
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
  const key = JSON.stringify(list) + !!S.started; if (key === picKey) return; picKey = key;
  $("#pics").innerHTML = list.map((p, i) => `<button class="pic ${p.st === "up" || p.st === "run" ? "busy" : ""} ${p.st === "err" || p.retake ? "bad" : ""}" data-id="${p.id}">` +
    (p.src ? `<img class="im" src="${p.src}" alt="第 ${i + 1} 張" loading="lazy">` : `<div class="im">PDF</div>`) +
    `<b>${p.st === "up" ? "上傳中" : p.st === "run" ? "讀取中" : p.st === "err" ? ER.esc(p.msg || "讀取失敗") : TYPE[p.type] + (p.page ? " " + ER.esc(p.page) : "")}</b>${ER.esc(p.retake || p.qs || "")}</button>`).join("");
  $("#empty").hidden = list.length > 0;
  $$("#pics .pic").forEach((b, i) => b.onclick = () => { const p = list[i]; if (p.up) { if (p.st === "err") { ups.delete(p.id); photos(); } return; } $("#view img").src = p.src || "icon.svg"; $("#view").hidden = false; $("#del").onclick = () => { if (confirm("刪除這張照片？")) { fetch("photo/" + p.id, { method: "DELETE" }); $("#view").hidden = true; } }; });
  const none = !list.length; for (const b of [$("#go"), $("#deskgo")]) { b.disabled = none; b.hidden = !!S.started; }
}
$("#close").onclick = () => { $("#view").hidden = true; };

// ---------- answers: only rows that changed are redrawn, so scrolling and copying are not disturbed ----------
const NAME = { all: "全部", todo: "未抄", doubt: "要檢查" }, drawn = new Map();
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
      d.el.innerHTML = `<button class="q" aria-label="第 ${r.q} 題抄好了"><span class="n">${r.q}</span></button><div class="b">${r.ans ? `<div class="ans rx">${rich(r.ans)}</div>${/<svg/.test(r.ans) ? "" : ER.edgeFig(r.ans)}` : `<span class="dots">${r.st === "err" ? "沒算完" : "…"}</span>`}${r.note ? `<div class="note">${rich(r.note)}</div>` : ""}</div><button class="redo" aria-label="重算第 ${r.q} 題">↻</button>`;
      d.el.querySelector(".q").onclick = () => post({ a: "copied", q: r.q, ok: !S.rows.find(x => x.q === r.q).ok });
      d.el.querySelector(".redo").onclick = () => post({ a: "redo", qs: [r.q] });
      d.fresh = true;
    }
    d.el.className = `row ${cls(r)} ${d.el.classList.contains("wide") ? "wide" : ""}`; d.el.querySelector(".redo").hidden = ["wait", "run", "check"].includes(r.st) || !!r.param;
    if (d.el !== at) list.insertBefore(d.el, at); else at = at.nextElementSibling;
    if (d.fresh) { d.fresh = false; fit(d.el); }
  }
  for (const [q, d] of drawn) if (!keep.has(q)) { d.el.remove(); drawn.delete(q); }
  const map = S.rows.map(r => `<button class="${cls(r)}" data-q="${r.q}"><span class="n">${r.q}</span></button>`).join("");
  if ($("#map").dataset.k !== map) { $("#map").dataset.k = map; $("#map").innerHTML = map; }
  const count = { all: S.rows.length, todo: S.rows.filter(r => !r.ok).length, doubt: S.rows.filter(doubt).length };
  $$("[data-f]").forEach(b => { const t = NAME[b.dataset.f] + " " + count[b.dataset.f]; if (b.textContent !== t) b.textContent = t; });
  $("#nav").hidden = !S.rows.length;
  $("#redoall").hidden = !S.rows.some(r => doubt(r) && !r.param);
  const a = S.asks.map(x => `<div class="ask"><b>${ER.esc(x.q)}</b><div class="rx">${x.ans ? rich(x.ans) : x.st === "err" ? "沒算完" : "…"}</div></div>`).join("");
  if ($("#asks").dataset.k !== a) { $("#asks").dataset.k = a; $("#asks").innerHTML = a; }
}
$("#map").onclick = e => { const q = e.target.closest("[data-q]")?.dataset.q; if (!q) return; if (!drawn.has(+q)) setFilter("all"); $("#q" + q).scrollIntoView({ block: wide() ? "center" : "start" }); };
function setFilter(f) { filter = f; $$("[data-f]").forEach(b => b.classList.toggle("on", b.dataset.f === f)); answers(); }
$$("[data-f]").forEach(b => b.onclick = () => setFilter(b.dataset.f));
$("#redoall").onclick = () => post({ a: "redo", qs: S.rows.filter(r => doubt(r) && !r.param && !["wait", "run", "check"].includes(r.st)).map(r => r.q) });
$("#askbar").onsubmit = e => { e.preventDefault(); const t = $("#ask").value.trim(); if (t) { post({ a: "ask", text: t }); $("#ask").value = ""; } };

for (const s of ["#sid", "#name"]) $(s).onchange = () => post({ a: "me", sid: $("#sid").value, name: $("#name").value });
$("#fresh").onclick = () => { if (confirm("換一份新的考卷？目前這份會留在電腦上。")) post({ a: "new" }).then(() => show("photos")); };

function status() {
  if (!S) return;
  const n = S.rows.length, done = S.rows.filter(r => r.st === "done" || r.st === "check").length, copied = S.rows.filter(r => r.ok).length;
  const reading = S.photos.filter(p => p.st === "run").length + [...ups.values()].filter(u => !u.err).length;
  const t = S.jobs.filter(j => j.t0).map(j => j.t0), secs = t.length ? Math.round((Date.now() + skew - Math.min(...t)) / 1000) : 0;
  $("#status").textContent = reading ? `讀照片，剩 ${reading} 張` : S.started && done < n ? `${done}/${n} 題　${secs} 秒` : S.jobs.length ? `${S.jobs[0].title}　${secs} 秒` : n ? `已抄 ${copied}/${n}` : S.photos.length ? `${S.photos.length} 張` : "";
  $("#prog").style.width = n && done < n ? `${100 * done / n}%` : "0";
}
setInterval(status, 1000);

function draw() {
  const w = S.warn.map(x => `<div>${ER.esc(x)}</div>`).join(""); if ($("#warn").innerHTML !== w) $("#warn").innerHTML = w;
  if (!$("#me").contains(document.activeElement)) { $("#sid").value = S.config.sid || ""; $("#name").value = S.config.name || ""; }
  linked();
  photos(); answers(); status();
}
// ---------- connection ----------
// A phone that slept or changed network can hold a dead connection without an error, so silence counts as one.
let es, heard = 0;
function listen() {
  es?.close(); es = new EventSource("events"); heard = Date.now();
  const alive = () => { heard = Date.now(); $("#off").hidden = true; };
  es.onmessage = e => { alive(); S = JSON.parse(e.data); skew = S.now - Date.now(); draw(); };
  es.addEventListener("ping", alive);
  es.onerror = () => { $("#off").hidden = false; };
}
listen();
setInterval(() => { if (Date.now() - heard > 20000 || (es.readyState === 2 && Date.now() - heard > 2000)) { $("#off").hidden = false; listen(); } }, 2000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - heard > 9000) listen(); });
addEventListener("online", listen);

// QR code on the computer; it folds away once a phone is connected
let net = null, ways = null, way = 0, phones = -1;
const VIA = { wifi: "熱點或 Wi-Fi", tailscale: "Tailscale" };
function linked() {
  if (S.phones !== phones) {
    if ((S.phones > 0) !== (phones > 0) || phones < 0) $("#connect").hidden = S.phones > 0;
    phones = S.phones; $("#linked").textContent = phones ? "手機已連上" : "等手機連線"; $("#linked").classList.toggle("on", phones > 0);
    $("#linked").setAttribute("aria-expanded", !$("#connect").hidden);
  }
  if (S.net !== net) { net = S.net; fetch("connect").then(r => r.json()).then(w => { ways = w; way = 0; qr(); }).catch(() => { net = null; }); }
}
function qr() {
  const h = ways.hosts[way];
  $("#ways").innerHTML = ways.hosts.length > 1 ? ways.hosts.map((x, i) => `<button data-w="${i}" class="${i === way ? "on" : ""}">${VIA[x.via]}</button>`).join("") : "";
  $("#qr").innerHTML = h ? `${h.qr}<p>${h.via === "tailscale" ? "手機要先開 Tailscale" : "手機和電腦要在同一個網路"}</p><p>不能掃就輸入<b>${ER.esc(h.at)}</b></p><p>連線碼<b>${ER.esc(ways.code)}</b></p>` : "<p>電腦沒有連上手機熱點或 Wi-Fi</p>";
}
$("#ways").onclick = e => { if (e.target.dataset.w) { way = +e.target.dataset.w; qr(); } };
$("#linked").onclick = () => { $("#connect").hidden = !$("#connect").hidden; $("#linked").setAttribute("aria-expanded", !$("#connect").hidden); };
if (navigator.wakeLock) { const k = () => navigator.wakeLock.request("screen").catch(() => {}); k(); document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && k()); }
