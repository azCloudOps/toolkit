import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as M from "../src/multi-agent.js";

const kb = JSON.parse(readFileSync(new URL("../data/multi-agent.json", import.meta.url), "utf8"));
const sm = JSON.parse(readFileSync(new URL("../data/service-map.json", import.meta.url), "utf8"));

test("knowledge base references are consistent", () => {
  for (const s of kb.sources) assert.ok(kb.agents[s.agent], `agent ${s.agent} for source ${s.id}`);
  for (const rowId of Object.values(kb.platformRows)) assert.ok(sm.services.some((r) => r.id === rowId), `service map row ${rowId}`);
  for (const k of Object.keys(kb.platformRows)) assert.ok(kb.portable[k], `portable ${k}`);
  assert.equal(new Set(kb.controls.map((c) => c.id)).size, kb.controls.length);
});

test("one source family recommends a single agent", () => {
  const d = M.design({ sources: ["documents", "wiki"] }, kb, sm);
  assert.equal(d.pattern.id, "single");
  assert.equal(d.agents[0].id, "knowledge");
});

test("several sources recommend a supervisor with one specialist per family", () => {
  const d = M.design({ sources: ["documents", "tickets", "code", "data"] }, kb, sm);
  assert.equal(d.pattern.id, "supervisor");
  const ids = d.agents.map((a) => a.id);
  for (const id of ["orchestrator", "documents", "tickets", "code", "data", "synthesizer"]) assert.ok(ids.includes(id), id);
  assert.ok(d.decisions.some((x) => x.includes("single-agent baseline")));
});

test("research goal recommends planner with a critic", () => {
  const d = M.design({ goal: "research", sources: ["documents", "web"] }, kb, sm);
  assert.equal(d.pattern.id, "planner");
  assert.ok(d.agents.some((a) => a.id === "critic"));
  assert.ok(d.agents.some((a) => a.name === "Documents researcher"));
});

test("maintain goal recommends curators", () => {
  assert.equal(M.design({ goal: "maintain", sources: ["wiki"] }, kb, sm).pattern.id, "curator");
});

test("autonomy adds the action agent and the matching controls", () => {
  const assist = M.design({ sources: ["documents", "tickets"] }, kb, sm);
  assert.ok(!assist.agents.some((a) => a.id === "action"));
  assert.ok(!assist.controls.some((c) => c.id === "approval"));
  const act = M.design({ sources: ["documents", "tickets"], autonomy: "act" }, kb, sm);
  assert.ok(act.agents.some((a) => a.id === "action"));
  for (const id of ["approval", "rollback", "rate-actions"]) assert.ok(act.controls.some((c) => c.id === id), id);
  assert.equal(act.limits.actionsPerHour, 20);
});

test("regulated data adds privacy controls", () => {
  const d = M.design({ sensitivity: "regulated", sources: ["documents", "chat"] }, kb, sm);
  for (const id of ["pii", "memory-scope", "dpia"]) assert.ok(d.controls.some((c) => c.id === id), id);
  assert.ok(d.decisions.some((x) => x.includes("Chat and email")));
});

test("platform mapping reuses Service Map names", () => {
  const d = M.design({ platform: "gcp" }, kb, sm);
  const runtime = d.platform.rows.find((r) => r.key === "runtime");
  assert.equal(runtime.service, sm.services.find((r) => r.id === "agent-runtime").gcp.name);
  const p = M.design({ platform: "portable" }, kb, sm);
  assert.ok(p.platform.rows.every((r) => r.service && !r.verify));
});

test("cost arithmetic follows calls and tiers", () => {
  const d = M.design({ sources: ["documents"], requestsPerDay: 100, rates: { largeIn: 1, largeOut: 10, smallIn: 1, smallOut: 10 } }, kb, sm);
  // single agent: 3 calls x (3000 x $1 + 400 x $10) / 1e6 = $0.021 per request
  assert.equal(Number(d.cost.perRequest.toFixed(6)), 0.021);
  assert.equal(Number(d.cost.monthly.toFixed(2)), 63);
  assert.equal(d.cost.usesDefaults, false);
});

test("exports render without gaps", () => {
  const d = M.design({ name: "Help desk brain", sources: ["documents", "tickets", "code"], autonomy: "propose", platform: "aws" }, kb, sm);
  const md = M.toMarkdown(d);
  for (const h of ["## Agents", "## Limits", "## Platform", "## Governance controls", "## Cost per request"]) assert.ok(md.includes(h), h);
  const svg = M.toSVG(d);
  assert.ok(svg.startsWith("<svg") && svg.trim().endsWith("</svg>") && !svg.includes("undefined") && !svg.includes("NaN"));
  const man = M.toManifest(d);
  assert.equal(man.agents.length, d.agents.length);
  assert.ok(man.limits.maxCostPerRequestUSD > 0);
  assert.ok(M.toMermaid(d).startsWith("flowchart TB"));
});

test("OWASP references use the current 2026 numbering", () => {
  const refs = kb.controls.flatMap((c) => c.refs).filter((r) => r.startsWith("OWASP"));
  assert.ok(refs.length > 0);
  for (const r of refs) assert.match(r, /^OWASP LLM(0[1-9]|10):2026$/, r);
});
