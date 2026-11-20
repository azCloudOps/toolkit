import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as S from "../src/service-map.js";

const data = JSON.parse(readFileSync(new URL("../data/service-map.json", import.meta.url), "utf8"));

test("data passes validation", () => assert.deepEqual(S.validateData(data), []));

test("search finds services by current and former names", () => {
  assert.ok(S.filterServices(data, { query: "vertex ai" }).some((r) => r.id === "ai-platform"));
  assert.ok(S.filterServices(data, { query: "agentspace" }).some((r) => r.id === "workforce-assistant"));
  assert.ok(S.filterServices(data, { query: "cognitive search" }).some((r) => r.id === "enterprise-search"));
  const hits = S.formerMatches(data.services.find((r) => r.id === "ai-platform"), "vertex");
  assert.equal(hits[0].now, "Gemini Enterprise Agent Platform");
});

test("all words must match and category filters apply", () => {
  assert.equal(S.filterServices(data, { query: "bedrock guardrails" }).length, 1);
  const agents = S.filterServices(data, { category: "agents" });
  assert.ok(agents.length >= 4 && agents.every((r) => r.category === "agents"));
  assert.equal(S.filterServices(data, { query: "zzzz-no-such-service" }).length, 0);
});

test("CSV export has a header and one line per row", () => {
  const csv = S.toCSV(data).trim().split("\n");
  assert.equal(csv.length, data.services.length + 1);
  assert.match(csv[0], /^Category,Capability,Microsoft Azure/);
  assert.ok(csv.some((l) => l.includes("No direct equivalent")));
});

test("validation catches bad rows", () => {
  const bad = structuredClone(data);
  bad.services.push({ id: "ai-platform", category: "nope", capability: "x", azure: { name: "y", status: "beta", verify: "yes" }, aws: null });
  const errs = S.validateData(bad).join(" | ");
  for (const m of ["duplicate id", "unknown category", "unknown status", "verify must be", "gcp missing"]) assert.ok(errs.includes(m), m);
});
