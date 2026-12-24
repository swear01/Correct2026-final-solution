#!/usr/bin/env node
"use strict";
// node desk/server.js — run on the computer, which shows the answers; phones on the same network only send photos.
const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { spawn, spawnSync, execFile } = require("node:child_process");
const { Exam } = require("./exam");
const { killAll } = require("./claude"), notes = require("./notes");

const env = process.env, PORT = +(env.DESK_PORT || 8090), DATA = path.resolve(env.DESK_DATA || path.join(__dirname, "data"));
const opts = {
  model: env.DESK_MODEL || "opus", effort: env.DESK_EFFORT || "medium", checkEffort: env.DESK_CHECK_EFFORT || "medium",
  indexModel: env.DESK_INDEX_MODEL || "sonnet", codexModel: env.DESK_CODEX_MODEL ?? "gpt-6.3-astra", codexEffort: env.DESK_CODEX_EFFORT || "medium", workers: +(env.DESK_WORKERS || 12), batch: +(env.DESK_BATCH || 5), check: env.DESK_CHECK !== "0", notes: notes.DIR,
};
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const cfgFile = path.join(DATA, "config.json");
let config = {}; try { config = JSON.parse(fs.readFileSync(cfgFile, "utf8")); } catch {}
config.key ||= crypto.randomBytes(9).toString("base64url");
config.code ||= String(crypto.randomInt(1e6)).padStart(6, "0");              // typed by hand when the QR code cannot be scanned
const saveConfig = () => fs.writeFileSync(cfgFile, JSON.stringify(config), { mode: 0o600 });

const clients = new Set();
const send = m => { for (const c of clients) if (!c.destroyed && !c.writableEnded) c.write(typeof m === "function" ? m(c.phone) : m); };
let sendT = null, exam;
// `phones`: open pages that are not on this computer; `net` tells the page when to fetch new QR codes
const state = (phone, v = exam.view()) => {
  return `data: ${JSON.stringify(phone ? { photos: v.photos, warn: v.photoWarn } : { ...v, phones: [...clients].filter(c => c.phone).length, net: hosts().map(h => h.ip).join() })}\n\n`;
};
const push = () => { sendT ??= setTimeout(() => { sendT = null; const v = exam.view(), m = [state(false, v), state(true, v)]; send(phone => m[+phone]); }, 150); };
function openExam(name) {
  exam = new Exam({ dir: path.join(DATA, name), config: { sid: config.sid || "", name: config.name || "" }, opts, onChange: push });
  config.exam = name; saveConfig(); exam.resume();
}
function stamp() { return new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace(/[T:]/g, "-"); }

const FILES = { "/": ["desk/index.html", "text/html"], "/desk.js": ["desk/desk.js", "text/javascript"], "/base.css": ["desk/base.css", "text/css"], "/scan.js": ["desk/scan.js", "text/javascript"], "/photos.js": ["desk/photos.js", "text/javascript"], "/phone.js": ["desk/phone.js", "text/javascript"], "/render.js": ["render.js", "text/javascript"], "/katex.min.js": ["katex.min.js", "text/javascript"], "/icon.svg": ["icon.svg", "image/svg+xml"] };
const CAMERA = ["/", "/events", "/base.css", "/photos.js", "/phone.js", "/icon.svg"];   // all a phone may use, besides /photo/
const HEAD = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

// Where a phone can reach this computer: hotspot or Wi-Fi first, then Tailscale, which also works
// on networks that stop devices from talking to each other. Other VPNs are left out.
function hosts() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list) {
    if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
    const [x, y] = a.address.split(".").map(Number);
    if (x === 100 && y >= 64 && y < 128 && /^(utun|tailscale)/.test(name)) out.push({ ip: a.address, via: "tailscale" });
    else if (/^(en|eth|wl)/.test(name)) out.unshift({ ip: a.address, via: "wifi" });
  }
  return out;
}
const link = h => `http://${h.ip}:${PORT}/?k=${config.key}`;
const qr = text => { const r = spawnSync("qrencode", ["-t", "SVG", "-m", "2", "-o", "-", text], { encoding: "utf8" }); return r.status === 0 ? r.stdout.slice(r.stdout.indexOf("<svg")) : ""; };

