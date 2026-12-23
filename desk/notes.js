#!/usr/bin/env node
"use strict";
// node desk/notes.js [git URL] — before the exam: the lecture notebooks as plain text, for the workers to search.
// Only notebooks at the top of the repository: its folders hold pictures and past exams with their answers.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { execFileSync } = require("node:child_process");

const DIR = path.join(path.resolve(process.env.DESK_DATA || path.join(__dirname, "data")), "notes");
const list = dir => { try { return fs.readdirSync(dir).filter(f => f.endsWith(".md")); } catch { return []; } };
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
  const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" } });   // a wrong URL fails instead of asking for a password
  try {
    git("clone", "--quiet", "--depth", "1", "--filter=blob:none", "--no-checkout", "--", url, repo);
    const names = git("-C", repo, "ls-tree", "-z", "--name-only", "HEAD").split("\0").filter(n => n.endsWith(".ipynb"));
    fs.mkdirSync(fresh);
    for (const n of names) {
      const raw = git("-C", repo, "show", `HEAD:${n}`);
      try { fs.writeFileSync(path.join(fresh, n.replace(/ipynb$/, "md")), toText(raw)); } catch (e) { console.error(`略過 ${n}：${e.message}`); }
    }
    const count = list(fresh).length, next = dir + ".new";
    if (!count) throw new Error("這個 repo 最上層沒有讀得懂的 .ipynb 講義");
    fs.rmSync(next, { recursive: true, force: true }); fs.cpSync(fresh, next, { recursive: true });
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(next, dir);   // the old notes stay until the new ones are complete
    return count;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { DIR, list, toText, download };
if (require.main === module) {
  try { console.log(`講義：${download(process.argv[2] || "https://github.com/Symbol1/Correct2026.git", DIR)} 份，存在 ${DIR}`); }
  catch (e) { console.error(`講義沒有更新：${e.message}`); process.exit(1); }
}
