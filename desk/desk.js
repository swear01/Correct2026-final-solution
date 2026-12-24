"use strict";
let filter = "all";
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

// Three views: photos, sheet (answers on the answer sheet, cut out of its photo) and list. On a wide
// window the photos sit beside the list, so only the other two have a tab.
let view = "";
function show(t) {
  view = document.body.dataset.view = t; scrollTo(0, 0);
  $("#photos").hidden = t !== "photos"; $("#answers").hidden = t === "photos";
  $$(".tab").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $("#dock").hidden = t !== "photos";
  if (S) answers();
  if (t !== "photos") fit($("#list"));
}
$$(".tab").forEach(b => b.onclick = () => show(b.dataset.tab));

$("#add").onclick = () => $("#falbum").click();
function go() { const start = () => post({ a: "start" }); if (active || waiting.length) whenSent = start; else start(); show("sheet"); }
$("#go").onclick = $("#deskgo").onclick = go;

// ---------- answers: only rows that changed are redrawn, so scrolling and copying are not disturbed ----------
const NAME = { all: "全部", doubt: "要檢查" }, drawn = new Map();
const unclear = r => /看不清/.test(r.ans);
const level = r => r.st === "err" ? "err" : r.st === "wait" || r.st === "run" ? r.st : r.conf === "低" || unclear(r) ? "low" : r.conf === "中" ? "mid" : "done";
const doubt = r => ["err", "low", "mid"].includes(level(r)) || r.cmp === "不同";
const visible = r => view === "sheet" ? false : filter === "all" || doubt(r);
const cls = r => `${level(r)} ${r.st === "check" ? "run" : ""} ${r.cmp === "不同" ? "wrong" : ""}`;
const busy = r => ["wait", "run", "check"].includes(r.st);
const answer = r => `<span class="q"><span class="n">${r.q}</span></span><div class="b">${r.ans ? `<div class="ans rx">${rich(r.ans)}</div>${/<svg/.test(r.ans) ? "" : ER.edgeFig(r.ans)}` : `<span class="dots">${r.st === "err" ? "沒算完" : "…"}</span>`}${r.note ? `<div class="note">${rich(r.note)}</div>` : ""}</div><button class="redo" aria-label="重算第 ${r.q} 題">↻</button>`;
// Fills el with the answer to r, only when that answer changed
function row(d, r) {
  const key = r.q + "\0" + r.ans + "\0" + r.note + "\0" + (r.ans ? "" : r.st), fresh = key !== d.key;
  if (fresh) { d.key = key; d.el.innerHTML = answer(r); d.el.querySelector(".redo").onclick = () => post({ a: "redo", qs: [r.q] }); }
  d.el.className = `row ${cls(r)} ${d.el.classList.contains("wide") ? "wide" : ""}`; d.el.querySelector(".redo").hidden = busy(r) || !!r.param;
  return fresh;
}
function answers() {
  const list = $("#list"), keep = new Set(); let at = list.firstElementChild;
  for (const r of S.rows.filter(visible)) {
    keep.add(r.q);
    let d = drawn.get(r.q);
    if (!d) { const el = document.createElement("div"); el.id = "q" + r.q; d = { el, key: "" }; drawn.set(r.q, d); }
    const fresh = row(d, r);
    if (d.el !== at) list.insertBefore(d.el, at); else at = at.nextElementSibling;
    if (fresh) fit(d.el);
  }
  for (const [q, d] of drawn) if (!keep.has(q)) { d.el.remove(); drawn.delete(q); }
  if (view === "sheet") sheets();
  const map = S.rows.map(r => `<button class="${cls(r)}" data-q="${r.q}"><span class="n">${r.q}</span></button>`).join("");
  if ($("#map").dataset.k !== map) { $("#map").dataset.k = map; $("#map").innerHTML = map; }
  const count = { all: S.rows.length, doubt: S.rows.filter(doubt).length };
  $$("[data-f]").forEach(b => { const t = NAME[b.dataset.f] + " " + count[b.dataset.f]; if (b.textContent !== t) b.textContent = t; });
  $("#nav").hidden = !S.rows.length;
  $("#redoall").hidden = !S.rows.some(r => doubt(r) && !r.param);
  const a = S.asks.map(x => `<div class="ask"><b>${esc(x.q)}</b><div class="rx">${x.ans ? rich(x.ans) : x.st === "err" ? "沒算完" : "…"}</div></div>`).join("");
  if ($("#asks").dataset.k !== a) { $("#asks").dataset.k = a; $("#asks").innerHTML = a; }
}

