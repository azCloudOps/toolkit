# azCloudOps Toolkit

Free, open-source tools for people who design, run and govern cloud and AI systems on Microsoft Azure, AWS and Google Cloud. Every tool runs entirely in your browser, sends nothing anywhere, and gets a reviewed data update every month.

**Open the toolkit: https://azcloudops.github.io/toolkit/**

| Tool | What it does |
|---|---|
| [Cloud AI Service Map](https://azcloudops.github.io/toolkit/service-map/) | The equivalent AI and cloud service on each provider, with current names, status and rename history. Search by old or new name. |
| [Workload Identity Federation Builder](https://azcloudops.github.io/toolkit/identity-federation/) | Exact commands, trust policy and workflow for keyless GitHub Actions sign-in to Azure, AWS and Google Cloud, including the immutable subject format GitHub applies to repositories created after July 15, 2026. |
| [AI Solution Blueprint](https://github.com/azCloudOps/ai-solution-blueprint) | Design an enterprise AI solution from idea to production. Separate repository. |

## How it is built

```
data/service-map.json     Service equivalents, statuses and rename history (reviewed monthly)
data/federation.json      Issuer, audiences, action versions and sources for the Federation Builder
src/service-map.js        Search, filter, CSV export and data validation
src/federation.js         Subject builder, safety checks and command generators
site/                     Page templates, shared brand styles and fonts
scripts/build.mjs         Builds dist/: one self-contained HTML file per tool
test/                     Tests for both tools and the data files
```

No dependencies. Node.js 20 or later:

```bash
npm run check     # tests and build
open dist/index.html
```

## Monthly updates

Data releases follow the azCloudOps cadence: a review issue opens on the 25th, corrections land in the last week, and a release ships on the first Tuesday of each month. Every service name stays flagged "verify" until a maintainer has checked it against the provider's documentation.

## Important

These tools are design and setup aids. Review every generated command before you run it, try it in a sandbox first, grant least privilege, and pin GitHub Actions to a full commit SHA in production. Equivalents in the Service Map are the closest match for the same job, not identical products.

## Contributing

Corrections with a link to the primary source are the most valuable contribution. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. Built and maintained by Manoj Annavajjala and the azCloudOps community. IBM Plex Sans is used under the SIL Open Font License.
