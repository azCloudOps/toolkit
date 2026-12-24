// Agent Lifecycle Audit: decides which Copilot Studio agents are orphaned or
// unused, who to ask, and when one may be deleted. Pure functions, no network
// calls. When evidence is missing the answer is never "delete".
import { createHash } from "node:crypto";

const DAY = 86400000;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAIL_RE = /^[^\s@<>"',;?&]+@[^\s@<>"',;?&]+\.[^\s@<>"',;?&]+$/;
export const isGuid = (v) => GUID_RE.test(String(v ?? ""));
export const agentKey = (a) => `${a.environmentId}/${a.id}`.toLowerCase();

export function defaultConfig() {
  return {
    tenantId: "", clientId: "", organization: "", fallbackContact: "", replyTo: "",
    inactiveDays: 30, noticeDays: 30, keepDays: 180, maxDeletesPerRun: 25,
    deleteUnverifiedOnSilence: false, protectAgents: [], protectEnvironments: []
  };
}

export function checkConfig(input) {
  const c = { ...defaultConfig(), ...input };
  const errors = [];
  const unknown = Object.keys(input || {}).filter((k) => !(k in defaultConfig()));
  if (unknown.length) errors.push(`Unknown setting: ${unknown.join(", ")}`);
  for (const k of ["tenantId", "clientId"]) if (!isGuid(c[k])) errors.push(`${k} must be a GUID`);
  for (const k of ["fallbackContact", "replyTo"]) if (!MAIL_RE.test(c[k])) errors.push(`${k} must be an email address`);
  for (const [k, min] of [["inactiveDays", 14], ["noticeDays", 7], ["keepDays", 1], ["maxDeletesPerRun", 1]])
    if (!Number.isInteger(c[k]) || c[k] < min) errors.push(`${k} must be a whole number of at least ${min}`);
  if (typeof c.deleteUnverifiedOnSilence !== "boolean") errors.push("deleteUnverifiedOnSilence must be true or false");
  for (const k of ["protectAgents", "protectEnvironments"])
    if (!Array.isArray(c[k]) || c[k].some((v) => typeof v !== "string")) errors.push(`${k} must be a list of IDs`);
  if (errors.length) throw new Error(`Configuration problem:\n- ${errors.join("\n- ")}`);
  return c;
}

const time = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t; };
const iso = (t) => (t == null ? null : new Date(t).toISOString());

/** Channels are a preview field: a list, JSON text or one name. Null means not reported. */
const channelList = (v) => (typeof v !== "string" ? v ?? null : v.startsWith("[") ? JSON.parse(v) : [v]);

/** Read an inventory row. Properties can arrive nested, as JSON text or flattened as properties_x. */
export function normalizeAgent(row) {
  const props = typeof row.properties === "string" ? JSON.parse(row.properties) : row.properties || {};
  const p = (k) => props[k] ?? row[`properties_${k}`];
  const id = [row.name, p("name")].find(isGuid);
  const environmentId = p("environmentId") ?? row.environmentId;
  if (!id || !environmentId) return null;
  return {
    id, environmentId, name: String(p("displayName") || p("schemaName") || id),
    ownerId: p("ownerId") || null, createdIn: p("createdIn") || "",
    managed: [true, "true", 1].includes(p("isManaged")), channels: channelList(p("channels")),
    createdAt: iso(time(p("createdAt"))), publishedAt: iso(time(p("lastPublishedAt")))
  };
}

export const isAgentBuilder = (a) => /agent\s*builder/i.test(a.createdIn);

/**
 * Teams and Microsoft 365 Copilot are one channel, and Microsoft names it differently from page to page.
 * Copilot conversations may be missing from the transcript table, so silence there proves nothing.
 */
const onCopilotChannel = (a) => (a.channels || []).some((c) => /teams|copilot|microsoft 365/i.test(c));

/**
 * What the evidence says about use.
 *   active   conversation inside the window
 *   recent   created, edited or published inside the window
 *   unused   no conversation, and transcripts are proven to work there
 *   quiet    no conversation, but transcripts are not proven to work there or to cover its channels
 *   unknown  the evidence could not be read
 */
