// Autonomous Multi-Agent Utility System for Unified Knowledge: design engine.
// Pure functions shared by the page and the tests. No network calls.

export const AUTONOMY = [
  { id: "assist", label: "Answers only", detail: "Agents read and answer. People take every action." },
  { id: "propose", label: "Proposes actions", detail: "Agents draft changes; a person approves each one." },
  { id: "act", label: "Acts within limits", detail: "Agents take pre-approved actions on their own, with limits and rollback." }
];
const AUTONOMY_RANK = { assist: 0, propose: 1, act: 2 };

export function defaultInput() {
  return {
    name: "", goal: "answer", users: "internal",
    sources: ["documents", "wiki", "tickets"],
    sensitivity: "internal", freshness: "daily", autonomy: "assist",
    platform: "azure", requestsPerDay: 500, patternOverride: null,
    rates: { largeIn: null, largeOut: null, smallIn: null, smallOut: null }
  };
}

function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
function merge(a, b) { const o = { ...a }; if (!isObj(b)) return o; for (const [k, v] of Object.entries(b)) o[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v; return o; }
export function normalize(i) {
  const n = merge(defaultInput(), i || {});
  if (!Array.isArray(n.sources)) n.sources = [];
  return n;
}

function specialistIds(kb, sources) {
  const ids = [];
  for (const s of kb.sources) if (sources.includes(s.id) && !ids.includes(s.agent)) ids.push(s.agent);
  return ids;
}

export function recommendPattern(input, kb) {
  const i = normalize(input);
  const n = specialistIds(kb, i.sources).length;
  const sc = Object.fromEntries(kb.patterns.map((p) => [p.id, { id: p.id, score: 0, reasons: [] }]));
  const add = (id, pts, why) => { sc[id].score += pts; sc[id].reasons.push(why); };
  if (n <= 1) add("single", 3, "One family of sources fits a single agent with tools");
  else if (n <= 3) { add("supervisor", 2, `${n} families of sources benefit from one specialist each`); add("single", 1, "Few enough sources that one agent remains a fair baseline"); }
  else add("supervisor", 3, `${n} families of sources are too many tools and permissions for one agent`);
  if (i.goal === "research") { add("planner", 4, "Research questions need decomposition and a critic that checks every claim"); if (n >= 2) add("supervisor", 1, "Several sources to compare"); }
  if (i.goal === "answer" && n >= 2) add("supervisor", 2, "Answers must combine several sources with citations");
  if (i.goal === "maintain") add("curator", 5, "Keeping knowledge current is event-driven work for curator agents");
  if (i.goal === "operate") add("supervisor", 2, "Answering and acting are separate jobs for separate agents");
  if (i.freshness === "realtime" && i.goal === "maintain") add("curator", 1, "Real-time content changes need continuous curation");
  const cx = Object.fromEntries(kb.patterns.map((p) => [p.id, p.complexity]));
  return Object.values(sc).sort((a, b) => b.score - a.score || cx[a.id] - cx[b.id]);
}

function agent(kb, id, extra = {}) {
  const a = kb.agents[id];
  return { id, name: a.name, role: a.role, tier: a.tier, access: a.access, tools: [], ...extra };
}

export function roster(input, kb, patternId) {
  const i = normalize(input);
  const spec = specialistIds(kb, i.sources);
  const toolsFor = (agentId) => kb.sources.filter((s) => s.agent === agentId && i.sources.includes(s.id)).map((s) => s.label);
  const specialists = spec.map((id) => agent(kb, id, { tools: toolsFor(id), kind: "specialist" }));
  const strict = i.sensitivity === "confidential" || i.sensitivity === "regulated";
  const acting = i.autonomy !== "assist";
  const list = [];
  if (patternId === "single") {
    list.push({ id: "knowledge", name: "Knowledge agent", role: "Answers requests by calling a retrieval tool for each source and citing every passage.", tier: "large", access: "Read only, permission-trimmed, all selected sources", tools: kb.sources.filter((s) => i.sources.includes(s.id)).map((s) => s.label), kind: "coordinator" });
    if (strict) list.push(agent(kb, "critic", { kind: "quality" }));
  } else if (patternId === "planner") {
    list.push(agent(kb, "planner", { kind: "coordinator" }), ...specialists.map((s) => ({ ...s, name: s.name.replace("specialist", "researcher") })), agent(kb, "synthesizer", { kind: "quality" }), agent(kb, "critic", { kind: "quality" }));
  } else if (patternId === "curator") {
    list.push(agent(kb, "curator", { kind: "coordinator", tools: kb.sources.filter((s) => i.sources.includes(s.id)).map((s) => s.label) }), ...specialists, agent(kb, "critic", { kind: "quality" }));
  } else {
    list.push(agent(kb, "orchestrator", { kind: "coordinator" }), ...specialists, agent(kb, "synthesizer", { kind: "quality" }));
    if (strict || i.goal === "research") list.push(agent(kb, "critic", { kind: "quality" }));
  }
  if (acting || i.goal === "operate" || (patternId === "curator" && i.autonomy !== "assist")) {
    if (acting) list.push(agent(kb, "action", { kind: "action", approval: i.autonomy === "propose" ? "Every action needs human approval" : "Pre-approved actions only, within rate and cost limits" }));
  }
  return list;
}

export function limits(patternId, i) {
  const base = { single: [6, 30], supervisor: [10, 60], planner: [20, 120], curator: [15, 120] }[patternId] || [10, 60];
  return { maxSteps: base[0], maxSeconds: base[1], maxAgentHops: patternId === "single" ? 1 : patternId === "planner" ? 8 : 4, actionsPerHour: i.autonomy === "act" ? 20 : 0 };
}

function num(v, d) { const n = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(n) ? d : n; }
export function money(n) { const v = Number(n) || 0; return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v < 10 ? 2 : 0, maximumFractionDigits: v < 10 ? 4 : 0 }); }

