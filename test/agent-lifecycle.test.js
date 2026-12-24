import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as L from "../src/agent-lifecycle.js";
import { run } from "../tools/agent-lifecycle/cli.mjs";
import { deviceAuth } from "../tools/agent-lifecycle/client.mjs";

const DAY = 86400000, NOW = Date.parse("2026-12-01T09:00:00Z");
const ago = (d, from = NOW) => new Date(from - d * DAY).toISOString();
const guid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const settings = { tenantId: guid(900), clientId: guid(901), fallbackContact: "governance@example.com", replyTo: "agents@example.com" };
const config = L.checkConfig(settings);
const evidence = { dataverse: "present", fullAccess: true, loggingProven: true, modifiedAt: ago(90), lastConversation: null };
const agent = (x = {}) => ({ id: guid(1), environmentId: "env-1", environment: "Prod", name: "HR helper", createdIn: "Copilot Studio", managed: false, channels: ["Demo Website"], createdAt: ago(200), publishedAt: ago(100), owner: { status: "active", mail: "ana@example.com" }, ...x, evidence: { ...evidence, ...x.evidence } });
const notice = (a, x = {}) => ({ ...L.newNotice(a, L.decide(a, null, config, NOW), config, NOW), ...x });
const later = (d) => NOW + d * DAY;
const action = (a, n, t = NOW, c = config) => L.decide(a, n, c, t).action;

test("usage needs proof before an agent counts as unused", () => {
  const u = (x) => L.usageStatus(agent(x), NOW, 30);
  assert.equal(u({}), "unused");
  assert.equal(u({ evidence: { lastConversation: ago(3) } }), "active");
  assert.equal(u({ evidence: { modifiedAt: ago(3) } }), "recent");
  assert.equal(u({ evidence: { loggingProven: false } }), "quiet");
  assert.equal(u({ createdIn: "" }), "quiet");
  for (const c of ["Teams", "Teams and Microsoft Copilot", "Microsoft 365 and Microsoft Teams"]) assert.equal(u({ channels: [c] }), "quiet", c);
  assert.equal(u({ channels: null }), "quiet", "published, but channels not reported");
  assert.equal(u({ channels: null, publishedAt: null }), "unused", "a draft has no channels");
  assert.equal(u({ createdIn: "Microsoft 365 Copilot Agent Builder" }), "unknown");
  assert.equal(u({ evidence: { fullAccess: false } }), "unknown");
  assert.equal(u({ evidence: { dataverse: "unavailable" } }), "unknown");
});

test("who is flagged", () => {
  assert.equal(action(agent()), "notify");
  assert.equal(action(agent({ evidence: { lastConversation: ago(1) } })), "none");
  assert.equal(action(agent({ owner: { status: "missing" }, evidence: { lastConversation: ago(1) } })), "reassign");
  assert.equal(action(agent({ owner: { status: "missing" }, evidence: { dataverse: "unavailable" } })), "notify");
  assert.equal(action(agent({ evidence: { dataverse: "unavailable" } })), "none");
  assert.equal(action(agent({ owner: { status: "unknown" } })), "review");
  assert.equal(action(agent({ managed: true })), "review");
  assert.equal(action(agent(), null, NOW, { ...config, protectEnvironments: ["ENV-1"] }), "review");
});

test("contact falls back from owner to manager to governance", () => {
  assert.equal(L.contactFor(agent(), config).kind, "owner");
  assert.deepEqual(L.contactFor(agent({ owner: { status: "disabled", mail: "x@example.com", manager: { active: true, mail: "boss@example.com" } } }), config), { email: "boss@example.com", kind: "manager" });
  assert.equal(L.contactFor(agent({ owner: { status: "disabled", manager: { active: false, mail: "boss@example.com" } } }), config).kind, "fallback");
});

test("silence deletes only after the full notice period and only with proof", () => {
  const a = agent(), n = notice(a);
  assert.equal(action(a, n, later(30) - 1), "wait");
  assert.equal(action(a, n, later(30)), "delete");
  const quiet = agent({ evidence: { loggingProven: false } }), qn = notice(quiet);
  assert.equal(action(quiet, qn, later(31)), "needs-answer");
  assert.equal(action(quiet, { ...qn, answer: "delete" }, later(31)), "delete");
  assert.equal(action(quiet, { ...qn, answer: "delete" }, later(10)), "wait");
  // The email promised no deletion on silence, so a later settings change must not break that.
  assert.equal(action(quiet, qn, later(31), { ...config, deleteUnverifiedOnSilence: true }), "needs-answer");
  // Proof lost after the notice.
  assert.equal(action(quiet, n, later(31)), "needs-answer");
});