// ---------- the answer sheet: every answer where it has to be written ----------
// Sizes are in cqw (percent of the photo's width), so a fitted answer stays fitted at any window size.
// A photo that cannot be used (unreadable, too few pixels, or the user says so) gives a redrawn page instead:
// number discs, tables and drawings made from the answers, in the order of the sheet. Questions with no usable
// place on any photo get a redrawn page of their own.
const pages = new Map(), spots = new Map(), again = new Map(), tight = new Map(), detail = { el: $("#detail"), key: "" }; let picked = 0;
const redrawn = p => again.get(p.id) ?? !!(p.type === "sheet" && p.retake || pages.get(p.id)?.scan?.poor);
function pageOf(p) {
  let el = pages.get(p.id); if (el) return el;
  el = document.createElement("div"); el.className = "sheet"; el.innerHTML = `<div class="flow"></div><button class="swap"></button>`; el.swap = el.lastChild; pages.set(p.id, el);
  if (!p.at) return el;                                                // the page without a photo
  const img = new Image();
  el.swap.onclick = e => { e.stopPropagation(); again.set(p.id, !redrawn(S.photos.find(x => x.id === p.id) || p)); sheets(); };
  img.onload = () => { const s = Scan.page(img, p.at.paper); s.canvas.setAttribute("role", "img"); s.canvas.setAttribute("aria-label", `答案卷 ${p.page}`); el.prepend(s.canvas); el.scan = s; if (view === "sheet") sheets(); };
  img.onerror = () => setTimeout(() => { if (pages.get(p.id) === el) pages.delete(p.id); el.remove(); if (view === "sheet") sheets(); }, 3000);      // tried again; its answers are on the redrawn page meanwhile
  img.src = "photo/" + p.id;
  return el;
}
const span = (scan, b) => { const p = [scan.at(b[0], b[1]), scan.at(b[2], b[1]), scan.at(b[2], b[3]), scan.at(b[0], b[3])], [xs, ys] = [0, 1].map(k => p.map(v => v[k]).sort((a, b) => a - b)); return [xs[0] + xs[1], ys[0] + ys[1], xs[2] + xs[3], ys[2] + ys[3]].map(v => Math.min(1000, Math.max(0, v / 2))); };
function sheets() {
  const photo = new Map(S.photos.map(p => [p.id, p])), rest = { id: "", page: "" }, groups = new Map(), keep = new Set();
  // between the questions of a question sheet there is no room to write: none of its short answers belongs there
  const full = new Set(S.rows.filter(r => r.at && tight.get(r.q) === JSON.stringify([r.at, r.ans]) && photo.get(r.at.photo)?.type === "both").map(r => r.at.photo));
  for (const r of S.rows) {
    let p = r.at && photo.get(r.at.photo);
    if (p) pageOf({ ...p, at: r.at });
    if (!p || !pages.get(p.id).scan || tight.get(r.q) === JSON.stringify([r.at, r.ans]) || (full.has(p.id) && !r.at.fig)) p = rest;
    if (!groups.has(p.id)) groups.set(p.id, { p, rows: [] });
    groups.get(p.id).rows.push(r); keep.add(r.q);
  }
  for (const [id, el] of pages) if (!groups.has(id) && (!id || !S.rows.some(r => r.at?.photo === id))) { el.remove(); pages.delete(id); } else if (!groups.has(id)) el.remove();
  let k = 0, retry = false;                                            // S.rows is sorted, so pages come in question order
  for (const { p, rows } of groups.values()) {
    const el = pageOf(p), flow = p === rest || redrawn(p);
    if ($("#sheets").children[k] !== el) $("#sheets").insertBefore(el, $("#sheets").children[k] || null);
    k++;
    el.classList.toggle("redrawn", flow); el.swap.hidden = p === rest; el.swap.textContent = flow ? "看照片" : "看不清楚，重畫";
    if (flow) lines(el, rows);
    for (const r of rows) if (spot(r, el, flow)) retry = true;
  }
  for (const [q, d] of spots) if (!keep.has(q)) { d.el.remove(); spots.delete(q); tight.delete(q); }
  const r = S.rows.find(r => r.q === picked); detail.el.hidden = !r;
  if (r && row(detail, r)) fit(detail.el);
  if (retry) sheets();
}
function spotOf(q) {
  let d = spots.get(q);
  if (!d) { d = { el: document.createElement("div"), key: "" }; spots.set(q, d); d.el.dataset.q = q; d.el.tabIndex = 0; d.el.setAttribute("role", "button"); d.el.setAttribute("aria-label", `第 ${q} 題`); }
  return d;
}
// Questions side by side on the sheet stay side by side on a redrawn page
function lines(el, rows) {
  const box = new Map(rows.map(r => [r.q, r.at && el.scan ? span(el.scan, r.at.box) : null])), out = [[]]; let y = null;
  const sorted = [...rows].sort((a, b) => { const p = box.get(a.q), q = box.get(b.q); return p && q ? p[1] - q[1] || p[0] - q[0] : a.q - b.q; });
  for (const r of sorted) { const b = box.get(r.q); if (b && y !== null && b[1] - y > 22) out.push([]); if (b && (y === null || !out.at(-1).length)) y = b[1]; out.at(-1).push(r.q); }
  for (const l of out) l.sort((a, b) => (box.get(a)?.[0] ?? a) - (box.get(b)?.[0] ?? b));
  const flow = el.querySelector(".flow"), sig = JSON.stringify(out); if (flow.dataset.sig === sig && out.flat().every(q => flow.contains(spots.get(q)?.el))) return;
  flow.dataset.sig = sig;
  flow.replaceChildren(...out.map(l => { const d = document.createElement("div"); d.append(...l.map(q => spotOf(q).el)); return d; }));
}
// Draws one answer; true when it turns out not to fit on the photo at all
function spot(r, page, flow) {
  const d = spotOf(r.q); if (!flow && d.el.parentNode !== page) page.append(d.el);
  const drawing = !flow && r.at.fig && r.marks?.st === "done";
  let state = "text";
  if (r.cmp === "相同") state = "same";
  else if (!r.ans) state = r.st === "err" ? "none" : "";
  else if (drawing) state = "marks";
  else if (!flow && r.at.fig) state = r.marks?.st === "run" ? "" : "none";
  const key = JSON.stringify([flow, !flow && r.at, state, r.ans, drawing && r.marks]);
  d.el.className = `${flow ? "item" : "spot"} ${cls(r)} ${state || "wait"} ${["more", "spill"].filter(c => d.el.classList.contains(c)).join(" ")} ${r.q === picked ? "on" : ""}`;
  if (key === d.key) return false;
  d.key = key; d.el.classList.remove("more", "spill"); d.el.style.cssText = "";
  const text = a => `<div class="w">${rich(a).replace(/(<br>\s*){2,}/g, "<br>").replace(/<br>(?=<span class="katex"><math[^>]*display)/g, "")}</div>`;
  if (flow) {                                                          // a drawing says it all; without one, the text
    const svg = r.ans.match(/```[a-z]*\s*<svg[\s\S]*?<\/svg>\s*```/i), all = !/\*\*/.test(r.ans);
    d.el.innerHTML = `<span class="n">${r.q}</span>` + (state === "same" ? "✓" : state === "text" ? text(svg ? svg[0] : r.ans) : state === "none" ? "沒算完" : "…");
    d.el.classList.toggle("all", all);                                 // no value is marked as printed already
    return false;
  }
  const at = page.scan.at, box = span(page.scan, r.at.box);           // from the photo to the straightened page
  for (const k of [0, 1]) if (!(box[k + 2] - box[k] >= 15)) { box[k] = Math.min(985, box[k] || 0); box[k + 2] = box[k] + 15; }      // never without area
  const [x1, y1, x2, y2] = box;
  d.el.style.cssText = `left:${x1 / 10}%;top:${y1 / 10}%;width:${(x2 - x1) / 10}%;height:${(y2 - y1) / 10}%`;
  d.el.innerHTML = state === "same" ? "✓" : state === "none" ? `<small>${r.ans ? "點這裡看" : "沒算完"}</small>` : state === "text" ? text(r.ans) : "";
  if (state === "text") fitSpot(d.el); else if (state === "marks") drawMarks(d.el, box, { t: r.marks.t.map(([x, y, t]) => [...at(x, y), t]), l: r.marks.l.map(([a, b, c, e]) => [...at(a, b), ...at(c, e)]), o: r.marks.o.map(b => span(page.scan, b)) }, page.scan.ratio);
  if (!d.el.classList.contains("spill")) return false;
  tight.set(r.q, JSON.stringify([r.at, r.ans])); return true;
}
// The largest size that fits the blank space; an answer that never fits is cut with a fade and read beside the sheet.
function fitSpot(el) {
  const w = el.firstElementChild, over = () => w.scrollHeight > el.clientHeight + 1 || w.scrollWidth > el.clientWidth + 1;
  let s = 2; el.style.fontSize = s + "cqw";
  while (over() && s > 1.1) { s = +(s - 0.1).toFixed(1); el.style.fontSize = s + "cqw"; }
  if (over()) el.classList.add(el.clientWidth < 60 ? "spill" : "more");
}
// Values, lines and circles of one figure. All positions are per mille of the page.
function drawMarks(el, [x1, y1, x2, y2], m, ratio) {
  const X = x => (x - x1) / (x2 - x1) * 100, Y = y => (y - y1) / (y2 - y1) * 100;
  const len = m.t.map(t => Math.max(1, t[2].replace(/\\[a-z]+/gi, "x").replace(/[{}$^_\\]/g, "").length));
  let s = 1.7;                                                         // small enough that no two values touch
  m.t.forEach((a, i) => m.t.forEach((b, j) => { if (j > i) s = Math.min(s, Math.max(Math.abs(a[0] - b[0]) / 10 / ((len[i] + len[j]) / 2 * 0.62), Math.abs(a[1] - b[1]) / 10 * ratio / 1.15)); }));
  el.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none">${m.l.map(([a, b, c, d]) => `<line x1="${X(a)}" y1="${Y(b)}" x2="${X(c)}" y2="${Y(d)}"/>`).join("")}${m.o.map(([a, b, c, d]) => `<ellipse cx="${X((a + c) / 2)}" cy="${Y((b + d) / 2)}" rx="${Math.abs(X(c) - X(a)) / 2}" ry="${Math.abs(Y(d) - Y(b)) / 2}"/>`).join("")}</svg>` +
    m.t.map(([x, y, t]) => `<span style="left:${X(x)}%;top:${Y(y)}%;font-size:${Math.max(0.8, s).toFixed(2)}cqw">${rich(t)}</span>`).join("");
}
function pick(q) { picked = q; sheets(); }
$("#sheets").onclick = e => { const q = +e.target.closest("[data-q]")?.dataset.q || 0; pick(q === picked ? 0 : q); };
$("#sheets").onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset.q) { e.preventDefault(); e.target.click(); } };

