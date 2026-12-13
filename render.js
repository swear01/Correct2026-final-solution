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

  // g.check: [{ q, stu, ai, alts, verdict: bad|blank|unsure|noai|ok }]
  function checkHTML(g) {
    const order = { bad: 0, unsure: 1, blank: 2, noai: 3, ok: 4 };
    const icon = { bad: "❌", unsure: "⚠️", blank: "⬜", noai: "…", ok: "✓" };
    const rows = [...g.check].sort((a, b) => order[a.verdict] - order[b.verdict] || a.q - b.q);
    const n = v => g.check.filter(c => c.verdict === v).length;
    const sum = `<div class="chksum">❌ ${n("bad")} 題可能錯・⚠️ ${n("unsure")} 題 AI 意見分歧・⬜ ${n("blank")} 題沒寫・✓ ${n("ok")} 題一致${n("noai") ? `・… ${n("noai")} 題還沒有 AI 答案（先拍題目卷）` : ""}</div>`;
    return sum + (n("bad") + n("unsure") ? `<button data-a="judge" class="pri" style="margin:4px 0 8px">🤖 請 AI 重解 ❌⚠️ 這 ${n("bad") + n("unsure")} 題，判斷誰對</button>` : "") +
      `<table class="cmp chk"><tr><th>#</th><th></th><th>我寫的</th><th>AI 答案</th></tr>` +
      rows.map(c => `<tr class="${c.verdict}"><td class="q">${c.q}</td><td class="v">${icon[c.verdict]}</td><td>${esc(c.stu || "")}</td><td>${esc(c.ai || "")}${c.alts ? `<div class="conf">其他 AI：${esc(c.alts)}</div>` : ""}</td></tr>`).join("") + `</table>`;
  }

  // g: { title, thumb?, runs: [{ name, status, text, think, err, note, secs }] }
  function groupHTML(g, openRaw = []) {
    const parsed = g.runs.map(r => parseAnswers(r.text));
    const qs = [...new Set(parsed.flatMap(m => [...m.keys()]))].sort((a, b) => a - b);
    const multi = g.runs.length > 1;
    let rows = "";
    for (const q of qs) {
      const cells = parsed.map(m => m.get(q));
      const vals = cells.filter(Boolean).map(c => c.ans);
      const agree = vals.length > 1 && vals.every(v => same(v, vals[0]));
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
      ${g.check ? checkHTML(g) : qs.length ? `<table class="cmp"><tr><th>#</th>${multi ? g.runs.map(r => `<th>${esc(r.name)}</th>`).join("") : "<th>答案</th>"}</tr>${rows}</table>` : ""}
      ${g.runs.map((r, i) => `<details data-p="${i}" ${openRaw.includes(String(i)) ? "open" : ""}><summary>${esc(r.name)} 原文</summary><div class="raw">${esc(r.text || r.think)}</div></details>`).join("")}`;
  }

  return { esc, parseAnswers, norm, same, BLANK, groupHTML };
})();