test("an agent on the Copilot channel is never deleted on silence", () => {
  const risky = { ...config, deleteUnverifiedOnSilence: true }, a = agent({ channels: ["Teams"] }), n = L.newNotice(a, L.decide(a, null, risky, NOW), risky, NOW);
  assert.equal(n.silenceDeletes, false);
  assert.equal(action(a, n, later(31), risky), "needs-answer");
  assert.equal(action(a, { ...n, silenceDeletes: true }, later(31), risky), "needs-answer", "also for notices sent before this rule");
  assert.equal(action(a, { ...n, answer: "delete" }, later(31), risky), "delete");
});

test("channels are read from every inventory shape", () => {
  const read = (channels) => L.normalizeAgent({ name: guid(1), properties: { environmentId: "e", channels } }).channels;
  assert.deepEqual([["Teams"], '["Teams"]', "Teams", undefined].map(read), [["Teams"], ["Teams"], ["Teams"], null]);
});

test("keep, use, change, new owner and lost evidence all stop a deletion", () => {
  const a = agent(), n = notice(a), t = later(31);
  const kept = { ...n, answer: "keep", keepUntil: new Date(later(180)).toISOString() };
  assert.equal(action(a, kept, t), "keep");
  assert.equal(action(a, kept, later(181)), "notify", "an expired keep needs a fresh notice, not a deletion");
  assert.equal(action(agent({ evidence: { lastConversation: ago(-20) } }), n, t), "void");
  assert.equal(action(agent({ evidence: { modifiedAt: ago(-20) } }), n, t), "void");
  assert.equal(action(agent({ publishedAt: ago(-1) }), n, later(60)), "notify");
  assert.equal(action(agent({ evidence: { modifiedAt: ago(-1) } }), n, later(60)), "notify");
  assert.equal(action(agent({ owner: { status: "active", mail: "new@example.com" } }), n, t), "notify");
  assert.equal(action(agent({ evidence: { dataverse: "unavailable" } }), n, t), "hold");
  assert.equal(action(agent({ owner: { status: "unknown" } }), n, t), "hold");
  assert.equal(action(agent(), { ...n, status: "void" }, t), "notify");
});

test("email escapes names and states the real outcome", () => {
  const a = agent({ name: "<img src=x>" }), n = notice(a);
  const m = L.buildEmail("ana@example.com", [n], config).message;
  assert.ok(!m.body.content.includes("<img"));
  assert.match(m.body.content, /unless you reply KEEP/);
  assert.ok(m.body.content.includes(`mailto:agents@example.com?subject=KEEP%20${n.ref}`));
  assert.match(m.subject, /2026-12-31/);
  const q = agent({ evidence: { loggingProven: false } });
  assert.match(L.buildEmail("a@example.com", [notice(q)], config).message.body.content, /only if you reply DELETE/);
});

