# Guideword: video shot list (target 4:40, hard limit 5:00)

Site: **https://your-site.atlassian.net**, project **GWP** (Guideword Prod Test), Confluence space **GWP**, **production** install only (the development copy was uninstalled on 2026-12-07, so every Guideword item now appears once).

## Recording keys (fresh as of 2026-12-07, after the final Reset demo + Load demo plant)

| Demo item | Key | Summary | State now |
| --- | --- | --- | --- |
| MOC-1 (hero) | **GWP-46** | Raise E-202 steam via FCV-207 setpoint by 8% for C-201 throughput | To Do, no review, no subtasks, no comments |
| MOC-2 | **GWP-47** | Replace P-204A mechanical seal with a different vendor model (Vendor C TX-450) | fresh |
| MOC-3 (temporary) | **GWP-48** | Temporary hose bypass around FCV-207 for 10 days during valve repair | fresh, expiry 2026-12-01, so OVERDUE |
| MOC-4 | **GWP-49** | Change LAH-208 high-level alarm on V-203 from 80% to 85% | fresh |

GWP holds exactly these 4 MOCs; the old test items (GWP-12..17, GWP-31..36) were deleted. The PSSR subtasks for GWP-46 will get the next free keys (expected **GWP-50 onwards**). Read the exact keys off the panel; don't type them from this sheet.

> If you **Reset demo + Load demo plant** again before recording, every key changes. Then MOC-1..4 = the four keys shown under *c) Demo plant* on the setup page, in order. Use them in place of GWP-46..49 below.

> The daily watchdog posts **one** reminder comment per day on GWP-48 (overdue). By recording day it may have one or more "Guideword reminder" comments. That's expected and fine on camera.

## Pre-flight (5 min, before pressing Record)

1. Chrome: a clean profile or window. **Zoom 110%** (Ctrl and + once, on the atlassian.net tab). Collapse the Jira left sidebar (top-left icon).
2. Open these tabs in order:
   - T1 `submission/video-cards.html` (press F11 for full screen; ← → switch cards).
   - T2 https://your-site.atlassian.net/wiki/spaces/GWP (the Plant Alpha knowledge base: PSV-205 relief sizing basis, HAZOP Node 2, INC-2023-014).
   - T3 https://your-site.atlassian.net/browse/GWP-46
   - T4 https://your-site.atlassian.net/browse/GWP-48
   - T5 MOC Register: GWP project → tab **MOC Register** (or *More* → MOC Register).
3. On T3 and T4, open the panel once *before* recording: app actions (four-squares icon under the title) → **Guideword safety review**. The panel then stays on the work item. This changes no Guideword data. The menu also lists two "Guideword spike" entries from old spike apps; this way they never appear on camera.
4. Check that **DEMO MODE** shows on the panel (setup page → d) Demo mode ON).
5. Close the Rovo side panel if it's open. Clear notifications.

## Shot list

Timestamps are for the final cut. Real waiting (the Rovo agent takes about 40–60 s) is **cut or sped up 2×** in editing. Captions are on-screen text added in the editor (burned in), lower third, max about 8 words.