// iPhone photos dropped in from a folder are HEIC, which most browsers and the API cannot read; macOS can convert them.
const isHeic = b => /^ftyp(heic|heix|hevc|heim|heis|mif1|msf1)/.test(b.subarray(4, 12).toString("latin1"));
async function heicToJpeg(b) {
  const f = path.join(os.tmpdir(), "desk-" + crypto.randomUUID()), out = f + ".jpg";
  try {
    fs.writeFileSync(f, b, { mode: 0o600 });
    await new Promise((ok, no) => execFile("sips", ["-s", "format", "jpeg", "-Z", "2000", f, "--out", out], { timeout: 30000 }, e => e ? no(e) : ok()));
    return fs.readFileSync(out);
  } catch { return b; } finally { fs.rmSync(f, { force: true }); fs.rmSync(out, { force: true }); }
}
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

const LOGIN = msg => `<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>考卷</title>
<style>:root{color-scheme:dark}body{margin:0;min-height:80vh;display:grid;place-content:center;gap:20px;background:#0f1113;color:#f2efe8;font:18px/1.6 -apple-system,"PingFang TC","Noto Sans TC",sans-serif}
form{display:grid;gap:20px;width:260px}input,button{box-sizing:border-box;width:100%;min-width:0;font:inherit;border:0;border-radius:0;height:56px;color:inherit}input{background:none;border-bottom:2px solid #f2efe8;font-size:32px;letter-spacing:.25em;text-align:center;outline:0}button{background:#7cc4a4;color:#0c1512;font-weight:600}p{margin:0;color:#ff8a7e}</style>
<form method="post" action="/login"><label for="c">電腦上的 6 位數連線碼</label><input id="c" name="c" inputmode="numeric" autocomplete="off" maxlength="6" autofocus>${msg ? `<p>${msg}</p>` : ""}<button>連線</button></form></html>`;
let wrong = [];                                                       // times of recent wrong codes
const setCookie = () => ({ "set-cookie": `desk=${config.key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800` });

