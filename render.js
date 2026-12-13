"use strict";
// Shared by app.js (phone / web) and viewer.js (computer viewer served by the phone):
// parses "### N / 答案： / 信心：" blocks and renders one group's comparison card.

const ER = (() => {
  function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // LaTeX → readable text, for comparing answers and as a fallback when KaTeX is missing
  const TEX = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ",
    oplus: "⊕", otimes: "⊗", times: "×", cdot: "·", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", infty: "∞", to: "→", rightarrow: "→", in: "∈", sum: "Σ" };
  function plain(s) {
    return s.replace(/\\[()\[\]]/g, "").replace(/\$/g, "").replace(/\\bar\{\\alpha\}|\\overline\{\\alpha\}/g, "ᾱ")
      .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, "$1").replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "$1/$2")
      .replace(/\\([a-zA-Z]+)/g, (m, w) => TEX[w] ?? m).replace(/\^\{([^}]*)\}/g, "^$1").replace(/_\{([^}]*)\}/g, "_$1");
  }
  // Rich answer rendering: Markdown tables, LaTeX ($…$, $$…$$, \(…\), \[…\]) via KaTeX → MathML,
  // ```svg drawings (shown through <img>, so no script can run), other ``` blocks, **bold**, line breaks.
  function tex(src, display) {
    const K = typeof katex !== "undefined" ? katex : (typeof self !== "undefined" && self.katex);
    if (!K) return esc(plain(src));
    try { return K.renderToString(src, { output: "mathml", displayMode: display, throwOnError: false, strict: "ignore", trust: false, maxSize: 50, maxExpand: 500 }); }
    catch { return esc(plain(src)); }
  }
  function svgImg(src) {
    const b64 = btoa(unescape(encodeURIComponent(src.trim())));
    return `<img class="fig" alt="圖" src="data:image/svg+xml;base64,${b64}">`;
  }
  function rich(text) {
    const keep = [];
    const put = h => `\u0000${keep.push(h) - 1}\u0000`;
    let t = String(text ?? "");
    t = t.replace(/```\s*(svg|xml|html)?\s*\n?(<svg[\s\S]*?<\/svg>)\s*```/gi, (_, l, svg) => put(svgImg(svg)))
      .replace(/^\s*(<svg[\s\S]*?<\/svg>)/gim, (_, svg) => put(svgImg(svg)))
      .replace(/```[a-z]*\n?([\s\S]*?)```/g, (_, c) => put(`<pre class="code">${esc(c.replace(/\n$/, ""))}</pre>`))
      .replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_, a, b) => put(tex(a ?? b, true)))
      .replace(/\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g, (_, a, b) => put(tex(a ?? b, false)));
    const lines = t.split("\n"), out = [];
    const cells = l => l.trim().replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map(c => c.trim());
    const inline = l => esc(l).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*\|.*\|\s*$/.test(lines[i])) {
        const rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
        i--;
        const sep = r => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(r);
        const head = rows.length > 1 && sep(rows[1]) ? cells(rows[0]) : null;
        const body = rows.filter((r, k) => !sep(r) && !(head && k === 0)).map(cells);
        out.push(`<table class="md">${head ? `<tr>${head.map(c => `<th>${inline(c)}</th>`).join("")}</tr>` : ""}${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</table>`);
      } else out.push(inline(lines[i]) + (i < lines.length - 1 && !/^\s*\|.*\|\s*$/.test(lines[i + 1]) ? "<br>" : ""));
    }
    return out.join("").replace(/\u0000(\d+)\u0000/g, (_, k) => keep[+k]).replace(/(<br>)+$/, "");
  }
  const hasMath = s => /\$|\\[(\[]/.test(s);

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
      out.set(+m[1], { ans: (am ? am[1] : body).trim().replace(/^\*\*\s*|\s*\*\*$/g, ""), conf: cm ? cm[1] : "", note: nm ? plain(nm[0]) : "", fmt: fm ? fm[1].trim() : "" });
    }
    return out;
  }

  const norm = s => plain(String(s)).replace(/\*\*/g, "").replace(/[\s$]/g, "").replace(/[，、；;]/g, ",").replace(/（/g, "(").replace(/）/g, ")").replace(/×/g, "*").toLowerCase();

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
    const jobs = s.jobs.filter(j => j.status !== "done").map(j => `<span class="st ${j.status}" ${j.status === "err" ? `data-retry="${j.id}" title="重送"` : ""}>${esc(j.title)} ${j.status === "run" ? "⏳" : j.status === "done" ? "✓" : "✗🔁"} ${j.secs}s</span>`).join("");
    const notes = s.jobs.filter(j => j.status === "run" && j.note).map(j => `<div class="warn">${esc(j.title)}：${esc(j.note)}</div>`).join("");
    const errs = s.jobs.filter(j => j.status === "err" && j.err).map(j => `<div class="errline">${esc(j.title)}：${esc(j.err)}</div>`).join("");
    const n = v => s.rows.filter(r => r.verdict === v).length;
    const redo = s.rows.filter(r => (r.verdict === "bad" || r.verdict === "unsure") && !r.sid).length;
    const sum = !s.sheet ? "" : `<div class="chksum">❌ ${n("bad")}・⚠️ ${n("unsure")}・⬜ ${n("blank")}・✓ ${n("ok")}</div>` +
      (redo ? `<button data-a="judge" class="pri" style="margin:2px 0 8px">🤖 重算 ${redo} 題</button>` : "");
    // confidence as the row tint: none = high, yellow = medium, red = low or unreadable (retake the photo)
    const tint = r => r.unclear || r.conf === "低" ? " c-lo" : r.conf === "中" ? " c-mid" : "";
    const rows = s.rows.map(r => `<tr class="${r.verdict || ""}${r.unclear ? " unclear" : ""}${tint(r)}"><td class="q">${r.q}</td><td>` +
      (r.copy ? `<div class="copy rx">${rich(r.copy)}</div>` : r.ans ? `<div class="ans rx">${rich(r.ans)}</div>` : "…") +
(r.note ? `<div class="conf">${esc(r.note)}</div>` : "") + `</td>` +
      (s.sheet ? `<td class="stu">${r.verdict ? icon[r.verdict] + " " : ""}<div class="rx">${rich(r.stu || "")}</div></td>` : "") + `</tr>`).join("");
    return `<div class="card">${jobs ? `<div>${jobs}</div>` : ""}${notes}${errs}${sum}
      ${s.rows.length ? `<table class="cmp">${s.sheet ? `<tr><th class="q"></th><th>答案</th><th class="stu">我寫的</th></tr>` : ""}${rows}</table>
      <div class="foot"><button data-a="rerun" class="mini">🔁 重跑</button></div>` : ""}
      ${s.raw.length ? `<details ${rawOpen ? "open" : ""}><summary>原文</summary>${s.raw.map(x => `<div class="raw"><b>${esc(x.title)}</b>\n${esc(x.text)}</div>`).join("")}</details>` : ""}</div>`;
  }

  // tap a drawing to see it full screen
  if (typeof document !== "undefined") document.addEventListener("click", e => { if (e.target.matches && e.target.matches("img.fig")) e.target.classList.toggle("zoom"); });

  return { esc, plain, rich, parseAnswers, norm, same, BLANK, boardHTML };
})();
