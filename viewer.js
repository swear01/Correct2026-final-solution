"use strict";
// Computer-side viewer. Served by the phone app over its hotspot; polls the phone for the
// latest answer snapshot and renders the same cards. It never sees any API key.
const $ = s => document.querySelector(s);
let pin = sessionStorage.getItem("eai_pin") || "";
let version = -1, failures = 0, state = null;
const openRaw = {}; // group id -> open <details> indexes, kept across re-renders

async function api(path, opts = {}) {
  return fetch(path, { cache: "no-store", ...opts, headers: { "x-pin": pin, ...(opts.headers || {}) } });
}

$("#pin").addEventListener("input", async () => {
  const v = $("#pin").value.replace(/\D/g, "");
  $("#pin").value = v;
  if (v.length !== 6) return;
  pin = v;
  const r = await api("/state?v=-1").catch(() => null);
  if (r && r.ok) { sessionStorage.setItem("eai_pin", pin); showMain(); }
  else { $("#pinErr").textContent = r && r.status === 429 ? "錯太多次，等一分鐘再試" : "PIN 不對"; $("#pin").value = ""; pin = ""; }
});

function showMain() { $("#pinBox").classList.add("hidden"); $("#main").classList.remove("hidden"); poll(); }

async function poll() {
  try {
    const r = await api(`/state?v=${version}`);
    if (r.status === 401) { sessionStorage.removeItem("eai_pin"); location.reload(); return; }
    if (r.status === 200) { const j = await r.json(); version = j.v; state = j.state; render(); }
    failures = 0;
    $("#conn").textContent = "📱 已連線";
  } catch {
    failures++;
    $("#conn").textContent = failures > 2 ? "⚠️ 連不到手機（熱點還開著嗎？）" : "📱 …";
  }
  setTimeout(poll, 700);
}

function render() {
  const s = state || {};
  const p = s.params;
  $("#paramTable").innerHTML = !p ? "" : `
    <tr><td>3 N</td><td><b>${p.N}</b></td><td>4 a</td><td><b>${p.a}</b></td><td>5 b</td><td><b>${p.b}</b></td></tr>
    <tr><td>6 c</td><td><b>${p.c}</b></td><td>7 d</td><td><b>${p.d}</b></td><td colspan=2></td></tr>`;
  const groups = s.groups || [];
  const running = groups.filter(g => g.runs.some(r => r.status === "run")).length;
  $("#summary").textContent = `${s.photos || 0} 張照片・${groups.length} 組答案${running ? `・${running} 組作答中` : ""}`;
  const box = $("#answersGrid");
  // keep cards whose id still exists, in the phone's order, re-rendering only their content
  const want = groups.map(g => "g" + g.id);
  [...box.children].forEach(el => { if (!want.includes(el.id)) el.remove(); });
  groups.forEach((g, i) => {
    let el = document.getElementById("g" + g.id);
    if (!el) { el = document.createElement("div"); el.className = "card"; el.id = "g" + g.id; }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const html = ER.groupHTML(g, openRaw[g.id] || []);
    if (el.dataset.html === html) return;           // unchanged: don't disturb selection / scroll
    el.dataset.html = html; el.innerHTML = html;
    el.querySelectorAll("details").forEach(d => d.ontoggle = () => {
      openRaw[g.id] = [...el.querySelectorAll("details[open]")].map(x => x.dataset.p);
    });
    el.querySelector('[data-a="copy"]').onclick = () => navigator.clipboard.writeText(g.runs.map(r => `【${r.name}】\n${r.text}`).join("\n\n"));
    el.querySelector('[data-a="retry"]').onclick = () => cmd({ action: "retry", id: g.id });
    const j = el.querySelector('[data-a="judge"]'); if (j) j.onclick = () => cmd({ action: "judge", id: g.id });
  });
  $("#noAns").classList.toggle("hidden", groups.length > 0);
}

async function cmd(c) {
  const r = await api("/cmd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c) }).catch(() => null);
  if (!r || !r.ok) alert("送不到手機");
}
$("#btnAsk").onclick = () => { const t = $("#askText").value.trim(); if (t) { cmd({ action: "ask", text: t }); $("#askText").value = ""; } };
$("#askText").addEventListener("keydown", e => { if (e.key === "Enter") $("#btnAsk").click(); });

if (pin) showMain();
