"use strict";
// Shared by app.js (phone / web) and viewer.js (computer viewer served by the phone):
// parses "### N / 答案： / 信心：" blocks and renders one group's comparison card.

const ER = (() => {
  function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // models sometimes answer in LaTeX despite the prompt; keep answers as plain text
  const TEX = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ",
    oplus: "⊕", otimes: "⊗", times: "×", cdot: "·", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", infty: "∞", to: "→", rightarrow: "→", in: "∈", sum: "Σ" };
  function plain(s) {
    return s.replace(/\\[()\[\]]/g, "").replace(/\$/g, "").replace(/\\bar\{\\alpha\}|\\overline\{\\alpha\}/g, "ᾱ")
      .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, "$1").replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "$1/$2")
      .replace(/\\([a-zA-Z]+)/g, (m, w) => TEX[w] ?? m).replace(/\^\{([^}]*)\}/g, "^$1").replace(/_\{([^}]*)\}/g, "_$1");
  }
  function parseAnswers(text) {
    const out = new Map();
    const re = /^\s*#{2,4}\s*(?:第\s*)?(\d+)[^\n]*\n([\s\S]*?)(?=^\s*#{2,4}\s*(?:第\s*)?\d+|(?![\s\S]))/gm;
    let m;
    while ((m = re.exec(text || ""))) {
      const body = m[2];
      const am = body.match(/答案\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:\*\*)?(?:信心|格式)\s*[:：]|\n\s*註\s*[:：]|(?![\s\S]))/);
      const fm = body.match(/格式\s*[:：]\s*([^\n]*)/);
      const cm = body.match(/信心\s*[:：]\s*\**\s*([高中低])/);
      const nm = body.match(/註\s*[:：][^\n]*/);
      out.set(+m[1], { ans: plain((am ? am[1] : body).trim()), conf: cm ? cm[1] : "", note: nm ? plain(nm[0]) : "", fmt: fm ? fm[1].trim() : "" });
    }
    return out;
  }

  const norm = s => s.replace(/\*\*/g, "").replace(/[\s$]/g, "").replace(/[，、；;]/g, ",").replace(/（/g, "(").replace(/）/g, ")").replace(/×/g, "*").toLowerCase();

  // Answer equality that tolerates formatting: 0.5 = 1/2 = .50, spaces, full-width
  // punctuation, ε/e, minus signs.
  function num(s) {
    if (!/^[-+]?[\d.]+(\/[\d.]+)?$/.test(s)) return NaN;
    const [a, b] = s.split("/"); return b === undefined ? +a : +a / +b;
  }
  function same(a, b) {
    const x = norm(a).replace(/[−–]/g, "-").replace(/ε/g, "e"), y = norm(b).replace(/[−–]/g, "-").replace(/ε/g, "e");
    if (x === y) return true;
    const p = num(x), q = num(y);
    if (!isNaN(p) && !isNaN(q)) {
      if (Math.abs(p - q) < 1e-9) return true;
      // student (a) wrote a rounded decimal: round the AI value (b) to the same digits,
      // but a student value like 0.5 for 0.4985 (too few digits) is not accepted
      const dx = x.includes("/") ? 0 : (x.split(".")[1] || "").length, dy = y.includes("/") ? 99 : (y.split(".")[1] || "").length;
      return dx >= Math.min(dy, 3) && dx > 0 && q.toFixed(dx) === p.toFixed(dx);
    }
    return false;
  }
  const BLANK = /^(（?空白）?|沒寫|未作答|-|—|無)?$/;

  // s: boardState() from app.js — { params, sheet, rows: [{ q, ans, conf, note, unclear, copy, stu, fmt, verdict }],
  //   jobs: [{ id, title, who, status, secs, err, note }], raw: [{ id, title, text }] }
  function boardHTML(s, rawOpen) {
    const icon = { bad: "❌", unsure: "⚠️", blank: "⬜", noai: "…", ok: "✓" };
    const jobs = s.jobs.map(j => `<span class="st ${j.status}" ${j.status === "err" ? `data-retry="${j.id}" title="重送"` : ""}>${esc(j.title)} ${j.status === "run" ? "⏳" : j.status === "done" ? "✓" : "✗🔁"} ${j.secs}s</span>`).join("");
    const notes = s.jobs.filter(j => j.status === "run" && j.note).map(j => `<div class="warn">${esc(j.title)}：${esc(j.note)}</div>`).join("");
    const errs = s.jobs.filter(j => j.status === "err" && j.err).map(j => `<div class="errline">${esc(j.title)}：${esc(j.err)}</div>`).join("");
    const n = v => s.rows.filter(r => r.verdict === v).length;
    const redo = s.rows.filter(r => (r.verdict === "bad" || r.verdict === "unsure") && r.note !== "學號計算").length;
    const sum = !s.sheet ? "" : `<div class="chksum">❌ ${n("bad")}・⚠️ ${n("unsure")}・⬜ ${n("blank")}・✓ ${n("ok")}</div>` +
      (redo ? `<button data-a="judge" class="pri" style="margin:2px 0 8px">🤖 重算 ${redo} 題</button>` : "");
    const rows = s.rows.map(r => `<tr class="${r.verdict || ""}${r.unclear ? " unclear" : ""}"><td class="q">${r.q}</td><td>` +
      (r.copy ? `<div class="copy">${esc(r.copy)}</div>` : esc(r.ans || "…")) +
      (r.conf === "低" && !r.unclear ? ` <span class="conf">信心低</span>` : "") + (r.note ? `<div class="conf">${esc(r.note)}</div>` : "") + `</td>` +
      (s.sheet ? `<td class="stu">${r.verdict ? icon[r.verdict] + " " : ""}${esc(r.stu || "")}</td>` : "") + `</tr>`).join("");
    return `<div class="card"><div>${jobs}</div>${notes}${errs}${sum}
      ${s.rows.length ? `<table class="cmp"><tr><th>#</th><th>答案 <button data-a="copy" class="mini">📋</button></th>${s.sheet ? "<th>我寫的</th>" : ""}</tr>${rows}</table>` : ""}
      ${s.raw.length ? `<details ${rawOpen ? "open" : ""}><summary>原文</summary>${s.raw.map(x => `<div class="raw"><b>${esc(x.title)}</b>\n${esc(x.text)}</div>`).join("")}</details>` : ""}</div>`;
  }

  return { esc, parseAnswers, norm, same, BLANK, boardHTML };
})();