export function estimateCost(input, kb, patternId, agents) {
  const i = normalize(input);
  const d = kb.costDefaults;
  const r = { large: { in: num(i.rates.largeIn, d.large.inputPer1M), out: num(i.rates.largeOut, d.large.outputPer1M) }, small: { in: num(i.rates.smallIn, d.small.inputPer1M), out: num(i.rates.smallOut, d.small.outputPer1M) } };
  const specialists = agents.filter((a) => a.kind === "specialist").length;
  const routed = patternId === "planner" ? specialists : Math.min(2, specialists);
  const callsFor = (a) => {
    if (a.kind === "coordinator") return patternId === "single" ? 3 : 2;
    if (a.kind === "specialist") return specialists ? routed / specialists : 0; // average share of requests that reach this specialist
    if (a.kind === "action") return 0.3;
    return 1;
  };
  const per = agents.map((a) => {
    const calls = callsFor(a);
    const rate = r[a.tier] || r.large;
    const cost = calls * (d.inputTokens * rate.in + d.outputTokens * rate.out) / 1e6;
    return { agent: a.name, tier: a.tier, calls, costPerRequest: cost };
  });
  const perRequest = per.reduce((t, x) => t + x.costPerRequest, 0);
  const requests = num(i.requestsPerDay, 0) * 30;
  const monthly = perRequest * requests;
  const usesDefaults = Object.values(i.rates).some((v) => v === null || v === undefined || v === "");
  return { per, perRequest, monthly, requestsPerMonth: requests, callsPerRequest: per.reduce((t, x) => t + x.calls, 0), maxPerRequest: Math.max(0.01, Math.ceil(perRequest * 3 * 100) / 100), monthlyCap: Math.ceil((monthly * 1.3) / 50) * 50, usesDefaults, note: d.note, rates: r };
}

export function controls(input, kb) {
  const i = normalize(input);
  return kb.controls.filter((c) => {
    if (c.minAutonomy && AUTONOMY_RANK[i.autonomy] < AUTONOMY_RANK[c.minAutonomy]) return false;
    if (c.sensitivity && !c.sensitivity.includes(i.sensitivity)) return false;
    return true;
  });
}

