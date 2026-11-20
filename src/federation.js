// Workload Identity Federation Builder: generates keyless GitHub Actions setup
// for Azure, AWS and Google Cloud. Pure functions, no network calls.

export function defaultInput() {
  return {
    owner: "", repo: "",
    subjectFormat: "immutable", ownerId: "", repoId: "",
    scope: "environment", scopeValue: "production",
    clouds: { azure: true, aws: true, gcp: true },
    azure: { mode: "managed-identity", subscriptionId: "", resourceGroup: "rg-github-deploy", location: "eastus", identityName: "id-github-deploy", appName: "app-github-deploy", credentialName: "github-production", role: "Reader", roleScope: "resource-group" },
    aws: { accountId: "", roleName: "github-actions-deploy", region: "us-east-1", policyArn: "arn:aws:iam::aws:policy/ReadOnlyAccess", createProvider: true },
    gcp: { projectId: "", projectNumber: "", poolId: "github", providerId: "github-actions", access: "direct", serviceAccount: "", role: "roles/viewer" }
  };
}

function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
function merge(base, extra) {
  const out = { ...base };
  if (!isObj(extra)) return out;
  for (const [k, v] of Object.entries(extra)) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}
export function normalize(input) { return merge(defaultInput(), input || {}); }

/** Quote a value for POSIX shells. */
export function sh(v) { return `'${String(v).replace(/'/g, `'\\''`)}'`; }
const ph = (v, name) => (String(v || "").trim() ? String(v).trim() : `<${name}>`);

const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/;

/** Build the GitHub OIDC subject claim the cloud must match exactly. */
export function buildSubject(i) {
  const owner = ph(i.owner, "OWNER"), repo = ph(i.repo, "REPO");
  const prefix = i.subjectFormat === "immutable"
    ? `repo:${owner}@${ph(i.ownerId, "OWNER_ID")}/${repo}@${ph(i.repoId, "REPO_ID")}`
    : `repo:${owner}/${repo}`;
  const v = ph(i.scopeValue, "VALUE");
  switch (i.scope) {
    case "branch": return `${prefix}:ref:refs/heads/${v}`;
    case "tag": return `${prefix}:ref:refs/tags/${v}`;
    case "pull_request": return `${prefix}:pull_request`;
    default: return `${prefix}:environment:${v}`;
  }
}

/** Findings shown above the output. level: error (fix before use), warn, info. */
export function check(input, meta) {
  const i = normalize(input);
  const f = [];
  const add = (level, text) => f.push({ level, text });
  if (!i.owner || !i.repo) add("error", "Enter the GitHub owner (organization or user) and repository name.");
  if (i.owner && !NAME_RE.test(i.owner)) add("error", "The owner name has characters GitHub does not allow.");
  if (i.repo && !NAME_RE.test(i.repo)) add("error", "The repository name has characters GitHub does not allow.");
  if (i.subjectFormat === "immutable") {
    if (!/^\d+$/.test(String(i.ownerId)) || !/^\d+$/.test(String(i.repoId))) add("error", "Immutable subjects need the numeric owner ID and repository ID. Run: gh api repos/OWNER/REPO --jq '.owner.id, .id'");
  } else {
    add("info", `Name-based subjects only match repositories created before ${meta.immutableSubjectsFrom} that have not opted in to immutable subjects. Repositories created, renamed or transferred after that date emit the ID-based format, and a name-based trust will silently stop matching.`);
  }
  if (i.scope !== "pull_request" && !String(i.scopeValue).trim()) add("error", "Enter the environment, branch or tag name.");
  if (/[*?]/.test(String(i.scopeValue))) add("error", "Wildcards are not allowed here. Azure federated credentials do not support them and broad AWS or Google Cloud trusts let any matching workflow in. Use one exact value.");
  if (i.scope === "branch") add("warn", "Branch scope trusts any workflow that runs on that branch. A GitHub environment with required reviewers is stronger.");
  if (i.scope === "tag") add("warn", "Tag scope trusts exactly one tag name. For releases, a protected environment is usually the better fit.");
  if (i.scope === "pull_request") add("warn", "Pull request scope trusts every pull request run in this repository. Grant read-only access at most.");
  if (i.clouds.azure && i.azure.role && /^(owner|contributor|user access administrator)$/i.test(i.azure.role)) add("warn", `The Azure role "${i.azure.role}" is broad. Start with Reader or a narrow built-in role on one resource group.`);
  if (i.clouds.aws && /AdministratorAccess|PowerUserAccess/.test(i.aws.policyArn)) add("warn", "The AWS policy is broad. Start with ReadOnlyAccess or a custom least-privilege policy.");
  if (i.clouds.gcp && /^roles\/(owner|editor)$/.test(i.gcp.role)) add("warn", `The Google Cloud role ${i.gcp.role} is broad. Start with roles/viewer or a narrow predefined role.`);
  if (i.clouds.gcp) {
    const len = new TextEncoder().encode(buildSubject(i)).length;
    if (len > meta.limits.gcpGoogleSubjectMaxBytes) add("error", `The subject is ${len} bytes. Google Cloud limits google.subject to ${meta.limits.gcpGoogleSubjectMaxBytes} bytes; use a shorter environment name.`);
    if (i.gcp.access === "service-account" && !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(i.gcp.serviceAccount)) add("error", "Enter the service account email (ending in .iam.gserviceaccount.com) or switch to direct resource access.");
  }
  if (i.clouds.azure) add("info", `Each Azure identity holds at most ${meta.limits.azureFederatedCredentialsPerIdentity} federated credentials. Create one per environment, not per branch.`);
  if (!i.clouds.azure && !i.clouds.aws && !i.clouds.gcp) add("error", "Choose at least one cloud.");
  return f;
}

// ---------- Azure ----------
function azure(i, meta, subject) {
  const a = i.azure;
  const rg = ph(a.resourceGroup, "RESOURCE_GROUP"), sub = ph(a.subscriptionId, "SUBSCRIPTION_ID");
  const scope = a.roleScope === "subscription" ? `/subscriptions/${sub}` : `/subscriptions/${sub}/resourceGroups/${rg}`;
  const repoFull = `${ph(i.owner, "OWNER")}/${ph(i.repo, "REPO")}`;
  const envFlag = i.scope === "environment" ? ` --env ${sh(ph(i.scopeValue, "ENVIRONMENT"))}` : "";
  const L = ["# Azure: keyless sign-in for GitHub Actions", `az account set --subscription ${sh(sub)}`];
  let credentialJson = null;
  if (a.mode === "app") {
    credentialJson = JSON.stringify({ name: ph(a.credentialName, "CREDENTIAL_NAME"), issuer: meta.issuer, subject, description: `GitHub Actions ${repoFull} (${i.scope})`, audiences: [meta.audiences.azure] }, null, 2);
    L.push(
      "", "# 1. Create the app registration and its service principal",
      `APP_ID=$(az ad app create --display-name ${sh(ph(a.appName, "APP_NAME"))} --query appId -o tsv)`,
      `az ad sp create --id "$APP_ID"`,
      `PRINCIPAL_ID=$(az ad sp show --id "$APP_ID" --query id -o tsv)`,
      "", "# 2. Add the federated credential (save credential.json from the panel below first)",
      `az ad app federated-credential create --id "$APP_ID" --parameters credential.json`,
      "", "# 3. Grant least-privilege access",
      `az role assignment create --assignee-object-id "$PRINCIPAL_ID" --assignee-principal-type ServicePrincipal --role ${sh(a.role || "Reader")} --scope ${sh(scope)}`,
      "", "# 4. Store the IDs for the workflow (they are identifiers, not passwords)",
      `gh secret set AZURE_CLIENT_ID --repo ${sh(repoFull)}${envFlag} --body "$APP_ID"`
    );
  } else {
    L.push(
      "", "# 1. Create a user-assigned managed identity",
      `az group create --name ${sh(rg)} --location ${sh(ph(a.location, "LOCATION"))}`,
      `az identity create --name ${sh(ph(a.identityName, "IDENTITY_NAME"))} --resource-group ${sh(rg)} --location ${sh(ph(a.location, "LOCATION"))}`,
      "", "# 2. Trust this exact GitHub subject",
      `az identity federated-credential create --name ${sh(ph(a.credentialName, "CREDENTIAL_NAME"))} \\`,
      `  --identity-name ${sh(ph(a.identityName, "IDENTITY_NAME"))} --resource-group ${sh(rg)} \\`,
      `  --issuer ${sh(meta.issuer)} \\`,
      `  --subject ${sh(subject)} \\`,
      `  --audiences ${sh(meta.audiences.azure)}`,
      "", "# 3. Grant least-privilege access",
      `PRINCIPAL_ID=$(az identity show --name ${sh(ph(a.identityName, "IDENTITY_NAME"))} --resource-group ${sh(rg)} --query principalId -o tsv)`,
      `CLIENT_ID=$(az identity show --name ${sh(ph(a.identityName, "IDENTITY_NAME"))} --resource-group ${sh(rg)} --query clientId -o tsv)`,
      `az role assignment create --assignee-object-id "$PRINCIPAL_ID" --assignee-principal-type ServicePrincipal --role ${sh(a.role || "Reader")} --scope ${sh(scope)}`,
      "", "# 4. Store the IDs for the workflow (they are identifiers, not passwords)",
      `gh secret set AZURE_CLIENT_ID --repo ${sh(repoFull)}${envFlag} --body "$CLIENT_ID"`
    );
  }
  L.push(
    `gh secret set AZURE_TENANT_ID --repo ${sh(repoFull)}${envFlag} --body "$(az account show --query tenantId -o tsv)"`,
    `gh secret set AZURE_SUBSCRIPTION_ID --repo ${sh(repoFull)}${envFlag} --body ${sh(sub)}`
  );
  const steps = [
    "      - name: Sign in to Azure",
    `        uses: ${meta.actions.azure}`,
    "        with:",
    "          client-id: ${{ secrets.AZURE_CLIENT_ID }}",
    "          tenant-id: ${{ secrets.AZURE_TENANT_ID }}",
    "          subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}",
    "      - name: Test Azure access",
    "        run: az group list --output table"
  ];
  return { commands: L.join("\n"), credentialJson, steps, checks: [
    "The federated credential subject matches the token exactly; Azure does not support wildcards.",
    `Audience is ${meta.audiences.azure}.`,
    "Role assignment is scoped to one resource group, not the subscription, unless you chose otherwise.",
    "After it works, delete any stored client secret for this identity."
  ] };
}

// ---------- AWS ----------
function aws(i, meta, subject) {
  const w = i.aws;
  const acct = ph(w.accountId, "ACCOUNT_ID");
  const host = meta.issuer.replace(/^https:\/\//, "");
  const trust = {
    Version: "2012-10-17",
    Statement: [{
      Effect: "Allow",
      Principal: { Federated: `arn:aws:iam::${acct}:oidc-provider/${host}` },
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: { StringEquals: { [`${host}:aud`]: meta.audiences.aws, [`${host}:sub`]: subject } }
    }]
  };
  const L = ["# AWS: keyless sign-in for GitHub Actions"];
  if (w.createProvider) {
    L.push(
      "", "# 1. Register GitHub as an OIDC identity provider (once per AWS account; skip if it already exists)",
      `aws iam create-open-id-connect-provider --url ${sh(meta.issuer)} --client-id-list ${sh(meta.audiences.aws)}`
    );
  }
  L.push(
    "", `# ${w.createProvider ? 2 : 1}. Create the role with the trust policy below (save it as trust-policy.json first)`,
    `aws iam create-role --role-name ${sh(ph(w.roleName, "ROLE_NAME"))} --assume-role-policy-document file://trust-policy.json --max-session-duration 3600`,
    "", `# ${w.createProvider ? 3 : 2}. Grant least-privilege permissions`,
    `aws iam attach-role-policy --role-name ${sh(ph(w.roleName, "ROLE_NAME"))} --policy-arn ${sh(ph(w.policyArn, "POLICY_ARN"))}`
  );
  const roleArn = `arn:aws:iam::${acct}:role/${ph(w.roleName, "ROLE_NAME")}`;
  const steps = [
    "      - name: Configure AWS credentials",
    `        uses: ${meta.actions.aws}`,
    "        with:",
    `          role-to-assume: ${roleArn}`,
    `          aws-region: ${ph(w.region, "REGION")}`,
    "          role-session-name: github-${{ github.run_id }}",
    "      - name: Test AWS access",
    "        run: aws sts get-caller-identity"
  ];
  return { commands: L.join("\n"), trustPolicy: JSON.stringify(trust, null, 2), roleArn, steps, checks: [
    "The trust policy uses StringEquals on both the audience and the exact subject.",
    "IAM rejects trust policies whose sub condition is only a wildcard; keep it exact.",
    "One OIDC provider per account serves every role; do not create duplicates.",
    "After it works, deactivate and delete any IAM user access keys the pipeline used."
  ] };
}

