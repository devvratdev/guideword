# OSHA PSM checklist for Management of Change and PSSR

Plain-language summary of the parts of OSHA 29 CFR 1910.119 (Process Safety Management) that the Guideword review and PSSR checklist refer to. This is a working aid, not legal text; the regulation itself and the plant's own MOC procedure are the authority.

## Management of change: 1910.119(l)

| Paragraph | What it asks for | Where Guideword covers it |
| --- | --- | --- |
| (l)(1) | Written procedures to manage changes (except replacement in kind) to process chemicals, technology, equipment, procedures and facilities | The plant MOC procedure page (label `moc-procedure`) |
| (l)(2) | Before a change: technical basis, impact on safety and health, changes to operating procedures, time needed, and authorization requirements | The safety review (hazards, risk), the summary, and the required sign-offs by risk level |
| (l)(3) | Employees in operation and maintenance, and contractors, whose work is affected are informed of and trained in the change before startup | PSSR item "Train affected operators and maintenance staff …" |
| (l)(4) | Process safety information is updated when a change affects it | PSSR item "Update process safety information …", relief basis and alarm register items |
| (l)(5) | Operating procedures are updated when a change affects them | PSSR item "Update operating procedures …" |

## Pre-startup safety review: 1910.119(i)

| Paragraph | What it asks for | Where Guideword covers it |
| --- | --- | --- |
| (i)(1) | PSSR for new facilities and for modified facilities when the change requires a change in process safety information | The PSSR subtasks created by create-pssr-items |
| (i)(2) | Before hazardous chemicals are introduced: construction and equipment match design; safety, operating, maintenance and emergency procedures are in place and adequate; a PHA was done for new facilities and MOC requirements met for modified ones; training is complete | PSSR items "Pre-startup check …", "Function-test …", "Confirm … matches the specification" |

## Typical PSSR items by change type

| Change type | Extra checks |
| --- | --- |
| SETPOINT | Relief basis still valid at the new operating point; alarm and trip register updated |
| EQUIPMENT (not in kind) | Model, material and rating match the specification; inspection before startup |
| PROCEDURE | Procedure issued and trained |
| TEMPORARY | Expiry date (max 30 days at Plant Alpha) and removal plan; temporary equipment rated for full process conditions and inspected every shift |
| CHEMICAL | Safety data sheets, chemical inventory and material compatibility updated |
| CONTROL_LOGIC | Function test of the changed loop, trip or interlock |

## Replacement in kind

A replacement in kind meets the existing design specification exactly (same model or a certified equivalent, same materials, rating and function). Anything else is a change and needs an MOC, even when the part fits.

## Records

Keep the review, the sign-offs (who and when) and the closed PSSR items with the MOC. In Guideword they are the `guideword` issue property, the review comment and the `pssr` subtasks.
