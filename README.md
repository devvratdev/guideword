# Guideword — AI Management of Change for process plants

Guideword turns a Jira work item into a process-safety **Management of Change (MOC)**: it finds the equipment tags, gathers the plant's SOPs, HAZOP nodes, relief basis and past incidents from Confluence, and has a Rovo agent draft a HAZOP-guideword safety review where every hazard is cited to a source page. Deterministic rule floors stop the AI from ever lowering the risk, only people can sign off, and two Jira workflow validators keep the change from starting or closing until the sign-offs and pre-startup safety review (PSSR) are done.

Built on Atlassian Forge (UI Kit, Node runtime) for Codegeist 2026 · Apps for Specialized Industries. All plant data is fictional (Plant Alpha, Unit 200).

> **Not a certified safety system.** Guideword is a hackathon prototype. Its AI review is a draft that qualified people must check; it is not engineering advice, not a substitute for a HAZOP, PHA or relief-system study, and not certified for use under OSHA PSM, IEC 61511 or any other regulation. Do not rely on it to operate a real plant. See [Disclaimer](#9-disclaimer-and-trademarks).

![Guideword safety review panel: 5x5 risk matrix, AI rating versus rule floor, final risk](submission/screenshots/02-moc1-risk-matrix.png)

| | |
| --- | --- |
| ![Cited hazards, sign-offs and gates](submission/screenshots/03-moc1-hazards-gates.png) | ![Jira refuses the transition: missing sign-offs](submission/screenshots/04-validator-block.png) |
| ![MOC Register with an overdue temporary change](submission/screenshots/05-moc-register.png) | ![Setup page health check](submission/screenshots/01-setup-health.png) |

---

## 1. Install

You need a Jira Cloud site where you are a **Jira administrator**, with **Rovo active** (the setup page's health check tells you). Confluence on the same site is strongly recommended. You also need one **company-managed** Jira project; if the site has none, create one first (any business template, for example *Task tracking*). The setup page lists each project with its style.

> **Rovo is required for the full flow.** Sign-offs, the PSSR checklist and passing the gates all start from a saved AI review, so without Rovo you can test setup, the demo plant, intake, rule floors, the register and the validators *blocking*, but not sign-offs or PSSR. A brand-new free developer site may not include Rovo yet: in Atlassian Administration → **Apps**, Rovo agents come with some plans (for example the Teamwork Collection).

1. Install your own copy of the app with the steps in [section 7](#7-for-developers) (register, deploy, install). There is no shared installation link in this repository.
2. Install it on your site for **Jira**, and also for **Confluence** (a second `forge install` with `-p confluence`). Confluence is optional for the app, but the demo plant and the cited plant documents need it.
3. Accept the permissions when the Forge CLI asks.

> If you installed for Jira only: in Atlassian Administration → Apps, open Guideword and add Confluence to the installation, then reload the setup page.

## 2. Three-minute walkthrough (setup + demo plant)

1. **Jira settings (gear icon) → Marketplace apps** (called *Apps* on some sites) → in the left menu under *Apps*, **Guideword setup**.
2. **a) Health check**: all four rows should say **OK** (Jira API, Confluence, Jira administrator, Rovo).
3. **b) Targets**: pick a **company-managed** Jira project for MOCs and a Confluence space for plant knowledge → **Save targets**. Use a test project, because step 4 changes its workflow.
4. **c) Demo plant** → **Load demo plant**. In about 30 s it creates 1 parent page + 12 knowledge pages (SOPs, HAZOP nodes, PSV-205 relief sizing basis, incidents, MOC procedure) and 4 MOC work items labelled `moc`. Running it again creates nothing new; **Reset demo** deletes only what Guideword created.
5. **d) Demo mode** → turn the toggle **ON**. A yellow **DEMO MODE** badge appears. Demo mode is **OFF on every new install**. While it is on, one person may sign every role, including their own change, so a single judge can run the whole flow. In normal use the requester can never sign their own change, and each role needs the person mapped in **e) Role map**.
6. Open the first demo MOC (shown under *Demo plant*, e.g. `ABC-1` *Raise E-202 steam via FCV-207…*) and scroll to the **Guideword safety review** panel. The first time, open it from the **app actions** button next to the work item title (four-squares icon) → **Guideword safety review**.
7. Click **Run AI safety review**. Rovo chat opens with the Guideword agent and the prompt already sent. Rovo asks you to **confirm** each write ("Please review" card): confirm **save-safety-review**, then **Confirm selected** again for **create-pssr-items**.
8. The panel updates by itself. You'll see **High risk** (the AI's rating, 4×3 in our runs, plus the rule floor with its reason *"E-202, FCV-207 and C-201 are in the PSV-205 relief sizing basis"*), cited hazards (4 in our runs), 3 required sign-offs, then the PSSR subtasks (the plant template's 5 checks plus any extra items the agent proposes, up to 4) and both gates **Blocked**.
9. Sign the roles in the panel (**Sign** → confirm), then try the workflow (section 3). The project tab **MOC Register** (in the project's top tabs, or under *More*) lists every MOC with risk, gates, sign-offs and temporary expiry. One demo MOC is an **OVERDUE** temporary change.

## 3. Attach the two workflow validators (company-managed projects only)

Workflow validators can be attached only to **company-managed** (classic) workflows; team-managed projects do not support them. You need the Administer Jira permission.

1. Open your MOC project → **Project settings** (shown as *Space settings*) → **Workflows** → **Edit workflow** on the workflow used by your MOC work type.
2. If there is no **In Progress** status: **Add status** → existing status *In Progress*, then **Add Transition** from *To Do* to *In Progress* (for example "Start implementation").
3. Select the transition **into In Progress**. In the side panel under **Rules**, click **+** next to **Validate details** → choose **Guideword: authorization gate** → add it.
4. Select the transition **into Done** (the **Text** view lists every transition). If its *From statuses* has only *To Do*, add *In Progress* so started work can be closed. Add **Guideword: authorization gate** again, then **Guideword: PSSR gate**. The authorization gate is needed on Done too, because most workflows allow *To Do → Done* directly; this closes that shortcut.
5. Click **Update workflow**.
6. Test on the demo MOC: move it to *In Progress* → Jira refuses with *"Guideword: missing sign-off from Process engineer, Operations…"*. After every sign-off it is allowed. Moving it to *Done* is refused while PSSR subtasks are open (*"Guideword: 5 PSSR item(s) still open: …"*), even if someone removes their `pssr` label (Guideword also tracks the subtask keys it created), and before the checklist exists (*"PSSR checklist has not been created yet"*). If the summary or description is edited after the review, Guideword clears the sign-offs, posts an audit comment and the authorization gate blocks until the review is run again.

| Transition into | Validators |
| --- | --- |
| In Progress | Guideword: authorization gate |
| Done | Guideword: authorization gate + Guideword: PSSR gate |

Work items that are not MOCs (no label `moc` and no Guideword data), including the PSSR subtasks themselves, pass both gates, so the validators are safe on a shared workflow.

The same steps are on the setup page under **f) Validator setup guide**.

## 4. What is inside

| Piece | Forge module |
| --- | --- |
| Safety review panel on each work item | `jira:issuePanel` (UI Kit) |
| MOC Register project tab | `jira:projectPage` (UI Kit) |
| Guideword setup (health, targets, demo plant, demo mode, role map, diagnostics) | `jira:adminPage` (UI Kit) |
| Authorization gate, PSSR gate | `jira:workflowValidator` (Jira expressions) |
| JQL fields `guidewordRisk`, `guidewordTempExpiry` | `jira:entityProperty` |
| Daily temporary-change watchdog | `scheduledTrigger` |
| PSSR subtask changes → register cache | `trigger` (issue created / updated) |
| Scope edited after review → sign-offs cleared, review marked stale | `trigger` (issue updated, summary/description only) |
| Guideword agent + 5 actions (get-change-context, save-safety-review, create-pssr-items, get-gate-status, find-lessons-learned) | `rovo:agent`, `action` |
| Review playbook | `rovo:skill` |
| Read-only tools for Rovo Studio / MCP clients | `rovo:mcp` |

The single source of truth is the Jira issue property `guideword` (schema version 1). Settings live in Forge storage (KVS).

**Safety design**
- **Final risk = max(AI level, rule floor).** Floors come from fixed rules: relief devices and equipment named in a relief sizing basis, trips and interlocks (HIGH); temporary changes, alarms, chemical or material changes and equipment that is not a replacement in kind (at least MEDIUM). They can only raise the risk, so injected text cannot lower it.
- The server **re-gathers the context** when saving a review. It never trusts the agent for the floor or for citations; a hazard whose source is not a fetched page is saved as *engineering judgment*.
- **The AI never signs.** Sign-offs happen only in the panel, by people, with an audit comment from the signer. Outside demo mode, the requester cannot sign their own change and a role can be signed only by the person mapped to it in the role map.
- If the risk rises on a re-review, earlier sign-offs are cleared. Changing the intake after a review also clears them, and so does editing the summary or description: the review is marked stale and the authorization gate blocks until it is run again.
- The PSSR gate counts the subtasks Guideword created by key as well as by the `pssr` label, so removing a label never opens *Done*.
- Identity always comes from the Forge invocation context, never from action inputs or browser payloads. Every setup resolver except the read-only health check verifies the **Administer Jira** permission on the server.

## 5. Troubleshooting

| Symptom | Fix |
| --- | --- |
| Health check: **Rovo available — Fix needed**, or the panel says *Rovo is not available* | Rovo is not active on the site. In Atlassian Administration → **Apps**, check that your plan includes Rovo (on some plans it comes with the Teamwork Collection) and that it is not blocked under **AI and Rovo → Access**, then reload. Without Rovo you can still use setup, the demo plant, intake, rule floors, the register and the validators (they block until a review exists). Sign-offs and the PSSR checklist need a saved review, so they need Rovo. |
| Review cites no plant pages right after **Load demo plant** | Not expected any more: Confluence search can take minutes to index new pages, so Guideword reads its own demo pages directly until it does. **g) Context check** shows what the review will see. |
| Health check: **Confluence — Fix needed**, or *Confluence is not reachable* in the panel | Confluence isn't on the Guideword installation. Add it (see section 1). Without Confluence you can still save a Jira project in Targets; reviews then cite only *engineering judgment*, and the demo plant can't be loaded. |
| **Load demo plant** is disabled | Save both a Jira project and a Confluence space in **b) Targets**. |
| The validators don't appear in the workflow editor | The project is team-managed. Use a company-managed project. |
| The panel keeps spinning or shows a handshake timeout | A network or DNS filter is blocking `*.cdn.prod.atlassian-dev.net` (Forge UI assets). Try another network, or turn on Secure DNS in the browser. |
| **Sign** is greyed out | Hover the reason. Usually the role is mapped to someone else, you raised the change, or the review changed since you opened it (press **Refresh**). Turn on demo mode for a single-person demo. |
| *Please review* card in Rovo | That is expected: Rovo asks a person to confirm every write. Confirm each action. |