| # | Time | Screen + exact clicks | Must be visible | On-screen caption | Voiceover (English, exact) |
| --- | --- | --- | --- | --- | --- |
| 1 | 0:00–0:20 | T1, card 1 (black, "Flixborough, England · 1 June 1974"). Hold. | Card text + HSE source line | *(card is the caption)* | "In 1974, a chemical plant at Flixborough installed a temporary bypass pipe. No drawing, no full assessment, no pressure test. It ruptured, and 28 workers were killed." |
| 2 | 0:20–0:45 | 0:20–0:32: T1 → card 2 (OSHA). 0:32–0:45: T2 Confluence space GWP; click **PSV-205 relief sizing basis**, scroll 2 s, then **HAZOP Node 2: C-201 + E-202**, then **INC-2023-014 High pressure excursion in C-201** (about 4 s each). | OSHA card with source; then three real plant documents | "Plant knowledge lives in scattered documents" | "Decades later, OSHA's refinery inspections still found management of change among the five most-cited process safety areas — including alarm setpoint changes and temporary changes with no defined time limit." |
| 3 | 0:45–1:00 | T1 → card 3 (Guideword title). | Title card | "Guideword · built on Atlassian Forge" | "I'm Devvrat, a chemical engineering student at IIT BHU. Guideword is an AI safety reviewer for plant changes, inside Jira and Confluence." |
| 4a | 1:00–1:20 | T3 **GWP-46**. Show the description: highlight "3.8 t/h to about 4.1 t/h". Scroll to the **Guideword safety review** panel (not reviewed yet): tags E-202, FCV-207, C-201 (+ TIC-206), **Rule floor: High** with the reason. | Description has **no** "PSV-205"; panel shows floor High + reason "…are in the PSV-205 relief sizing basis" | "The request never mentions PSV-205" | "The request never mentions PSV-205." |
| 4b | 1:20–1:45 | Click **Run AI safety review**. The Rovo side panel opens with the **Guideword** agent and *Review MOC GWP-46* already sent. Show the agent calling its tools (get-change-context, find-lessons-learned). (Speed up 2×.) | Rovo panel, agent name "Guideword", tool calls | "Rovo agent reads SOPs, HAZOP, relief basis, incidents" | "Guideword finds that E-202 is the governing case in PSV-205's relief sizing basis." |
| 4c | 1:45–2:00 | Rovo card **Please review → Save safety review** → **Confirm selected**. Then the second card **Create PSSR items** → **Confirm selected** again. | Both confirm cards; the agent's one-line "I will save a HIGH risk review with …" | "Every write needs a human confirm" | "A deterministic rule sets the floor at HIGH: AI can raise a risk, but never lower it below the floor." |
| 4d | 2:00–2:15 | Close Rovo (X). Panel has refreshed by itself (after the PSSR card it shows *Guideword created the PSSR checklist*): **High risk**, 5×5 matrix with cell **12** outlined, *AI assessment / Rule floor* with its reason (*E-202, FCV-207 and C-201 are in the PSV-205 relief sizing basis*) */ Final risk*, **Hazards (n) — n of n cited to plant documents**; click one source link (PSV-205 relief sizing basis) to show it opens the page, then come back. Scroll to **Sign-offs 0 of 3** and **PSSR 0/n**. | Matrix, citations, sign-offs, PSSR subtasks | "Every hazard cited to a plant document" | "Every hazard links straight back to the plant's own HAZOP, SOP, or relief sizing basis—never a hallucinated source." |
| 5a | 2:15–2:30 | Status button **To Do** → **Start implementation**. Red flag: *Transition failed — Guideword: missing sign-off from Process engineer, Operations, EHS. Sign in the Guideword safety review panel.* Status stays To Do. | The Jira error flag, readable | "Jira workflow validator blocks the change" | "The workflow is the interlock." |
| 5b | 2:30–2:45 | Panel → **Sign-offs**: **Sign** (Process engineer) → **Sign** in the dialog; repeat for **Operations** and **EHS** → "3 of 3 signed". (Speed up 2×; DEMO MODE badge visible.) | Sign dialog once, then 3 of 3 | "Demo mode: one person signs all roles" | "Jira refuses the move until the review, every required sign-off and every PSSR item are done." |
| 5c | 2:45–3:00 | **To Do → Start implementation** → status **In Progress** ✓. Then **In Progress → Done** → flag *Guideword: n PSSR item(s) still open: GWP-50, … Complete them before Done.* | Allowed move, then the PSSR block message | "PSSR gate: Done stays locked" | "AI drafts; only humans approve." |
| 6a | 3:00–3:15 | T4 **GWP-48**. Panel shows the red **OVERDUE** banner (*Expired on 2026-12-01 …*), floor at least MEDIUM. | Red banner + expiry date | "Temporary change past its expiry" | "Flixborough's pipe was temporary." |
| 6b | 3:15–3:30 | T5 **MOC Register** (refresh first). KPI tiles: **Overdue temporary = 1** (red). Table (sorted by risk, with a **Status** column) row **GWP-48 → OVERDUE, N days overdue (expired 2026-12-01)**; GWP-46 shows High and In Progress gates. Optional: Risk filter → High. | Red KPI tile + OVERDUE lozenge | "MOC Register: every change, one page" | "Guideword puts an expiry on every temporary change and flags it the day it runs out." |
| 7 | 3:30–3:50 | **Ask Rovo** (top bar) → choose agent **Guideword** → type *What happened last time we changed P-204A?* → Enter. The agent calls **find-lessons-learned** and answers with INC-2024-007 (P-204A seal leak) and MOC GWP-47, with links. (Speed up.) | Tool call + answer with links | "Same read-only tools are exposed via rovo:mcp" | "The same tools are exposed over MCP, so engineers can ask from any AI client." |
| 8 | 3:50–4:20 | T1 → card 4 (architecture). Hold; optionally zoom 10% slowly in the editor. | All three layers readable | *(card is the caption)* | "Built on Forge: a Rovo agent with five actions, a reusable skill, MCP tools, two workflow validators, triggers and a register. Nothing leaves Atlassian." |
| 9 | 4:20–4:40 | T1 → card 5 (closing). | Closing line + name | *(card is the caption)* | "Every plant change, checked against everything the plant already knows. Guideword." |

