// Prints word counts, unit values found per page, and the CONSISTENCY TABLE for the demo dataset.
// Run: node scripts/consistency-report.mjs
import { FACTS, confluencePages, getMocItems } from '../src/demo/plantAlpha.js';
import { pageText, adfText, numbersWithUnit, checkXhtml } from '../tests/demo/helpers.js';

const pages = confluencePages.map((p) => ({ ...p, text: pageText(p.storageBody) }));

console.log('\nWORD COUNTS');
for (const p of pages) console.log(`${String(p.text.split(/\s+/).length).padStart(4)}  ${p.key}`);

console.log('\nUNIT VALUES FOUND (all pages)');
for (const unit of ['t/h', 'barg', '°C', '°C/h', 'm³/h', 'kg/h']) {
  const vals = new Set(pages.flatMap((p) => numbersWithUnit(p.text, unit)));
  console.log(`${unit.padEnd(6)} ${[...vals].join(', ')}`);
}

console.log('\nNEGATIVE CONTROLS (checker must flag these)');
console.log('bad xhtml ->', checkXhtml('<p>a & b<ul><li>x</p>'));
const moc1 = getMocItems()[0];
console.log('MOC-1 contains PSV/relief? ->', /PSV|relief/i.test(moc1.summary + adfText(moc1.descriptionAdf)));

const facts = [
  ['C-201 design pressure', FACTS.c201DesignPressure],
  ['C-201 operating pressure (overhead)', FACTS.c201OperatingPressure],
  ['C-201 overhead / bottoms temperature', `${FACTS.c201OverheadTemp} / ${FACTS.c201BottomsTemp}`],
  ['C-201 design temperature', FACTS.c201DesignTemp],
  ['PAH-210 alarm', FACTS.pah210],
  ['PAHH-211 trip (closes XV-212)', FACTS.pahh211],
  ['PSV-205 set pressure', FACTS.psv205Set],
  ['E-202 normal steam', FACTS.steamNormal],
  ['E-202 design maximum steam (governing case)', FACTS.steamDesignMax],
  ['PSV-205 required relief rate', FACTS.psv205RequiredRate],
  ['PSV-205 rated capacity', FACTS.psv205RatedCapacity],
  ['Steam covered by PSV-205 capacity', FACTS.steamCoveredByPsv],
  ['Steam header', FACTS.steamHeaderPressure],
  ['FCV-207 opening at normal steam', FACTS.fcv207OpeningAtNormal],
  ['FCV-207 trim', FACTS.fcv207Trim],
  ['TIC-206 setpoint', FACTS.tic206Setpoint],
  ['TAH-206 alarm', FACTS.tah206],
  ['Feed normal / design', `${FACTS.feedNormal} / ${FACTS.feedDesign}`],
  ['LAH-208 setpoint', `LAH-208|${FACTS.lah208}`],
  ['LAL-214 setpoint', `LAL-214|${FACTS.lal214}`],
  ['LAH-208 time to overfill', FACTS.overfillTimeFromLah208],
  ['Minimum operator response', FACTS.minOperatorResponse],
  ['GD-217 gas alarm', FACTS.gd217],
  ['Temporary change maximum', FACTS.temporaryMaxDays],
];

const where = (value) => {
  const parts = value.includes('|') ? value.split('|') : value.split(' / ');
  return pages.filter((p) => parts.every((v) => p.text.includes(v))).map((p) => p.key);
};

console.log('\nCONSISTENCY TABLE');
console.log('| Fact | Pages | Value |\n| --- | --- | --- |');
for (const [fact, value] of facts) {
  console.log(`| ${fact} | ${where(value).join(', ') || '(MOC items only)'} | ${value.replace('|', ' ')} |`);
}
const items = getMocItems();
console.log(`| MOC-1 steam change | MOC-1 | ${FACTS.steamNormal} → 4.1 t/h (+8%) |`);
console.log(`| MOC-3 expiry | MOC-3 | ${items[2].temporaryExpiry} (today − 5 days) |`);
console.log(`| MOC-4 LAH-208 change | MOC-4 | ${FACTS.lah208} → 85% |`);