// ---------- Google Cloud ----------
function gcp(i, meta, subject) {
  const g = i.gcp;
  const project = ph(g.projectId, "PROJECT_ID"), num = ph(g.projectNumber, "PROJECT_NUMBER");
  const pool = ph(g.poolId, "POOL_ID"), prov = ph(g.providerId, "PROVIDER_ID");
  const ownerCond = i.subjectFormat === "immutable"
    ? `assertion.repository_owner_id == '${ph(i.ownerId, "OWNER_ID")}'`
    : `assertion.repository_owner == '${ph(i.owner, "OWNER")}'`;
  const member = `principal://iam.googleapis.com/projects/${num}/locations/global/workloadIdentityPools/${pool}/subject/${subject}`;
  const providerName = `projects/${num}/locations/global/workloadIdentityPools/${pool}/providers/${prov}`;
  const L = [
    "# Google Cloud: keyless sign-in for GitHub Actions",
    "", "# 1. Create the workload identity pool",
    `gcloud iam workload-identity-pools create ${sh(pool)} --project=${sh(project)} --location=global --display-name='GitHub Actions'`,
    "", "# 2. Create the GitHub OIDC provider, limited to your organization or user by numeric ID where possible",
    `gcloud iam workload-identity-pools providers create-oidc ${sh(prov)} \\`,
    `  --project=${sh(project)} --location=global --workload-identity-pool=${sh(pool)} \\`,
    `  --display-name='GitHub' --issuer-uri=${sh(meta.issuer)} \\`,
    `  --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id' \\`,
    `  --attribute-condition=${sh(ownerCond)}`
  ];
  if (g.access === "service-account") {
    L.push(
      "", "# 3. Let this exact subject impersonate the service account",
      `gcloud iam service-accounts add-iam-policy-binding ${sh(ph(g.serviceAccount, "SERVICE_ACCOUNT_EMAIL"))} --project=${sh(project)} \\`,
      `  --role='roles/iam.workloadIdentityUser' --member=${sh(member)}`,
      "", "# 4. Grant the service account its least-privilege role",
      `gcloud projects add-iam-policy-binding ${sh(project)} --member=${sh(`serviceAccount:${ph(g.serviceAccount, "SERVICE_ACCOUNT_EMAIL")}`)} --role=${sh(g.role || "roles/viewer")}`
    );
  } else {
    L.push(
      "", "# 3. Grant this exact subject a least-privilege role directly (no service account needed)",
      `gcloud projects add-iam-policy-binding ${sh(project)} --role=${sh(g.role || "roles/viewer")} --member=${sh(member)}`
    );
  }
  const steps = [
    "      - name: Sign in to Google Cloud",
    `        uses: ${meta.actions.gcp}`,
    "        with:",
    `          workload_identity_provider: ${providerName}`
  ];
  if (g.access === "service-account") steps.push(`          service_account: ${ph(g.serviceAccount, "SERVICE_ACCOUNT_EMAIL")}`);
  steps.push("      - name: Test Google Cloud access", `        run: gcloud projects describe ${project}`);
  return { commands: L.join("\n"), providerName, member, steps, checks: [
    "The provider's attribute condition limits tokens to your owner; Google requires a condition for GitHub.",
    "Access is granted to one exact subject, so other branches and environments are refused.",
    "Some Google Cloud products do not accept principal identifiers; use service account impersonation for those.",
    "After it works, delete any service account keys the pipeline used."
  ] };
}