**Shot 7 honesty note.** We have not yet called the `rovo:mcp` tools from an external MCP client (Rovo Studio / MCP exposure needs extra site-admin settings). Shot 7 therefore shows the **same action** (`find-lessons-learned`) through the Guideword Rovo agent, and the caption says the tools are *exposed* via rovo:mcp. If you get an external MCP client working before recording, film that instead and change the caption to "Asked from an MCP client".

**Length check.** 9 shots, 4:40 total. If the cut runs long, trim the pauses in 4d first, then 2 (Confluence montage). Never cut 5a (validator block) or 6b (OVERDUE). They are the proof.

## After recording: reset for judges (optional)

Shot 5 moves GWP-46 to In Progress. Judges use their own site, so nothing needs restoring. If you want to re-record: setup page → **Reset demo** → **Load demo plant** (new keys appear under *c) Demo plant*).

## OBS checklist (5 points)

1. **Output 1080p, 30 fps.** Settings → Video: Base and Output **1920×1080**, FPS **30**. Settings → Output: recording format **MP4** (or MKV, then Remux to MP4), encoder hardware (NVENC/QuickSync) or x264, rate control **CBR 8,000–12,000 Kbps**. Capture source: **Window Capture → Chrome** (not the full desktop, so the terminal and other apps never show).
2. **Browser at 110% zoom, clean viewport.** Ctrl and + once on atlassian.net (Chrome remembers it per site). Bookmarks bar hidden (Ctrl+Shift+B). Only the five tabs above open. Jira sidebar collapsed. No extension icons or profile pop-ups. Full screen with F11 for the cards (T1).
3. **Notifications off.** Windows **Do Not Disturb** on (Focus Assist → Alarms only). Close WhatsApp, Gmail, Slack and Teams tabs. Jira bell badge: open it once and mark all read before recording.
4. **No copyrighted music.** Voice only is safest. If you add music, use only a royalty-free track you hold the rights to (for example the YouTube Audio Library "no attribution required"), at −25 dB under the voice. No third-party logos besides what the Atlassian UI itself shows.
5. **Audio check.** Record 10 s of silence and 10 s of speech first. Mic peaks at **−12 to −6 dB** in the OBS mixer, never red. Add Noise Suppression (RNNoise) and a Limiter at −1 dB on the mic. Play it back on headphones before the real take. Read the voiceover from this sheet on a second screen or phone, not from a window OBS is capturing.

## Final checks before upload

- Duration ≤ 5:00 (target 4:40). English voice and captions. Upload as **Public** on YouTube (not Unlisted) and paste the link into Devpost.
- Watch once at full screen: every key, error message and OVERDUE lozenge readable at 1080p.
