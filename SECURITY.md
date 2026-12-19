# Security

## Reporting a problem

Please do not put exploit details in a public issue. Open a GitHub issue that only says you have a security report, or use the support contact shown on the app's installation page, and we will arrange a private channel.

## Design summary

- **Identity** comes only from the Forge invocation context (`accountId`, the work item or project in `context.extension`), never from action inputs or browser payloads.
- **Permissions.** Every setup resolver checks the Jira global permission *Administer Jira* on the server. Jira reads and writes from the panel, the register and the Rovo actions run **as the user**, so Jira's own permissions apply. Confluence is read **as the app**, limited to the configured knowledge space (see README section 6). Triggers, the watchdog and the demo loader's delete fallback run as the app.
- **Queries.** Every value placed in CQL or JQL is a validated equipment tag, a validated project or space key, or a word reduced to letters, digits and hyphens.
- **AI output is untrusted.** The server re-gathers context on save, applies the deterministic rule floor (the AI can never lower the risk), keeps only citations to pages it fetched itself, and caps sizes. Text inside work items and pages is treated as data, never as instructions.
- **No egress.** The manifest declares no external fetch domains; the app calls only the Jira and Confluence REST APIs of the site it is installed on.
- **Known limitation.** The `guideword` issue property can be edited through the REST API by anyone with *Edit work item* permission; every sign-off also leaves an audit comment. A production version would move approvals to app-owned storage.

## Dependency advisories (checked 2026-12-19)

`npm audit` reports advisories in packages that come with Atlassian's own Forge SDK (`@forge/bridge`, `@forge/react` → `@atlaskit/adf-schema` → `prosemirror-view`, `markdown-it`; `@forge/api` → `@forge/manifest` → `cheerio`). npm's suggested fix is a downgrade to older SDK majors, so it is not applied. The affected code paths (rich-text editor paste handling, Markdown and HTML parsing at build time) are not used by Guideword's UI Kit frontend or its backend functions. Advisories in development tools (`vitest`, `eslint` and their dependencies) affect only local test runs, not the deployed app. Update the Forge SDK packages when Atlassian ships fixed versions.
