#!/usr/bin/env node
"use strict";
// Stands in for `claude -p` in test.js. A "photo" is a JPEG header followed by the JSON its index should return.
const fs = require("node:fs");
const out = j => process.stdout.write(JSON.stringify(j) + "\n");
const say = t => out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });
const c = JSON.parse(fs.readFileSync(0, "utf8")).message.content, sys = process.argv[process.argv.indexOf("--system-prompt") + 1];
const imgs = c.filter(x => x.type === "image").map(x => Buffer.from(x.source.data, "base64").subarray(3).toString()), ask = c.at(-1).text;
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ imgs: imgs.length, files: fs.readdirSync(".").sort(), ask, key: !!process.env.ANTHROPIC_API_KEY, index: /索引員/.test(sys), sandbox: JSON.parse(process.argv[process.argv.indexOf("--settings") + 1]).sandbox }) + "\n");
out({ type: "system", subtype: "init", claude_code_version: "2.1.354" });
if (/畫到答案卷照片上/.test(sys) && !process.argv.includes("sonnet")) { out({ type: "result", is_error: true, result: "API Error: Opus's safeguards flagged this message" }); process.exit(); }
let text;
if (/索引員/.test(sys)) text = imgs[0];
else if (/依考卷規則/.test(sys)) text = "### 1\n答案：N = 000000007\n信心：高";
else if (/指定題號的作答位置/.test(sys)) {                             // leaves out question 2 unless asked for it alone
  const qs = ask.match(/\d+/g); text = qs.filter(q => q !== "2" || qs.length === 1).map(q => `${q} ${q === "3" ? "圖" : "字"} 100 ${q}00 900 ${q}90`).join("\n");
} else if (/畫到答案卷照片上/.test(sys)) text = '{"t":[[200,350,"7"],["x",1,"bad"]],"l":[[200,350,1200,350]],"o":[]}';
else if (/追問：/.test(ask)) text = "reply";
else {
  const qs = ask.match(/請回答第 (.*?) 題/)[1].split("、").flatMap(r => { const [a, b = a] = r.split("–").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
  text = qs.map(q => `### ${q}\n答案：A${q}${/重算/.test(ask) ? "x" : ""}\n信心：${q === 5 ? "中" : "高"}\n對照：${q === 3 ? "不同" : "沒寫"}`).join("\n");
}
for (let i = 0; i < text.length; i += 9) say(text.slice(i, i + 9));
out({ type: "result", is_error: false, result: text });
