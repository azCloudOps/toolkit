(function () {
  "use strict";
  const F = Federation, META = FEDERATION_META;
  const KEY = "azcloudops:federation:v1";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let state = load();

  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) return F.normalize(JSON.parse(raw)); } catch (e) { /* storage unavailable */ }
    return F.defaultInput();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }
  const get = (path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), state);
  function set(path, v) { const k = path.split("."); let o = state; k.slice(0, -1).forEach((x) => { o = o[x]; }); o[k[k.length - 1]] = v; }
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2000); }

  function fillForm() {
    for (const el of $$("[data-k]")) {
      const v = get(el.dataset.k);
      if (el.type === "radio") el.checked = el.value === v;
      else if (el.type === "checkbox") el.checked = !!v;
      else el.value = v ?? "";
    }
  }

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); }
    catch (e) { window.prompt("Copy this:", text); }
  }

  function block(title, text, id) {
    return `<div class="code-head"><b>${h(title)}</b><button type="button" data-copy="${h(id)}">Copy</button></div><pre class="code" id="${h(id)}">${h(text)}</pre>`;
  }

  function render() {
    const g = F.generate(state, META);
    // form visibility
    const imm = state.subjectFormat === "immutable";
    $("#ids").hidden = !imm; $("#idsHint").hidden = !imm;
    $("#scopeValueField").hidden = state.scope === "pull_request";
    $("#scopeValueLabel").textContent = { environment: "Environment name", branch: "Branch name", tag: "Tag name" }[state.scope] || "Value";
    for (const d of $$("details[data-cloud]")) d.hidden = !state.clouds[d.dataset.cloud];
    for (const el of $$(".az-mi")) el.hidden = state.azure.mode === "app";
    for (const el of $$(".az-app")) el.hidden = state.azure.mode !== "app";
    for (const el of $$(".gcp-sa")) el.hidden = state.gcp.access !== "service-account";

    $("#subject").textContent = g.subject;
    const order = { error: 0, warn: 1, info: 2 };
    $("#findings").innerHTML = g.findings.sort((a, b) => order[a.level] - order[b.level]).map((f) => `<div class="finding ${f.level}"><b>${{ error: "Fix", warn: "Check", info: "Note" }[f.level]}:</b> ${h(f.text)}</div>`).join("");

    const out = [];
    if (g.azure) out.push(`<div class="card cloud"><h3>Microsoft Azure</h3>${block("Commands (Azure CLI and GitHub CLI)", g.azure.commands, "az-cmd")}${g.azure.credentialJson ? block("credential.json", g.azure.credentialJson, "az-cred") : ""}<ul>${g.azure.checks.map((c) => `<li>${h(c)}</li>`).join("")}</ul></div>`);
    if (g.aws) out.push(`<div class="card cloud" style="border-top-color:var(--yellow)"><h3>AWS</h3>${block("Commands (AWS CLI)", g.aws.commands, "aws-cmd")}${block("trust-policy.json", g.aws.trustPolicy, "aws-trust")}<ul>${g.aws.checks.map((c) => `<li>${h(c)}</li>`).join("")}</ul></div>`);
    if (g.gcp) out.push(`<div class="card cloud" style="border-top-color:var(--green)"><h3>Google Cloud</h3>${block("Commands (gcloud)", g.gcp.commands, "gcp-cmd")}<ul>${g.gcp.checks.map((c) => `<li>${h(c)}</li>`).join("")}</ul></div>`);
    out.push(`<div class="card cloud" style="border-top-color:var(--red)"><h3>GitHub Actions workflow</h3>${block(".github/workflows/cloud-sign-in.yml", g.workflow, "wf")}</div>`);
    $("#outputs").innerHTML = out.join("");
    window.__last = g;
  }

  document.addEventListener("input", (e) => {
    const el = e.target; if (!el.dataset || !el.dataset.k) return;
    if (el.type === "radio" || el.type === "checkbox" || el.tagName === "SELECT") return;
    set(el.dataset.k, el.value.trim()); save(); render();
  });
  document.addEventListener("change", (e) => {
    const el = e.target; if (!el.dataset || !el.dataset.k) return;
    if (el.type === "checkbox") set(el.dataset.k, el.checked);
    else if (el.type === "radio" || el.tagName === "SELECT") set(el.dataset.k, el.value);
    else return;
    save(); render();
  });
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-copy]");
    if (c) copy($("#" + c.dataset.copy).textContent, "Copied");
  });
  $("#cpwf").addEventListener("click", () => copy(window.__last.workflow, "Workflow copied"));
  $("#dlmd").addEventListener("click", () => {
    const text = F.toMarkdown(state, META);
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
    const a = document.createElement("a"); a.href = url; a.download = `keyless-${state.repo || "github"}-setup.md`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("#example").addEventListener("click", () => {
    state = F.normalize({ owner: "contoso", repo: "payments-api", subjectFormat: "immutable", ownerId: "123456", repoId: "987654321", scope: "environment", scopeValue: "production",
      azure: { subscriptionId: "00000000-0000-0000-0000-000000000000" }, aws: { accountId: "111122223333" }, gcp: { projectId: "contoso-payments", projectNumber: "1234567890" } });
    save(); fillForm(); render(); toast("Example filled in");
  });
  $("#reset").addEventListener("click", () => { state = F.defaultInput(); save(); fillForm(); render(); });

  $("#meta").textContent = `Data ${META.dataVersion} · reviewed ${META.lastReviewed} · actions: ${Object.values(META.actions).join(", ")}`;
  $("#sources").innerHTML = "Sources: " + META.sources.map((s) => `<a href="${h(s.url)}" target="_blank" rel="noopener">${h(s.title)}</a>`).join("; ") + ".";
  fillForm(); render();
})();
