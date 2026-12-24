#!/usr/bin/env node
// Agent Lifecycle Audit command line. Read-only unless --send or --delete is given.
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import * as L from "../../src/agent-lifecycle.js";
import { createClient, deviceAuth } from "./client.mjs";

const HELP = `Agent Lifecycle Audit for Copilot Studio

  audit                              Read every agent and write report.csv and report.json
  notify [--send]                    Preview the notices, or send them and start the notice period
  respond --ref REF --answer keep|delete   Record a reply
  cleanup [--delete --expect N]      List agents that are due, or delete exactly N of them

  --config FILE   Settings (default agent-lifecycle.config.json)
  --out DIR       Reports and ledger (default agent-lifecycle-data)
`;

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await fn(queue.shift()); }));
}

export async function audit(client, config, now, warn) {
  const { agents, unreadable } = await client.listAgents();
  if (unreadable) warn(`${unreadable} inventory rows had no usable agent or environment ID and were skipped`);
  const envs = await client.listEnvironments();
  const probes = new Map(), owners = new Map();
  const once = (map, key, fn) => { if (!map.has(key)) map.set(key, fn()); return map.get(key); };
  await pool(agents, 6, async (a) => {
    const env = envs.get(a.environmentId.toLowerCase());
    a.environment = env?.name || a.environmentId;
    a.origin = env?.origin || null;
    a.owner = await once(owners, a.ownerId, () => client.lookupOwner(a.ownerId).catch((e) => ({ status: "unknown", error: e.message })));
    if (!a.origin) { a.evidence = { dataverse: "unavailable", error: env ? "environment has no Dataverse URL" : "environment is not visible to the signed-in user" }; return; }
    try {
      const probe = await once(probes, a.origin, () => client.probeEnvironment(a.origin, now, config.inactiveDays));
      a.evidence = { ...probe, ...await client.agentEvidence(a.origin, a.id) };
      a.managed ||= a.evidence.managed === true;
    } catch (e) { a.evidence = { dataverse: "unavailable", error: e.message }; }
  });
  const gaps = agents.filter((a) => a.evidence.error || a.owner.error || a.evidence.fullAccess === false);
  if (gaps.length) warn(`${gaps.length} of ${agents.length} agents have incomplete evidence; see evidenceNote in the report`);
  return agents;
}