test("config and CSV guards", () => {
  assert.throws(() => L.checkConfig({ ...settings, noticeDays: 0 }), /noticeDays/);
  assert.throws(() => L.checkConfig({ ...settings, noticeDay: 30 }), /Unknown setting/);
  assert.match(L.toCsv([{ name: "=cmd()" }]), /,'=cmd\(\)/);
  assert.equal(L.checkConfig(JSON.parse(readFileSync(new URL("../tools/agent-lifecycle/config.example.json", import.meta.url), "utf8"))).noticeDays, 30);
});

// A small fake tenant: agent 1 unused, 2 orphaned with no active manager, 3 in use, 4 owner has no usage evidence.
function tenant() {
  const s = { now: NOW, calls: [], mails: [], deleted: new Set(), talk: { 3: 1 }, deleteStatus: 200, reallyDelete: true, mailStatus: 202, total: null, createdIn: "Copilot Studio" };
  const owners = { 1: 11, 2: 12, 3: 11, 4: 11 };
  const users = { [guid(11)]: { displayName: "Ana", mail: "ana@example.com", accountEnabled: true }, [guid(12)]: { displayName: "Leaver", mail: "gone@example.com", accountEnabled: false } };
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const row = (n) => ({ name: guid(n), type: "microsoft.copilotstudio/agents", properties: { displayName: `Agent ${n}`, environmentId: n === 4 ? "env-hidden" : "env-1", ownerId: guid(owners[n]), createdIn: s.createdIn, channels: ["Demo Website"], createdAt: ago(200), lastPublishedAt: ago(100) } });
  s.fetch = async (url, init) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), filter = u.searchParams.get("$filter") || "", order = u.searchParams.get("$orderby") || "";
    s.calls.push(`${init.method} ${u.host}${path}`);
    assert.equal(init.headers.authorization, `Bearer t:${u.origin}`);
    if (path === "/resourcequery/resources/query") {
      const all = [1, 2, 3, 4].filter((n) => !s.deleted.has(guid(n))), second = JSON.parse(init.body).Options.SkipToken;
      return json(200, { totalRecords: s.total ?? all.length, data: (second ? all.slice(2) : all.slice(0, 2)).map(row), skipToken: second || all.length < 3 ? null : "p2" });
    }
    if (path === "/environmentmanagement/environments") return json(200, { value: [{ id: "env-1", displayName: "Prod", url: "https://contoso.crm.dynamics.com/" }] });
    if (path.endsWith("/WhoAmI")) return json(200, { UserId: guid(50) });
    if (path.includes("systemuserroles_association")) return json(200, { value: [{ roleid: guid(51) }] });
    if (path.endsWith("/conversationtranscripts")) {
      const id = filter.match(/eq (\S+)/)?.[1];
      if (!id) return json(200, { value: [{ conversationstarttime: ago(order.endsWith("asc") ? 30 : 0, s.now) }] });
      const d = s.talk[Number(id.slice(-12))];
      return json(200, { value: d == null ? [] : [{ conversationstarttime: ago(d, s.now) }] });
    }
    if (path.endsWith("/botcomponents")) return json(200, { value: [{ modifiedon: ago(95) }] });
    const bot = path.match(/\/bots\(([^)]+)\)$/);
    if (bot && init.method === "DELETE") { if (s.reallyDelete && s.deleteStatus < 300) s.deleted.add(bot[1]); return json(s.deleteStatus, {}); }
    if (bot) return s.deleted.has(bot[1]) ? json(404, {}) : json(200, { modifiedon: ago(96), publishedon: ago(100), ismanaged: false });
    if (path.endsWith("/manager")) return json(404, {});
    if (path === "/v1.0/me/sendMail") { if (s.mailStatus === 202) s.mails.push(JSON.parse(init.body)); return json(s.mailStatus, s.mailStatus === 202 ? undefined : { error: { message: "nope" } }); }
    if (path.startsWith("/v1.0/users/")) return json(200, users[path.split("/")[3]]);
    if (init.method === "DELETE") { if (s.reallyDelete && s.deleteStatus < 300) s.deleted.add(path.split("/")[5]); return json(s.deleteStatus, {}); }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  const dir = mkdtempSync(join(tmpdir(), "agent-lifecycle-")), cfg = join(dir, "c.json");
  writeFileSync(cfg, JSON.stringify(settings));
  s.logs = [];
  s.run = (...args) => run([...args, "--config", cfg, "--out", dir], { fetch: s.fetch, now: s.now, log: (m) => s.logs.push(m), token: async (r) => `t:${r}` });
  s.ledger = () => JSON.parse(readFileSync(join(dir, "ledger.json"), "utf8"));
  s.report = () => Object.fromEntries(JSON.parse(readFileSync(join(dir, "report.json"), "utf8")).agents.map((a) => [a.name, a]));
  s.has = (f) => existsSync(join(dir, f));
  s.statusOf = (n) => Object.values(s.ledger().notices).find((x) => x.agentId === guid(n)).status;
  s.writes = () => s.calls.filter((c) => c.startsWith("DELETE") || c.includes("sendMail"));
  return s;
}

test("audit and previews change nothing", async () => {
  const s = tenant();
  assert.equal(await s.run("audit"), 0);
  const r = s.report();
  assert.deepEqual([1, 2, 3, 4].map((n) => r[`Agent ${n}`].action), ["notify", "notify", "none", "none"]);
  assert.match(r["Agent 4"].evidenceNote, /not visible/);
  assert.equal(r["Agent 2"].contact, "governance@example.com");
  await s.run("notify");
  await s.run("cleanup");
  assert.deepEqual(s.writes(), []);
  assert.ok(s.has("preview-1.html"));
  assert.deepEqual(s.ledger().notices, {});
});

