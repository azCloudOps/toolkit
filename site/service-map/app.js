(function () {
  "use strict";
  const S = ServiceMap, D = SERVICE_MAP;
  const $ = (s) => document.querySelector(s);
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const state = { query: "", category: "all", show: { azure: true, aws: true, gcp: true } };

  function readHash() {
    const m = location.hash.match(/^#q=(.*)$/);
    if (m) { try { state.query = decodeURIComponent(m[1]); } catch (e) { /* ignore */ } }
  }
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2000); }

  function mark(text, q) {
    const safe = h(text);
    const words = String(q || "").trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!words.length) return safe;
    return safe.replace(new RegExp(`(${words.join("|")})`, "gi"), "<mark>$1</mark>");
  }

  function cell(row, p) {
    const c = row[p.id];
    if (!c) return `<td data-p="${h(p.label)}"><span class="none">No direct equivalent</span></td>`;
    const tags = [];
    if (c.status !== "ga") tags.push(`<span class="tag ${h(c.status)}">${h(D.statuses[c.status])}</span>`);
    if (c.verify) tags.push(`<span class="tag verify" title="Check the current name in the provider's documentation">verify</span>`);
    const formerly = c.formerly && c.formerly.length ? `<div class="formerly">Formerly ${c.formerly.map((f) => mark(f, state.query)).join(", ")}</div>` : "";
    const note = c.note ? `<div class="svc-note">${h(c.note)}</div>` : "";
    const docs = D.docsSearch[p.id] ? `<div class="cell-links"><a href="${h(D.docsSearch[p.id] + encodeURIComponent(c.name.split(/[;(]/)[0].trim()))}" target="_blank" rel="noopener">Search official docs</a></div>` : "";
    return `<td data-p="${h(p.label)}"><div class="svc">${mark(c.name, state.query)}</div>${tags.length ? `<div style="margin-top:3px">${tags.join(" ")}</div>` : ""}${formerly}${note}${docs}</td>`;
  }

  function render() {
    const provs = S.PROVIDERS.filter((p) => state.show[p.id]);
    const rows = S.filterServices(D, state);
    const cat = Object.fromEntries(D.categories.map((c) => [c.id, c.label]));
    $("#map thead").innerHTML = `<tr><th style="width:24%">Capability</th>${provs.map((p) => `<th>${h(p.label)}</th>`).join("")}</tr>`;
    $("#map tbody").innerHTML = rows.map((r) => `<tr id="${h(r.id)}"><td class="cap"><span class="cat">${h(cat[r.category])}</span><b>${mark(r.capability, state.query)}</b>${r.tool ? `<a class="tool-link" href="${h(r.tool.href)}">${h(r.tool.label)}</a>` : ""}</td>${provs.map((p) => cell(r, p)).join("")}</tr>`).join("")
      || `<tr><td colspan="${provs.length + 1}" class="muted">No match. Try another name, or <a href="https://github.com/azCloudOps/toolkit/issues/new/choose">suggest a missing service</a>.</td></tr>`;
    const renamedHit = rows.flatMap((r) => S.formerMatches(r, state.query));
    $("#count").innerHTML = `${rows.length} of ${D.services.length} capabilities` + (renamedHit.length ? ` · <b>${h(renamedHit[0].formerly)}</b> is now <b>${h(renamedHit[0].now)}</b>` : "");
    $("#cats").innerHTML = [{ id: "all", label: "All" }, ...D.categories].map((c) => `<button type="button" class="chip" data-cat="${h(c.id)}" aria-pressed="${state.category === c.id}">${h(c.label)}</button>`).join("");
    $("#provs").innerHTML = S.PROVIDERS.map((p) => `<button type="button" class="chip" data-prov="${h(p.id)}" aria-pressed="${state.show[p.id]}">${h(p.label)}</button>`).join("");
    const rq = state.query.toLowerCase();
    const ren = D.renames.filter((r) => !rq || `${r.from} ${r.to}`.toLowerCase().includes(rq)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const pl = Object.fromEntries(S.PROVIDERS.map((p) => [p.id, p.label]));
    $("#renames tbody").innerHTML = (ren.length ? ren : D.renames).map((r) => `<tr><td>${h(pl[r.provider])}</td><td>${h(r.from)}</td><td><b>${h(r.to)}</b></td><td>${h(r.date)}${r.source ? ` · <a href="${h(r.source)}" target="_blank" rel="noopener">source</a>` : ""}</td></tr>`).join("");
  }

  function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-cat]"); if (c) { state.category = c.dataset.cat; render(); return; }
    const p = e.target.closest("[data-prov]");
    if (p) { const id = p.dataset.prov; const on = Object.values(state.show).filter(Boolean).length; if (state.show[id] && on === 1) { toast("Keep at least one provider"); return; } state.show[id] = !state.show[id]; render(); }
  });
  let t;
  $("#q").addEventListener("input", (e) => {
    state.query = e.target.value; clearTimeout(t);
    t = setTimeout(() => { render(); try { history.replaceState(null, "", state.query ? `#q=${encodeURIComponent(state.query)}` : location.pathname); } catch (err) { /* ignore */ } }, 120);
  });
  $("#csv").addEventListener("click", () => download(`cloud-ai-service-map-${D.dataVersion}.csv`, "text/csv", S.toCSV(D, S.filterServices(D, state))));
  $("#json").addEventListener("click", () => download(`cloud-ai-service-map-${D.dataVersion}.json`, "application/json", JSON.stringify(D, null, 2)));

  const tm = D.thisMonth;
  $("#thisMonth").innerHTML = `<h3>New this month: ${h(tm.title)}</h3><ul>${tm.items.map((x) => `<li>${h(x)}</li>`).join("")}</ul><p class="small" style="margin:8px 0 0"><a href="${h(tm.source)}" target="_blank" rel="noopener">Official source</a> · ${h(tm.next)}</p>`;
  $("#meta").textContent = `Data ${D.dataVersion} · reviewed ${D.lastReviewed} · ${D.services.length} capabilities · ${D.renames.length} renames tracked · updated monthly`;
  $("#note").textContent = D.note;
  readHash(); $("#q").value = state.query;
  render();
  if (location.hash && !location.hash.startsWith("#q=")) { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
})();
