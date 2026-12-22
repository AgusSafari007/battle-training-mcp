// Smoke test: spawn server, initialize, list tools, call get_ladder + bot_report live.
import { spawn } from "node:child_process";
const proc = spawn("node", ["server.js"], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const pending = new Map();
proc.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
  }
});
let seq = 0;
const call = (method, params) => new Promise((res) => {
  const id = ++seq; pending.set(id, res);
  proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
const init = await call("initialize", { protocolVersion: "2025-03-26" });
console.log("server:", init.result.serverInfo);
const tools = await call("tools/list", {});
console.log("tools:", tools.result.tools.map((t) => t.name).join(", "));
const ladder = await call("tools/call", { name: "get_ladder", arguments: { limit: 3 } });
console.log(ladder.result.content[0].text);
const top = ladder.result.content[0].text.match(/#1 (\S+)/)[1];
const report = await call("tools/call", { name: "bot_report", arguments: { bot: top } });
console.log(report.result.content[0].text);
proc.kill();
if (ladder.result.isError || report.result.isError) process.exit(1);
console.log("OK");
