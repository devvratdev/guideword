# Guideword Privacy Policy

*Atlassian Forge app · Jira + Confluence*

Effective 2026-12-06 · App: Guideword (AI Management of Change)

## Summary

- Guideword runs entirely on Atlassian Forge. It sends no data to servers outside Atlassian and has no external network access.
- It stores Atlassian **account IDs** only. It does not store names, email addresses or avatars.
- AI features use **Rovo** under your site's own Rovo settings. Guideword does not call any other AI service.
- There are no cookies, trackers or analytics in the app.

## What the app reads

When someone opens the Guideword panel, runs a review or uses the setup page, the app reads, through Atlassian's APIs and with the permissions you granted at install:

- Jira work items in the project you choose (summary, description, labels, status, subtasks) and work items labelled `moc`.
- Confluence pages in the space you choose (plant procedures, hazard studies, relief basis, incident reports).
- The current user's account ID, and whether they are a Jira administrator.

## What the app stores

| Where | What | Personal data |
| --- | --- | --- |
| Jira issue property `guideword` on each MOC | Change type, equipment tags, safety review, risk level, hazards with source links, required roles, sign-offs with timestamps | Account ID of the requester and of each signer |
| Jira comments | One review summary per MOC, one audit comment per sign-off, daily reminders for expired temporary changes | Written as the signer or as the app |
| Forge storage (hosted by Atlassian) | Settings (project, space, demo mode), role map, IDs of demo content, gate cache, a per-user "review in progress" marker | Account IDs in the role map and in that marker |
| Confluence and Jira (demo only) | Fictional "Plant Alpha" pages and work items, created only when an admin clicks *Load demo plant* | None |

## Why

The data is used only to run the Management of Change workflow on your site: draft the safety review, enforce sign-offs by role, block workflow transitions until approvals and safety checks are done, and show the MOC Register. It is not sold, shared or used for any other purpose.

## Where it lives and how long

- All data stays in your Atlassian site and in Atlassian-hosted Forge storage, under Atlassian's data residency and security controls.
- Issue properties and comments stay on your work items until you delete them or the work items. *Reset demo* deletes everything the demo created.
- Forge storage is handled by Atlassian when the app is uninstalled, as described in Atlassian's Forge documentation.
- Forge app logs (short operational lines such as the work item key, outcome and duration; never page text, inputs or account IDs) are kept by Atlassian under its Forge terms and retention.
- Rovo conversations with the Guideword agent are stored and processed by Atlassian under its Rovo and Atlassian Intelligence terms, not by Guideword.

## Your choices

- Site admins can uninstall the app at any time from Atlassian Administration.
- Jira admins can clear the role map in *Guideword setup*, and delete issue properties or comments through Jira.
- Rovo use follows your organization's Rovo and Atlassian Intelligence settings.

## Contact

Questions or requests: use the support contact shown on the app's installation page, or open an issue in the project's GitHub repository.

---

Guideword is a Codegeist 2026 hackathon entry. All plant data in the demo is fictional. Guideword's reviews are drafts for qualified people, not engineering approvals.
