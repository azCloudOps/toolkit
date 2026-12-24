# Agent Lifecycle Audit

Finds orphaned and unused Copilot Studio agents across every Power Platform environment in a tenant, asks the responsible person by email, and deletes an agent only after a 30-day notice period.

It is a command line tool for Power Platform administrators. It needs Node.js 20 or later and has no dependencies. Nothing is sent without `--send`, and nothing is deleted without `--delete`.

> Not yet run against a live tenant. The tests use a simulated one, and the API details were checked against the Microsoft pages listed below in December 2026. Start with `audit`, then try one full cycle on a disposable agent in a sandbox.

## How it decides

| Finding | Meaning | What happens |
|---|---|---|
| Unused | No conversation, edit or publish in 30 days, and transcripts are proven to work in that environment | Notice sent. No reply means deletion after 30 days |
| Quiet | No conversation seen, but transcripts could not be proven to work, or may not cover a channel the agent is published to | Notice sent. Deleted only on an explicit DELETE reply |
| Orphan, usage unknown | Owner missing or disabled, and usage could not be read | Notice sent. Deleted only on an explicit DELETE reply |
| Orphan, in use | Owner missing or disabled, but people use the agent | Reported as `reassign`. Never deleted |
| Usage unknown, owner active | No access, no Dataverse, or an Agent Builder agent | Reported only |

Notices go to the owner. If the owner account is disabled, they go to that person's manager. Otherwise they go to `fallbackContact`.

A Copilot Studio agent has one published version plus a draft, and a single version cannot be deleted on its own. The notice names the published version, and deletion removes the whole agent. If the agent is used, edited, republished or given a new contact during the notice period, the notice no longer counts.

Microsoft says conversations with "Microsoft Copilot agents" are not written to the transcript table, without defining the term. An agent on the Teams and Microsoft 365 Copilot channel is therefore deleted only on an explicit DELETE reply, whatever the settings. A published agent whose channels are not reported counts as quiet.

Every run checks all evidence again before anything is due. Managed solution agents and anything listed in `protectAgents` or `protectEnvironments` are never deleted.

## Set up

1. Register a single-tenant app in Microsoft Entra ID. Turn on "Allow public client flows". No secret is needed.
2. Add these delegated permissions and grant admin consent:

   | API | Permission | Used for |
   |---|---|---|
   | Power Platform API | `ResourceQuery.Resources.Read` | Agent inventory |
   | Power Platform API | `EnvironmentManagement.Environments.Read` | Environment names and Dataverse addresses |
   | Power Platform API | `CopilotStudio.AdminActions.Invoke` | Deleting an Agent Builder agent |
   | Dynamics CRM | `user_impersonation` | Reading agent rows and transcripts, deleting a Copilot Studio agent |
   | Microsoft Graph | `User.Read.All` | Owner status and manager |
   | Microsoft Graph | `Directory.Read.All` | Telling a deleted owner from a group or service principal |
   | Microsoft Graph | `Mail.Send` | Sending notices as the signed-in person |

3. Sign in as a Power Platform administrator who also holds the System Administrator role in each environment. Without that role, usage in that environment is reported as unknown.
4. Copy `config.example.json` to `agent-lifecycle.config.json` in the folder you run from, and fill it in.

The admin APIs accept user tokens only, so a person signs in with a device code for each run. If Conditional Access blocks device code sign-in, the tool cannot sign in.

## Use

```bash
node tools/agent-lifecycle/cli.mjs audit                     # read only: report.csv and report.json
node tools/agent-lifecycle/cli.mjs notify                    # preview the emails
node tools/agent-lifecycle/cli.mjs notify --send             # send them; the notice period starts
node tools/agent-lifecycle/cli.mjs respond --ref 1a2b3c4d5e --answer keep
node tools/agent-lifecycle/cli.mjs cleanup                   # list what is due
node tools/agent-lifecycle/cli.mjs cleanup --delete --expect 3
```

**Record replies before every cleanup.** Replies arrive in the `replyTo` mailbox and are not read automatically. A KEEP that nobody records does not stop a deletion. Check for bounced messages too, because an accepted email is not proof of delivery.

`--expect` must equal the number of agents due, so the list cannot grow between review and deletion.

`agent-lifecycle-data/` holds the reports and `ledger.json`, the record of every notice, answer and deletion. It contains names and email addresses. Keep it private, back it up, and use the same copy each time: without it, notice periods start again.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `inactiveDays` | 30 | Days without use. Dataverse removes transcripts after 30 days by default, so extend that retention before raising this, or agents will only reach "quiet" |
| `noticeDays` | 30 | Days between the email and deletion |
| `keepDays` | 180 | How long a KEEP answer lasts |
| `maxDeletesPerRun` | 25 | Refuses larger batches |
| `deleteUnverifiedOnSilence` | false | Also delete quiet agents, and orphans with unknown usage, when nobody replies, except on the Teams and Microsoft 365 Copilot channel. The email says so. This can delete an agent that is in use, so leave it off unless you accept that risk |

## Known limits

- **Expect Dataverse to refuse deleting most Copilot Studio agents.** Microsoft supports the Power Platform delete API only for Agent Builder agents, so the tool deletes other agents as a row in the Dataverse agent table. The link from an agent to its components (topics, tools, knowledge) is documented as delete "Restrict", which blocks the deletion while any component exists. Nothing is removed in that case: the tool reports the agent as not deleted, and you delete it by hand in Copilot Studio.
- Microsoft does not say whether a row delete also removes the agent's Entra identity. Check for a leftover app registration or agent identity.
- The tool checks the agent row afterwards and never records a deletion it could not confirm.
- Developer environments store no transcripts, so agents there never count as unused.
- Agent Builder conversations are not in the transcript table, so those agents are flagged only when orphaned.
- An agent used only by another agent may show no conversations of its own. The email asks about this.
- Deletion should be treated as permanent. Export the solution first if in doubt.
- Commercial cloud only.

## Sources

- [Power Platform inventory API](https://learn.microsoft.com/en-us/power-platform/admin/inventory-api)
- [Agent inventory schema](https://learn.microsoft.com/en-us/microsoft-copilot-studio/admin-agent-inventory)
- [List environments](https://learn.microsoft.com/en-us/rest/api/power-platform/environmentmanagement/environments/list-environments-for-user)
- [Delete agents with the Power Platform API](https://learn.microsoft.com/en-us/microsoft-copilot-studio/admin-api-delete) and [REST reference](https://learn.microsoft.com/en-us/rest/api/power-platform/copilotstudio/bots/delete-copilot-agent)
- [Agent component table](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/botcomponent) and [delete behavior of table relationships](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/configure-entity-relationship-cascading-behavior)
- [Transcript retention and access](https://learn.microsoft.com/en-us/microsoft-copilot-studio/admin-transcript-controls)
- [Conversation transcript table](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/conversationtranscript) and [agent table](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/bot)
- [Microsoft Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail) and [directory object](https://learn.microsoft.com/en-us/graph/api/directoryobject-get)