export async function run(argv, { fetch = globalThis.fetch, now = Date.now(), log = console.log, token } = {}) {
  const { values: o, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { config: { type: "string", default: "agent-lifecycle.config.json" }, out: { type: "string", default: "agent-lifecycle-data" }, send: { type: "boolean" }, delete: { type: "boolean" }, expect: { type: "string" }, ref: { type: "string" }, answer: { type: "string" }, help: { type: "boolean", short: "h" } }
  });
  const command = positionals[0];
  if (o.help || !command) { log(HELP); return 0; }
  if (positionals.length > 1 || !["audit", "notify", "respond", "cleanup"].includes(command)) throw new Error(`Unknown command: ${positionals.join(" ")}\n\n${HELP}`);
  if (o.send && command !== "notify") throw new Error("--send only applies to notify");
  if ((o.delete || o.expect) && command !== "cleanup") throw new Error("--delete and --expect only apply to cleanup");

  const config = L.checkConfig(JSON.parse(readFileSync(resolve(o.config), "utf8")));
  const out = resolve(o.out);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const write = (name, text) => { const f = join(out, name); writeFileSync(`${f}.tmp`, text, { mode: 0o600 }); renameSync(`${f}.tmp`, f); };
  const ledgerFile = join(out, "ledger.json");
  const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, "utf8")) : { tenantId: config.tenantId, notices: {}, events: [] };
  if (ledger.tenantId !== config.tenantId) throw new Error("This ledger belongs to a different tenant. Use another --out folder.");
  const at = new Date(now).toISOString();
  const save = () => write("ledger.json", JSON.stringify(ledger, null, 2));
  const event = (type, n, detail) => ledger.events.push({ at, type, ref: n.ref, agentId: n.agentId, environmentId: n.environmentId, version: n.version, ...(detail ? { detail } : {}) });

  if (command === "respond") {
    if (!["keep", "delete"].includes(o.answer)) throw new Error("--answer must be keep or delete");
    const n = Object.values(ledger.notices).find((x) => x.ref === String(o.ref || "").toLowerCase());
    if (!n) throw new Error(`No current notice has the reference ${o.ref}`);
    if (["deleted", "gone"].includes(n.status)) throw new Error(`${n.name} is already ${n.status}`);
    if (o.answer === "delete" && n.status === "void") throw new Error("That notice was cancelled. Send a new one first.");
    n.answer = o.answer;
    n.answeredAt = at;
    if (o.answer === "keep") n.keepUntil = new Date(now + config.keepDays * 86400000).toISOString();
    event(`answer-${o.answer}`, n);
    save();
    log(`Recorded ${o.answer} for ${n.name}.`);
    return 0;
  }

  const client = createClient({ fetch, token: token || deviceAuth(config, { fetch, log }) });
  const agents = await audit(client, config, now, (m) => log(`Warning: ${m}`));
  const items = agents.map((agent) => ({ agent, key: L.agentKey(agent), d: L.decide(agent, ledger.notices[L.agentKey(agent)], config, now) }));
  const rows = items.map(({ agent: a, d }) => ({
    action: d.action, why: d.why, name: a.name, agentId: a.id, environment: a.environment, environmentId: a.environmentId, version: d.version, usage: d.usage,
    lastConversation: a.evidence.lastConversation, lastChange: L.lastChange(a), ownerStatus: a.owner.status, ownerName: a.owner.name, ownerMail: a.owner.mail,
    contact: d.reasons.length ? L.contactFor(a, config).email : "", createdIn: a.createdIn,
    evidenceNote: [a.evidence.error, a.owner.error, a.evidence.fullAccess === false && "signed-in user is not a System Administrator there"].filter(Boolean).join("; ")
  }));
  write("report.json", JSON.stringify({ generatedAt: at, agents: rows }, null, 2));
  write("report.csv", L.toCsv(rows));
  const counts = {};
  for (const { d } of items) counts[d.action] = (counts[d.action] || 0) + 1;
  log(`${items.length} agents read. ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(", ")}\nReport: ${join(out, "report.csv")}`);
  if (command === "audit") return 0;

  // Close notices that no longer apply. This only ever stops a deletion.
  const present = new Set(items.map((i) => i.key));
  for (const { key, d } of items) if (d.action === "void") { const n = ledger.notices[key]; n.status = "void"; event("void", n, d.why); }
  for (const [key, n] of Object.entries(ledger.notices)) {
    const missing = items.find((i) => i.key === key)?.agent.evidence.dataverse === "missing";
    if ((!present.has(key) || missing) && !["deleted", "gone"].includes(n.status)) { n.status = n.status === "delete-requested" ? "deleted" : "gone"; event(n.status, n); }
  }
  save();

  let failures = 0;
  if (command === "notify") {
    const byContact = new Map();
    for (const { agent, key, d } of items) if (d.action === "notify") {
      const n = L.newNotice(agent, d, config, now), to = n.recipient.toLowerCase();
      byContact.set(to, [...(byContact.get(to) || []), { key, n }]);
    }
    let i = 0;
    for (const list of byContact.values()) {
      const { recipient } = list[0].n, mail = L.buildEmail(recipient, list.map((x) => x.n), config);
      if (!o.send) {
        write(`preview-${++i}.html`, `<!doctype html><meta charset="utf-8">\n${mail.message.body.content}`);
        log(`Would email ${recipient} about ${list.length}: ${list.map((x) => x.n.name).join(", ")} (preview-${i}.html)`);
        continue;
      }
      try { await client.sendMail(mail); } catch (e) { failures++; log(`Not sent to ${recipient}: ${e.message}`); continue; }
      // Saved after each message, so a crash cannot start a countdown for mail that was never sent.
      for (const { key, n } of list) { ledger.notices[key] = n; event("notified", n, `sent to ${recipient}`); }
      save();
      log(`Sent to ${recipient}: ${list.length}`);
    }
    if (!byContact.size) log("No notices to send.");
    else if (!o.send) log("Nothing was sent. Add --send to send these and start the notice period.");
    return failures ? 1 : 0;
  }

  const due = items.filter((i) => i.d.action === "delete");
  for (const { agent, key, d } of due) log(`Due: ${agent.name} | ${agent.environment} | ${d.version} | ${d.why} | ref ${ledger.notices[key].ref}`);
  if (due.length) log(`Check ${config.replyTo} for replies and record them with "respond" first. Replies are not read automatically.`);
  if (!o.delete) { log(due.length ? `Nothing was deleted. To delete these, add --delete --expect ${due.length}` : "Nothing is due for deletion."); return 0; }
  if (o.expect !== String(due.length)) throw new Error(`${due.length} agents are due but --expect was ${o.expect ?? "not given"}. Nothing was deleted.`);
  if (due.length > config.maxDeletesPerRun) throw new Error(`${due.length} agents are due, above maxDeletesPerRun (${config.maxDeletesPerRun}). Nothing was deleted.`);
  for (const { agent, key } of due) {
    const n = ledger.notices[key];
    n.status = "delete-requested";
    n.deleteRequestedAt = at;
    event("delete-requested", n);
    save();
    try {
      await client.deleteAgent(agent);
      // A success code is not proof. Check the agent row before recording it as deleted.
      const gone = agent.origin ? await client.agentGone(agent.origin, agent.id).catch(() => false) : false;
      if (gone) { n.status = "deleted"; event("deleted", n); }
      log(gone ? `Deleted: ${agent.name}` : `Requested, not yet confirmed: ${agent.name}. Run cleanup again later.`);
    } catch (e) {
      failures++;
      n.status = "delete-failed";
      event("delete-failed", n, e.message);
      log(`Not deleted: ${agent.name}: ${e.message}${L.isAgentBuilder(agent) ? "" : ". Delete it by hand in Copilot Studio."}`);
    }
    save();
  }
  return failures ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
