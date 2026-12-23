#!/usr/bin/env node
"use strict";
// node desk/server.js — run on the computer; phones on the same network upload photos to it.
const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const { Exam } = require("./exam");
const { killAll } = require("./claude");

const env = process.env, PORT = +(env.DESK_PORT || 8090), DATA = path.resolve(env.DESK_DATA || path.join(__dirname, "data"));
const opts = {
  model: env.DESK_MODEL || "opus", effort: env.DESK_EFFORT || "medium", checkEffort: env.DESK_CHECK_EFFORT || "high",
  indexModel: env.DESK_INDEX_MODEL || "sonnet", workers: +(env.DESK_WORKERS || 12), batch: +(env.DESK_BATCH || 5), check: env.DESK_CHECK !== "0",
};
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const cfgFile = path.join(DATA, "config.json");
let config = {}; try { config = JSON.parse(fs.readFileSync(cfgFile, "utf8")); } catch {}
config.key ||= crypto.randomBytes(9).toString("base64url");
const saveConfig = () => fs.writeFileSync(cfgFile, JSON.stringify(config), { mode: 0o600 });

const clients = new Set();
let sendT = null, exam;
const push = () => { sendT ??= setTimeout(() => { sendT = null; const m = `data: ${JSON.stringify(exam.view())}\n\n`; for (const c of clients) c.write(m); }, 150); };
function openExam(name) {
  exam = new Exam({ dir: path.join(DATA, name), config: { sid: config.sid || "" }, opts, onChange: push });
  config.exam = name; saveConfig(); exam.resume();
}
function stamp() { return new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace(/[T:]/g, "-"); }

const FILES = { "/": ["desk/index.html", "text/html"], "/desk.js": ["desk/desk.js", "text/javascript"], "/render.js": ["render.js", "text/javascript"], "/katex.min.js": ["katex.min.js", "text/javascript"], "/icon.svg": ["icon.svg", "image/svg+xml"] };
const HEAD = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

// Phone hotspot / Wi-Fi addresses, the most likely one first; VPN and virtual interfaces are left out.
function urls() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) if (/^(en|eth|wl)/.test(name))
    for (const a of list) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push(`http://${a.address}:${PORT}/?k=${config.key}`);
  return out;
}
const qr = text => { const r = spawnSync("qrencode", ["-t", "SVG", "-m", "2", "-o", "-", text], { encoding: "utf8" }); return r.status === 0 ? r.stdout.slice(r.stdout.indexOf("<svg")) : ""; };

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "\x89PNG") return "image/png";
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
function body(req, max) {
  return new Promise((res, rej) => {
    const parts = []; let n = 0;
    req.on("data", d => { n += d.length; if (n > max) { rej(Object.assign(new Error("檔案太大"), { code: 413 })); req.resume(); req.removeAllListeners("data"); } else parts.push(d); });
    req.on("end", () => res(Buffer.concat(parts))); req.on("error", rej);
  });
}
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  const reply = (code, data = "", type = "text/plain", extra = {}) => { res.writeHead(code, { ...HEAD, "content-type": `${type}; charset=utf-8`, ...extra }); res.end(data); };
  try {
    if (p === "/" && url.searchParams.has("k") && same(url.searchParams.get("k"), config.key))
      return reply(302, "", "text/plain", { location: "/", "set-cookie": `desk=${config.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800` });
    const cookie = (req.headers.cookie || "").match(/(?:^|;\s*)desk=([^;]+)/);
    if (!cookie || !same(cookie[1], config.key)) return reply(403, "請掃電腦上的 QR code 開啟");

    if (req.method === "GET") {
      if (FILES[p]) return reply(200, fs.readFileSync(path.join(__dirname, "..", FILES[p][0])), FILES[p][1]);
      if (p === "/events") {
        res.writeHead(200, { ...HEAD, "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify(exam.view())}\n\n`); clients.add(res); return req.on("close", () => clients.delete(res));
      }
      if (p === "/connect") return reply(200, JSON.stringify(urls().map(u => ({ url: u, qr: qr(u) }))), "application/json");
      const ph = p.startsWith("/photo/") && exam.photos.find(x => x.id === p.slice(7));
      if (ph) return reply(200, fs.readFileSync(exam.file(ph)), ph.mime, { "cache-control": "private, max-age=86400, immutable" });
      return reply(404);
    }
    if (req.method === "PUT" && /^\/photo\/[\w-]{6,60}$/.test(p)) {
      const buf = await body(req, 25e6), mime = sniff(buf);
      if (!mime) return reply(415, "不支援的檔案格式");
      exam.addPhoto(p.slice(7), mime, buf); return reply(204);
    }
    if (req.method === "DELETE" && p.startsWith("/photo/")) { exam.removePhoto(p.slice(7)); return reply(204); }
    if (req.method === "POST" && p === "/do") {
      const c = JSON.parse(await body(req, 1e5));
      if (c.a === "start") exam.start();
      else if (c.a === "redo") exam.redo((c.qs || []).map(Number).filter(q => exam.rows[q]));
      else if (c.a === "copied") exam.setCopied(+c.q, c.ok);
      else if (c.a === "ask" && String(c.text || "").trim()) exam.ask(String(c.text).slice(0, 4000));
      else if (c.a === "sid") { config.sid = String(c.sid || "").trim().slice(0, 20); saveConfig(); exam.setConfig({ sid: config.sid }); }
      else if (c.a === "new") { exam.close(); openExam(stamp()); push(); }                   // the old exam stays on disk
      else return reply(400);
      return reply(204);
    }
    reply(404);
  } catch (e) { if (!res.headersSent) reply(e.code === 413 ? 413 : 500, e.message); }
});
setInterval(() => clients.forEach(c => c.write(":\n\n")), 15000).unref();

const stop = () => { exam?.close(); killAll(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
server.on("error", e => { console.error(e.code === "EADDRINUSE" ? `連接埠 ${PORT} 已被使用（可能已經開著）` : e.message); process.exit(1); });
server.listen(PORT, () => {
  openExam(config.exam || stamp());                                    // only once the port is ours
  const local = `http://localhost:${PORT}/?k=${config.key}`;
  console.log(`電腦：${local}\n${urls().map(u => `手機：${u}`).join("\n")}`);
  if (process.platform === "darwin" && !env.DESK_NO_OPEN) {
    spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});
    spawn("open", [local], { stdio: "ignore" }).on("error", () => {});
  }
});