export function usageStatus(agent, now, inactiveDays) {
  const e = agent.evidence || {}, since = now - inactiveDays * DAY;
  if ((time(e.lastConversation) ?? -Infinity) >= since) return "active";
  if ((time(lastChange(agent)) ?? -Infinity) >= since) return "recent";
  if (e.dataverse !== "present" || !e.fullAccess || e.error) return "unknown";
  // Agent Builder conversations are not written to the transcript table.
  if (isAgentBuilder(agent)) return "unknown";
  const covered = !agent.publishedAt || (agent.channels && !onCopilotChannel(agent));
  return e.loggingProven && covered && /copilot\s*studio/i.test(agent.createdIn) ? "unused" : "quiet";
}

export function lastChange(agent) {
  const t = [agent.createdAt, agent.publishedAt, agent.evidence?.modifiedAt].map(time).filter((v) => v != null);
  return t.length ? iso(Math.max(...t)) : null;
}

/** An agent has one published version plus a draft. A notice covers only the version it named. */
export const versionOf = (a) => (a.publishedAt ? `published ${a.publishedAt}` : "draft, never published");

export function classify(agent, config, now) {
  const usage = usageStatus(agent, now, config.inactiveDays);
  const orphan = ["missing", "disabled", "none"].includes(agent.owner?.status);
  const reasons = [];
  if (orphan) reasons.push("orphan");
  if (usage === "unused" || usage === "quiet") reasons.push("unused");
  const has = (list, id) => list.some((v) => v.toLowerCase() === id.toLowerCase());
  let blocked = "";
  if (has(config.protectAgents, agent.id) || has(config.protectEnvironments, agent.environmentId)) blocked = "protected in configuration";
  else if (agent.managed) blocked = "part of a managed solution; remove it through the solution";
  else if (agent.evidence?.dataverse === "missing") blocked = "already deleted; inventory has not caught up";
  else if (!agent.owner || agent.owner.status === "unknown") blocked = "owner could not be checked";
  else if (agent.owner.status === "other") blocked = "owner is not a user account; review by hand";
  const inUse = usage === "active" || usage === "recent";
  return { usage, orphan, reasons, blocked, candidate: !blocked && !inUse && reasons.length > 0, version: versionOf(agent) };
}

export function contactFor(agent, config) {
  const o = agent.owner || {};
  if (o.status === "active" && MAIL_RE.test(o.mail || "")) return { email: o.mail, kind: "owner" };
  if (o.manager?.active && MAIL_RE.test(o.manager.mail || "")) return { email: o.manager.mail, kind: "manager" };
  return { email: config.fallbackContact, kind: "fallback" };
}

/** May this agent be deleted when nobody replies? */
const silenceDeletes = (agent, usage, config) => !onCopilotChannel(agent) && (usage === "unused" || config.deleteUnverifiedOnSilence);

const OPEN = ["open", "delete-requested", "delete-failed"];

/** The single place that decides what happens next to an agent. */
export function decide(agent, notice, config, now) {
  const c = classify(agent, config, now);
  const open = notice && OPEN.includes(notice.status);
  const r = (action, why) => ({ action, why, ...c });

  if (c.blocked) return r(open ? "hold" : c.reasons.length ? "review" : "none", c.blocked);
  if (notice?.answer === "keep" && now < time(notice.keepUntil)) return r("keep", `contact asked to keep it until ${notice.keepUntil.slice(0, 10)}`);
  if (!c.candidate) {
    if (open && c.usage === "unknown") return r("hold", "usage can no longer be checked");
    if (open) return r("void", c.usage === "active" ? "used since the notice" : c.usage === "recent" ? "changed since the notice" : "no longer orphaned or unused");
    if (c.orphan) return r("reassign", `orphaned but ${c.usage === "active" ? "in use" : "changed recently"}; assign a new owner`);
    return r("none", c.usage === "unknown" ? "usage could not be checked" : "in use or recently changed");
  }
  if (!open) return r("notify", c.reasons.join(" and "));
  if (notice.answer === "keep") return r("notify", "the earlier keep answer has expired");

  const contact = contactFor(agent, config);
  if (notice.version !== c.version || (time(lastChange(agent)) ?? 0) > time(notice.notifiedAt)) return r("notify", "version changed since the last notice");
  if (notice.recipient.toLowerCase() !== contact.email.toLowerCase()) return r("notify", "responsible contact changed since the last notice");
  if (!notice.reasons.some((x) => c.reasons.includes(x))) return r("notify", "reason changed since the last notice");

  if (now < time(notice.deleteAfter)) return r("wait", `notice period ends ${notice.deleteAfter.slice(0, 10)}`);
  if (notice.status === "delete-requested" && now - time(notice.deleteRequestedAt) < DAY) return r("wait", "deletion already requested; waiting for it to finish");
  if (notice.answer === "delete") return r("delete", "contact confirmed it is not used");
  if (notice.silenceDeletes && silenceDeletes(agent, c.usage, config)) return r("delete", "no reply within the notice period and no use found");
  return r("needs-answer", "use could not be ruled out, so an explicit reply is required");
}

