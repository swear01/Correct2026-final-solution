#!/usr/bin/env node
"use strict";
// Stands in for `codex exec` in test.js: it only gets what the fake Claude refuses.
const fs = require("node:fs"), ask = fs.readFileSync(0, "utf8"), a = process.argv, out = j => console.log(JSON.stringify(j));
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ codex: true, ask, imgs: a.filter(x => x === "-i").length, sandbox: a[a.indexOf("-s") + 1], alone: a.includes("--ignore-user-config"), key: !!process.env.OPENAI_API_KEY }) + "\n");
out({ type: "item.completed", item: { type: "agent_message", phase: "commentary", text: "thinking {" } });
out({ type: "item.completed", item: { type: "agent_message", phase: "final_answer", text: '{"t":[[200,350,"7"],["x",1,"bad"]],"l":[[200,350,1200,350]],"o":[]}' } });
out({ type: "turn.completed" });