$("#map").onclick = e => {
  const q = +e.target.closest("[data-q]")?.dataset.q; if (!q) return;
  if (view === "sheet") { pick(q); return spots.get(q)?.el.scrollIntoView({ block: "center" }); }
  if (!drawn.has(q)) setFilter("all");
  $("#q" + q)?.scrollIntoView({ block: wide() ? "center" : "start" });
};
function setFilter(f) { filter = f; $$("[data-f]").forEach(b => b.classList.toggle("on", b.dataset.f === f)); answers(); }
$$("[data-f]").forEach(b => b.onclick = () => setFilter(b.dataset.f));
$("#redoall").onclick = () => post({ a: "redo", qs: S.rows.filter(r => doubt(r) && !r.param && !busy(r)).map(r => r.q) });
$("#askbar").onsubmit = e => { e.preventDefault(); const t = $("#ask").value.trim(); if (t) { post({ a: "ask", text: t }); $("#ask").value = ""; } };

for (const s of ["#sid", "#name"]) $(s).onchange = () => post({ a: "me", sid: $("#sid").value, name: $("#name").value });
$("#fresh").onclick = () => { if (confirm("換一份新的考卷？目前這份會留在電腦上。")) post({ a: "new" }).then(() => show("photos")); };

function status() {
  if (!S) return;
  const n = S.rows.length, done = S.rows.filter(r => r.st === "done" || r.st === "check").length;
  const reading = S.photos.filter(p => p.st === "run").length + [...ups.values()].filter(u => !u.err).length;
  const t = S.jobs.filter(j => j.t0).map(j => j.t0), secs = t.length ? Math.round((Date.now() + S.skew - Math.min(...t)) / 1000) : 0;
  $("#status").textContent = reading ? `讀照片，剩 ${reading} 張` : S.started && done < n ? `${done}/${n} 題　${secs} 秒` : S.jobs.length ? `${S.jobs[0].title}　${secs} 秒` : n ? `${n} 題` : S.photos.length ? `${S.photos.length} 張` : "";
  $("#prog").style.width = n && done < n ? `${100 * done / n}%` : "0";
}
setInterval(status, 1000);

function draw() {
  if (!view) show(S.started ? "sheet" : "photos");
  if (!$("#me").contains(document.activeElement)) { $("#sid").value = S.config.sid || ""; $("#name").value = S.config.name || ""; }
  linked();
  const none = !S.photos.length && !ups.size; $("#empty").hidden = !none;
  for (const b of [$("#go"), $("#deskgo")]) { b.disabled = none; b.hidden = !!S.started; }
  answers(); status();
}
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
  $("#qr").innerHTML = h ? `${h.qr}<p>${h.via === "tailscale" ? "手機要先開 Tailscale" : "手機和電腦要在同一個網路"}</p><p>不能掃就輸入<b>${esc(h.at)}</b></p><p>連線碼<b>${esc(ways.code)}</b></p>` : "<p>電腦沒有連上手機熱點或 Wi-Fi</p>";
}
$("#ways").onclick = e => { if (e.target.dataset.w) { way = +e.target.dataset.w; qr(); } };
$("#linked").onclick = () => { $("#connect").hidden = !$("#connect").hidden; $("#linked").setAttribute("aria-expanded", !$("#connect").hidden); };
