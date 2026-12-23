#!/usr/bin/env node
"use strict";
// node desk/notes.js [git URL] — before the exam: the lecture notebooks as plain text, for the workers to search.
// Only notebooks at the top of the repository: its folders hold pictures and past exams with their answers.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { execFileSync } = require("node:child_process");

const text = x => Array.isArray(x) ? x.join("") : String(x ?? "");
function toText(notebook) {
  return JSON.parse(notebook).cells.map(c => {
    const src = text(c.source).trim(); if (!src) return "";
    if (c.cell_type !== "code") return src;
    const out = (c.outputs || []).map(o => text(o.text ?? o.data?.["text/plain"])).join("").trim();
    return "```python\n" + src + "\n```" + (out ? "\n輸出：\n" + out.slice(0, 1500) : "");
  }).filter(Boolean).join("\n\n") + "\n";
}

function download(url, dir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "desk-notes-")), repo = path.join(tmp, "repo"), fresh = path.join(tmp, "notes");
  const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "inherit"] });
  try {
    git("clone", "--quiet", "--depth", "1", "--filter=blob:none", "--no-checkout", "--", url, repo);
    const names = git("-C", repo, "-c", "core.quotePath=false", "ls-tree", "--name-only", "HEAD").split("\n").filter(n => n.endsWith(".ipynb"));
    if (!names.length) throw new Error("這個 repo 最上層沒有 .ipynb 講義");
    fs.mkdirSync(fresh);
    for (const n of names) fs.writeFileSync(path.join(fresh, n.replace(/ipynb$/, "md")), toText(git("-C", repo, "show", `HEAD:${n}`)));
    fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(fresh, dir, { recursive: true });   // the old notes stay until the new ones are complete
    return names.length;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { toText, download };
if (require.main === module) {
  const dir = path.join(path.resolve(process.env.DESK_DATA || path.join(__dirname, "data")), "notes");
  try { console.log(`講義：${download(process.argv[2] || "https://github.com/Symbol1/Correct2026.git", dir)} 份，存在 ${dir}`); }
  catch (e) { console.error(`講義沒有更新：${e.message}`); process.exit(1); }
}
