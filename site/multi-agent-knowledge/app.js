(function () {
  "use strict";
  const M = MultiAgent, KB = MULTI_AGENT_KB, SM = SERVICE_MAP;
  const KEY = "azcloudops:multi-agent:v1";
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let state = load();
  let tab = "design";

  function load() { try { const r = localStorage.getItem(KEY); if (r) return M.normalize(JSON.parse(r)); } catch (e) { /* unavailable */ } return M.defaultInput(); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }
  const get = (p) => p.split(".").reduce((o, k) => (o == null ? o : o[k]), state);
  function set(p, v) { const k = p.split("."); let o = state; k.slice(0, -1).forEach((x) => { o = o[x]; }); o[k[k.length - 1]] = v; }
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2000); }

  // ----- build the static form controls from the knowledge base -----
  const radioCards = (name, items, k) => items.map((it) => `<label class="opt"><input type="radio" name="${name}" value="${h(it.id)}" data-k="${k}"><span><b>${h(it.label)}</b><small>${h(it.example || it.detail || "")}</small></span></label>`).join("");
  $("#goals").innerHTML = radioCards("goal", KB.goals, "goal");
  $("#autonomy").innerHTML = radioCards("autonomy", M.AUTONOMY, "autonomy");
  $("#sources").innerHTML = KB.sources.map((s) => `<label class="opt"><input type="checkbox" value="${h(s.id)}" data-source="1"><span><b>${h(s.label)}</b><small>${h(s.examples)}</small></span></label>`).join("");
  const seg = (el, name, k, items) => { $(el).innerHTML = items.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" data-k="${k}">${h(t)}</label>`).join(""); };
  seg("#sensitivity", "sens", "sensitivity", [["public", "Public"], ["internal", "Internal"], ["confidential", "Confidential"], ["regulated", "Regulated or personal"]]);
  seg("#freshness", "fresh", "freshness", [["static", "Rarely"], ["daily", "Daily"], ["realtime", "Real time"]]);
  seg("#platform", "plat", "platform", [["azure", "Microsoft Azure"], ["aws", "AWS"], ["gcp", "Google Cloud"], ["portable", "Portable"]]);
  $("#po").innerHTML = `<option value="">Recommended</option>` + KB.patterns.map((p) => `<option value="${h(p.id)}">${h(p.name)}</option>`).join("");
  $("#rateNote").textContent = `${KB.costDefaults.note} Defaults: large ${M.money(KB.costDefaults.large.inputPer1M)} in and ${M.money(KB.costDefaults.large.outputPer1M)} out; small ${M.money(KB.costDefaults.small.inputPer1M)} in and ${M.money(KB.costDefaults.small.outputPer1M)} out.`;

  function fillForm() {
    for (const el of $$("[data-k]")) {
      const v = get(el.dataset.k);
      if (el.type === "radio") el.checked = el.value === v;
      else if (el.tagName === "SELECT") el.value = v || "";
      else el.value = v === null || v === undefined ? "" : v;
    }
    for (const el of $$("[data-source]")) el.checked = state.sources.includes(el.value);
  }

  // ----- results -----
  const kpi = (k, v, s) => `<div class="kpi"><div class="k">${h(k)}</div><div class="v">${h(v)}</div>${s ? `<div class="s">${h(s)}</div>` : ""}</div>`;
  function render() {
    const d = M.design(state, KB, SM);
    window.__d = d;
    $("#kpis").innerHTML = kpi("Pattern", d.pattern.name) + kpi("Agents", String(d.agents.length), `${d.agents.filter((a) => a.kind === "specialist").length} specialists`) + kpi("Model calls", `about ${d.cost.callsPerRequest.toFixed(1)}`, "per request") + kpi("Monthly model cost", M.money(d.cost.monthly), `${M.money(d.cost.perRequest)} per request${d.cost.usesDefaults ? ", example rates" : ""}`);
    const tabs = [["design", "Design"], ["agents", "Agents"], ["architecture", "Architecture"], ["governance", "Governance"], ["export", "Export"]];
    $("#tabs").innerHTML = tabs.map(([id, t]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${tab === id}">${t}</button>`).join("");
    let p = "";
    if (tab === "design") {
      p = `<div class="card"><h3 style="margin:0 0 6px">${h(d.pattern.name)}</h3><p style="margin:0 0 8px">${h(d.pattern.summary)}</p><ul class="small">${d.patternReasons.map((r) => `<li>${h(r)}</li>`).join("")}</ul><p class="small"><b>Watch out:</b> ${h(d.pattern.watchOut)}</p>
        ${d.ranked.filter((r) => r.id !== d.pattern.id && r.score > 0).length ? `<p class="small muted" style="margin:0">Also considered: ${d.ranked.filter((r) => r.id !== d.pattern.id && r.score > 0).map((r) => h(KB.patterns.find((x) => x.id === r.id).name)).join(", ")}.</p>` : ""}</div>
        ${d.decisions.length ? `<div class="callout"><h3>Decisions and cautions</h3><ul>${d.decisions.map((x) => `<li>${h(x)}</li>`).join("")}</ul></div>` : ""}
        <div class="card"><h3 style="margin:0 0 6px">Limits for every request</h3><ul class="small" style="margin:0">
          <li>At most ${d.limits.maxSteps} steps, ${d.limits.maxAgentHops} agent hops and ${d.limits.maxSeconds} seconds</li>
          <li>At most ${M.money(d.cost.maxPerRequest)} of model spend per request; monthly budget ${M.money(d.cost.monthlyCap)}</li>
          ${d.limits.actionsPerHour ? `<li>At most ${d.limits.actionsPerHour} autonomous actions per hour</li>` : ""}</ul></div>`;
    } else if (tab === "agents") {
      p = d.agents.map((a) => `<div class="agent ${h(a.kind)}"><h4>${h(a.name)}</h4><p>${h(a.role)}</p><div class="meta">${h(a.tier)} model · ${h(a.access)}${a.tools.length ? ` · tools: ${h(a.tools.join(", "))}` : ""}${a.approval ? ` · ${h(a.approval)}` : ""}</div></div>`).join("");
    } else if (tab === "architecture") {
      p = `<div class="svgwrap">${M.toSVG(d)}</div>
        <table class="t"><thead><tr><th>Component</th><th>${h(d.platform.platformName)}</th></tr></thead><tbody>${d.platform.rows.map((r) => `<tr><td>${h(r.label)}</td><td>${h(r.service)} ${r.verify ? '<span class="tag verify">verify</span>' : ""}</td></tr>`).join("")}</tbody></table>
        <p class="small muted">Service names come from the <a href="../service-map/">Cloud AI Service Map</a>.</p>
        <table class="t"><thead><tr><th>Protocol</th><th>Use</th></tr></thead><tbody>${d.protocols.map((x) => `<tr><td><a href="${h(x.url)}" target="_blank" rel="noopener">${h(x.name)}</a></td><td>${h(x.use)}</td></tr>`).join("")}</tbody></table>`;
    } else if (tab === "governance") {
      p = `<table class="t"><thead><tr><th>Control (${d.controls.length})</th><th>References</th></tr></thead><tbody>${d.controls.map((c) => `<tr><td>${h(c.title)}</td><td class="small">${h(c.refs.join("; "))}</td></tr>`).join("")}</tbody></table>
        <h3 style="font-size:15px">Evaluation</h3><table class="t"><thead><tr><th>Metric</th><th>Target</th></tr></thead><tbody>${d.metrics.map((m) => `<tr><td>${h(m.name)}</td><td>${h(m.target)}</td></tr>`).join("")}</tbody></table>
        <h3 style="font-size:15px">Cost per request</h3><table class="t"><thead><tr><th>Agent</th><th>Tier</th><th style="text-align:right">Calls</th><th style="text-align:right">Cost</th></tr></thead><tbody>${d.cost.per.map((x) => `<tr><td>${h(x.agent)}</td><td>${h(x.tier)}</td><td class="num">${x.calls.toFixed(2)}</td><td class="num">${M.money(x.costPerRequest)}</td></tr>`).join("")}<tr><th>Total</th><th></th><th class="num" style="text-align:right">${d.cost.callsPerRequest.toFixed(2)}</th><th class="num" style="text-align:right">${M.money(d.cost.perRequest)}</th></tr></tbody></table>`;
    } else {
      p = `<div class="card"><h3 style="margin:0 0 8px">Take the design with you</h3><div class="chips"><button type="button" class="primary" data-x="md">Download design (.md)</button><button type="button" data-x="json">Download agent manifest (.json)</button><button type="button" data-x="svg">Download diagram (.svg)</button><button type="button" data-x="mmd">Copy Mermaid</button></div>
        <p class="small muted" style="margin-bottom:0">The agent manifest lists every agent with its role, model tier, access, tools and limits. Use it as the starting spec for your build and your security review.</p></div>
        <div class="code-head"><b>Agent manifest preview</b></div><pre class="code">${h(JSON.stringify(M.toManifest(d), null, 2))}</pre>`;
    }
    $("#panel").innerHTML = p;
  }

  // ----- events -----
  document.addEventListener("input", (e) => {
    const el = e.target; if (!el.dataset || !el.dataset.k || el.type === "radio" || el.tagName === "SELECT") return;
    let v = el.value.trim(); if (el.dataset.type === "number") v = v === "" ? null : Number(v);
    if (typeof v === "number" && !Number.isFinite(v)) return;
    set(el.dataset.k, v); save(); render();
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.source) { const s = new Set(state.sources); el.checked ? s.add(el.value) : s.delete(el.value); state.sources = KB.sources.map((x) => x.id).filter((id) => s.has(id)); save(); render(); return; }
    if (!el.dataset || !el.dataset.k) return;
    if (el.type === "radio" || el.tagName === "SELECT") { set(el.dataset.k, el.value === "" ? null : el.value); save(); render(); }
  });
  function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const slug = () => (state.name || "unified-knowledge").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unified-knowledge";
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-tab]"); if (t) { tab = t.dataset.tab; render(); return; }
    const x = e.target.closest("[data-x]"); if (!x) return;
    const d = window.__d;
    if (x.dataset.x === "md") download(`${slug()}-multi-agent-design.md`, "text/markdown", M.toMarkdown(d));
    if (x.dataset.x === "json") download(`${slug()}-agent-manifest.json`, "application/json", JSON.stringify(M.toManifest(d), null, 2));
    if (x.dataset.x === "svg") download(`${slug()}-agents.svg`, "image/svg+xml", M.toSVG(d));
    if (x.dataset.x === "mmd") { try { await navigator.clipboard.writeText(M.toMermaid(d)); toast("Mermaid copied"); } catch (err) { window.prompt("Copy this:", M.toMermaid(d)); } }
  });
  $("#example").addEventListener("click", () => {
    state = M.normalize({ name: "IT Knowledge Hub", goal: "answer", sources: ["documents", "wiki", "tickets", "code", "chat"], sensitivity: "confidential", freshness: "daily", autonomy: "propose", platform: "azure", requestsPerDay: 2000 });
    save(); fillForm(); render(); toast("Example filled in");
  });
  $("#reset").addEventListener("click", () => { state = M.defaultInput(); save(); fillForm(); render(); });

  $("#meta").textContent = `Data ${KB.dataVersion} · reviewed ${KB.lastReviewed} · ${KB.patterns.length} patterns · ${Object.keys(KB.agents).length} agent roles · ${KB.controls.length} controls · updated monthly`;
  fillForm(); render();
})();
