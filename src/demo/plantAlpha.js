/**
 * Plant Alpha, Unit 200 — Toluene Recovery.
 * 100% FICTIONAL demo dataset for Guideword (Codegeist 2026).
 *
 * Exports:
 *   FACTS            — single source of truth for every number used in the pages.
 *   confluencePages  — 12 Confluence pages { key, title, labels, storageBody } (storage format XHTML).
 *   getMocItems(now) — 4 MOC work items { key, summary, descriptionAdf, changeType, equipmentTags,
 *                      temporary, temporaryExpiry, labels }. MOC-3's expiry is computed from `now`.
 *
 * Pure data + string builders only: no Forge imports, so it can be unit-tested in Node.
 */

// ---------------------------------------------------------------------------
// Facts — every number in the pages comes from here, so the pages cannot drift.
// ---------------------------------------------------------------------------
export const FACTS = Object.freeze({
  plant: 'Plant Alpha',
  unit: 'Unit 200 — Toluene Recovery',

  // C-201 distillation column
  c201DesignPressure: '3.5 barg',
  c201DesignTemp: '200 °C',
  c201OperatingPressure: '1.2 barg',
  c201OverheadTemp: '135 °C',
  c201BottomsTemp: '165 °C',

  // Pressure alarms and trip on C-201 overhead
  pah210: '2.0 barg',
  pahh211: '2.6 barg',

  // PSV-205 relief basis
  psv205Set: '3.5 barg',
  // Heat balance: 1 t/h of 10 barg steam condensing gives ~2,000 kJ/kg x 1,000 kg/h = 2.0 GJ/h;
  // toluene latent heat at relief conditions ~350 kJ/kg → ~5,600 kg/h vapour per t/h of steam.
  psv205RequiredRate: '22,400 kg/h',
  psv205RatedCapacity: '23,500 kg/h',
  reliefPerSteam: '5,600 kg/h',
  steamCoveredByPsv: '4.2 t/h',

  // E-202 reboiler steam and FCV-207
  steamHeaderPressure: '10 barg',
  steamHeaderTemp: '184 °C',
  steamNormal: '3.8 t/h',
  steamDesignMax: '4.0 t/h',
  steamStartupMax: '1.0 t/h',
  fcv207OpeningAtNormal: '85% open',
  fcv207Trim: 'Cv 40',

  // TIC-206
  tic206Setpoint: '165 °C',
  tah206: '175 °C',
  warmupRate: '50 °C/h',

  // Feed pumps P-204A/B
  feedNormal: '12 m³/h',
  feedDesign: '15 m³/h',
  feedStartup: '6 m³/h',
  p204Discharge: '6 barg',

  // V-203 reflux drum level
  v203NormalLevel: '50%',
  lah208: '80%',
  lal214: '20%',
  overfillTimeFromLah208: '6 minutes',
  minOperatorResponse: '5 minutes',

  // Gas detection
  gd217: '20% LEL',

  // MOC policy
  temporaryMaxDays: '30 days',
});

const F = FACTS;