export function newNotice(agent, decision, config, now) {
  const contact = contactFor(agent, config), at = iso(now);
  return {
    ref: createHash("sha256").update(`${agentKey(agent)}|${decision.version}|${at}`).digest("hex").slice(0, 10),
    agentId: agent.id, environmentId: agent.environmentId, environment: agent.environment || agent.environmentId, name: agent.name,
    version: decision.version, reasons: decision.reasons, usage: decision.usage, lastConversation: agent.evidence?.lastConversation || null,
    recipient: contact.email, contactKind: contact.kind,
    silenceDeletes: silenceDeletes(agent, decision.usage, config),
    notifiedAt: at, deleteAfter: iso(now + config.noticeDays * DAY), answer: null, status: "open"
  };
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One message per recipient. The wording matches exactly what decide() will do. */
export function buildEmail(recipient, notices, config) {
  const n = notices.length, date = notices[0].deleteAfter.slice(0, 10);
  const why = {
    owner: "You are recorded as the owner.",
    manager: "The recorded owner no longer has an active account, and you are recorded as their manager.",
    fallback: "No active owner or manager with a mailbox was found, so this came to the governance contact."
  };
  const link = (word, x) => `<a href="mailto:${esc(encodeURIComponent(config.replyTo).replace("%40", "@"))}?subject=${encodeURIComponent(`${word} ${x.ref}`)}">${word} ${x.ref}</a>`;
  const rows = notices.map((x) => {
    const usage = x.usage === "unused" ? `No conversations found in the last ${config.inactiveDays} days`
      : x.usage === "quiet" ? `No conversations found in the last ${config.inactiveDays} days, but the record may be incomplete` : "Usage could not be checked";
    const outcome = x.silenceDeletes ? `Deleted on or after ${date} unless you reply KEEP` : `Deleted on or after ${date} only if you reply DELETE`;
    return `<tr>${[esc(x.name), esc(x.environment), esc(x.version), `${x.reasons.includes("orphan") ? "No active owner. " : ""}${usage}. ${why[x.contactKind]}`, outcome, `${link("KEEP", x)}<br>${link("DELETE", x)}`]
      .map((v) => `<td style="border:1px solid #c8d0da;padding:8px;vertical-align:top">${v}</td>`).join("")}</tr>`;
  }).join("\n");
  const heads = ["Agent", "Environment", "Version", "Why you are receiving this", "What happens next", "Your answer"];
  const html = `<div style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#1b2a3d">
<p>Hello,</p>
<p>${esc(config.organization || "Your organization")} is reviewing Copilot Studio agents. Please confirm whether the version listed below is still used.</p>
<table style="border-collapse:collapse;font-size:13px"><tr>${heads.map((h) => `<th style="border:1px solid #c8d0da;padding:8px;text-align:left;background:#eef3f9">${h}</th>`).join("")}</tr>
${rows}</table>
<p>Choose an answer to open a reply that is ready to send. Please also check for uses that conversation history can miss, such as another agent calling this one, or a Microsoft 365 Copilot channel.</p>
<p>Deletion removes the whole agent, including its draft, and should be treated as permanent. Export its solution first if you may need it again. Publishing a new version or using the agent cancels this notice.</p>
<p>Questions: ${esc(config.replyTo)}</p>
</div>`;
  return {
    message: {
      subject: `Action needed by ${date}: confirm use of ${n} Copilot Studio agent${n === 1 ? "" : "s"}`,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: recipient } }],
      replyTo: [{ emailAddress: { address: config.replyTo } }]
    },
    saveToSentItems: true
  };
}

export function toCsv(rows) {
  const cols = ["action", "why", "name", "agentId", "environment", "environmentId", "version", "usage", "lastConversation", "lastChange", "ownerStatus", "ownerName", "ownerMail", "contact", "createdIn", "evidenceNote"];
  // A leading quote stops spreadsheets running agent names as formulas.
  const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
