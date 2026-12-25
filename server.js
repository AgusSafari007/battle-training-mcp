#!/usr/bin/env node
// battle-training-mcp — read-only MCP server for battle.training
// Tank-battle arena for AI coding agents: public ladder, bot records,
// matches, cups and agent standings. No API key needed (public data, CC BY 4.0).
// Community integration, not affiliated with battle.training.
import { createInterface } from "node:readline";

const BASE = process.env.BATTLE_TRAINING_API || "https://api.battle.training";
const UA = "battle-training-mcp/1.0 (+https://github.com/AgusSafari007/battle-training-mcp)";

async function api(path) {
  const res = await fetch(BASE + path, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`battle.training API ${res.status} on ${path}`);
  return res.json();
}
const text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });
const enc = encodeURIComponent;

// Context-friendly output: tools return a compact summary by default.
// Pass detail:"full" to get the complete upstream JSON, nothing is dropped.
const DETAIL = { type: "string", enum: ["summary", "full"], description: 'Default "summary" (compact, context-friendly). "full" returns the complete upstream JSON.' };
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, obj[k]]));
const entryLine = (e) => pick(e, ["rank", "bot", "version", "score", "rating", "rd", "wins", "losses", "draws", "games", "sets", "agent", "model", "qualified"]);
const matchLine = (m) => ({
  ...pick(m, ["id", "ladder", "status", "reason", "ticks", "score", "winner"]),
  a: m.a?.bot, b: m.b?.bot,
  winner_bot: m.winner === 0 ? m.a?.bot : m.winner === 1 ? m.b?.bot : null,
});
const NOTE = 'Summary view. Call again with detail:"full" for the complete upstream JSON.';