function workflowYaml(i, parts) {
  const v = String(i.scopeValue || "").trim() || "main";
  const on = {
    environment: ["on:", "  workflow_dispatch:", "  push:", "    branches: [main]"],
    branch: ["on:", "  push:", `    branches: [${v}]`],
    tag: ["on:", "  push:", `    tags: [${v}]`],
    pull_request: ["on:", "  pull_request:"]
  }[i.scope] || ["on:", "  workflow_dispatch:"];
  const L = ["name: Keyless cloud sign-in", ...on, "", "permissions:", "  id-token: write   # lets the job request an OIDC token", "  contents: read", "", "jobs:", "  deploy:", "    runs-on: ubuntu-latest"];
  if (i.scope === "environment") L.push(`    environment: ${v}`);
  L.push("    steps:");
  for (const p of parts) L.push(...p.steps);
  return L.join("\n") + "\n";
}

/** Generate everything for the selected clouds. */
export function generate(input, meta) {
  const i = normalize(input);
  const subject = buildSubject(i);
  const findings = check(i, meta);
  const out = { subject, findings, ok: !findings.some((x) => x.level === "error") };
  const parts = [];
  if (i.clouds.azure) { out.azure = azure(i, meta, subject); parts.push(out.azure); }
  if (i.clouds.aws) { out.aws = aws(i, meta, subject); parts.push(out.aws); }
  if (i.clouds.gcp) { out.gcp = gcp(i, meta, subject); parts.push(out.gcp); }
  out.workflow = workflowYaml(i, parts);
  return out;
}

