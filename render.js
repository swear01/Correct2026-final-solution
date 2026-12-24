"use strict";
// Shared by the answer page (desk/desk.js) and the server (desk/exam.js):
// parses "### N / 答案： / 信心：" blocks, compares answers and renders them.

const ER = (() => {
  function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // LaTeX → readable text, for comparing answers and as a fallback when KaTeX is missing
  const TEX = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ",
    oplus: "⊕", otimes: "⊗", times: "×", cdot: "·", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", infty: "∞", to: "→", rightarrow: "→", in: "∈", sum: "Σ" };
  function plain(s) {
    return s.replace(/\\[()\[\]]/g, "").replace(/(^|\s)\{\}/g, "$1").replace(/\$/g, "").replace(/\\bar\{\\alpha\}|\\overline\{\\alpha\}/g, "ᾱ")
      .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, "$1").replace(/\\(?:(?:left|right|displaystyle)(?![a-zA-Z])|[,;!])/g, "").replace(/\\[dt]?frac\{([^}]*)\}\{([^}]*)\}/g, "$1/$2")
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
  // A formula inside a line: full-size fractions, and in pieces so that a long one can wrap. MathML never
  // wraps by itself. Pieces start at = ≥ ≤ + − outside brackets.
  function inlineTex(src) {
    const parts = [""]; let depth = 0;
    if (/\\begin|\\left(?!\(|\[|\\\{|[a-z])|\\right(?!\)|\]|\\\}|[a-z])/.test(src)) parts[0] = src;
    else for (const [k] of src.matchAll(/\\[a-zA-Z]+|\\.|[\s\S]/g)) {
      const old = parts.at(-1).trimEnd(), rel = !/(\\not|[\^_])$/.test(old) && /^(=|<|>|\\(ge|geq|le|leq|ne|neq|equiv|approx|to|preceq|succeq|preccurlyeq|succcurlyeq))$/.test(k);
      if (!depth && old && (rel || (/^[+-]$/.test(k) && !/([=<>+\-(,^_]|\\(not|pm|cdot|times|oplus|otimes|boxdot|odot|to|in|[lg]eq?|neq?|equiv|approx|sin|cos|tanh|ln|log|exp|preceq|succeq|preccurlyeq|succcurlyeq))$/.test(old)))) parts.push("");
      if (/^([{([]|\\\{)$/.test(k)) depth++; else if (/^([})\]]|\\\})$/.test(k)) depth--;
      parts[parts.length - 1] += k;
    }
    return parts.map((p, i) => tex((/frac/.test(p) ? "\\displaystyle " : "") + (i ? "{}" : "") + p, false)).join("<wbr>");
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
      .replace(/\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g, (_, a, b) => put(inlineTex(a ?? b)));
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

  // drop a ** pair around the whole answer, or one left over from "**答案：** …"; keep "**證明** …"
  const unbold = s => {
    const marks = (s.replace(/```[\s\S]*?```|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, "").match(/\*\*/g) || []).length;   // not those in code or LaTeX
    if (marks === 2 && s.startsWith("**") && s.endsWith("**")) return s.slice(2, -2).trim();
    return marks % 2 ? s.replace(/^\*\*\s*|\s*\*\*$/, "") : s;
  };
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
      out.set(+m[1], { ans: unbold((am ? am[1] : body).trim()), conf: cm ? cm[1] : "", note: nm ? plain(nm[0]) : "", fmt: fm ? fm[1].trim() : "" });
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
  // tap a drawing to see it full screen
  if (typeof document !== "undefined") document.addEventListener("click", e => { if (e.target.matches && e.target.matches("img.fig")) e.target.classList.toggle("zoom"); });

  return { esc, rich, parseAnswers, same, edgeFig };
})();
