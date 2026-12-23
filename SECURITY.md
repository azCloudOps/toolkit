# Security policy

The web tools run entirely in the browser and make no network calls. The Federation Builder generates commands for you to review; it never runs them.

The Agent Lifecycle Audit is different: it is a command line tool that signs in to your Microsoft tenant, and it can send email and delete agents when run with `--send` or `--delete`. Tokens stay in memory. Its reports and ledger contain names and email addresses and are written only to your computer.

Please report vulnerabilities privately through GitHub private vulnerability reporting (Security tab, "Report a vulnerability"), not as public issues. In scope: script injection through inputs or data files, and generated commands that could do something other than what the page describes. Also in scope: any way to make the Agent Lifecycle Audit send a token to the wrong host, or delete an agent without a completed notice.