## 6. Honest limitations and scope

- **No external egress.** The app calls only Jira and Confluence REST APIs on your own site (no `permissions.external`). No Forge LLM: all AI runs in Rovo with your site's Rovo settings.
- **Preview modules.** `jira:workflowValidator`, `rovo:skill` and `rovo:mcp` are Forge **Preview** modules, and their behaviour may change. The `rovo:mcp` tools are deployed but were not exercised from an external MCP client in our testing, because Rovo Studio / MCP exposure needs extra site-admin settings.
- **Fictional data.** Plant Alpha, Unit 200, its tags, numbers, SOPs, HAZOP and incidents are invented for the demo. Guideword's review is a **draft for qualified people**, not an engineering approval.
- **Confluence is read as the app.** The context engine and the panel's relief-basis check search Confluence with the app's own permissions, limited to the knowledge space chosen in *Targets* (every space the app can see if none is chosen). Anyone who can open an MOC can therefore see titles and short excerpts of pages from that space, in the panel and through the Rovo agent, even pages restricted from them. Choose a knowledge space whose content every MOC user may read.
- **Sign-offs live in a Jira issue property.** Jira lets anyone with *Edit work item* permission write issue properties through the REST API, so a determined user could alter the stored sign-offs outside Guideword. Each sign-off also leaves an audit comment written as the signer. A production version would move approvals to app-owned storage.
- **Requester = reporter.** Guideword pins the reporter when the MOC is created, so changing the Reporter field later doesn't make the requester an allowed signer.
- **Concurrency.** Two people signing at the same moment can overwrite each other: issue properties have no version check. The second signer then sees the role as unsigned and signs again. Calling *create-pssr-items* twice at the same instant can create duplicates; sequential calls are deduplicated.
- **Temporary changes.** The daily watchdog posts at most one reminder per day per overdue MOC and skips MOCs whose status category is *Done*. An expiry can be at most 30 days ahead.
- **Scale.** The register is built for one plant (up to 500 MOCs per project; tested live with 5). The context engine caps what it sends to the agent at 100 KB, and the stored review is kept under 24 KB (Jira's limit is 32 KB).

## 7. For developers

**Prerequisites:** Node.js 22 or 24 (the manifest runtime is `nodejs24.x`; the Forge CLI warns on other versions), npm, and an Atlassian account with a Jira Cloud site you administer.

**Local checks** (no Atlassian account needed):

```bash
npm ci              # clean checkout: installs exactly what package-lock.json says
npm test            # vitest: engine, context, actions, panel, register, watchdog, HTTP layer
npm run lint        # eslint src
npm run verify:demo # only the Plant Alpha demo-data tests (tests/demo)
```

Use `npm install` instead of `npm ci` when you add or change dependencies.

**Register, deploy and install your own copy:**

```bash
npm install -g @forge/cli
forge login                                   # asks for your Atlassian email and a Forge API token
forge register                                # see the note below
forge lint
forge deploy -e development
forge install -e development -s <your-site>.atlassian.net -p jira
forge install -e development -s <your-site>.atlassian.net -p confluence
forge install --upgrade -e development -s <your-site>.atlassian.net -p jira   # after scope or permission changes in manifest.yml
```

`forge register` creates a new app under your own Atlassian account and writes its new ID into `manifest.yml` (`app.id`), replacing the ID that is committed in this repository. The committed ID belongs to the original author's app, which you cannot deploy to, so register before your first `forge deploy`. Run `forge deploy` again after every code or manifest change. Choose `-e production` instead of `development` for a production installation. Run `forge install --help` for all options.

Pure, unit-tested logic lives in `src/engine/` (tags, risk, rules, gate, scope, validate, watchdog). `tests/engine/gate.test.js` runs both validator Jira expressions from `manifest.yml` against the JavaScript mirror in hundreds of cases, so the panel, the agent and Jira always agree.

### Repository layout

| Path | What it holds |
| --- | --- |
| `manifest.yml` | Forge modules, scopes, the two validator Jira expressions |
| `src/engine/` | Pure logic: tags, risk, rule floors, gate mirror, scope hash, hazard validation, watchdog |
| `src/context/` | Context engine: Confluence CQL + page reads, related MOCs, ranking, size caps |
| `src/actions/` | The five Rovo actions |
| `src/resolvers/`, `src/frontend/` | UI Kit panel, MOC Register and setup page with their resolvers |
| `src/triggers/` | Daily watchdog, PSSR subtask trigger, scope-change trigger |
| `src/demo/` | Fictional Plant Alpha dataset and the batched demo loader |
| `src/agent/prompt.txt`, `skills/moc-safety-review/` | Agent prompt and the `rovo:skill` review playbook |
| `tests/` | Vitest suites, including the validator parity tests |
| `submission/` | Screenshots, video shot list (`VIDEO_SHOT_LIST.md`), title cards, Devpost draft |

## 8. Privacy and licence

Guideword stores data only on your own Atlassian site (issue property, comments, Forge storage) and makes no outbound calls. See [PRIVACY.md](PRIVACY.md). Code is released under the [MIT licence](LICENSE).

Third-party software: the Forge SDK packages (`@forge/*`) are licensed by Atlassian under the [Atlassian Developer Terms](https://developer.atlassian.com/platform/marketplace/atlassian-developer-terms/); the other runtime and development dependencies use MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, BlueOak-1.0.0, 0BSD, CC0-1.0 or Python-2.0 licences. None of them is copied into this repository; `npm install` fetches them. Security notes and known dependency advisories: [SECURITY.md](SECURITY.md).

## 9. Disclaimer and trademarks

- Guideword is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)). It supports, and never replaces, the judgment of qualified process-safety engineers and a plant's own MOC procedure.
- Regulatory references (OSHA 29 CFR 1910.119, OSHA 3918-08) and the Flixborough summary are cited from public sources with attribution; the HAZOP guidewords and ISA-5.1-style tag prefixes are used as common industry terms. Plant Alpha and every tag, number and document in the demo are fictional.
- Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. Guideword is an independent project built for the Atlassian Codegeist hackathon and is not affiliated with, sponsored by or endorsed by Atlassian. Screenshots show the Atlassian user interface with fictional demo data and the author's own test account.
