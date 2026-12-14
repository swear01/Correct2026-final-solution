// Sandbox for code the AI writes: the student-ID parameter rule read off the exam, and the
// `js` calculator tool GPT / OpenCode call to check numbers. Runs in a worker (no page, no DOM,
// no storage, no API keys); the page terminates it if it runs too long. Network APIs are removed
// so the code can't send anything anywhere.
// The Android WebView cannot load a worker script from file:///android_asset, so the page also
// loads this file as a plain script and starts the worker from calcWorker's source as a Blob URL.
function calcWorker() {
"use strict";
for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "BroadcastChannel"]) {
  try { self[k] = undefined; } catch {}
}
const show = v => typeof v === "bigint" ? v.toString() : typeof v === "string" ? v
  : JSON.stringify(v, (k, x) => typeof x === "bigint" ? x.toString() : x) ?? String(v);

const runFn = (code, sid, console) => {
  let s = String(code).trim().replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "").trim();
  s = s.replace(/^export\s+default\s+/, "").trim();
  const expr = s.replace(/;\s*$/, "");
  let v;
  try {
    v = new Function("sid", "console", s)(sid, console);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    try { v = new Function("sid", "console", "return (" + expr + ")")(sid, console); } catch { throw e; }
  }
  if (v === undefined) {
    try { const f = new Function("sid", "console", "return (" + expr + ")")(sid, console); if (typeof f === "function") v = f; } catch {}
  }
  return typeof v === "function" ? v(sid, console) : v;
};

self.onmessage = e => {
  const { id, code, arg } = e.data, log = [];
  const console = { log: (...a) => log.push(a.map(show).join(" ")) };
  try {
    // "fn": a function body (or whole function expression/arrow) taking `sid`; otherwise a script
    const value = arg !== undefined
      ? runFn(code, arg, console)
      : (0, eval)(`(function(console){ return eval(${JSON.stringify(code)}); })`)(console);
    self.postMessage({ id, ok: true, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value, (k, x) => typeof x === "bigint" ? x.toString() : x) ?? "null"), text: value === undefined ? "" : show(value), log });
  } catch (err) {
    self.postMessage({ id, ok: false, text: String(err && err.message || err), log });
  }
};
}
if (typeof WorkerGlobalScope !== "undefined") calcWorker();