export function platformMap(input, kb, serviceMap) {
  const i = normalize(input);
  const rows = Object.entries(kb.platformRows).map(([key, rowId]) => {
    const label = { runtime: "Agent runtime", framework: "Agent framework", tools: "Tool connectivity (MCP)", identity: "Agent identity", retrieval: "Search and retrieval", vectors: "Vector storage", models: "Models", routing: "Model routing", guardrails: "Guardrails", evaluation: "Evaluation", observability: "Tracing and monitoring" }[key];
    if (i.platform === "portable") return { key, label, service: kb.portable[key], verify: false };
    const row = serviceMap.services.find((s) => s.id === rowId);
    const c = row && row[i.platform];
    return { key, label, service: c ? c.name : "No direct equivalent; use a portable option", verify: c ? !!c.verify : false };
  });
  const names = { azure: "Microsoft Azure", aws: "AWS", gcp: "Google Cloud", portable: "Portable / multi-cloud" };
  return { platform: i.platform, platformName: names[i.platform], rows };
}

export function design(input, kb, serviceMap) {
  const i = normalize(input);
  const ranked = recommendPattern(i, kb);
  const patternId = i.patternOverride || ranked[0].id;
  const pattern = kb.patterns.find((p) => p.id === patternId);
  const agents = roster(i, kb, patternId);
  const lim = limits(patternId, i);
  const cost = estimateCost(i, kb, patternId, agents);
  const ctl = controls(i, kb);
  const platform = platformMap(i, kb, serviceMap);
  const spec = agents.filter((a) => a.kind === "specialist").length;
  const decisions = [];
  if (!i.sources.length) decisions.push("Choose at least one knowledge source.");
  if (i.patternOverride && i.patternOverride !== ranked[0].id) decisions.push(`You chose ${pattern.name} over the recommended ${kb.patterns.find((p) => p.id === ranked[0].id).name}. Record why.`);
  if (patternId !== "single") decisions.push("Build the single-agent baseline first and keep the multi-agent design only if it beats the baseline on your golden questions.");
  if (spec >= 5) decisions.push("Five or more specialists is a lot to launch. Start with the two or three sources that answer most questions.");
  if (i.autonomy === "act") decisions.push("Launch in propose mode and move to autonomous actions only when approval rates and error rates support it.");
  if (i.goal === "operate" && i.autonomy === "assist") decisions.push("The goal includes taking action, but autonomy is answers only. Agents will draft actions for people to carry out.");
  if (i.sources.includes("chat")) decisions.push("Chat and email hold personal and sensitive content. Confirm the legal basis and retention before indexing them.");
  if (i.sources.includes("web")) decisions.push("Allow-list the public domains the web specialist may read; never let it browse freely.");
  if (i.sources.includes("data")) decisions.push("Give the data specialist read-only views with row-level security, not raw database access.");
  if (cost.usesDefaults) decisions.push("Cost uses example placeholder rates. Enter your contracted prices before sharing the number.");
  return { input: i, kbVersion: kb.dataVersion, reviewed: kb.lastReviewed, ranked, pattern, patternReasons: (ranked.find((r) => r.id === patternId) || { reasons: [] }).reasons, agents, limits: lim, cost, controls: ctl, platform, protocols: kb.protocols, metrics: kb.metrics, decisions, references: kb.references, goal: kb.goals.find((g) => g.id === i.goal) };
}

const TITLE = "Autonomous Multi-Agent Utility System for Unified Knowledge";

export function toManifest(d) {
  return {
    schema: "azcloudops.multi-agent/v1",
    generatedBy: `${TITLE} (data ${d.kbVersion})`,
    system: { name: d.input.name || "Unified knowledge system", goal: d.goal.label, pattern: d.pattern.name, platform: d.platform.platformName, autonomy: d.input.autonomy, sensitivity: d.input.sensitivity },
    limits: { ...d.limits, maxCostPerRequestUSD: d.cost.maxPerRequest, monthlyBudgetUSD: d.cost.monthlyCap },
    agents: d.agents.map((a) => ({ id: a.id, name: a.name, role: a.role, modelTier: a.tier, access: a.access, tools: a.tools, ...(a.approval ? { approval: a.approval } : {}), identity: `one dedicated identity for ${a.id}` })),
    protocols: d.protocols.map((p) => p.name),
    platform: Object.fromEntries(d.platform.rows.map((r) => [r.key, r.service])),
    controls: d.controls.map((c) => c.title)
  };
}