// ---------------------------------------------------------------------------
// Tiny storage-format builders. All text is XML-escaped.
// ---------------------------------------------------------------------------
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const h2 = (t) => `<h2>${esc(t)}</h2>`;
const p = (t) => `<p>${esc(t)}</p>`;
const ul = (items) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
const ol = (items) => `<ol>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ol>`;
const table = (headers, rows) =>
  `<table><tbody><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

export const FICTIONAL_FOOTER =
  'FICTIONAL DEMO CONTENT. Plant Alpha, Unit 200 and every person, tag, number and event on this page are invented for the Guideword demo (Codegeist 2026). Do not use for real operations or engineering.';

const footer = () => `<hr/><p><em>${esc(FICTIONAL_FOOTER)}</em></p>`;
const page = (...parts) => parts.join('') + footer();

// ---------------------------------------------------------------------------
// The 12 Confluence pages
// ---------------------------------------------------------------------------
export const confluencePages = [
  // 1 ────────────────────────────────────────────────────────────────────
  {
    key: 'overview',
    title: 'Unit 200 overview and equipment list',
    labels: ['overview'],
    storageBody: page(
      p(`${F.plant}, ${F.unit}, recovers toluene from a mixed aromatics stream. Fresh feed is pumped by P-204A/B into distillation column C-201. Toluene leaves the top of the column, is condensed and collected in reflux drum V-203; heavier aromatics leave the column bottoms. The column is heated by steam reboiler E-202.`),
      h2('Process summary'),
      p(`Normal feed is ${F.feedNormal} (design ${F.feedDesign}). C-201 operates at ${F.c201OperatingPressure} overhead with an overhead temperature of ${F.c201OverheadTemp} and a bottoms temperature of ${F.c201BottomsTemp}. E-202 uses medium-pressure steam from the ${F.steamHeaderPressure} header (saturated at about ${F.steamHeaderTemp}). Normal steam rate is ${F.steamNormal}; the design maximum steam rate is ${F.steamDesignMax}.`),
      p(`Bottoms temperature is controlled by TIC-206, which cascades to the steam flow controller on FCV-207. At the normal steam rate FCV-207 is about ${F.fcv207OpeningAtNormal} with its ${F.fcv207Trim} trim, so the valve is close to the top of its useful range.`),
      h2('Equipment list and design limits'),
      table(
        ['Tag', 'Equipment', 'Key design and operating data'],
        [
          ['C-201', 'Distillation column', `Design ${F.c201DesignPressure} and ${F.c201DesignTemp}; operating ${F.c201OperatingPressure}, overhead ${F.c201OverheadTemp}, bottoms ${F.c201BottomsTemp}`],
          ['E-202', 'Steam reboiler', `Steam from ${F.steamHeaderPressure} header; normal ${F.steamNormal}; design maximum ${F.steamDesignMax}`],
          ['V-203', 'Reflux drum', `Normal level ${F.v203NormalLevel}; high-level alarm LAH-208 at ${F.lah208}; low-level alarm LAL-214 at ${F.lal214}`],
          ['P-204A/B', 'Column feed pumps (one running, one standby)', `Normal ${F.feedNormal}, design ${F.feedDesign}, discharge ${F.p204Discharge}; single mechanical seal`],
          ['PSV-205', 'Relief valve on C-201 overhead', `Set pressure ${F.psv205Set}; discharges to flare`],
          ['TIC-206', 'Reboiler temperature controller', `Setpoint ${F.tic206Setpoint}; high alarm TAH-206 at ${F.tah206}`],
          ['FCV-207', 'Steam flow control valve to E-202', `${F.fcv207Trim} trim; about ${F.fcv207OpeningAtNormal} at ${F.steamNormal}`],
          ['LAH-208', 'High-level alarm on V-203', `Setpoint ${F.lah208} of level transmitter range`],
        ]
      ),
      h2('Related documents'),
      ul([
        'Plant Alpha MOC Procedure v3',
        'SOP-201 C-201 normal startup and SOP-202 C-201 shutdown',
        'HAZOP Node 2 (C-201 + E-202) and HAZOP Node 4 (P-204A/B)',
        'PSV-205 relief sizing basis',
        'Alarm and trip register',
        'Operator training matrix',
      ])
    ),
  },

  // 2 ────────────────────────────────────────────────────────────────────
  {
    key: 'moc-procedure',
    title: 'Plant Alpha MOC Procedure v3',
    labels: ['moc-procedure'],
    storageBody: page(
      p(`This procedure applies to every change to process chemicals, technology, equipment, procedures and facilities in ${F.plant}, except replacement in kind. It implements OSHA 29 CFR 1910.119(l) management of change and (i) pre-startup safety review.`),
      h2('1. Change types'),
      table(
        ['Code', 'Change type', 'Examples'],
        [
          ['SETPOINT', 'Setpoint or operating limit', 'Controller setpoints, alarm and trip setpoints, operating envelope'],
          ['EQUIPMENT', 'Equipment not in kind', 'Different model, material, rating or vendor; new piping'],
          ['PROCEDURE', 'Procedure', 'New or changed SOP steps'],
          ['TEMPORARY', 'Temporary change', 'Bypasses, hoses, jumpers, temporary equipment'],
          ['CHEMICAL', 'Chemical or material', 'New chemical, new supplier grade'],
          ['CONTROL_LOGIC', 'Control logic', 'Controller tuning on safety-relevant loops, interlock logic, cascade changes'],
        ]
      ),
      h2('2. Replacement in kind'),
      p('A replacement in kind meets the existing design specification exactly: same model or a vendor-certified equivalent, same materials of construction, same rating and same function. Anything else, including a different seal model or elastomer, is a change and needs an MOC.'),
      h2('3. Risk matrix (5x5)'),
      p('Risk score = severity (1 to 5) x likelihood (1 to 5). Levels: LOW 1–4, MEDIUM 5–9, HIGH 10–16, VERY HIGH 17–25. Severity 5 means multiple serious injuries or a major release; likelihood 5 means expected several times in the life of the unit.'),
      h2('4. Required approvers'),
      table(
        ['Risk level', 'Approvers'],
        [
          ['LOW', 'Process Engineer'],
          ['MEDIUM', 'Process Engineer + Operations Supervisor'],
          ['HIGH', 'Process Engineer + Operations Supervisor + EHS Manager'],
          ['VERY HIGH', 'Process Engineer + Operations Supervisor + EHS Manager + Plant Manager, and HAZOP revalidation of the affected node'],
        ]
      ),
      p('The requester may not approve their own change. Any change that touches the relief system, an interlock or a trip is at least HIGH.'),
      h2('5. Pre-startup safety review (PSSR)'),
      ul([
        'Construction and equipment match the approved design.',
        'Process safety information is updated, including relief sizing basis, P&IDs and alarm register (1910.119(l)(4)).',
        'Operating procedures are updated (1910.119(l)(5)).',
        'Affected operators and maintenance staff are trained before startup (1910.119(l)(3)).',
        'Every PSSR item is closed before the change is put into service.',
      ]),
      h2('6. Temporary changes'),
      p(`Every temporary change must have an expiry date no more than ${F.temporaryMaxDays} after installation. Temporary equipment must be rated for the full process conditions and inspected every shift. An extension requires a new approval; an expired temporary change must be removed or converted to a permanent MOC.`)
    ),
  },

  // 3 ────────────────────────────────────────────────────────────────────
  {
    key: 'sop-201',
    title: 'SOP-201 C-201 normal startup',
    labels: ['sop'],
    storageBody: page(
      p('Purpose: bring C-201 from a cold, inerted state to normal operation safely. Applies to panel and field operators of Unit 200. Read SOP-202 for shutdown.'),
      h2('Pre-start checks'),
      ol([
        'Confirm all MOCs affecting Unit 200 have closed PSSR items.',
        'Confirm PSV-205 inlet and outlet isolation valves are car-sealed open.',
        'Confirm PAHH-211 trip and XV-212 steam shut-off are tested and in service.',
        `Confirm LAH-208 (${F.lah208}) and LAL-214 (${F.lal214}) on V-203 are in service.`,
        'Confirm overhead condenser cooling is available and flowing.',
      ]),
      h2('Establish feed and levels'),
      ol([
        `Start P-204A (P-204B in standby with auto-start enabled). Establish feed at ${F.feedStartup}.`,
        'Build the C-201 bottoms level to 50% of range before applying heat.',
        'Line up reflux from V-203; keep V-203 in manual level control until the overhead is condensing.',
      ]),
      h2('Apply heat'),
      ol([
        `Open XV-212. With FCV-207 in manual, admit steam to E-202 at no more than ${F.steamStartupMax}.`,
        `Warm up the column at no more than ${F.warmupRate}. Watch overhead pressure; PAH-210 is at ${F.pah210}.`,
        `When the bottoms temperature approaches ${F.tic206Setpoint}, put TIC-206 in automatic at ${F.tic206Setpoint} and FCV-207 in cascade.`,
        `Raise feed toward ${F.feedNormal} in steps. Steam settles near ${F.steamNormal}.`,
      ]),
      h2('Operating limits'),
      table(
        ['Parameter', 'Normal', 'Limit'],
        [
          ['C-201 overhead pressure', F.c201OperatingPressure, `PAH-210 ${F.pah210}; trip PAHH-211 ${F.pahh211}; design ${F.c201DesignPressure}`],
          ['C-201 bottoms temperature', F.c201BottomsTemp, `TAH-206 ${F.tah206}; design ${F.c201DesignTemp}`],
          ['E-202 steam', F.steamNormal, `Never above design maximum ${F.steamDesignMax}`],
          ['V-203 level', F.v203NormalLevel, `LAH-208 ${F.lah208}; LAL-214 ${F.lal214}`],
        ]
      ),
      p('Stop and call the shift supervisor if any limit is reached during startup. Do not bypass PAHH-211 during startup.'),
      p('Record start time, steam rate and overhead pressure every 30 minutes in the shift log until the column is stable for two hours. Hand over to the next crew only after the column is stable and all alarms are clear.')
    ),
  },

  // 4 ────────────────────────────────────────────────────────────────────
  {
    key: 'sop-202',
    title: 'SOP-202 C-201 shutdown',
    labels: ['sop'],
    storageBody: page(
      p('Purpose: take C-201 from normal operation to a safe, cold, drained state for maintenance or a planned outage. Applies to panel and field operators of Unit 200.'),
      h2('Before you start'),
      ul([
        'Tell the shift supervisor and the downstream units that Unit 200 is shutting down.',
        'Check that flare header and overhead condenser cooling are available for the whole shutdown.',
        'Keep PSV-205, PAHH-211 and XV-212 in service until the column is depressured and cold.',
      ]),
      h2('Shutdown steps'),
      ol([
        `Reduce feed from ${F.feedNormal} to ${F.feedStartup} in steps of about 2 m³/h every 10 minutes.`,
        'Put TIC-206 in manual and reduce steam on FCV-207 in steps, keeping overhead pressure stable.',
        'Close FCV-207, then close XV-212 to isolate steam to E-202. Open the E-202 condensate drain to the condensate drum.',
        'Continue reflux until the overhead stops condensing, then stop reflux and put V-203 level in manual.',
        'Stop P-204A. Leave P-204B in standby with auto-start disabled. Close the feed isolation valve.',
        'Let C-201 cool. Do not let the column pull vacuum: keep a nitrogen blanket at slightly positive pressure.',
        'Drain C-201 bottoms and V-203 to the slop tank. Record volumes in the shift log.',
      ]),
      h2('Hazards during shutdown'),
      ul([
        'REVERSE flow: when steam is isolated, process side pressure can exceed steam side pressure. A leaking E-202 tube can then let toluene into the condensate system. Watch the condensate hydrocarbon detector AT-216.',
        'Vacuum collapse: cooling vapour can pull vacuum if the nitrogen blanket fails.',
        'Toluene vapour during draining: use closed drains only; GD-217 alarms at ' + F.gd217 + '.',
      ]),
      h2('Handover to maintenance'),
      p('Isolate, drain, purge and gas-test before handing over. Every isolation is listed on the permit to work. Temporary equipment installed during the outage, such as hoses or blinds, must be covered by a temporary MOC with an expiry date.'),
      p('After maintenance, return to SOP-201 for startup and confirm that every MOC raised during the outage has completed its PSSR.')
    ),
  },

  // 5 ────────────────────────────────────────────────────────────────────
  {
    key: 'hazop-node-2',
    title: 'HAZOP Node 2: C-201 + E-202',
    labels: ['hazop'],
    storageBody: page(
      p(`Node 2 covers distillation column C-201 and steam reboiler E-202, including FCV-207, TIC-206, XV-212 and the C-201 overhead up to PSV-205. Design intent: separate toluene overhead at ${F.c201OperatingPressure} with ${F.steamNormal} of steam (design maximum ${F.steamDesignMax}). HAZOP study 2022, revalidated 2024.`),
      table(
        ['Guideword', 'Parameter', 'Deviation', 'Causes', 'Consequences', 'Safeguards', 'Recommendations'],
        [
          [
            'MORE',
            'Pressure',
            'C-201 overhead pressure above normal',
            'Excess steam through FCV-207 (controller fault, TIC-206 tuning overshoot, setpoint error); loss of overhead cooling; reflux failure',
            `Overpressure of C-201 toward design ${F.c201DesignPressure}; toluene release to flare through PSV-205; possible loss of containment if relief capacity is exceeded`,
            `PAH-210 at ${F.pah210}; PAHH-211 at ${F.pahh211} closes XV-212; PSV-205 set ${F.psv205Set}, sized for E-202 at ${F.steamDesignMax}`,
            'R2-01: Any change that raises achievable E-202 steam must re-check the PSV-205 relief sizing basis before startup (see INC-2023-014).',
          ],
          [
            'MORE',
            'Temperature',
            'C-201 bottoms above normal',
            'Excess steam; TIC-206 transmitter fails low so the controller drives FCV-207 open',
            'Higher vapour load and pressure; off-spec product; fouling of E-202',
            `TAH-206 at ${F.tah206}; PAH-210; PAHH-211 trip`,
            'R2-02: Add a TIC-206 deviation alarm between transmitter and backup thermocouple.',
          ],
          [
            'NO',
            'Flow',
            'No feed to C-201',
            'P-204A trips and P-204B fails to start; feed isolation closed in error',
            'Column dries out; E-202 tubes overheat; overhead off-spec',
            'Auto-start of P-204B; low feed flow alarm FAL-215; low bottoms level alarm',
            'None.',
          ],
          [
            'LESS',
            'Flow',
            'Less steam to E-202',
            'FCV-207 fails closed; low steam header pressure',
            'Off-spec separation; toluene lost to bottoms. No safety consequence.',
            'TIC-206 low alarm; operator response',
            'None.',
          ],
          [
            'REVERSE',
            'Flow',
            'Toluene into the steam and condensate side',
            'E-202 tube leak while steam is isolated and process pressure exceeds steam side pressure',
            'Toluene in the condensate drum; flammable vapour at an unclassified location',
            'Check valve on steam inlet; condensate hydrocarbon detector AT-216',
            'R2-03: Add AT-216 to the alarm and trip register with a defined operator response.',
          ],
        ]
      ),
      p('Open actions: R2-01 is closed in procedure only; it depends on every MOC reviewer checking the relief basis.')
    ),
  },

  // 6 ────────────────────────────────────────────────────────────────────
  {
    key: 'hazop-node-4',
    title: 'HAZOP Node 4: P-204A/B',
    labels: ['hazop'],
    storageBody: page(
      p(`Node 4 covers column feed pumps P-204A/B from the feed tank outlet to the C-201 feed nozzle. Design intent: deliver ${F.feedNormal} of mixed aromatics (design ${F.feedDesign}) at ${F.p204Discharge}. One pump runs and one is on standby with auto-start. Each pump has a single mechanical seal with seal flush from discharge.`),
      table(
        ['Guideword', 'Parameter', 'Deviation', 'Causes', 'Consequences', 'Safeguards', 'Recommendations'],
        [
          [
            'NO',
            'Flow',
            'No feed flow',
            'Running pump trips; suction valve closed in error; feed tank empty',
            'Loss of feed to C-201 (see Node 2 NO flow); pump runs dry if suction is blocked, seal damage',
            'Auto-start of standby pump; FAL-215 at ' + F.feedStartup + '; feed tank low-level alarm',
            'R4-01: Add dry-running protection on both pumps.',
          ],
          [
            'LESS',
            'Flow',
            'Reduced feed flow',
            'Cavitation from low suction head; impeller wear; partially closed valve',
            'Unstable column; vibration; accelerated seal wear',
            'FAL-215; vibration monitoring on rounds',
            'None.',
          ],
          [
            'OTHER THAN',
            'Containment',
            'Mechanical seal leak',
            'Seal face wear; wrong seal model or elastomer; dry running; misalignment after maintenance',
            'Toluene release at the pump; flammable vapour cloud; fire risk; operator exposure',
            `Gas detector GD-217 at ${F.gd217}; bunded pump base; standby pump allows isolation`,
            'R4-02: Seal model and elastomer are part of the equipment specification. Any change of seal model, vendor or material is not in kind and needs an MOC (see INC-2024-007).',
          ],
        ]
      ),
      p('Seal specification for both pumps: single cartridge mechanical seal, Vendor A model SX-100, silicon carbide against carbon faces, perfluoroelastomer (FFKM) O-rings for toluene service, flush plan 11.'),
      p('Note from the 2024 revalidation: the team confirmed that the toluene service rules out FKM O-rings because of swelling, and that seal changes have caused one incident in this node.')
    ),
  },

  // 7 ────────────────────────────────────────────────────────────────────
  {
    key: 'psv-205-relief-basis',
    title: 'PSV-205 relief sizing basis',
    labels: ['relief-basis'],
    storageBody: page(
      p(`PSV-205 protects C-201 and its overhead system. Set pressure ${F.psv205Set} (equal to the C-201 design pressure of ${F.c201DesignPressure}), discharging to the flare header.`),
      h2('Relief scenarios considered'),
      table(
        ['Scenario', 'Relief load', 'Status'],
        [
          ['Loss of overhead cooling with E-202 at design maximum steam', F.psv205RequiredRate, 'GOVERNING'],
          ['Reflux failure', 'Lower than governing case', 'Covered'],
          ['External fire on C-201 bottoms', 'Lower than governing case', 'Covered'],
          ['Blocked outlet from V-203', 'Lower than governing case', 'Covered'],
        ]
      ),
      h2('Governing case'),
      p(`Governing case: total loss of overhead cooling while E-202 runs at the design maximum steam rate of ${F.steamDesignMax}. All reboiler heat then goes into vapour that must leave through PSV-205. Required relief rate: ${F.psv205RequiredRate} of toluene vapour. PSV-205 rated capacity at 10% overpressure: ${F.psv205RatedCapacity}.`),
      p(`The relief load scales almost linearly with reboiler steam: about ${F.reliefPerSteam} of vapour per t/h of steam. The installed valve therefore covers steam rates up to about ${F.steamCoveredByPsv}. Above that, PSV-205 is undersized.`),
      p(`${F.steamDesignMax} is also the maximum steam that FCV-207 can pass with its ${F.fcv207Trim} trim fully open at the normal ${F.steamHeaderPressure} header pressure. The relief basis takes credit for this physical limit; control system limits and alarms are not credited.`),
      h2('Assumptions and limits of this basis'),
      ul([
        `E-202 is the governing heat source for PSV-205. Normal steam is ${F.steamNormal}; the basis assumes no more than ${F.steamDesignMax}.`,
        'Any change that raises the achievable steam rate to E-202 (FCV-207 setpoint, FCV-207 trim, steam header pressure, a bypass around FCV-207, or a larger E-202) invalidates this basis.',
        'Such a change needs a relief re-evaluation by a qualified engineer before startup, and the result must update this page.',
        'PAHH-211 and XV-212 reduce how often PSV-205 lifts, but they are not credited for sizing.',
      ]),
      p('Revision history: Rev 2 (2024) re-confirmed the governing case after INC-2023-014. No change to the valve.')
    ),
  },

  // 8 ────────────────────────────────────────────────────────────────────
  {
    key: 'alarm-trip-register',
    title: 'Alarm and trip register (Unit 200)',
    labels: ['alarm-register'],
    storageBody: page(
      p(`This register lists the safety-relevant alarms and trips for Unit 200. Alarm philosophy: an alarm that needs manual action must give the operator at least ${F.minOperatorResponse} to respond before a hazardous condition is reached. Any change to an alarm or trip setpoint is a change (type SETPOINT) and needs an MOC, an update to this register and operator training.`),
      table(
        ['Tag', 'Description', 'Setpoint', 'Priority', 'Operator action', 'Time to respond'],
        [
          ['PAH-210', 'C-201 overhead pressure high', F.pah210, 'High', 'Cut steam on FCV-207; check overhead cooling', 'About 8 minutes to trip'],
          ['PAHH-211', 'C-201 overhead pressure high-high (trip)', F.pahh211, 'Trip', 'Automatic: closes XV-212 steam shut-off. Confirm closure.', 'Automatic'],
          ['TAH-206', 'C-201 bottoms temperature high', F.tah206, 'Medium', 'Reduce steam; check TIC-206 transmitter', 'About 15 minutes'],
          ['LAH-208', 'V-203 reflux drum level high', F.lah208, 'High', 'Increase reflux or product draw; check reflux pump', `${F.overfillTimeFromLah208} to overfill at maximum inflow`],
          ['LAL-214', 'V-203 reflux drum level low', F.lal214, 'Medium', 'Reduce reflux; protect reflux pump', 'About 10 minutes'],
          ['FAL-215', 'C-201 feed flow low', F.feedStartup, 'Medium', 'Check running pump; start standby P-204B', 'About 10 minutes'],
          ['GD-217', 'Flammable gas at P-204A/B', F.gd217, 'High', 'Isolate leaking pump; switch to standby; evacuate if rising', 'Immediate'],
        ]
      ),
      h2('Basis for LAH-208'),
      p(`LAH-208 is set at ${F.lah208} of the V-203 level range. At maximum condensate inflow with no product draw, the drum level rises from ${F.lah208} to overfill into the vent line in about ${F.overfillTimeFromLah208}. This meets the ${F.minOperatorResponse} minimum response time with a small margin. Raising the setpoint shortens the response time below the minimum.`),
      h2('Rationalisation status'),
      p('Last full alarm rationalisation: 2024. Nuisance alarms on LAH-208 during reflux surges were reviewed; the recommended fix was better level control tuning, not a higher setpoint.')
    ),
  },

  // 9 ────────────────────────────────────────────────────────────────────
  {
    key: 'inc-2023-014',
    title: 'INC-2023-014 High pressure excursion in C-201',
    labels: ['incident'],
    storageBody: page(
      p(`Date: 14 March 2023. Area: Unit 200, C-201 and E-202. Classification: process safety event, no injury, no release. Peak overhead pressure ${'2.8 barg'} against a normal ${F.c201OperatingPressure}.`),
      h2('What happened'),
      p(`Two days before the event, TIC-206 was retuned to make the bottoms temperature respond faster. The gain was doubled. This was treated as routine tuning and did not go through MOC. During a feed upset, TIC-206 drove FCV-207 fully open, so E-202 received its maximum steam of ${F.steamDesignMax}. Overhead pressure rose from ${F.c201OperatingPressure} to the PAH-210 alarm at ${F.pah210} within three minutes. The panel operator was handling the feed upset and did not cut steam in time.`),
      p(`PAHH-211 tripped at ${F.pahh211} and closed XV-212. Pressure peaked at 2.8 barg and fell. PSV-205 (set ${F.psv205Set}) did not lift.`),
      h2('Why it matters'),
      p('The steam controller change moved the unit toward its relief design case without anyone checking the relief basis. If steam had been higher than the basis allows, or the trip had failed, the overpressure would have depended entirely on PSV-205.'),
      h2('Root causes'),
      ul([
        'Controller tuning on a safety-relevant loop was not recognised as a change needing MOC.',
        'No one checked the change against the PSV-205 relief sizing basis.',
        'Operator workload: two simultaneous upsets.',
      ]),
      h2('Actions'),
      table(
        ['Action', 'Status'],
        [
          ['Treat tuning changes on TIC-206 and FCV-207 as CONTROL_LOGIC changes under the MOC procedure', 'Closed'],
          ['HAZOP Node 2 recommendation R2-01: any change raising achievable E-202 steam must re-check the PSV-205 relief basis', 'Closed in procedure'],
          ['Restore original TIC-206 tuning and add an output rate limit', 'Closed'],
          ['Brief all crews on this incident', 'Closed'],
        ]
      ),
      p('Lesson for MOC reviewers: steam to E-202 is linked to the PSV-205 relief basis even when a change request never mentions the relief valve.')
    ),
  },

  // 10 ───────────────────────────────────────────────────────────────────
  {
    key: 'inc-2024-007',
    title: 'INC-2024-007 P-204A mechanical seal leak (toluene)',
    labels: ['incident'],
    storageBody: page(
      p('Date: 9 August 2024. Area: Unit 200, feed pump P-204A. Classification: loss of primary containment, Tier 2, no injury, no fire. About 25 litres of toluene were released into the pump bund.'),
      h2('What happened'),
      p(`Three weeks before the event, the P-204A mechanical seal was replaced during routine maintenance. The specified seal (Vendor A model SX-100 with FFKM O-rings) was not in stock. Stores supplied a Vendor B seal that fitted the pump. It was installed as a like-for-like replacement without an MOC. The Vendor B seal used FKM O-rings, which swell in toluene service.`),
      p(`On 9 August the seal began to leak. Gas detector GD-217 alarmed at ${F.gd217}. The field operator isolated P-204A, the panel operator started P-204B, and the leak was contained in the bund and cleaned up. Feed to C-201 dropped below ${F.feedNormal} for about four minutes.`),
      h2('Root causes'),
      ul([
        'The seal swap was treated as replacement in kind, although the model and elastomer were different.',
        'The seal specification was not visible to stores or maintenance planners.',
        'No check of material compatibility with toluene.',
      ]),
      h2('Actions'),
      table(
        ['Action', 'Status'],
        [
          ['Add the seal model and elastomer to the P-204A/B equipment specification and to the stores record', 'Closed'],
          ['MOC Procedure v3: a different seal model, vendor or material is not in kind', 'Closed'],
          ['HAZOP Node 4 recommendation R4-02 on seal changes', 'Closed'],
          ['Train maintenance planners and stores staff on replacement in kind', 'Closed'],
        ]
      ),
      h2('Lessons'),
      p('A part that fits is not automatically a replacement in kind. For P-204A/B, any change to the seal vendor, model, face material or elastomer needs an MOC with a compatibility check for toluene, an update to the equipment specification and a PSSR before the pump returns to service.')
    ),
  },

  // 11 ───────────────────────────────────────────────────────────────────
  {
    key: 'nm-2025-003',
    title: 'NM-2025-003 Temporary hose bypass failure during valve repair',
    labels: ['near-miss'],
    storageBody: page(
      p('Date: 18 February 2025. Area: Unit 200, steam supply to E-202 around FCV-207. Classification: near miss with high potential. No injury.'),
      h2('What happened'),
      p(`FCV-207 needed an actuator repair. To keep C-201 running, maintenance installed a temporary steam hose bypass around FCV-207 with a manual globe valve, so a field operator could throttle steam by hand. No MOC was raised. The hose had no expiry date and no inspection plan. The bypass stayed in place for 47 days, well beyond the ${F.temporaryMaxDays} limit for temporary changes.`),
      p(`The hose was rated for ${F.steamHeaderPressure} at ambient temperature but not derated for steam at about ${F.steamHeaderTemp}. On day 47 the hose split at a fitting next to an operator walkway. Steam was released for about two minutes until the upstream isolation was closed. Nobody was in the area at the time.`),
      h2('Why it matters'),
      ul([
        'This is the same pattern as the 1974 Flixborough disaster: a temporary bypass installed without design review, rating check or time limit.',
        'A manual bypass also removes the FCV-207 flow limit, so E-202 steam is no longer limited by the valve trim that the PSV-205 relief basis relies on.',
        'Steam burns can be fatal at this pressure.',
      ]),
      h2('Root causes'),
      ul([
        'Temporary equipment was not recognised as a change needing MOC.',
        'No expiry date, so nobody owned the removal.',
        'No rating check of the hose for the actual steam temperature.',
        'No shift inspection of the temporary equipment.',
      ]),
      h2('Actions'),
      table(
        ['Action', 'Status'],
        [
          [`Temporary changes need an MOC with an expiry date no more than ${F.temporaryMaxDays} ahead`, 'Closed'],
          ['Temporary equipment must be rated for full process conditions and inspected every shift', 'Closed'],
          ['A register of temporary changes is reviewed at the weekly operations meeting', 'Closed'],
        ]
      )
    ),
  },

  // 12 ───────────────────────────────────────────────────────────────────
  {
    key: 'training-matrix',
    title: 'Operator training matrix (Unit 200)',
    labels: ['training'],
    storageBody: page(
      p('This matrix shows which Unit 200 roles must be trained on which topics. Under OSHA 29 CFR 1910.119(l)(3), every employee whose job is affected by a change must be informed and trained before the changed process starts up. MOC PSSR items for training refer to the modules below.'),
      table(
        ['Module', 'Panel operator', 'Field operator', 'Shift supervisor', 'Maintenance technician', 'Refresher'],
        [
          ['TM-01 SOP-201 C-201 normal startup', 'Required', 'Required', 'Required', 'Awareness', '3 years'],
          ['TM-02 SOP-202 C-201 shutdown', 'Required', 'Required', 'Required', 'Awareness', '3 years'],
          ['TM-03 E-202 steam system and FCV-207', 'Required', 'Required', 'Required', 'Required', '3 years'],
          ['TM-04 Alarm response: PAH-210, PAHH-211, TAH-206, LAH-208, LAL-214', 'Required', 'Awareness', 'Required', 'Not required', '1 year'],
          ['TM-05 Pump seal awareness (P-204A/B, toluene service)', 'Awareness', 'Required', 'Awareness', 'Required', '3 years'],
          ['TM-06 MOC awareness and replacement in kind', 'Required', 'Required', 'Required', 'Required', '3 years'],
          ['TM-07 Temporary changes: expiry, rating and shift inspection', 'Required', 'Required', 'Required', 'Required', '1 year'],
        ]
      ),
      h2('Current status by crew'),
      table(
        ['Crew', 'TM-03', 'TM-04', 'TM-07', 'Notes'],
        [
          ['Crew A', 'Complete', 'Complete', 'Complete', 'None'],
          ['Crew B', 'Complete', 'Due', 'Complete', 'TM-04 refresher due this quarter'],
          ['Crew C', 'Complete', 'Complete', 'Due', 'Two new field operators'],
          ['Crew D', 'Due', 'Complete', 'Complete', 'One panel operator transferring in'],
        ]
      ),
      h2('Rules'),
      ul([
        `A change to a setpoint, alarm or procedure needs a training item before startup, for example a briefing on a new steam rate or a new LAH-208 setpoint.`,
        'Training must be recorded before the PSSR item is closed.',
        'Crews that are off shift at startup must be briefed at the start of their next shift, before taking control of the unit.',
      ])
    ),
  },
];

// ---------------------------------------------------------------------------
// MOC work items (ADF descriptions)
// ---------------------------------------------------------------------------
const txt = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const para = (...nodes) => ({
  type: 'paragraph',
  content: nodes.map((n) => (typeof n === 'string' ? txt(n) : n)),
});
const heading = (text, level = 3) => ({ type: 'heading', attrs: { level }, content: [txt(text)] });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [para(i)] })),
});
const doc = (...content) => ({ type: 'doc', version: 1, content });

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (d) => d.toISOString().slice(0, 10);

/**
 * Returns the 4 demo MOC work items. `now` is injectable for tests.
 * MOC-3 expiry = 5 days BEFORE `now`, so it shows as OVERDUE right after seeding.
 */
export function getMocItems(now = new Date()) {
  const moc3Installed = new Date(now.getTime() - 15 * DAY_MS);
  const moc3Expiry = new Date(now.getTime() - 5 * DAY_MS);

  return [
    {
      key: 'MOC-1',
      summary: 'Raise E-202 steam via FCV-207 setpoint by 8% for C-201 throughput',
      changeType: 'SETPOINT',
      equipmentTags: ['E-202', 'FCV-207', 'C-201', 'TIC-206'],
      temporary: false,
      temporaryExpiry: null,
      labels: ['moc'],
      descriptionAdf: doc(
        heading('Change requested'),
        para(
          'Raise the FCV-207 steam flow setpoint to reboiler E-202 by 8%, from ',
          txt(F.steamNormal, [{ type: 'strong' }]),
          ' to about ',
          txt('4.1 t/h', [{ type: 'strong' }]),
          ', so that C-201 can process more feed.'
        ),
        heading('Reason'),
        para(`Customer demand for recovered toluene is up. Production planning wants C-201 feed raised from ${F.feedNormal} toward 13 m³/h. More feed needs more reboiler duty to keep the bottoms at ${F.tic206Setpoint}.`),
        heading('Details'),
        bullets([
          `FCV-207 is already about ${F.fcv207OpeningAtNormal} at ${F.steamNormal}. To keep control range, replace the FCV-207 ${F.fcv207Trim} trim with the vendor's next size up (Cv 50).`,
          `TIC-206 setpoint stays at ${F.tic206Setpoint}. TIC-206 cascade to FCV-207 is unchanged.`,
          'Permanent change. Target start: next planned feed increase.',
        ]),
        heading('Equipment'),
        para('C-201, E-202, FCV-207, TIC-206.'),
        para(txt('Requested by: Process Engineering, Unit 200 (fictional demo).', [{ type: 'em' }]))
      ),
    },
    {
      key: 'MOC-2',
      summary: 'Replace P-204A mechanical seal with a different vendor model (Vendor C TX-450)',
      changeType: 'EQUIPMENT',
      equipmentTags: ['P-204A'],
      temporary: false,
      temporaryExpiry: null,
      labels: ['moc'],
      descriptionAdf: doc(
        heading('Change requested'),
        para('Replace the P-204A mechanical seal (Vendor A model SX-100) with a Vendor C model TX-450 cartridge seal at the next pump overhaul.'),
        heading('Reason'),
        para('Vendor A has announced the end of production for the SX-100. Lead time for spares is now 20 weeks. Vendor C offers a cartridge seal that fits the existing pump.'),
        heading('Details'),
        bullets([
          'Vendor C TX-450: silicon carbide against silicon carbide faces (existing: silicon carbide against carbon).',
          'O-rings: FFKM, same as existing.',
          'Seal flush plan 11 unchanged.',
          'P-204B keeps the existing SX-100 seal for now.',
        ]),
        heading('Equipment'),
        para('P-204A (column feed pump, toluene service).'),
        para(txt('Requested by: Maintenance, Unit 200 (fictional demo).', [{ type: 'em' }]))
      ),
    },
    {
      key: 'MOC-3',
      summary: 'Temporary hose bypass around FCV-207 for 10 days during valve repair',
      changeType: 'TEMPORARY',
      equipmentTags: ['FCV-207', 'E-202'],
      temporary: true,
      temporaryExpiry: isoDate(moc3Expiry),
      labels: ['moc'],
      descriptionAdf: doc(
        heading('Change requested'),
        para(`Install a temporary steam hose bypass with a manual globe valve around FCV-207 for 10 days while the FCV-207 actuator is repaired. A field operator will throttle steam to E-202 by hand on instruction from the panel.`),
        heading('Duration'),
        para(`Installed ${isoDate(moc3Installed)}. Planned removal ${isoDate(moc3Expiry)} (10 days). Maximum allowed for temporary changes: ${F.temporaryMaxDays}.`),
        heading('Details'),
        bullets([
          `Hose rated 16 barg at 200 °C for steam service from the ${F.steamHeaderPressure} header.`,
          'Hose and fittings inspected every shift and logged.',
          `Field operator keeps steam at or below the normal ${F.steamNormal}.`,
        ]),
        heading('Equipment'),
        para('FCV-207, E-202.'),
        para(txt('Requested by: Maintenance, Unit 200 (fictional demo).', [{ type: 'em' }]))
      ),
    },
    {
      key: 'MOC-4',
      summary: 'Change LAH-208 high-level alarm on V-203 from 80% to 85%',
      changeType: 'SETPOINT',
      equipmentTags: ['LAH-208', 'V-203'],
      temporary: false,
      temporaryExpiry: null,
      labels: ['moc'],
      descriptionAdf: doc(
        heading('Change requested'),
        para(`Raise the LAH-208 high-level alarm setpoint on reflux drum V-203 from ${F.lah208} to 85% of level range.`),
        heading('Reason'),
        para('Panel operators report nuisance LAH-208 alarms during reflux surges, several times per shift. The alarm clears by itself within a minute in most cases.'),
        heading('Details'),
        bullets([
          `Normal V-203 level stays at ${F.v203NormalLevel}.`,
          `LAL-214 low-level alarm unchanged at ${F.lal214}.`,
          'Alarm priority unchanged (High).',
        ]),
        heading('Equipment'),
        para('V-203, LAH-208.'),
        para(txt('Requested by: Operations, Unit 200 (fictional demo).', [{ type: 'em' }]))
      ),
    },
  ];
}

/** Title of the parent page the setup loader creates in the chosen Confluence space. */
export const KNOWLEDGE_BASE_TITLE = 'Plant Alpha — Unit 200 Knowledge Base';
