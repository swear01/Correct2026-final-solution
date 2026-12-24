"use strict";
// One headless Claude Code run: images + text in, streamed text out.
const { spawn } = require("node:child_process"), os = require("node:os");

const live = new Set();
const kill = child => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
const killAll = () => live.forEach(kill);

// The exam runs on the user's own Claude login. An API key in the shell would silently switch
// `claude -p` to pay-per-token billing, so none of those variables are passed on.
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "CLAUDE_CONFIG_DIR" || !/^(ANTHROPIC|CLAUDE)/.test(k)));

// Only the owner uses this and takes the photos, so photos are trusted (see README). Bash may use the network and write files (the owner chose this), but cannot read the
// home folder, so nothing private can be sent out. The allow rule is
// needed because nobody can answer a prompt here, and compound commands would otherwise be denied;
// with allowUnsandboxedCommands off it cannot let anything out of the sandbox.
const SANDBOX = JSON.stringify({ permissions: { allow: ["Bash", "WebSearch", "WebFetch"] }, sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, network: { allowedDomains: ["*"] }, filesystem: { allowWrite: ["/"], denyRead: [os.homedir()] } } });

// An older claude would ignore sandbox settings it does not know and run Bash unprotected, so refuse it.
const NEED = [2, 1, 354];
function tooOld(version) {
  const v = String(version || "").match(/\d+/g)?.map(Number) || [];
  for (let i = 0; i < 3; i++) if ((v[i] || 0) !== NEED[i]) return (v[i] || 0) < NEED[i];
  return false;
}

function runClaude({ system, content, model, effort, bash = false, cwd, onText = () => {}, signal, stallMs = 180000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("已停止"));
    const args = ["-p", "--model", model, "--effort", effort, "--input-format", "stream-json", "--output-format", "stream-json",
      "--include-partial-messages", "--verbose", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
      "--permission-mode", "dontAsk", "--settings", SANDBOX, "--tools", bash ? "Bash,Read,WebSearch,WebFetch" : "", "--system-prompt", system];
    const child = spawn(process.env.DESK_CLAUDE || "claude", args, { cwd, env: cleanEnv(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    live.add(child);
    let buf = "", err = "", text = "", result = null, settled = false, last = Date.now();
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
      if (j.type === "system" && j.subtype === "init" && bash && tooOld(j.claude_code_version)) return finish(new Error(`請更新 claude（要 ${NEED.join(".")} 以上，現在是 ${j.claude_code_version || "未知"}）`));
      if (j.type === "stream_event") {
        const ev = j.event;
        if (ev.type === "content_block_start" && ev.content_block?.type === "text" && text) text += "\n";
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") { text += ev.delta.text; onText(text); }
      } else if (j.type === "result") result = j;
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", d => {
      last = Date.now(); buf += d;
      let i; while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on("data", d => { err = (err + d).slice(-2000); });
    child.stdin.on("error", () => {});
    child.on("error", e => finish(new Error(e.code === "ENOENT" ? "找不到 claude 指令" : e.message)));
    child.on("close", code => {
      if (buf) line(buf);
      if (!result || result.is_error) return finish(new Error(/safeguards flagged/i.test(result?.result) ? "被 Claude 的安全檢查擋下" : String(result?.result || err.trim() || `claude 結束碼 ${code}`).slice(0, 300)));
      if (result.permission_denials?.length) console.warn(`工具被拒 ${result.permission_denials.length} 次：${JSON.stringify(result.permission_denials[0]).slice(0, 200)}`);
      finish(null, { text: text || result.result || "", usage: result.usage || {} });
    });
    child.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n");
  });
}

module.exports = { runClaude, killAll, tooOld, live, kill };
