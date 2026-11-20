import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as F from "../src/federation.js";

const meta = JSON.parse(readFileSync(new URL("../data/federation.json", import.meta.url), "utf8"));
const base = { owner: "azCloudOps", repo: "toolkit", subjectFormat: "immutable", ownerId: "123456", repoId: "987654321", scope: "environment", scopeValue: "production",
  azure: { subscriptionId: "00000000-0000-0000-0000-000000000000" }, aws: { accountId: "111122223333" }, gcp: { projectId: "my-proj", projectNumber: "1234567890" } };

test("immutable subject matches GitHub's documented syntax", () => {
  assert.equal(F.buildSubject(F.normalize(base)), "repo:azCloudOps@123456/toolkit@987654321:environment:production");
  assert.equal(F.buildSubject(F.normalize({ ...base, scope: "branch", scopeValue: "main" })), "repo:azCloudOps@123456/toolkit@987654321:ref:refs/heads/main");
});

test("name-based subject and other scopes", () => {
  const n = { ...base, subjectFormat: "name" };
  assert.equal(F.buildSubject(F.normalize({ ...n, scope: "tag", scopeValue: "v1.0.0" })), "repo:azCloudOps/toolkit:ref:refs/tags/v1.0.0");
  assert.equal(F.buildSubject(F.normalize({ ...n, scope: "pull_request" })), "repo:azCloudOps/toolkit:pull_request");
});

test("a complete input has no errors", () => {
  const g = F.generate(base, meta);
  assert.equal(g.ok, true, JSON.stringify(g.findings));
});

test("checks catch missing IDs, wildcards and long subjects", () => {
  const e = (inp) => F.check(inp, meta).filter((f) => f.level === "error").map((f) => f.text).join(" | ");
  assert.match(e({ ...base, repoId: "" }), /numeric owner ID/);
  assert.match(e({ ...base, scope: "branch", scopeValue: "release/*" }), /Wildcards/);
  assert.match(e({ ...base, scopeValue: "x".repeat(120) }), /127 bytes/);
  assert.match(e({ ...base, owner: "bad owner" }), /owner name/);
});

test("AWS trust policy is exact StringEquals on aud and sub", () => {
  const g = F.generate(base, meta);
  const t = JSON.parse(g.aws.trustPolicy);
  const c = t.Statement[0].Condition;
  assert.deepEqual(Object.keys(c), ["StringEquals"]);
  assert.equal(c.StringEquals["token.actions.githubusercontent.com:aud"], "sts.amazonaws.com");
  assert.equal(c.StringEquals["token.actions.githubusercontent.com:sub"], g.subject);
  assert.equal(t.Statement[0].Principal.Federated, "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com");
});

test("Azure uses the documented issuer, audience and exact subject", () => {
  const g = F.generate(base, meta);
  assert.match(g.azure.commands, /--issuer 'https:\/\/token\.actions\.githubusercontent\.com'/);
  assert.match(g.azure.commands, /--audiences 'api:\/\/AzureADTokenExchange'/);
  assert.ok(g.azure.commands.includes(`--subject '${g.subject}'`));
  const app = F.generate({ ...base, azure: { ...base.azure, mode: "app" } }, meta);
  assert.equal(JSON.parse(app.azure.credentialJson).subject, g.subject);
});

test("Google Cloud restricts by owner ID and grants one exact subject", () => {
  const g = F.generate(base, meta);
  assert.match(g.gcp.commands, /--attribute-condition='assertion\.repository_owner_id == '\\''123456'\\'''/);
  assert.equal(g.gcp.member, `principal://iam.googleapis.com/projects/1234567890/locations/global/workloadIdentityPools/github/subject/${g.subject}`);
  assert.equal(g.gcp.providerName, "projects/1234567890/locations/global/workloadIdentityPools/github/providers/github-actions");
});

test("workflow requests id-token, uses the environment and current action versions", () => {
  const g = F.generate(base, meta);
  assert.match(g.workflow, /id-token: write/);
  assert.match(g.workflow, /environment: production/);
  for (const a of Object.values(meta.actions)) assert.ok(g.workflow.includes(`uses: ${a}`), a);
  assert.ok(!/undefined|null/.test(g.workflow));
});

test("shell quoting neutralises injected input", () => {
  assert.equal(F.sh("a'b; rm -rf /"), `'a'\\''b; rm -rf /'`);
  const g = F.generate({ ...base, azure: { ...base.azure, resourceGroup: "rg$(whoami)" } }, meta);
  assert.ok(g.azure.commands.includes("'rg$(whoami)'"));
});

test("only selected clouds are generated", () => {
  const g = F.generate({ ...base, clouds: { azure: false, aws: true, gcp: false } }, meta);
  assert.ok(g.aws && !g.azure && !g.gcp);
  assert.ok(!g.workflow.includes("azure/login"));
});

test("markdown bundle contains every section", () => {
  const md = F.toMarkdown(base, meta);
  for (const h of ["## Subject", "## Azure", "## AWS", "## Google Cloud", "## Workflow", "## Sources"]) assert.ok(md.includes(h), h);
});