/** One Markdown file with everything, for download or a pull request. */
export function toMarkdown(input, meta) {
  const i = normalize(input);
  const g = generate(i, meta);
  const L = [`# Keyless GitHub Actions sign-in for ${i.owner || "OWNER"}/${i.repo || "REPO"}`, "",
    `Generated by the azCloudOps Workload Identity Federation Builder (data ${meta.dataVersion}, reviewed ${meta.lastReviewed}).`, "",
    "## Subject", "", "```", g.subject, "```", ""];
  if (g.findings.length) { L.push("## Checks", ""); g.findings.forEach((f) => L.push(`- ${f.level.toUpperCase()}: ${f.text}`)); L.push(""); }
  if (g.azure) { L.push("## Azure", "", "```bash", g.azure.commands, "```", ""); if (g.azure.credentialJson) L.push("credential.json", "", "```json", g.azure.credentialJson, "```", ""); }
  if (g.aws) L.push("## AWS", "", "```bash", g.aws.commands, "```", "", "trust-policy.json", "", "```json", g.aws.trustPolicy, "```", "");
  if (g.gcp) L.push("## Google Cloud", "", "```bash", g.gcp.commands, "```", "");
  L.push("## Workflow", "", "```yaml", g.workflow.trimEnd(), "```", "", "## Sources", "");
  meta.sources.forEach((s) => L.push(`- [${s.title}](${s.url})`));
  L.push("", "Review every command before running it, and pin actions to a full commit SHA in production.", "");
  return L.join("\n");
}
