"use strict";
// Shared by app.js (phone / web) and viewer.js (computer viewer served by the phone):
// parses "### N / 答案： / 信心：" blocks and renders one group's comparison card.

const ER = (() => {
  function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  function parseAnswers(text) {
    const out = new Map();
    const re = /^\s*#{2,4}\s*(?:第\s*)?(\d+)[^\n]*\n([\s\S]*?)(?=^\s*#{2,4}\s*(?:第\s*)?\d+|(?![\s\S]))/gm;
    let m;
    while ((m = re.exec(text || ""))) {
      const body = m[2];
      const am = body.match(/答案\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:\*\*)?信心\s*[:：]|\n\s*註\s*[:：]|(?![\s\S]))/);
      const cm = body.match(/信心\s*[:：]\s*\**\s*([高中低])/);
      const nm = body.match(/註\s*[:：][^\n]*/);
      out.set(+m[1], { ans: (am ? am[1] : body).trim(), conf: cm ? cm[1] : "", note: nm ? nm[0] : "" });
    }
    return out;
  }

  const norm = s => s.replace(/\*\*/g, "").replace(/[\s$]/g, "").replace(/[，、；;]/g, ",").replace(/（/g, "(").replace(/）/g, ")").replace(/×/g, "*").toLowerCase();

  // g: { title, thumb?, runs: [{ name, status, text, think, err, note, secs }] }
  function groupHTML(g, openRaw = []) {
    const parsed = g.runs.map(r => parseAnswers(r.text));
    const qs = [...new Set(parsed.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
    const multi = g.runs.length > 1;
    let rows = "";
    for (const q of qs) {
      const cells = parsed.map(m => m.get(q));
      const vals = cells.filter(Boolean).map(c => norm(c.ans));
      const agree = vals.length > 1 && vals.every(v => v === vals[0]);
      const cls = !multi ? "" : agree && vals.length === g.runs.length ? "agree" : vals.length > 1 && !agree ? "differ" : "";
      rows += `<tr class="${cls}"><td class="q">${q}</td>` + cells.map(c => c
        ? `<td>${esc(c.ans)}${c.conf ? ` <span class="conf">${esc(c.conf)}</span>` : ""}${c.note ? `<div class="conf">${esc(c.note)}</div>` : ""}</td>`
        : `<td class="muted">…</td>`).join("") + `</tr>`;
    }
    const status = g.runs.map(r =>
      `<span class="st ${r.status}">${esc(r.name)} ${r.status === "run" ? "⏳" : r.status === "done" ? "✓" : "✗"} ${r.secs || 0}s</span>`).join("");
    const notes = g.runs.filter(r => r.status === "run" && r.note).map(r => `<div style="color:var(--warn);font-size:13px">${esc(r.name)}：${esc(r.note)}</div>`).join("");
    const errs = g.runs.filter(r => r.err).map(r => `<div style="color:var(--bad);font-size:13px">${esc(r.name)}：${esc(r.err)}</div>`).join("");
    const thinking = g.runs.filter(r => r.status === "run" && !r.text && r.think).map(r =>
      `<div class="muted" style="font-size:12px">${esc(r.name)} 思考中…${esc(r.think.slice(-120))}</div>`).join("");
    return `
      <div class="row">
        ${g.thumb ? `<img class="gthumb" src="${g.thumb}">` : ""}
        <div style="flex:3"><h2>${esc(g.title)}</h2><div>${status}</div></div>
        <button data-a="copy" style="flex:none" title="複製">📋</button><button data-a="retry" style="flex:none" title="重送">🔁</button>
      </div>${notes}${errs}${thinking}
      ${qs.length ? `<table class="cmp"><tr><th>#</th>${multi ? g.runs.map(r => `<th>${esc(r.name)}</th>`).join("") : "<th>答案</th>"}</tr>${rows}</table>` : ""}
      ${g.runs.map((r, i) => `<details data-p="${i}" ${openRaw.includes(String(i)) ? "open" : ""}><summary>${esc(r.name)} 原文</summary><div class="raw">${esc(r.text || r.think)}</div></details>`).join("")}`;
  }

  return { esc, parseAnswers, norm, groupHTML };
})();
