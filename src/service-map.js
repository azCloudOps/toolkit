// Cloud AI Service Map: pure helpers shared by the page and the tests.

export const PROVIDERS = [
  { id: "azure", label: "Microsoft Azure" },
  { id: "aws", label: "AWS" },
  { id: "gcp", label: "Google Cloud" }
];

function norm(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Every searchable string for one service row, including former names. */
export function haystack(row) {
  const parts = [row.capability];
  for (const p of PROVIDERS) {
    const c = row[p.id];
    if (!c) continue;
    parts.push(c.name, ...(c.formerly || []), c.note || "");
  }
  return norm(parts.join(" "));
}

/** Filter rows by free text (all words must match) and category. */
export function filterServices(data, { query = "", category = "all" } = {}) {
  const words = norm(query).split(" ").filter(Boolean);
  return data.services.filter((row) => {
    if (category !== "all" && row.category !== category) return false;
    if (!words.length) return true;
    const h = haystack(row);
    return words.every((w) => h.includes(w));
  });
}

/** Which provider cell matched a former name, so the page can say "renamed". */
export function formerMatches(row, query) {
  const q = norm(query);
  if (!q) return [];
  const hits = [];
  for (const p of PROVIDERS) {
    const c = row[p.id];
    if (!c || !c.formerly) continue;
    for (const f of c.formerly) if (norm(f).includes(q)) hits.push({ provider: p.id, formerly: f, now: c.name });
  }
  return hits;
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(data, rows = data.services) {
  const head = ["Category", "Capability"];
  for (const p of PROVIDERS) head.push(p.label, `${p.label} status`, `${p.label} formerly`);
  head.push("Verify");
  const cat = Object.fromEntries(data.categories.map((c) => [c.id, c.label]));
  const lines = [head.map(csvCell).join(",")];
  for (const r of rows) {
    const cells = [cat[r.category] || r.category, r.capability];
    let verify = false;
    for (const p of PROVIDERS) {
      const c = r[p.id];
      cells.push(c ? c.name : "No direct equivalent", c ? data.statuses[c.status] || c.status : "", c && c.formerly ? c.formerly.join("; ") : "");
      if (c && c.verify) verify = true;
    }
    cells.push(verify ? "yes" : "");
    lines.push(cells.map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

/** Structural checks used by CI before every release. */
export function validateData(data) {
  const errors = [];
  const cats = new Set(data.categories.map((c) => c.id));
  const ids = new Set();
  if (!/^\d{4}\.\d{1,2}\.\d+$/.test(data.dataVersion)) errors.push("dataVersion must look like 2026.11.0");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.lastReviewed)) errors.push("lastReviewed must be YYYY-MM-DD");
  for (const r of data.services) {
    if (ids.has(r.id)) errors.push(`duplicate id ${r.id}`);
    ids.add(r.id);
    if (!cats.has(r.category)) errors.push(`${r.id}: unknown category ${r.category}`);
    if (!r.capability) errors.push(`${r.id}: missing capability`);
    let any = false;
    for (const p of PROVIDERS) {
      const c = r[p.id];
      if (c === undefined) errors.push(`${r.id}: ${p.id} missing (use null for no equivalent)`);
      if (c) {
        any = true;
        if (!c.name) errors.push(`${r.id}: ${p.id} missing name`);
        if (!data.statuses[c.status]) errors.push(`${r.id}: ${p.id} unknown status ${c.status}`);
        if (typeof c.verify !== "boolean") errors.push(`${r.id}: ${p.id} verify must be true or false`);
        if (/\u2014/.test(c.name)) errors.push(`${r.id}: ${p.id} contains an em dash`);
      }
    }
    if (!any) errors.push(`${r.id}: needs at least one provider`);
  }
  for (const rn of data.renames) {
    if (!PROVIDERS.some((p) => p.id === rn.provider)) errors.push(`rename ${rn.from}: unknown provider`);
    if (!/^\d{4}(-\d{2})?$/.test(rn.date)) errors.push(`rename ${rn.from}: date must be YYYY or YYYY-MM`);
    if (rn.source && !/^https:\/\//.test(rn.source)) errors.push(`rename ${rn.from}: source must be https`);
  }
  return errors;
}
