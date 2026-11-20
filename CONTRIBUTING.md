# Contributing

Thank you for helping keep these tools accurate.

## Corrections

Open a "Correction" issue with a link to the primary source: vendor documentation, release notes, an official announcement or a specification. Search snippets and third-party blogs are not sources.

## Rules for the data files

- Keep `"verify": true` unless you opened the provider's documentation for this release. Name the page in your pull request.
- Use `null` when a provider has no direct equivalent, rather than forcing a weak match.
- Mark preview services with `"status": "preview"`.
- Never add an unannounced product.
- Plain language, no em dashes, brand written as azCloudOps.

## Development

```bash
npm run check
```

All tests must pass. Add a line under "Unreleased" in CHANGELOG.md.
