// Network access for the Agent Lifecycle Audit: sign-in, Power Platform API,
// Dataverse and Microsoft Graph. No dependencies.
import { isAgentBuilder, isGuid, normalizeAgent } from "../../src/agent-lifecycle.js";

export const PP = "https://api.powerplatform.com";
const GRAPH = "https://graph.microsoft.com";
const API = "api-version=2024-10-01";
const SYSTEM_ADMIN_TEMPLATE = "627090ff-40a3-4053-8790-584edc5be201";
const DAY = 86400000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Device code sign-in. The admin APIs accept user tokens only. Tokens stay in memory. */
export function deviceAuth({ tenantId, clientId }, { fetch, log }) {
  const base = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0`;
  const cache = new Map();
  let refresh, queue = Promise.resolve();
  const post = async (path, form) => {
    const res = await fetch(`${base}/${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, ...form }).toString() });
    return { ok: res.ok, body: await res.json() };
  };
  const fail = (b) => { throw new Error(`Sign-in failed: ${b.error_description || b.error}`); };
  async function signIn(scope) {
    const start = await post("devicecode", { scope });
    if (!start.ok) fail(start.body);
    log(start.body.message);
    let wait = start.body.interval || 5;
    const end = Date.now() + start.body.expires_in * 1000;
    while (Date.now() < end) {
      await sleep(wait * 1000);
      const t = await post("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: start.body.device_code });
      if (t.ok) return t.body;
      if (t.body.error === "slow_down") wait += 5;
      else if (t.body.error !== "authorization_pending") fail(t.body);
    }
    throw new Error("Sign-in timed out");
  }
  async function get(resource) {
    const hit = cache.get(resource);
    if (hit && hit.until > Date.now()) return hit.token;
    const scope = `${resource}/.default offline_access`;
    let body;
    if (!refresh) body = await signIn(scope);
    else {
      const t = await post("token", { grant_type: "refresh_token", refresh_token: refresh, scope });
      if (!t.ok) fail(t.body);
      body = t.body;
    }
    refresh = body.refresh_token || refresh;
    cache.set(resource, { token: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 });
    return body.access_token;
  }
  // One at a time, so parallel calls cannot start two sign-ins.
  return (resource) => { const p = queue.then(() => get(resource)); queue = p.catch(() => {}); return p; };
}

