# Changelog

## [Unreleased]

### Added
- Social preview images (1200x627) and Open Graph, Twitter and canonical tags on every page, so links shared on LinkedIn and other networks show a branded card.
- Agent Lifecycle Audit: a command line tool that finds orphaned and unused Copilot Studio agents across all environments, emails the owner, manager or governance contact, and deletes only after a 30-day notice period with usage checked again. Not yet run against a live tenant.
- Agent Lifecycle Audit: API calls checked against Microsoft's documentation. The Power Platform delete API is used only for Agent Builder agents, other agents are deleted as a Dataverse row, and agents on the Teams and Microsoft 365 Copilot channel need an explicit DELETE reply.

### Changed
- Autonomous Multi-Agent Utility System for Unified Knowledge: governance controls now cite the OWASP Top 10 for LLM Applications 2026 (published August 2026), which renumbered most risks. References read, for example, OWASP LLM03:2026 for Excessive Agency (LLM06 in 2025).

## [1.0.0] - 2026-11-26

Service Map data 2026.11.0, Federation Builder data 2026.11.0 and multi-agent data 2026.11.0, reviewed 2026-11-26.

### Added
- Toolkit home page linking every azCloudOps tool.
- Cloud AI Service Map: 40 capabilities across 11 categories on Azure, AWS and Google Cloud; search by current or former name; status and verify flags; 15 tracked renames; Microsoft Ignite 2026 highlights; CSV and JSON download; mobile card layout.
- Workload Identity Federation Builder: GitHub Actions to Azure (managed identity or app registration), AWS (IAM OIDC provider and role) and Google Cloud (workload identity pool, direct access or service account impersonation); name-based and immutable ID-based subjects; environment, branch, tag and pull request scopes; safety checks for wildcards, broad roles and the Google Cloud 127-byte subject limit; workflow YAML with current action versions; Markdown download.
- Autonomous Multi-Agent Utility System for Unified Knowledge: a designer for multi-agent knowledge systems. Four goals, seven source families, four patterns (single agent, supervisor with specialists, planner and researchers, curator pipeline) scored with reasons; an agent roster with role, model tier, data access and tools; three autonomy levels with approval and action limits; step, hop, time and spend limits per request; per-agent cost with editable rates; platform mapping to Azure, AWS, Google Cloud or portable open source using the Service Map; MCP, A2A and OpenTelemetry guidance; governance controls with OWASP and NIST references; evaluation metrics; Markdown, JSON agent manifest, SVG and Mermaid exports.
