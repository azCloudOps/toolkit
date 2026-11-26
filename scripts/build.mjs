// Builds the azCloudOps Toolkit into dist/ for GitHub Pages. Each page is a
// single self-contained HTML file (styles, fonts, data and code inlined).
// No dependencies.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const safe = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

function moduleAsScript(src, globalName) {
  const names = [...src.matchAll(/^export\s+(?:const|function)\s+([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
  return `const ${globalName} = (function () {\n${src.replace(/^export\s+/gm, "")}\nreturn { ${names.join(", ")} };\n})();`;
}

function fonts() {
  return [400, 600, 700].map((w) => {
    const b64 = readFileSync(join(root, "site/shared", `ibm-plex-sans-latin-${w}-normal.woff2`)).toString("base64");
    return `@font-face{font-family:"IBM Plex Sans";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
  }).join("\n");
}

const SITE = "https://azcloudops.github.io/toolkit/";

function page({ title, desc, rootRel, nav, body, scripts, path = "", card = "home" }) {
  const navAttr = (k) => (nav === k ? 'aria-current="page"' : "");
  return read("site/shared/shell.html")
    .replaceAll("{{TITLE}}", title)
    .replaceAll("{{DESC}}", desc)
    .replaceAll("{{ROOT}}", rootRel)
    .replaceAll("{{URL}}", SITE + path)
    .replaceAll("{{OG_IMAGE}}", `${SITE}social/${card}.png`)
    .replace("{{NAV_HOME}}", navAttr("home"))
    .replace("{{NAV_MAP}}", navAttr("map"))
    .replace("{{NAV_FED}}", navAttr("fed"))
    .replace("{{NAV_MAK}}", navAttr("mak"))
    .replace("{{FONTS}}", () => fonts())
    .replace("{{CSS}}", () => read("site/shared/brand.css"))
    .replace("{{BODY}}", () => body)
    .replace("{{SCRIPTS}}", () => scripts.map((s) => `<script>\n${s}\n</script>`).join("\n"));
}

export function buildAll() {
  const toast = "";
  return {
    "index.html": page({
      title: "azCloudOps Toolkit | Free cloud and AI tools",
      desc: "Free, open-source tools for cloud and AI teams on Azure, AWS and Google Cloud: Cloud AI Service Map, Workload Identity Federation Builder, Autonomous Multi-Agent Utility System for Unified Knowledge and AI Solution Blueprint.",
      rootRel: "./", nav: "home", body: read("site/home/body.html"), scripts: [toast].filter(Boolean)
    }),
    "service-map/index.html": page({
      title: "Cloud AI Service Map: Azure, AWS and Google Cloud equivalents | azCloudOps",
      desc: "Find the equivalent AI and cloud service on Azure, AWS and Google Cloud, with current names, status and rename history. Updated monthly.",
      rootRel: "../", nav: "map", path: "service-map/", card: "service-map", body: read("site/service-map/body.html"),
      scripts: [`const SERVICE_MAP = ${safe(json("data/service-map.json"))};`, moduleAsScript(read("src/service-map.js"), "ServiceMap"), read("site/service-map/app.js")]
    }),
    "identity-federation/index.html": page({
      title: "Workload Identity Federation Builder: GitHub Actions to Azure, AWS and Google Cloud | azCloudOps",
      desc: "Generate keyless GitHub Actions sign-in for Azure, AWS and Google Cloud: exact CLI commands, trust policy and workflow, including the 2026 immutable subject format.",
      rootRel: "../", nav: "fed", path: "identity-federation/", card: "identity-federation", body: read("site/identity-federation/body.html"),
      scripts: [`const FEDERATION_META = ${safe(json("data/federation.json"))};`, moduleAsScript(read("src/federation.js"), "Federation"), read("site/identity-federation/app.js")]
    }),
    "multi-agent-knowledge/index.html": page({
      title: "Autonomous Multi-Agent Utility System for Unified Knowledge | azCloudOps",
      desc: "Design a multi-agent AI system that unifies documents, tickets, code, data and conversations: pattern, agent roles, architecture on Azure, AWS or Google Cloud, governance and cost. Free and private.",
      rootRel: "../", nav: "mak", path: "multi-agent-knowledge/", card: "multi-agent-knowledge", body: read("site/multi-agent-knowledge/body.html"),
      scripts: [`const SERVICE_MAP = ${safe(json("data/service-map.json"))};`, `const MULTI_AGENT_KB = ${safe(json("data/multi-agent.json"))};`, moduleAsScript(read("src/multi-agent.js"), "MultiAgent"), read("site/multi-agent-knowledge/app.js")]
    })
  };
}

const out = join(root, "dist");
const pages = buildAll();
for (const [rel, html] of Object.entries(pages)) {
  mkdirSync(dirname(join(out, rel)), { recursive: true });
  writeFileSync(join(out, rel), html);
  console.log(`dist/${rel} ${(html.length / 1024).toFixed(0)} KB`);
}
mkdirSync(join(out, "icons"), { recursive: true });
for (const f of readdirSync(join(root, "site/shared")).filter((f) => f.endsWith(".png"))) copyFileSync(join(root, "site/shared", f), join(out, "icons", f));
mkdirSync(join(out, "social"), { recursive: true });
for (const f of readdirSync(join(root, "site/social")).filter((f) => f.endsWith(".png"))) copyFileSync(join(root, "site/social", f), join(out, "social", f));
writeFileSync(join(out, "404.html"), pages["index.html"]);
writeFileSync(join(out, "data.json"), JSON.stringify({ serviceMap: json("data/service-map.json").dataVersion, federation: json("data/federation.json").dataVersion, multiAgent: json("data/multi-agent.json").dataVersion }));