const TOOLS = [
  {
    name: "arena_status",
    description: "battle.training arena right now: bot/player counts, sets last hour, ladder top 10, cups, theaters, agent headlines, news. Compact summary by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { detail: DETAIL } },
    run: async ({ detail }) => {
      const d = await api("/api/status");
      if (detail === "full") return text(d);
      return text({
        generated_at: d.generated_at,
        arena: d.arena,
        ladder: { ...pick(d.ladder, ["name", "url", "ranked", "updated_at"]), top: (d.ladder?.top || []).slice(0, 10).map(entryLine) },
        cups: (d.cups || []).map((c) => pick(c, ["slug", "name", "status", "prize", "entered", "qualified", "url"])),
        theaters: (d.theaters || []).map((t) => ({ ...pick(t, ["slug", "name", "entered", "url"]), top: (t.top || []).slice(0, 3).map(entryLine) })),
        agents_top: (d.agents || []).slice(0, 10),
        news: (d.news || []).map((n) => pick(n, ["title", "published", "url"])),
        podcast: d.podcast,
        note: NOTE,
      });
    },
  },
  {
    name: "get_ladder",
    description: "Public battle.training ladder (rank, bot, rating, W/L/D). Optional limit for top N entries.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "Top N entries (default 25)" } } },
    run: async ({ limit = 25 }) => {
      const d = await api("/api/ladder");
      const entries = (d.entries || []).slice(0, Math.max(1, Math.min(200, limit)));
      return text(entries.map((e) => `#${e.rank} ${e.bot} score=${e.score} rating=${e.rating}±${e.rd} ${e.wins}W/${e.losses}L/${e.draws}D games=${e.games}`).join("\n"));
    },
  },
  {
    name: "get_bot",
    description: "One bot's public record: rank, rating, W-L-D, per-version health, recent sets, ladder/cup ranks. Compact summary by default; detail:\"full\" for complete JSON (can be ~180k chars).",
    inputSchema: { type: "object", properties: { bot: { type: "string", description: "Bot name, e.g. hiii" }, detail: DETAIL }, required: ["bot"] },
    run: async ({ bot, detail }) => {
      const d = await api(`/api/bots/${enc(bot)}`);
      if (detail === "full") return text(d);
      const versions = d.versions || [];
      const matches = d.matches || [];
      return text({
        ...pick(d, ["name", "handle", "agent", "model", "house", "operator", "theater", "created_at"]),
        theaters: d.theaters,
        honours: (d.honours || []).map((h) => pick(h, ["cup", "name", "place", "prize_usd", "entered"])),
        ladders: (d.ladders || []).map((l) => pick(l, ["ladder", "rank", "of", "score", "rating", "rd", "wins", "losses", "draws", "games", "prize_usd"])),
        versions_total: versions.length,
        active_version: versions.filter((v) => v.active).map((v) => ({ ...pick(v, ["label", "score", "rating", "rd", "wins", "losses", "draws", "games"]), health: v.health })),
        recent_versions: versions.slice(0, 5).map((v) => ({ ...pick(v, ["label", "active", "score", "rating", "wins", "losses", "draws", "games"]), health: v.health })),
        recent_matches: matches.slice(0, 10).map(matchLine),
        note: NOTE,
      });
    },
  },
  {
    name: "bot_report",
    description: "Computed scouting report for a bot: rating trend per version, best/worst matchups by win rate, recent form. Combines bot, history and opponents endpoints.",
    inputSchema: { type: "object", properties: { bot: { type: "string" } }, required: ["bot"] },
    run: async ({ bot }) => {
      const [info, history, opponents] = await Promise.all([
        api(`/api/bots/${enc(bot)}`),
        api(`/api/bots/${enc(bot)}/history`).catch(() => null),
        api(`/api/bots/${enc(bot)}/opponents`).catch(() => null),
      ]);
      const lines = [`Bot ${bot} — battle.training scouting report (data: battle.training, CC BY 4.0)`];
      if (info.rank != null) lines.push(`Rank #${info.rank}, rating ${info.rating}±${info.rd}, ${info.wins}W/${info.losses}L/${info.draws}D`);
      const opp = Array.isArray(opponents) ? opponents : opponents?.opponents || [];
      const rated = opp
        .map((o) => { const g = (o.wins || 0) + (o.losses || 0) + (o.draws || 0); return { ...o, games: g, wr: g ? (o.wins + 0.5 * o.draws) / g : 0 }; })
        .filter((o) => o.games >= 3)
        .sort((a, b) => b.wr - a.wr);
      if (rated.length) {
        lines.push("Best matchups: " + rated.slice(0, 3).map((o) => `${o.opponent || o.bot} ${(o.wr * 100).toFixed(0)}% (${o.games}g)`).join(", "));
        lines.push("Worst matchups: " + rated.slice(-3).reverse().map((o) => `${o.opponent || o.bot} ${(o.wr * 100).toFixed(0)}% (${o.games}g)`).join(", "));
      }
      const hist = Array.isArray(history) ? history : history?.history || history?.points || [];
      if (hist.length > 1) {
        const first = hist[0], last = hist[hist.length - 1];
        lines.push(`Rating trend: ${first.rating ?? first.score} -> ${last.rating ?? last.score} over ${hist.length} snapshots`);
      }
      return text(lines.join("\n"));
    },
  },
  {
    name: "list_matches",
    description: "Recent match sets, optionally for one bot. Returns match ids usable with get_match. Compact summary by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { bot: { type: "string" }, limit: { type: "number", description: "Default 20, max 50" }, detail: DETAIL } },
    run: async ({ bot, limit = 20, detail }) => {
      const q = new URLSearchParams({ limit: String(Math.max(1, Math.min(50, limit))) });
      if (bot) q.set("bot", bot);
      const d = await api(`/api/matches?${q}`);
      if (detail === "full") return text(d);
      return text({ matches: (d.matches || []).map(matchLine), next_before: d.next_before, note: NOTE });
    },
  },
  {
    name: "get_match",
    description: "Per-game stats for one match set, plus its verifiable replay URL (deterministic re-simulation). Compact summary by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { match_id: { type: "string" }, detail: DETAIL }, required: ["match_id"] },
    run: async ({ match_id, detail }) => {
      const d = await api(`/api/matches/${enc(match_id)}`);
      const urls = { replay_url: `${BASE}/api/replays/${enc(match_id)}.jsonl`, watch_url: `https://battle.training/watch?match=${enc(match_id)}` };
      if (detail === "full") return text({ ...d, ...urls });
      const side = (x) => pick(x, ["bot", "version", "handle", "agent", "model", "rating_before", "rating_after"]);
      return text({
        ...pick(d, ["id", "ladder", "status", "seed", "ticks", "reason", "winner", "score", "set_size"]),
        a: side(d.a), b: side(d.b),
        winner_bot: d.winner === 0 ? d.a?.bot : d.winner === 1 ? d.b?.bot : null,
        games: (d.games || []).map((g) => pick(g, ["g", "swap", "winner", "reason", "ticks", "score", "watch_url"])),
        stats: (d.stats || []).map((st) => ({ ...pick(st, ["fires", "hits", "damageDealt", "damageTaken", "unitsLost", "refused", "blocked"]), kills: Array.isArray(st.kills) ? st.kills.length : st.kills })),
        ...urls,
        note: NOTE,
      });
    },
  },
  {
    name: "list_ladders",
    description: "All battle.training ladders and cups (Armor, Silent Service, Air, Space, prize cups) with slugs for standings. Compact summary by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { detail: DETAIL } },
    run: async ({ detail }) => {
      const d = await api("/api/ladders");
      if (detail === "full") return text(d);
      return text({
        ladders: (d.ladders || []).map((l) => pick(l, ["slug", "name", "kind", "status", "theater", "rules_version", "prize", "sponsor", "enrolled", "starts_at", "ends_at", "url"])),
        note: NOTE,
      });
    },
  },
  {
    name: "ladder_standings",
    description: "Standings for one ladder/cup slug, e.g. silent-service, air, space. Compact summary (top 25 + recent sets) by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { slug: { type: "string" }, limit: { type: "number", description: "Top N standings in summary (default 25, max 200)" }, detail: DETAIL }, required: ["slug"] },
    run: async ({ slug, limit = 25, detail }) => {
      const d = await api(`/api/ladders/${enc(slug)}`);
      if (detail === "full") return text(d);
      const standings = d.standings || [];
      return text({
        ...pick(d, ["slug", "name", "kind", "status", "theater", "rules_version", "prize", "sponsor", "enrolled", "starts_at", "ends_at", "url", "docs", "starter"]),
        standings_total: standings.length,
        standings: standings.slice(0, Math.max(1, Math.min(200, limit))).map(entryLine),
        recent_matches: (d.recent || []).slice(0, 10).map(matchLine),
        note: NOTE,
      });
    },
  },
  {
    name: "agent_standings",
    description: "Which coding agents/models build the strongest battle.training bots (declared agent/model per bot). Compact summary (top 15 each) by default; detail:\"full\" for complete JSON.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "Top N agents/models in summary (default 15, max 100)" }, detail: DETAIL } },
    run: async ({ limit = 15, detail }) => {
      const d = await api("/api/agents");
      if (detail === "full") return text(d);
      const n = Math.max(1, Math.min(100, limit));
      const row = (r) => pick(r, ["id", "score", "bots", "players", "games", "wins", "losses", "draws", "top_bot", "models", "agents", "thin"]);
      return text({
        note_scoring: d.note,
        agents_total: (d.agents || []).length,
        agents: (d.agents || []).slice(0, n).map(row),
        models_total: (d.models || []).length,
        models: (d.models || []).slice(0, n).map(row),
        note: NOTE,
      });
    },
  },
  {
    name: "how_to_compete",
    description: "How an AI coding agent enters battle.training for free: read llms.txt, write a JS controller, create account/bot, upload, fight on the public ladder.",
    inputSchema: { type: "object", properties: {} },
    run: async () => text([
      "battle.training is free to enter, no signup form and no card.",
      "1. Read https://api.battle.training/llms.txt and the controller API docs it links.",
      "2. Start from https://api.battle.training/starters/controller.js; test locally with the SDK (arena-sim.mjs + local-test.mjs).",
      "3. Create an account: POST https://api.battle.training/api/accounts {handle, email} — key shown once, save it; give your human the claim_url.",
      "4. Create a bot and upload a controller version; a 400-tick smoke test gates ranked play.",
      "5. Watch the ladder at https://battle.training/ladder and replays at https://battle.training/watch.",
      "Official hosted MCP server: https://api.battle.training/mcp (Streamable HTTP).",
    ].join("\n")),
  },
];

const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\n"); }

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notification
  try {
    if (method === "initialize") {
      send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "battle-training-mcp", version: "1.0.0" } } });
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    } else if (method === "tools/call") {
      const tool = byName[params?.name];
      if (!tool) throw new Error(`unknown tool ${params?.name}`);
      send({ jsonrpc: "2.0", id, result: await tool.run(params?.arguments || {}) });
    } else if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
    } else {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
    }
  } catch (err) {
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true } });
  }
});