export function toMarkdown(d) {
  const L = [`# ${d.input.name || "Unified knowledge system"}: multi-agent design`, "", `Generated by the azCloudOps ${TITLE} (data ${d.kbVersion}, reviewed ${d.reviewed}).`, ""];
  L.push("## Summary", "", "| Item | Value |", "|---|---|",
    `| Goal | ${d.goal.label} |`, `| Pattern | ${d.pattern.name} |`, `| Agents | ${d.agents.length} |`, `| Platform | ${d.platform.platformName} |`,
    `| Autonomy | ${AUTONOMY.find((a) => a.id === d.input.autonomy).label} |`, `| Model calls per request | about ${d.cost.callsPerRequest.toFixed(1)} |`,
    `| Monthly model cost | ${money(d.cost.monthly)} (${money(d.cost.perRequest)} per request) |`, "");
  L.push("## Pattern", "", `${d.pattern.name}. ${d.pattern.summary}`, "", `Watch out: ${d.pattern.watchOut}`, "");
  d.patternReasons.forEach((r) => L.push(`- ${r}`)); L.push("");
  L.push("## Agents", "", "| Agent | Role | Model tier | Access | Tools |", "|---|---|---|---|---|");
  d.agents.forEach((a) => L.push(`| ${a.name} | ${a.role}${a.approval ? ` ${a.approval}.` : ""} | ${a.tier} | ${a.access} | ${a.tools.join(", ") || "None"} |`));
  L.push("", "## Limits", "", `- At most ${d.limits.maxSteps} steps, ${d.limits.maxAgentHops} agent hops and ${d.limits.maxSeconds} seconds per request`, `- At most ${money(d.cost.maxPerRequest)} of model spend per request; monthly budget ${money(d.cost.monthlyCap)}`);
  if (d.limits.actionsPerHour) L.push(`- At most ${d.limits.actionsPerHour} autonomous actions per hour`);
  L.push("", "## Platform", "", `Provider: ${d.platform.platformName}. Names marked verify change often.`, "", "| Component | Service | Verify |", "|---|---|---|");
  d.platform.rows.forEach((r) => L.push(`| ${r.label} | ${r.service} | ${r.verify ? "yes" : ""} |`));
  L.push("", "## Protocols", ""); d.protocols.forEach((p) => L.push(`- ${p.name}: ${p.use}`));
  L.push("", "## Governance controls", "", "| Control | References |", "|---|---|"); d.controls.forEach((c) => L.push(`| ${c.title} | ${c.refs.join("; ")} |`));
  L.push("", "## Evaluation", "", "| Metric | Target |", "|---|---|"); d.metrics.forEach((m) => L.push(`| ${m.name} | ${m.target} |`));
  L.push("", "## Cost per request (USD)", "", "| Agent | Tier | Calls | Cost |", "|---|---|---|---|");
  d.cost.per.forEach((p) => L.push(`| ${p.agent} | ${p.tier} | ${p.calls.toFixed(2)} | ${money(p.costPerRequest)} |`));
  L.push(`| Total |  | ${d.cost.callsPerRequest.toFixed(2)} | ${money(d.cost.perRequest)} |`, "", d.cost.usesDefaults ? d.cost.note : "", "");
  if (d.decisions.length) { L.push("## Open decisions", ""); d.decisions.forEach((x) => L.push(`- ${x}`)); L.push(""); }
  L.push("## References", ""); d.references.forEach((r) => L.push(`- [${r.title}](${r.url})`));
  L.push("", "This is a design aid. Validate it against a single-agent baseline and your own security review before building.", "");
  return L.join("\n");
}