export function createClient({ fetch, token }) {
  /** Reads retry on throttling. Sending mail and deleting never retry on their own. */
  async function call(resource, url, { method = "GET", body, retry = method === "GET", allow = [] } = {}) {
    if (new URL(url).origin !== resource) throw new Error(`Refusing to send a token to ${new URL(url).origin}`);
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method, redirect: "error",
        headers: { authorization: `Bearer ${await token(resource)}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if (retry && attempt < 4 && [429, 502, 503, 504].includes(res.status)) {
        const after = Number(res.headers.get("retry-after"));
        await sleep(Math.min(after > 0 ? after * 1000 : 1000 * 2 ** attempt, 60000));
        continue;
      }
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (!res.ok && !allow.includes(res.status)) throw Object.assign(new Error(`${method} ${new URL(url).pathname}: ${res.status} ${data?.error?.message || text.slice(0, 200)}`), { status: res.status });
      return { status: res.status, data };
    }
  }

  async function listAgents() {
    const rows = [];
    let skipToken = "", total;
    do {
      const { data } = await call(PP, `${PP}/resourcequery/resources/query?${API}`, {
        method: "POST", retry: true,
        body: {
          TableName: "PowerPlatformResources",
          Clauses: [{ $type: "where", FieldName: "type", Operator: "in~", Values: ["'microsoft.copilotstudio/agents'"] }],
          Options: { Top: 1000, Skip: 0, SkipToken: skipToken }
        }
      });
      if (!Array.isArray(data?.data)) throw new Error("The inventory API returned an unexpected response");
      rows.push(...data.data);
      total = data.totalRecords ?? total;
      const next = data.skipToken || "";
      if (next && next === skipToken) throw new Error("The inventory API repeated a page");
      skipToken = next;
    } while (skipToken);
    if (total != null && rows.length !== total) throw new Error(`Inventory is incomplete: read ${rows.length} of ${total} agents`);
    const agents = rows.map(normalizeAgent);
    return { agents: agents.filter(Boolean), unreadable: agents.filter((a) => !a).length };
  }

  async function listEnvironments() {
    const out = new Map();
    let url = `${PP}/environmentmanagement/environments?${API}`;
    while (url) {
      const { data } = await call(PP, url);
      for (const e of data.value || []) {
        let origin = null;
        try { const u = new URL(e.url); if (u.protocol === "https:" && u.hostname.endsWith(".dynamics.com")) origin = u.origin; } catch { /* no Dataverse */ }
        out.set(String(e.id).toLowerCase(), { name: e.displayName || e.id, type: e.type || "", origin });
      }
      url = data["@odata.nextLink"] || data["@odata.nextlink"] || null;
    }
    return out;
  }

  const dv = (origin, path, opts) => call(origin, `${origin}/api/data/v9.2/${path}`, opts);
  const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const first = (r) => r.data?.value?.[0];

  /** Is silence in this environment meaningful? Needs full read access and working transcripts. */
  async function probeEnvironment(origin, now, inactiveDays) {
    const me = (await dv(origin, "WhoAmI")).data.UserId;
    if (!isGuid(me)) throw new Error("Dataverse did not identify the signed-in user");
    const roles = await dv(origin, `systemusers(${me})/systemuserroles_association?${q({ $select: "roleid", $filter: `_roletemplateid_value eq ${SYSTEM_ADMIN_TEMPLATE}`, $top: 1 })}`);
    const edge = async (dir) => Date.parse(first(await dv(origin, `conversationtranscripts?${q({ $select: "conversationstarttime", $orderby: `conversationstarttime ${dir}`, $top: 1 })}`))?.conversationstarttime);
    const [oldest, newest] = [await edge("asc"), await edge("desc")];
    // Transcripts must span nearly the whole window. Seven days allows for the default 30-day purge.
    const since = now - inactiveDays * DAY;
    return { fullAccess: Boolean(first(roles)), loggingProven: oldest <= since + 7 * DAY && newest >= now - 7 * DAY };
  }

  async function agentEvidence(origin, id) {
    const bot = await dv(origin, `bots(${id})?${q({ $select: "botid,modifiedon,publishedon,ismanaged" })}`, { allow: [404] });
    if (bot.status === 404) return { dataverse: "missing" };
    const part = first(await dv(origin, `botcomponents?${q({ $select: "modifiedon", $filter: `_parentbotid_value eq ${id}`, $orderby: "modifiedon desc", $top: 1 })}`));
    const talk = first(await dv(origin, `conversationtranscripts?${q({ $select: "conversationstarttime", $filter: `_bot_conversationtranscriptid_value eq ${id}`, $orderby: "conversationstarttime desc", $top: 1 })}`));
    // Topics and tools are separate rows, so an edit may not touch the agent row.
    const changed = [bot.data.modifiedon, bot.data.publishedon, part?.modifiedon].map((v) => Date.parse(v)).filter((v) => !Number.isNaN(v));
    return { dataverse: "present", managed: bot.data.ismanaged === true, modifiedAt: changed.length ? new Date(Math.max(...changed)).toISOString() : null, lastConversation: talk?.conversationstarttime || null };
  }

  const USER = "$select=id,displayName,mail,accountEnabled";
  async function lookupOwner(id) {
    if (!id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) return { status: "none" };
    if (!isGuid(id)) return { status: "unknown", error: "owner ID is not a GUID" };
    const u = await call(GRAPH, `${GRAPH}/v1.0/users/${id}?${USER}`, { allow: [404] });
    if (u.status === 404) {
      const o = await call(GRAPH, `${GRAPH}/v1.0/directoryObjects/${id}`, { allow: [404] });
      return { status: o.status === 404 ? "missing" : "other" };
    }
    const { displayName: name, mail, accountEnabled } = u.data;
    // Without permission Graph omits accountEnabled. That is not the same as disabled.
    if (typeof accountEnabled !== "boolean") return { status: "unknown", name, mail, error: "no permission to read accountEnabled" };
    if (accountEnabled) return { status: "active", name, mail };
    const m = await call(GRAPH, `${GRAPH}/v1.0/users/${id}/manager?${USER}`, { allow: [404] });
    return { status: "disabled", name, mail, manager: m.status === 404 ? null : { mail: m.data.mail, active: m.data.accountEnabled === true } };
  }

  const sendMail = (payload) => call(GRAPH, `${GRAPH}/v1.0/me/sendMail`, { method: "POST", body: payload });
  /** The Power Platform delete API supports only Agent Builder agents. Others are deleted as a Dataverse row. */
  function deleteAgent({ id, environmentId, origin, createdIn }) {
    // A gateway timeout leaves the outcome unknown. The caller checks the agent row either way.
    const opts = { method: "DELETE", allow: [504] };
    if (isAgentBuilder({ createdIn })) return call(PP, `${PP}/copilotstudio/environments/${encodeURIComponent(environmentId)}/bots/${id}/api/botAdminOperations?${API}`, opts);
    return dv(origin, `bots(${id})`, opts);
  }
  const agentGone = async (origin, id) => (await dv(origin, `bots(${id})?$select=botid`, { allow: [404] })).status === 404;

  return { listAgents, listEnvironments, probeEnvironment, agentEvidence, lookupOwner, sendMail, deleteAgent, agentGone };
}