test("full cycle: notify, keep one, delete the other after 30 days", async () => {
  const s = tenant();
  await s.run("notify", "--send");
  assert.deepEqual(s.mails.map((m) => m.message.toRecipients[0].emailAddress.address).sort(), ["ana@example.com", "governance@example.com"]);
  await s.run("notify", "--send");
  assert.equal(s.mails.length, 2, "no repeat email while a notice is open");
  const ref = Object.values(s.ledger().notices).find((n) => n.agentId === guid(2)).ref;
  await s.run("respond", "--ref", ref, "--answer", "keep");
  s.now = later(29);
  await assert.rejects(s.run("cleanup", "--delete", "--expect", "1"), /0 agents are due/);
  s.now = later(30);
  await assert.rejects(s.run("cleanup", "--delete"), /not given/);
  assert.equal(s.deleted.size, 0);
  assert.equal(await s.run("cleanup", "--delete", "--expect", "1"), 0);
  assert.deepEqual([...s.deleted], [guid(1)]);
  assert.equal(s.statusOf(1), "deleted");
  assert.ok(s.calls.includes(`DELETE contoso.crm.dynamics.com/api/data/v9.2/bots(${guid(1)})`));
  assert.ok(!s.calls.some((c) => c.startsWith("DELETE api.powerplatform.com")));
});

test("an Agent Builder agent is deleted through the Power Platform API", async () => {
  const s = tenant();
  s.createdIn = "Microsoft Copilot Agent Builder";
  await s.run("notify", "--send");
  const { ref } = Object.values(s.ledger().notices).find((n) => n.agentId === guid(2));
  await s.run("respond", "--ref", ref, "--answer", "delete");
  s.now = later(31);
  assert.equal(await s.run("cleanup", "--delete", "--expect", "1"), 0);
  assert.deepEqual(s.calls.filter((c) => c.startsWith("DELETE")), [`DELETE api.powerplatform.com/copilotstudio/environments/env-1/bots/${guid(2)}/api/botAdminOperations`]);
});

test("a conversation during the notice period cancels it", async () => {
  const s = tenant();
  await s.run("notify", "--send");
  s.now = later(31);
  s.talk[1] = 2;
  await s.run("cleanup");
  assert.equal(s.statusOf(1), "void");
  assert.ok(!s.logs.some((l) => l.startsWith("Due: Agent 1 ")));
});

test("a success code without a real deletion is not reported as deleted", async () => {
  const s = tenant();
  await s.run("notify", "--send");
  s.now = later(31);
  s.reallyDelete = false;
  await s.run("cleanup", "--delete", "--expect", "2");
  assert.equal(s.statusOf(1), "delete-requested");
  s.now = later(33);
  s.deleteStatus = 403;
  assert.equal(await s.run("cleanup", "--delete", "--expect", "2"), 1);
  assert.equal(s.statusOf(1), "delete-failed");
  assert.ok(s.logs.some((l) => /^Not deleted: Agent 1: .*Delete it by hand in Copilot Studio/.test(l)));
});

test("unsent mail starts no countdown, and a partial inventory stops the run", async () => {
  const s = tenant();
  s.mailStatus = 403;
  assert.equal(await s.run("notify", "--send"), 1);
  assert.deepEqual(s.ledger().notices, {});
  s.total = 9;
  await assert.rejects(s.run("audit"), /incomplete/);
});

test("sign-in runs once and reuses the refresh token across services", async () => {
  const seen = [], json = (b) => new Response(JSON.stringify(b));
  const fetch = async (url, init) => {
    const f = Object.fromEntries(new URLSearchParams(init.body));
    seen.push(f.grant_type || "devicecode");
    if (url.endsWith("devicecode")) return json({ device_code: "d", message: "Go to the page", interval: 0.01, expires_in: 60 });
    return json({ access_token: f.scope || "first", refresh_token: "r", expires_in: 3600 });
  };
  const token = deviceAuth(settings, { fetch, log() {} });
  const got = await Promise.all([token("https://a"), token("https://b"), token("https://a")]);
  assert.deepEqual(got, ["first", "https://b/.default offline_access", "first"]);
  assert.deepEqual(seen, ["devicecode", "urn:ietf:params:oauth:grant-type:device_code", "refresh_token"]);
});
