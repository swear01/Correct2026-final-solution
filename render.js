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
    const inline = l => esc(l).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/([\w\u0370-\u03ff)\]])\^(?:\{([^}]*)\}|(-?\d+|[a-z]))/g, (_, b, x, y) => `${b}<sup>${x ?? y}</sup>`);   // γ^12 → γ¹²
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

  // Replace the board's HTML without losing where the user has scrolled a wide table, and not
  // while a finger is on it (the board redraws every second while answers come in).
  function swap(box, html) {
    if (!box._watch) {
      box._watch = true;
      box.addEventListener("pointerdown", () => { box._busy = true; }, true);
      const up = () => setTimeout(() => { box._busy = false; }, 400);
      box.addEventListener("pointerup", up, true); box.addEventListener("pointercancel", up, true);
      box.addEventListener("touchend", up, true);
    }
    if (box.dataset.html === html || box._busy) return false;
    const key = el => { const tr = el.closest("tr"), q = tr && tr.querySelector("td.q"); return (q ? q.textContent : "") + "#" + [...(tr || box).querySelectorAll(".rx")].indexOf(el); };
    const pos = new Map([...box.querySelectorAll(".rx")].filter(el => el.scrollLeft).map(el => [key(el), el.scrollLeft]));
    box.dataset.html = html; box.innerHTML = html;
    fit(box);
    if (pos.size) box.querySelectorAll(".rx").forEach(el => { const x = pos.get(key(el)); if (x) el.scrollLeft = x; });
    return true;
  }
  // Wide screens: a too-wide answer (LaTeX, a table) takes two grid columns; every row gets a
  // height span so the grid packs like masonry. Then anything still too wide shrinks to fit (down
  // to 55%) and beyond that scrolls sideways.
  function fit(box) {
    const body = box.querySelector("table.cmp > tbody"), grid = body && getComputedStyle(body).display === "grid";
    const cols = grid ? getComputedStyle(body).gridTemplateColumns.split(" ").length : 1;
    box.querySelectorAll("table.cmp > tbody > tr").forEach(tr => {
      tr.classList.remove("span2"); tr.style.gridRowEnd = "";
      const rx = tr.querySelector(".rx"); if (!rx) return;
      rx.style.zoom = "";
      if (grid && cols > 1 && rx.scrollWidth > rx.clientWidth * 1.1) tr.classList.add("span2");
    });
    box.querySelectorAll(".rx").forEach(el => {
      el.style.zoom = "";
      const w = el.clientWidth, sw = el.scrollWidth;
      if (w && sw > w + 1) el.style.zoom = Math.max(0.55, w / sw).toFixed(3);
    });
    if (grid) box.querySelectorAll("table.cmp > tbody > tr").forEach(tr => { tr.style.gridRowEnd = `span ${Math.ceil(tr.getBoundingClientRect().height / 4)}`; });
    box.querySelectorAll("img").forEach(im => { if (!im.complete) im.addEventListener("load", () => fit(box), { once: true }); });   // heights change once figures load
  }
  let fitT; addEventListener("resize", () => { clearTimeout(fitT); fitT = setTimeout(() => document.querySelectorAll("#answersGrid").forEach(fit), 150); });

  // An answer listing ≥3 edges like "00→10: 5" (trellis branches, state diagrams) gets a drawing:
  // from-states on the left, to-states on the right, the value on each edge near its start, and
  // "state 10 = −4" values next to the right-hand states.
  function edgeFig(text) {
    const t = String(text || "").replace(/−/g, "-"), edges = [];
    for (const m of t.matchAll(/(\w+)\s*→\s*(\w+)\s*[:：]\s*(-?\d+(?:\.\d+)?)/g)) edges.push(m.slice(1, 4));
    if (edges.length < 3) return "";
    const L = [...new Set(edges.map(e => e[0]))].sort(), R = [...new Set(edges.map(e => e[1]))].sort();
    const val = new Map([...t.matchAll(/state\s*(\w+)\s*=\s*(-?\d+(?:\.\d+)?)/gi)].map(m => [m[1], m[2]]));
    const all = [...new Set([...L, ...R])].sort(), n = all.length, H = 44 * n + 6, y = k => 24 + 44 * all.indexOf(k);
    const x0 = 44, x1 = 276, sub = v => esc(v).replace(/-/g, "−");
    const lines = edges.map(([a, b, w]) => {
      const ya = y(a), yb = y(b), lx = x0 + (x1 - x0) * 0.2, ly = ya + (yb - ya) * 0.2;
      return `<line x1="${x0}" y1="${ya}" x2="${x1}" y2="${yb}"/><text x="${lx}" y="${ly - 3}" class="w">${sub(w)}</text>`;
    }).join("");
    const nodes = all.map(k => (L.includes(k) ? `<circle cx="${x0}" cy="${y(k)}" r="4"/><text x="${x0 - 8}" y="${y(k) + 4}" text-anchor="end">${esc(k)}</text>` : "") +
      (R.includes(k) ? `<circle cx="${x1}" cy="${y(k)}" r="4"/><text x="${x1 + 8}" y="${y(k) + 4}">${esc(k)}${val.has(k) ? ` <tspan class="v">${sub(val.get(k))}</tspan>` : ""}</text>` : "")).join("");
    return `<svg class="efig" viewBox="0 0 340 ${H}" width="340" height="${H}">${lines}${nodes}</svg>`;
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
    const jobs = s.jobs.filter(j => j.status !== "done").map(j => `<span class="st ${j.status}" ${j.status === "err" ? `data-retry="${j.id}" title="重送"` : ""}>${esc(j.title)} ${j.status === "run" ? "⏳" : j.status === "done" ? "✓" : "✗🔁"} ${j.secs}s</span>`).join("");
    const notes = s.jobs.filter(j => j.status === "run" && j.note).map(j => `<div class="warn">${esc(j.title)}：${esc(j.note)}</div>`).join("");
    const errs = s.jobs.filter(j => j.status === "err" && j.err).map(j => `<div class="errline">${esc(j.title)}：${esc(j.err)}</div>`).join("");
    // confidence as the row tint: none = high, yellow = medium, red = low or unreadable (retake the photo)
    const tint = r => r.unclear || r.conf === "低" ? " c-lo" : r.conf === "中" ? " c-mid" : "";
    // only questions with an answer; what the student wrote is not shown, a wrong one turns the answer red
    const list = s.rows.filter(r => r.ans || r.copy);
    const rows = list.map(r => `<tr class="${r.unclear ? "unclear" : ""}${tint(r)}${r.verdict === "bad" ? " wrong" : ""}${/\n\s*\||\$\$[^$]{150,}\$\$/.test(r.copy || r.ans) ? " wide" : ""}"><td class="q">${r.q}</td><td>` +
      (r.copy ? `<div class="copy rx">${rich(r.copy)}</div>` : r.ans ? `<div class="ans rx">${rich(r.ans)}</div>${edgeFig(r.ans)}` : "…") +
(r.note ? `<div class="conf">${esc(r.note)}</div>` : "") + `</td></tr>`).join("");
    // photos the AI could not read: retake these first
    const missing = (s.missing || []).length ? `<div class="retake">📷 沒拍到 題目卷 第 ${s.missing.join("、")} 頁</div>` : "";
    const retake = missing + (s.retake || []).map(x => `<div class="retake">📷 重拍 ${x.kind}${x.page ? ` 第 ${esc(x.page)} 頁` : ""}（第 ${x.n} 張）：${esc(x.why)}</div>`).join("");
    return `<div class="card">${retake}${jobs ? `<div>${jobs}</div>` : ""}${notes}${errs}
      ${list.length ? `<table class="cmp">${rows}</table>
      <div class="foot"><button data-a="rerun" class="mini">🔁 重跑</button></div>` : ""}
      ${s.raw.length ? `<details ${rawOpen ? "open" : ""}><summary>原文</summary>${s.raw.map(x => `<div class="raw"><b>${esc(x.title)}</b>\n${esc(x.text)}</div>`).join("")}</details>` : ""}</div>`;
  }

  // tap a drawing to see it full screen
  if (typeof document !== "undefined") document.addEventListener("click", e => { if (e.target.matches && e.target.matches("img.fig")) e.target.classList.toggle("zoom"); });

  return { esc, plain, rich, parseAnswers, norm, same, BLANK, boardHTML, swap, edgeFig };
})();