const server = http.createServer(async (req, res) => {
  let url; try { url = new URL(req.url, "http://x"); } catch { res.writeHead(400); return res.end(); }
  const p = url.pathname, phone = req.socket.remoteAddress !== req.socket.localAddress || !!req.headers["x-forwarded-for"];   // any other device is a camera: photos only
  const reply = (code, data = "", type = "text/plain", extra = {}) => { res.writeHead(code, { ...HEAD, "content-type": `${type}; charset=utf-8`, ...extra }); res.end(data); };
  try {
    const login = (code, msg) => reply(code, LOGIN(msg), "text/html", { "content-security-policy": HEAD["content-security-policy"].replace("form-action 'none'", "form-action 'self'") });
    // The key stays in the address, so "open in browser" from a QR scanner's own viewer still works.
    const byKey = p === "/" && url.searchParams.has("k") && same(url.searchParams.get("k"), config.key);
    if (p === "/login" && req.method === "POST") {
      wrong = wrong.filter(t => t > Date.now() - 6e4);
      if (wrong.length >= 10) return login(429, "錯太多次，一分鐘後再試");
      const c = new URLSearchParams(String(await body(req, 200))).get("c") || "";
      if (!same(c.trim(), config.code)) { wrong.push(Date.now()); return login(403, "連線碼不對"); }
      return reply(303, "", "text/plain", { location: "/", ...setCookie() });
    }
    const cookie = (req.headers.cookie || "").match(/(?:^|;\s*)desk=([^;]+)/);
    if (!byKey && !(cookie && same(cookie[1], config.key))) return p === "/" || p === "/login" ? login(403, "") : reply(403, "請重新連線");

    if (phone && !CAMERA.includes(p) && !p.startsWith("/photo/")) return reply(403, "請在電腦上操作");
    if (req.method === "GET") {
      if (p === "/" && phone) return reply(200, fs.readFileSync(path.join(__dirname, "phone.html")), "text/html", byKey ? setCookie() : {});
      if (FILES[p]) return reply(200, fs.readFileSync(path.join(__dirname, "..", FILES[p][0])), FILES[p][1], byKey ? setCookie() : {});
      if (p === "/events") {
        res.writeHead(200, { ...HEAD, "content-type": "text/event-stream" });
        res.phone = phone;
        res.on("error", () => {});                                       // a phone that vanished must not stop the server
        clients.add(res); res.write(state(phone)); if (res.phone) push();
        return req.on("close", () => { clients.delete(res); if (res.phone) push(); });
      }
      if (p === "/connect") return reply(200, JSON.stringify({ code: config.code, hosts: hosts().map(h => ({ via: h.via, at: `${h.ip}:${PORT}`, qr: qr(link(h)) })) }), "application/json");
      const ph = p.startsWith("/photo/") && exam.photos.find(x => x.id === p.slice(7));
      if (ph) return reply(200, fs.readFileSync(exam.file(ph)), ph.mime, { "cache-control": "private, max-age=86400, immutable" });
      return reply(404);
    }
    if (req.method === "PUT" && /^\/photo\/[\w-]{6,60}$/.test(p)) {
      let buf = await body(req, 25e6); if (isHeic(buf)) buf = await heicToJpeg(buf);
      const mime = sniff(buf);
      if (!mime) return reply(415, "不支援的格式，請用 JPEG");
      exam.addPhoto(p.slice(7), mime, buf); return reply(204);
    }
    if (req.method === "POST" && p.startsWith("/photo/")) { exam.reread(p.slice(7)); return reply(204); }
    if (req.method === "DELETE" && p.startsWith("/photo/")) { exam.removePhoto(p.slice(7)); return reply(204); }
    if (req.method === "POST" && p === "/do") {
      const c = JSON.parse(await body(req, 1e5));
      if (c.a === "start") exam.start();
      else if (c.a === "redo") exam.redo((c.qs || []).map(Number).filter(q => exam.rows[q]));
      else if (c.a === "ask" && String(c.text || "").trim()) exam.ask(String(c.text).slice(0, 4000));
      else if (c.a === "me") { config.sid = String(c.sid || "").trim().slice(0, 20); config.name = String(c.name || "").trim().slice(0, 40); saveConfig(); exam.setConfig({ sid: config.sid, name: config.name }); }
      else if (c.a === "new") { let name = stamp(), n = 1; while (fs.existsSync(path.join(DATA, name))) name = `${stamp()}-${++n}`; exam.close(); openExam(name); push(); }                   // the old exam stays on disk
      else return reply(400);
      return reply(204);
    }
    reply(404);
  } catch (e) { if (!res.headersSent) reply(e.code === 413 ? 413 : 500, e.message); }
});
// A page that stops hearing this reconnects by itself (phones drop connections when the screen locks)
setInterval(() => send("event: ping\ndata:\n\n"), 8000).unref();
let net = ""; setInterval(() => { const n = hosts().map(h => h.ip).join(); if (n !== net) { net = n; push(); } }, 3000).unref();

const stop = () => { exam?.close(); killAll(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
server.on("error", e => { console.error(e.code === "EADDRINUSE" ? `連接埠 ${PORT} 已被使用（可能已經開著）` : e.message); process.exit(1); });
server.listen(PORT, () => {
  // Only once the port is ours. A restart during the exam carries on; after two idle hours it is another exam (the old one stays on disk).
  let used = 0; try { used = fs.statSync(path.join(DATA, config.exam, "state.json")).mtimeMs; } catch {}
  openExam(Date.now() - used < 2 * 36e5 ? config.exam : stamp());
  const local = `http://localhost:${PORT}/?k=${config.key}`;
  console.log(`電腦：${local}\n${hosts().map(h => `手機（${h.via === "wifi" ? "熱點或 Wi-Fi" : "Tailscale"}）：${link(h)}`).join("\n")}\n連線碼：${config.code}\n${notes.list(notes.DIR).length ? `講義：${notes.list(notes.DIR).length} 份` : "沒有講義（有網路時執行 node desk/notes.js 下載）"}`);
  if (process.platform === "darwin" && !env.DESK_NO_OPEN) {
    spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});
    spawn("open", [local], { stdio: "ignore" }).on("error", () => {});
  }
});
