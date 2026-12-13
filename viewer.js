"use strict";
// Computer-side viewer. Served by the phone app over its hotspot; polls the phone for the
// latest answer snapshot and renders the same answer table. It never sees any API key.
const $ = s => document.querySelector(s);
let pin = sessionStorage.getItem("eai_pin") || "";
let version = -1, failures = 0, state = null;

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

let rawOpen = false;
function render() {
  const s = state || {};
  const p = s.params;
  $("#paramTable").innerHTML = !p ? "" : p.list.map(x => `<tr><td>${x.q ?? ""} ${ER.esc(x.name)}</td><td><b>${ER.esc(x.val)}</b></td></tr>`).join("");
  const jobs = s.jobs || [];
  const running = jobs.filter(j => j.status === "run").length;
  $("#summary").textContent = `${s.photos || 0} 張照片・${(s.rows || []).length} 題${running ? `・${running} 個作答中` : ""}`;
  const box = $("#answersGrid");
  const html = s.rows ? ER.boardHTML(s, rawOpen) : "";
  if (box.dataset.html !== html) {                 // unchanged: don't disturb selection / scroll
    box.dataset.html = html; box.innerHTML = html;
    const d = box.querySelector("details"); if (d) d.ontoggle = () => { rawOpen = d.open; };
    box.querySelectorAll("[data-retry]").forEach(b => b.onclick = () => cmd({ action: "retry", id: +b.dataset.retry }));
    const j = box.querySelector('[data-a="judge"]'); if (j) j.onclick = () => cmd({ action: "judge" });
    const c = box.querySelector('[data-a="copy"]'); if (c) c.onclick = () => navigator.clipboard.writeText(s.rows.map(r => `${r.q}. ${r.copy || r.ans}`).join("\n"));
  }
  $("#noAns").classList.toggle("hidden", jobs.length > 0);
}

async function cmd(c) {
  const r = await api("/cmd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c) }).catch(() => null);
  if (!r || !r.ok) alert("送不到手機");
}
$("#btnAsk").onclick = () => { const t = $("#askText").value.trim(); if (t) { cmd({ action: "ask", text: t }); $("#askText").value = ""; } };
$("#askText").addEventListener("keydown", e => { if (e.key === "Enter") $("#btnAsk").click(); });

if (pin) showMain();
