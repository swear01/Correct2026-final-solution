"use strict";
// One headless Codex run, for what Claude's safety check stops. Takes the same input as runClaude.
const { spawn } = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
const { live, kill } = require("./claude");

// The user's own Codex setup can have full access and connectors (mail, GitHub). Photos are untrusted
// input, so none of that is loaded: it can search the web, and its commands
// may use the network and write files (the owner chose this), but not touch the home folder.
// The prompt of the exam also takes the place of the long built-in one.
const OFF = ["apps", "plugins", "multi_agent", "image_generation", "browser_use", "computer_use", "memories", "hooks", "tool_suggest"].flatMap(f => ["--disable", f]);
const ALONE = ["--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "-c", "approval_policy=never",
  "-c", "project_doc_max_bytes=0", "-c", "default_permissions=exam",
  "-c", 'permissions.exam.filesystem={":root"="write","~"="deny",":workspace_roots"={"."="write"}}',
  "-c", "permissions.exam.network.enabled=true", ...OFF];
// Its ChatGPT login, never an API key left in the shell
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "CODEX_HOME" || !/^(OPENAI|CODEX|ANTHROPIC|CLAUDE)/.test(k)));

function runCodex({ system, content, model, effort, bash = false, cwd, onText = () => {}, signal, stallMs = 240000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("已停止"));
    const files = [], text = [], rules = path.join(cwd, "rules.md"); fs.writeFileSync(rules, system);
    for (const c of content) {
      if (c.type === "text") { text.push(c.text); continue; }
      const f = path.join(cwd, `photo-${files.length + 1}.${c.source.media_type.split("/")[1]}`);
      fs.writeFileSync(f, Buffer.from(c.source.data, "base64"));
      files.push(f); text.push(`（附圖 ${files.length}）`);
    }
    const pdf = files.some(f => f.endsWith(".pdf")) ? "\nPDF 沒有附在訊息裡，請從資料夾打開。" : "", images = files.filter(f => !f.endsWith(".pdf")).flatMap(f => ["-i", f]);
    // like runClaude: a job that only looks at a photo gets no tools (a PDF still has to be opened)
    const tools = ["-c", `web_search=${bash ? "live" : "disabled"}`, ...(bash || pdf ? [] : ["--disable", "shell_tool", "--disable", "unified_exec"])];
    const child = spawn(process.env.DESK_CODEX || "codex", ["exec", ...ALONE, ...tools, "-c", `model_instructions_file=${JSON.stringify(rules)}`, "-m", model, "-c", `model_reasoning_effort=${effort}`, "--json", "-C", cwd, ...images, "-"],
      { cwd, env: cleanEnv(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    live.add(child);
    let buf = "", err = "", out = "", failed = "", done = false, settled = false, last = Date.now();
    const finish = (e, v) => {
      if (settled) return; settled = true;
      clearInterval(watch); signal?.removeEventListener("abort", onAbort); live.delete(child); kill(child);
      e ? reject(e) : resolve(v);
    };
    const onAbort = () => finish(new Error("已停止"));
    signal?.addEventListener("abort", onAbort);
    const watch = setInterval(() => { if (Date.now() - last > stallMs) finish(new Error("太久沒有回應")); }, 2000);
    const line = l => {
      let j; try { j = JSON.parse(l); } catch { return; }
      if (j.type === "item.completed" && j.item?.type === "agent_message" && j.item.phase !== "commentary" && j.item.text) { out += (out && "\n") + j.item.text; onText(out); }
      else if (j.type === "turn.completed") done = true;
      else if (j.type === "turn.failed" || j.type === "error") failed = j.error?.message || j.message || "失敗";
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", d => { last = Date.now(); buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr.on("data", d => { err = (err + d).slice(-2000); });
    child.stdin.on("error", () => {});
    child.on("error", e => finish(new Error(e.code === "ENOENT" ? "這台電腦沒有 codex" : e.message)));
    child.on("close", code => { if (buf) line(buf); done && out ? finish(null, { text: out }) : finish(new Error(String(failed || (done && "沒有回答") || err.trim() || `codex 結束碼 ${code}`).slice(0, 300))); });
    child.stdin.end(text.join("\n") + pdf);
  });
}

module.exports = { runCodex };