export function toMermaid(d) {
  const id = (s) => s.replace(/[^a-z0-9]/gi, "_");
  const L = ["flowchart TB", '  user(["People"])'];
  const coord = d.agents.find((a) => a.kind === "coordinator");
  d.agents.forEach((a) => L.push(`  ${id(a.id)}["${a.name}"]`));
  L.push(`  user --> ${id(coord.id)}`);
  d.agents.filter((a) => a.kind === "specialist").forEach((a) => { L.push(`  ${id(coord.id)} --> ${id(a.id)}`); a.tools.forEach((t, k) => { L.push(`  src_${id(a.id)}_${k}[("${t}")]`, `  ${id(a.id)} --> src_${id(a.id)}_${k}`); }); });
  d.agents.filter((a) => a.kind === "quality" || a.kind === "action").forEach((a) => L.push(`  ${id(coord.id)} -.-> ${id(a.id)}`));
  if (d.pattern.id === "single") d.agents[0].tools.forEach((t, k) => L.push(`  s${k}[("${t}")]`, `  ${id(coord.id)} --> s${k}`));
  return L.join("\n");
}

function x(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function wrap(t, max) { const w = String(t).split(/\s+/); const out = []; let c = ""; for (const s of w) { if ((c + " " + s).trim().length > max) { if (c) out.push(c); c = s; } else c = (c + " " + s).trim(); } if (c) out.push(c); return out; }

export function toSVG(d) {
  const W = 1200;
  const P = { blue: "#4A86E8", deep: "#2F6FD6", ink: "#1B2A41", muted: "#4A5B75", tint: "#EEF4FD", mist: "#F7F9FC", border: "#E1E8F3", yellow: "#F4B63F", green: "#4CA45A", red: "#DB4A3B" };
  const coord = d.agents.find((a) => a.kind === "coordinator");
  const spec = d.agents.filter((a) => a.kind === "specialist");
  const side = d.agents.filter((a) => a.kind === "quality" || a.kind === "action");
  const sources = d.pattern.id === "single" ? coord.tools.map((t) => ({ t, from: coord })) : spec.flatMap((a) => a.tools.map((t) => ({ t, from: a })));
  const mainW = 860, sideX = 920, sideW = 256;
  const H = Math.max(640, 140 + Math.max(0, side.length) * 96 + 160);
  const s = [];
  s.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="'IBM Plex Sans','Segoe UI',Arial,sans-serif" role="img" aria-label="Agent architecture for ${x(d.input.name || "the unified knowledge system")}">`);
  s.push(`<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${P.blue}"/></marker></defs>`);
  s.push(`<rect width="${W}" height="${H}" fill="#fff"/>`);
  [P.blue, P.red, P.yellow, P.green].forEach((c, i) => s.push(`<rect x="${(W / 4) * i}" width="${W / 4}" height="4" fill="${c}"/>`));
  s.push(`<text x="24" y="40" font-size="20" font-weight="700" fill="${P.ink}">${x(d.input.name || "Unified knowledge system")}: ${x(d.pattern.name)}</text>`);
  s.push(`<text x="24" y="64" font-size="13" fill="${P.muted}">${x(d.platform.platformName)} · ${d.agents.length} agents · ${x(AUTONOMY.find((a) => a.id === d.input.autonomy).label)} · azCloudOps ${x(TITLE)}</text>`);
  const box = (bx, by, bw, bh, title, sub, color, fill = "#fff") => {
    s.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10" fill="${fill}" stroke="${P.border}"/><rect x="${bx}" y="${by}" width="${bw}" height="4" rx="2" fill="${color}"/>`);
    s.push(`<text x="${bx + 12}" y="${by + 24}" font-size="13" font-weight="700" fill="${P.ink}">${x(title)}</text>`);
    wrap(sub, Math.floor(bw / 6.4)).slice(0, 2).forEach((ln, k) => s.push(`<text x="${bx + 12}" y="${by + 42 + k * 14}" font-size="11" fill="${P.muted}">${x(ln)}</text>`));
  };
  // People
  s.push(`<rect x="${mainW / 2 - 50 + 24}" y="86" width="100" height="28" rx="14" fill="${P.deep}"/><text x="${mainW / 2 + 24}" y="105" text-anchor="middle" font-size="13" font-weight="600" fill="#fff">People</text>`);
  // Coordinator
  const cw = 300, cx0 = 24 + mainW / 2 - cw / 2, cy = 140;
  s.push(`<line x1="${mainW / 2 + 24}" y1="114" x2="${mainW / 2 + 24}" y2="${cy}" stroke="${P.blue}" stroke-width="2" marker-end="url(#ar)"/>`);
  box(cx0, cy, cw, 70, coord.name, `${coord.tier} model · ${coord.access}`, P.deep, P.tint);
  // Specialists
  const sy = 270;
  const n = Math.max(spec.length, 1);
  const gap = 14, sw = Math.min(260, (mainW - gap * (n - 1)) / n);
  const total = sw * spec.length + gap * Math.max(0, spec.length - 1);
  const sx0 = 24 + (mainW - total) / 2;
  spec.forEach((a, k) => {
    const bx = sx0 + k * (sw + gap);
    s.push(`<line x1="${cx0 + cw / 2}" y1="${cy + 70}" x2="${bx + sw / 2}" y2="${sy}" stroke="${P.blue}" stroke-width="1.6" marker-end="url(#ar)"/>`);
    box(bx, sy, sw, 70, a.name, `${a.tier} model · read only`, P.blue);
    a._x = bx + sw / 2;
  });
  // Sources
  const ry = spec.length ? 400 : 270;
  const m = Math.max(sources.length, 1);
  const rw = Math.min(200, (mainW - 10 * (m - 1)) / m);
  const rtotal = rw * sources.length + 10 * Math.max(0, sources.length - 1);
  const rx0 = 24 + (mainW - rtotal) / 2;
  sources.forEach((src, k) => {
    const bx = rx0 + k * (rw + 10);
    const fromX = src.from._x || cx0 + cw / 2, fromY = src.from._x ? sy + 70 : cy + 70;
    s.push(`<line x1="${fromX}" y1="${fromY}" x2="${bx + rw / 2}" y2="${ry}" stroke="${P.border}" stroke-width="1.6"/>`);
    s.push(`<rect x="${bx}" y="${ry}" width="${rw}" height="54" rx="8" fill="${P.mist}" stroke="${P.border}"/>`);
    wrap(src.t, Math.floor(rw / 6.6)).slice(0, 2).forEach((ln, j) => s.push(`<text x="${bx + rw / 2}" y="${ry + 24 + j * 14}" text-anchor="middle" font-size="11" fill="${P.ink}">${x(ln)}</text>`));
  });
  // Side agents
  s.push(`<rect x="${sideX}" y="86" width="${sideW}" height="${H - 190}" rx="12" fill="${P.mist}" stroke="${P.border}"/>`);
  s.push(`<text x="${sideX + 14}" y="108" font-size="11" font-weight="700" letter-spacing="1" fill="#2563C9">QUALITY AND ACTION</text>`);
  side.forEach((a, k) => box(sideX + 12, 120 + k * 92, sideW - 24, 78, a.name, a.kind === "action" ? (a.approval || a.access) : a.access, a.kind === "action" ? P.red : P.yellow));
  if (!side.length) s.push(`<text x="${sideX + 14}" y="136" font-size="12" fill="${P.muted}">None for this design</text>`);
  // Cross-cutting band
  const by = H - 92;
  s.push(`<rect x="24" y="${by}" width="${W - 48}" height="68" rx="12" fill="${P.tint}" stroke="${P.border}"/>`);
  s.push(`<text x="40" y="${by + 22}" font-size="11" font-weight="700" letter-spacing="1" fill="#2563C9">ACROSS EVERY AGENT</text>`);
  s.push(`<text x="40" y="${by + 46}" font-size="12" fill="${P.ink}">One identity per agent · MCP tools behind an allow list · guardrails on input and retrieved content · max ${d.limits.maxSteps} steps and ${x(money(d.cost.maxPerRequest))} per request · OpenTelemetry tracing · kill switch</text>`);
  s.push("</svg>");
  return s.join("\n");
}
