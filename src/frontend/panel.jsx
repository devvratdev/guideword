import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DatePicker,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  Textfield,
  Toggle,
  Tooltip,
  User,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

/**
 * Guideword safety review — Jira issue panel (UI Kit).
 * States: NOT_MOC → INTAKE → READY → REVIEWED, plus friendly error states.
 * All data comes from ONE resolver call (panelGetState); every rule is enforced on the server.
 */

const AGENT = { type: 'forge', agentKey: 'guideword-agent', agentName: 'Guideword' };
const POLL_MS = 4000;
const POLL_LIMIT_MS = 120000;
// After the review is saved, keep watching (slower) until create-pssr-items stamps pssrUpdatedAt,
// so the PSSR list and the gate status refresh by themselves (the user confirms a second card in Rovo).
const PSSR_POLL_MS = 5000;
const PSSR_FOLLOW_MS = 180000;
const TEMP_MAX_DAYS = 30;

const CHANGE_TYPES = [
  { value: 'SETPOINT', label: 'Setpoint or operating limit' },
  { value: 'EQUIPMENT', label: 'Equipment (not in kind)' },
  { value: 'PROCEDURE', label: 'Procedure' },
  { value: 'TEMPORARY', label: 'Temporary change' },
  { value: 'CHEMICAL', label: 'Chemical or material' },
  { value: 'CONTROL_LOGIC', label: 'Control logic' },
];
const changeTypeLabel = (v) => CHANGE_TYPES.find((c) => c.value === v)?.label ?? 'Not set';

const RISK = {
  LOW: { label: 'Low risk', appearance: 'success', bold: false },
  MEDIUM: { label: 'Medium risk', appearance: 'warning', bold: false },
  HIGH: { label: 'High risk', appearance: 'danger', bold: false },
  VERY_HIGH: { label: 'Very high risk', appearance: 'danger', bold: true },
};
const levelOf = (score) => (score <= 4 ? 'LOW' : score <= 9 ? 'MEDIUM' : score <= 16 ? 'HIGH' : 'VERY_HIGH');

const TAG_RE = /^[A-Z]{1,4}-\d{2,5}[A-Z]?$/;
const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (day, n) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000));

const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
};

// ---------------------------------------------------------------------------
// Styles (tokens only)
// ---------------------------------------------------------------------------

const sectionStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const hazardStyle = xcss({
  borderLeftColor: 'color.border.bold',
  borderLeftStyle: 'solid',
  borderLeftWidth: 'border.width.selected',
  paddingInlineStart: 'space.150',
});

const CELL_BG = {
  LOW: 'color.background.accent.green.subtler',
  MEDIUM: 'color.background.accent.yellow.subtler',
  HIGH: 'color.background.accent.orange.subtler',
  VERY_HIGH: 'color.background.accent.red.subtler',
};
const CELL_BG_SELECTED = {
  LOW: 'color.background.accent.green.bolder',
  MEDIUM: 'color.background.accent.yellow.bolder',
  HIGH: 'color.background.accent.orange.bolder',
  VERY_HIGH: 'color.background.accent.red.bolder',
};
const cellBase = { width: '36px', textAlign: 'center', borderRadius: 'border.radius' };
const CELL = Object.fromEntries(Object.entries(CELL_BG).map(([k, bg]) => [k, xcss({ ...cellBase, backgroundColor: bg })]));
const CELL_SELECTED = Object.fromEntries(
  Object.entries(CELL_BG_SELECTED).map(([k, bg]) => [
    k,
    xcss({ ...cellBase, backgroundColor: bg, borderColor: 'color.border.bold', borderStyle: 'solid', borderWidth: 'border.width.selected' }),
  ])
);
const axisStyle = xcss({ width: '20px', textAlign: 'center' });
const axisWideStyle = xcss({ width: '36px', textAlign: 'center' });

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

const Section = ({ title, aside, children }) => (
  <Box xcss={sectionStyle}>
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall" as="h3">
          {title}
        </Heading>
        {aside || null}
      </Inline>
      {children}
    </Stack>
  </Box>
);

const RiskLozenge = ({ level }) => {
  const r = RISK[level];
  if (!r) return null;
  return (
    <Lozenge appearance={r.appearance} isBold={r.bold}>
      {r.label}
    </Lozenge>
  );
};

const DemoBadge = () => (
  <Tooltip content="Demo mode is on: the requester may sign and role mapping is not enforced. Turn it off in Guideword setup.">
    <Lozenge appearance="moved" isBold>
      DEMO MODE
    </Lozenge>
  </Tooltip>
);

const statusAppearance = (category) => (category === 'done' ? 'success' : category === 'indeterminate' ? 'inprogress' : 'default');

const Subtle = ({ children }) => (
  <Text size="small" color="color.text.subtle">
    {children}
  </Text>
);

/** True only for absolute https URLs (never javascript:, data: or relative tricks). */
const isSafeHref = (url) => typeof url === 'string' && /^https:\/\/[^\s/]+/i.test(url.trim());

// ---------------------------------------------------------------------------
// Temporary banner
// ---------------------------------------------------------------------------

const TemporaryBanner = ({ temporary }) => {
  if (!temporary) return null;
  if (temporary.closed) {
    return (
      <SectionMessage appearance="information" title="Temporary change (MOC closed)">
        <Text>{`This MOC is closed${temporary.expiry ? `; its approved expiry was ${temporary.expiry}` : ''}. Guideword sends no more expiry reminders.`}</Text>
      </SectionMessage>
    );
  }
  if (temporary.missingExpiry) {
    return (
      <SectionMessage appearance="warning" title="Temporary change without an expiry date">
        <Text>Every temporary change needs an expiry date no more than 30 days ahead. Edit the intake to add one.</Text>
      </SectionMessage>
    );
  }
  if (temporary.overdue) {
    const days = Math.abs(temporary.daysLeft);
    return (
      <SectionMessage appearance="error" title="OVERDUE temporary change">
        <Text>{`Expired on ${temporary.expiry} (${days} day${days === 1 ? '' : 's'} ago). Remove it now, or raise a new MOC to make it permanent.`}</Text>
      </SectionMessage>
    );
  }
  const d = temporary.daysLeft;
  return (
    <SectionMessage appearance={d <= 3 ? 'warning' : 'information'} title="Temporary change">
      <Text>{d === 0 ? `Expires today (${temporary.expiry}).` : `${d} day${d === 1 ? '' : 's'} left — expires on ${temporary.expiry}.`}</Text>
    </SectionMessage>
  );
};

// ---------------------------------------------------------------------------
// State 1 — not an MOC
// ---------------------------------------------------------------------------

const NotMoc = ({ data, busy, onMakeMoc }) => (
  <Box xcss={sectionStyle}>
    <Stack space="space.150">
      <Text weight="semibold">Is this a change to the plant?</Text>
      <Text>
        Guideword turns this work item into a Management of Change (MOC): it finds the equipment, drafts a HAZOP-style safety
        review with sources, and tracks sign-offs and the pre-startup safety review.
      </Text>
      {(data.detectedTags || []).length > 0 && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Subtle>Equipment found:</Subtle>
          <TagGroup>
            {(data.detectedTags || []).map((t) => (
              <Tag key={t} text={t} color="blueLight" />
            ))}
          </TagGroup>
        </Inline>
      )}
      <Inline>
        <Button appearance="primary" onClick={onMakeMoc} isDisabled={busy}>
          {busy ? 'Making it an MOC…' : 'Make this an MOC'}
        </Button>
      </Inline>
    </Stack>
  </Box>
);

// ---------------------------------------------------------------------------
// State 2 — intake form
// ---------------------------------------------------------------------------

const IntakeForm = ({ data, onSaved, onCancel }) => {
  const initial = data.intake || {};
  const today = isoDay();
  const maxDay = addDays(today, TEMP_MAX_DAYS);
  const [changeType, setChangeType] = useState(initial.changeType || null);
  const [tags, setTags] = useState(initial.equipmentTags || []);
  // Uncontrolled field (J-12): the typed text lives in a ref, never round-trips through state on
  // every keystroke (that dropped and reordered fast keystrokes). A new key remounts it empty.
  const newTagRef = useRef('');
  const [tagFieldKey, setTagFieldKey] = useState(0);
  const [tagError, setTagError] = useState(null);
  const [temporary, setTemporary] = useState(initial.temporary === true);
  const [expiry, setExpiry] = useState(initial.temporaryExpiry || '');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  const isTemporary = temporary || changeType === 'TEMPORARY';

  const addTag = () => {
    const t = String(newTagRef.current ?? '').trim().toUpperCase().replace(/[‐-―−]/g, '-');
    if (!t) {
      setTagError(null);
      return;
    }
    if (!TAG_RE.test(t)) {
      setTagError('Use an equipment tag such as C-201, P-204A or PSV-205.');
      return;
    }
    if (!tags.includes(t)) setTags([...tags, t]);
    newTagRef.current = '';
    setTagFieldKey((k) => k + 1);
    setTagError(null);
  };

  const removeTag = (t) => setTags((list) => list.filter((x) => x !== t));

  const save = async () => {
    const local = {};
    if (!changeType) local.changeType = 'Choose a change type.';
    if (isTemporary && !expiry) local.temporaryExpiry = 'A temporary change needs an expiry date.';
    else if (isTemporary && (expiry < today || expiry > maxDay)) {
      local.temporaryExpiry = `Choose a date from ${today} to ${maxDay} (max ${TEMP_MAX_DAYS} days).`;
    }
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await invoke('panelSaveIntake', {
        intake: { changeType, equipmentTags: tags, temporary: isTemporary, temporaryExpiry: isTemporary ? expiry : null },
      });
      if (res?.ok) {
        onSaved(res);
      } else {
        setErrors(res?.fieldErrors || {});
        setSaveError(res?.error || 'Could not save the intake.');
      }
    } catch {
      setSaveError('Could not reach Guideword. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const selected = CHANGE_TYPES.find((c) => c.value === changeType) || null;

  return (
    <Section title="Change intake" aside={<Subtle>Step 1 of 3</Subtle>}>
      <Text>Tell Guideword what kind of change this is. The safety review and the minimum risk level depend on it.</Text>
      {data.review && (
        <SectionMessage appearance="warning">
          <Text>Changing the intake after the review clears all sign-offs. Run the AI safety review again afterwards.</Text>
        </SectionMessage>
      )}

      <Stack space="space.050">
        <Label labelFor="gw-change-type">Change type (required)</Label>
        <Select
          id="gw-change-type"
          inputId="gw-change-type"
          options={CHANGE_TYPES}
          value={selected}
          placeholder="Choose a change type"
          isInvalid={!!errors.changeType}
          onChange={(opt) => {
            const v = opt ? opt.value : null;
            setChangeType(v);
            setErrors((e) => ({ ...e, changeType: undefined }));
            if (v === 'TEMPORARY') setTemporary(true);
          }}
        />
        {errors.changeType && (
          <Text size="small" color="color.text.danger">
            {errors.changeType}
          </Text>
        )}
      </Stack>

      <Stack space="space.050">
        <Label labelFor="gw-new-tag">Equipment tags</Label>
        {tags.length > 0 ? (
          <TagGroup>
            {tags.map((t) => (
              <Tag key={t} text={t} color="blueLight" isRemovable removeButtonLabel={`Remove ${t}`} onAfterRemoveAction={() => removeTag(t)} />
            ))}
          </TagGroup>
        ) : (
          <Subtle>No equipment tags found in the summary or description. Add the tags this change touches.</Subtle>
        )}
        <Inline space="space.100" alignBlock="center">
          <Textfield
            key={`gw-new-tag-${tagFieldKey}`}
            id="gw-new-tag"
            width="small"
            placeholder="e.g. TIC-206"
            defaultValue=""
            isInvalid={!!tagError}
            onChange={(e) => {
              newTagRef.current = e.target.value;
              // J-18: the error disappears as soon as the user edits or empties the field.
              if (tagError) setTagError(null);
              if (errors.equipmentTags) setErrors((x) => ({ ...x, equipmentTags: undefined }));
            }}
          />
          <Button iconBefore="add" onClick={addTag}>
            Add tag
          </Button>
        </Inline>
        {(tagError || errors.equipmentTags) && (
          <Text size="small" color="color.text.danger">
            {tagError || errors.equipmentTags}
          </Text>
        )}
      </Stack>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Toggle
          id="gw-temporary"
          isChecked={isTemporary}
          isDisabled={changeType === 'TEMPORARY'}
          onChange={() => setTemporary(!temporary)}
        />
        <Label labelFor="gw-temporary">Temporary change (hoses, bypasses, jumpers, temporary equipment)</Label>
        {changeType === 'TEMPORARY' && <Subtle>Always on for this change type.</Subtle>}
      </Inline>

      {isTemporary && (
        <Stack space="space.050">
          <Label labelFor="gw-expiry">{`Expiry date (required, at most ${TEMP_MAX_DAYS} days ahead)`}</Label>
          <DatePicker
            id="gw-expiry"
            value={expiry || undefined}
            minDate={today}
            maxDate={maxDay}
            dateFormat="YYYY-MM-DD"
            isInvalid={!!errors.temporaryExpiry}
            placeholder={`On or before ${maxDay}`}
            onChange={(v) => setExpiry(v || '')}
          />
          {errors.temporaryExpiry && (
            <Text size="small" color="color.text.danger">
              {errors.temporaryExpiry}
            </Text>
          )}
        </Stack>
      )}

      {saveError && (
        <SectionMessage appearance="error">
          <Text>{saveError}</Text>
        </SectionMessage>
      )}

      <Inline space="space.100">
        <Button appearance="primary" onClick={save} isDisabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {onCancel && (
          <Button appearance="subtle" onClick={onCancel} isDisabled={saving}>
            Cancel
          </Button>
        )}
      </Inline>
    </Section>
  );
};

const IntakeSummary = ({ intake, onEdit }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <Lozenge appearance="default">{changeTypeLabel(intake.changeType)}</Lozenge>
    {(intake.equipmentTags || []).length > 0 ? (
      <TagGroup>
        {(intake.equipmentTags || []).map((t) => (
          <Tag key={t} text={t} color="blueLight" />
        ))}
      </TagGroup>
    ) : (
      <Subtle>No equipment tags</Subtle>
    )}
    {onEdit && (
      <Button appearance="subtle" spacing="compact" iconBefore="edit" onClick={onEdit}>
        Edit intake
      </Button>
    )}
  </Inline>
);

// ---------------------------------------------------------------------------
// Rule floor
// ---------------------------------------------------------------------------

const FloorPreview = ({ floor }) => {
  if (!floor) return null;
  const reasons = floor.reasons || [];
  return (
    <Section title="Minimum risk (rule floor)" aside={<RiskLozenge level={floor.floor} />}>
      {reasons.length ? (
        <Stack space="space.075">
          <Text>Fixed plant rules set this minimum. The AI review can raise the risk but never lower it below this.</Text>
          {reasons.map((r) => (
            <Text key={r}>{`• ${r}`}</Text>
          ))}
        </Stack>
      ) : (
        <Text>No fixed rule applies. The AI review sets the risk level.</Text>
      )}
    </Section>
  );
};

// ---------------------------------------------------------------------------
// 5x5 risk matrix
// ---------------------------------------------------------------------------

const RiskMatrix = ({ severity, likelihood }) => (
  <Stack space="space.050">
    {[5, 4, 3, 2, 1].map((s) => (
      <Inline key={`s${s}`} space="space.050" alignBlock="center">
        <Box xcss={axisStyle}>
          <Text size="small" color="color.text.subtle">{String(s)}</Text>
        </Box>
        {[1, 2, 3, 4, 5].map((l) => {
          const lvl = levelOf(s * l);
          const chosen = s === severity && l === likelihood;
          return (
            <Box key={`c${s}${l}`} xcss={chosen ? CELL_SELECTED[lvl] : CELL[lvl]} padding="space.050">
              <Text size="small" weight={chosen ? 'bold' : 'regular'} color={chosen ? 'color.text.inverse' : 'color.text.subtle'}>
                {String(s * l)}
              </Text>
            </Box>
          );
        })}
      </Inline>
    ))}
    <Inline space="space.050" alignBlock="center">
      <Box xcss={axisStyle}>
        <Text size="small" color="color.text.subtle">S</Text>
      </Box>
      {[1, 2, 3, 4, 5].map((l) => (
        <Box key={`l${l}`} xcss={axisWideStyle}>
          <Text size="small" color="color.text.subtle">{String(l)}</Text>
        </Box>
      ))}
    </Inline>
    <Subtle>Severity (S, rows) × likelihood (columns). The outlined cell is this change.</Subtle>
  </Stack>
);

const RiskSection = ({ data }) => {
  const r = data.review;
  return (
    <Section title="Risk" aside={<RiskLozenge level={data.riskLevel} />}>
      <Inline space="space.300" alignBlock="start" shouldWrap>
        <RiskMatrix severity={r.severity} likelihood={r.likelihood} />
        <Stack space="space.100">
          <Text>{`Severity ${r.severity} × likelihood ${r.likelihood} = ${r.score}`}</Text>
          <Inline space="space.075" alignBlock="center">
            <Subtle>AI assessment:</Subtle>
            <RiskLozenge level={r.aiRiskLevel} />
          </Inline>
          <Stack space="space.025">
            <Inline space="space.075" alignBlock="center">
              <Subtle>Rule floor:</Subtle>
              <RiskLozenge level={r.ruleFloor} />
            </Inline>
            {(r.floorReasons || []).length > 0 ? (
              (r.floorReasons || []).map((x) => (
                <Text key={`fr-${x}`} size="small" color="color.text.subtle">{`• ${x}`}</Text>
              ))
            ) : (
              <Text size="small" color="color.text.subtle">No fixed plant rule applies.</Text>
            )}
          </Stack>
          <Inline space="space.075" alignBlock="center">
            <Subtle>Final risk:</Subtle>
            <RiskLozenge level={data.riskLevel} />
          </Inline>
        </Stack>
      </Inline>
      {r.floorRaised && (
        <SectionMessage appearance="warning" title={`Rule floor raised the risk to ${RISK[data.riskLevel]?.label ?? data.riskLevel}`}>
          <Stack space="space.050">
            <Text>{`The AI rated this ${RISK[r.aiRiskLevel]?.label.toLowerCase() ?? r.aiRiskLevel}, but fixed plant rules require at least ${
              RISK[r.ruleFloor]?.label.toLowerCase() ?? r.ruleFloor
            } (reasons under Rule floor). The AI can raise the risk, never lower it.`}</Text>
          </Stack>
        </SectionMessage>
      )}
      {r.summary && <Text>{r.summary}</Text>}
      <Subtle>{`Drafted by Guideword (AI) on ${when(r.reviewedAt)}${r.reviewCount > 1 ? ` · review ${r.reviewCount}` : ''}. People check it and decide.`}</Subtle>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// Hazards
// ---------------------------------------------------------------------------

const Hazard = ({ h }) => {
  // Only https links are rendered: the property is data, so a hand-edited javascript:/data: URL
  // is shown as engineering judgment instead of a clickable link.
  const judgment = !isSafeHref(h.sourceUrl);
  return (
    <Box xcss={hazardStyle}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="discovery" isBold>
            {h.guideword}
          </Lozenge>
          <Text weight="semibold">{`${h.guideword.toLowerCase()} ${h.parameter}`}</Text>
        </Inline>
        {h.cause && (
          <Text>
            <Text as="strong">Cause: </Text>
            {h.cause}
          </Text>
        )}
        <Text>
          <Text as="strong">Consequence: </Text>
          {h.consequence}
        </Text>
        {(h.safeguards || []).length > 0 && (
          <Text>
            <Text as="strong">Safeguards: </Text>
            {(h.safeguards || []).join(' · ')}
          </Text>
        )}
        <Inline space="space.075" alignBlock="center">
          <Subtle>Source:</Subtle>
          {judgment ? (
            <Tooltip content="No plant document supports this point. A qualified engineer must check it.">
              <Lozenge appearance="warning">Engineering judgment</Lozenge>
            </Tooltip>
          ) : (
            <Link href={h.sourceUrl} openNewTab>
              {h.sourceTitle || 'Source page'}
            </Link>
          )}
        </Inline>
      </Stack>
    </Box>
  );
};

const HazardsSection = ({ hazards }) => {
  const list = hazards || [];
  const cited = list.filter((h) => h.sourceUrl && h.sourceUrl !== 'engineering judgment').length;
  return (
    <Section title={`Hazards (${list.length})`} aside={<Subtle>{`${cited} of ${list.length} cited to plant documents`}</Subtle>}>
      <Stack space="space.200">
        {list.map((h, i) => (
          <Hazard key={`${h.guideword}-${i}`} h={h} />
        ))}
      </Stack>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// Sign-offs
// ---------------------------------------------------------------------------

const SignOffsSection = ({ data, onSign, signing }) => {
  const rows = data.signOffs || [];
  const signed = rows.filter((r) => r.signed).length;
  return (
    <Section title="Sign-offs" aside={<Subtle>{`${signed} of ${rows.length} signed`}</Subtle>}>
      {data.approvalsNote && (
        <SectionMessage appearance="warning">
          <Text>{data.approvalsNote}</Text>
        </SectionMessage>
      )}
      <Subtle>{`Required for ${RISK[data.riskLevel]?.label.toLowerCase() ?? 'this risk'} by the plant MOC procedure. Only people sign — never the AI.`}</Subtle>
      <Stack space="space.150">
        {rows.map((r) => (
          <Inline key={r.role} spread="space-between" alignBlock="center" shouldWrap>
            <Stack space="space.025">
              <Text weight="semibold">{r.label}</Text>
              {r.signed ? (
                <Inline space="space.075" alignBlock="center">
                  {r.signed.accountId && <User accountId={r.signed.accountId} />}
                  <Subtle>{when(r.signed.at)}</Subtle>
                </Inline>
              ) : (
                r.reason && <Subtle>{r.reason}</Subtle>
              )}
            </Stack>
            {r.signed ? (
              <Lozenge appearance="success">Signed</Lozenge>
            ) : r.canSign ? (
              <Button appearance="primary" spacing="compact" onClick={() => onSign(r)} isDisabled={!!signing}>
                {signing === r.role ? 'Signing…' : 'Sign'}
              </Button>
            ) : (
              <Tooltip content={r.reason || 'You cannot sign this role.'}>
                <Button spacing="compact" isDisabled>
                  Sign
                </Button>
              </Tooltip>
            )}
          </Inline>
        ))}
      </Stack>
    </Section>
  );
};

const SignModal = ({ row, data, onConfirm, onClose, busy, error }) => (
  <ModalTransition>
    {row && (
      <Modal onClose={onClose}>
        <ModalHeader>
          <ModalTitle>{`Sign as ${row.label}?`}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Text>{`You confirm that you checked the hazards, the sources and the ${RISK[data.riskLevel]?.label.toLowerCase() ?? ''} rating of ${
              data.issueKey
            }, and that you approve this change for the ${row.label} role.`}</Text>
            <Text>Your name and the time are recorded on the work item and in a comment.</Text>
            {data.demoMode && (
              <SectionMessage appearance="discovery" title="Demo mode">
                <Text>The requester and role-mapping rules are relaxed for this demo.</Text>
              </SectionMessage>
            )}
            {error && (
              <SectionMessage appearance="error">
                <Text>{error}</Text>
              </SectionMessage>
            )}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="subtle" onClick={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button appearance="primary" onClick={onConfirm} isDisabled={busy}>
            {busy ? 'Signing…' : 'Sign'}
          </Button>
        </ModalFooter>
      </Modal>
    )}
  </ModalTransition>
);

// ---------------------------------------------------------------------------
// PSSR + gates
// ---------------------------------------------------------------------------

const PssrSection = ({ pssr, error, missing }) => {
  const items = pssr?.items || [];
  const total = pssr?.total || 0;
  const done = pssr?.done || 0;
  return (
    <Section title="Pre-startup safety review (PSSR)" aside={<Subtle>{`${done}/${total} complete`}</Subtle>}>
      {error && (
        <SectionMessage appearance="warning">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {total === 0 ? (
        missing ? (
          <SectionMessage appearance="warning" title="PSSR checklist not created yet: Done is blocked">
            <Text>Confirm Create PSSR items in Rovo chat (or ask Guideword to create them). Jira refuses Done until the checklist exists and every item is closed.</Text>
          </SectionMessage>
        ) : (
          <Text>No PSSR items yet. Guideword creates them as subtasks labelled pssr after it saves the review.</Text>
        )
      ) : (
        <Stack space="space.200">
          <ProgressBar value={total ? done / total : 0} appearance={done === total ? 'success' : 'default'} ariaLabel={`${done} of ${total} PSSR items done`} />
          {/* Wide gap between items, tight gap inside one item, so each summary clearly belongs to its key. */}
          {items.map((it) => (
            <Stack key={it.key} space="space.025">
              <Inline space="space.100" alignBlock="center">
                <Lozenge appearance={statusAppearance(it.category)}>{it.statusName || 'Unknown'}</Lozenge>
                <Link href={`/browse/${it.key}`}>{it.key}</Link>
              </Inline>
              <Text>{it.summary}</Text>
            </Stack>
          ))}
        </Stack>
      )}
    </Section>
  );
};

/** Validator message without the "Guideword: " prefix, starting with a capital letter. */
const gateText = (result) => {
  const t = String(result ?? '').replace(/^Guideword: /, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const GateRow = ({ name, when: transition, result }) => {
  const pass = result === true;
  // Lozenge sits next to the name (not in a squeezed right column, where it was cut to "Blo…").
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        <Text weight="semibold">{name}</Text>
        <Lozenge appearance={pass ? 'success' : 'removed'} isBold>
          {pass ? 'Open' : 'Blocked'}
        </Lozenge>
      </Inline>
      <Subtle>{pass ? `Passes: ${transition} is allowed.` : gateText(result)}</Subtle>
    </Stack>
  );
};

const GatesSection = ({ gate }) => (
  <Section title="Workflow gates">
    <Subtle>Jira enforces these on the workflow. The panel shows the same result Jira will give.</Subtle>
    <GateRow name="Authorization gate" when="moving to In Progress or Done" result={gate.authorization} />
    <GateRow name="PSSR gate" when="moving to Done" result={gate.pssr} />
  </Section>
);

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const RovoUnavailable = () => (
  <SectionMessage appearance="warning" title="Rovo is not available on this site">
    <Text>
      The AI safety review runs in Rovo chat, and Rovo is not active on this site yet. An organization admin can add it in
      Atlassian Administration → Apps (on some plans Rovo comes with the Teamwork Collection), then reload this page. You can
      still fill in the intake and track sign-offs.
    </Text>
  </SectionMessage>
);

const ConfluenceWarning = ({ confluence }) =>
  confluence?.checked && !confluence.ok ? (
    <SectionMessage appearance="warning" title="Confluence is not reachable">
      <Text>
        Guideword cannot read your plant documents, so the review cannot cite SOPs, HAZOP or relief pages. Ask a site admin to add
        Confluence to the Guideword installation (Administration → Apps → Guideword → connect Confluence), then press Refresh.
      </Text>
    </SectionMessage>
  ) : null;

const InvalidProperty = ({ problems, onRerun, onEditIntake, rovoOn }) => (
  <SectionMessage appearance="error" title="The Guideword data on this work item is invalid">
    <Stack space="space.100">
      <Text>Someone or something changed the stored review in a way Guideword cannot read. The workflow gates stay closed until it is fixed.</Text>
      {(problems || []).slice(0, 4).map((p) => (
        <Text key={p} size="small">{`• ${p}`}</Text>
      ))}
      <Text>Fix: run the AI safety review again. It rewrites the data from scratch (people must then sign again).</Text>
      <Inline space="space.100">
        <Button appearance="primary" onClick={onRerun} isDisabled={rovoOn === false}>
          Run AI safety review
        </Button>
        <Button onClick={onEditIntake}>Edit intake</Button>
      </Inline>
    </Stack>
  </SectionMessage>
);

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key ?? null;

  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [rovoOn, setRovoOn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);
  const [editingIntake, setEditingIntake] = useState(false);
  const [waiting, setWaiting] = useState(null); // { phase: 'review' | 'pssr', baseline, pssrBaseline, started, timedOut }
  const [signRow, setSignRow] = useState(null);
  const [signing, setSigning] = useState(null);
  const [signError, setSignError] = useState(null);
  const waitingRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await invoke('panelGetState');
      if (res?.ok) {
        setData(res);
        setLoadError(null);
        // Resume "Waiting for Guideword…" after Jira re-mounts the panel (e.g. when Rovo opens).
        if (res.pendingReview) {
          const started = Date.parse(res.pendingReview.startedAt) || Date.now();
          setWaiting(
            (w) =>
              w || { phase: 'review', baseline: res.pendingReview.baseline ?? null, pssrBaseline: res.pssrUpdatedAt ?? null, started, timedOut: false }
          );
        }
      } else {
        setLoadError(res?.error || 'Guideword could not load this work item.');
      }
    } catch {
      setLoadError('Could not reach Guideword. Check your connection, then press Refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    rovo
      .isEnabled()
      .then((on) => setRovoOn(on === true))
      .catch(() => setRovoOn(false));
  }, [load]);

  // Poll the review stamp (1 cheap call) while Rovo works; reload everything once it changes.
  useEffect(() => {
    waitingRef.current = waiting;
    if (!waiting || waiting.timedOut) return undefined;
    const following = waiting.phase === 'pssr';
    const timer = setInterval(async () => {
      const w = waitingRef.current;
      if (!w || w.timedOut) return;
      if (w.phase === 'pssr') {
        if (Date.now() - w.started > PSSR_FOLLOW_MS) {
          setWaiting(null); // stop quietly; Refresh still works
          return;
        }
      } else if (Date.now() - w.started > POLL_LIMIT_MS) {
        setWaiting({ ...w, timedOut: true });
        invoke('panelStopWaiting').catch(() => {});
        return;
      }
      try {
        const res = await invoke('panelGetReviewStamp');
        if (!res?.ok) return;
        const pssrChanged = !!res.pssrUpdatedAt && res.pssrUpdatedAt !== w.pssrBaseline;
        if (w.phase === 'pssr') {
          if (pssrChanged) {
            setWaiting(null);
            setFlash({ appearance: 'success', text: 'Guideword created the PSSR checklist. Gate status is up to date.' });
            await load();
          }
        } else if (res.reviewedAt && res.reviewedAt !== w.baseline) {
          if (pssrChanged) {
            setWaiting(null);
            setFlash({ appearance: 'success', text: 'Guideword saved the safety review and the PSSR checklist.' });
          } else {
            setWaiting({ ...w, phase: 'pssr', started: Date.now(), timedOut: false });
            setFlash({ appearance: 'success', text: 'Guideword saved the safety review.' });
          }
          await load();
        }
      } catch {
        // keep polling until the time limit
      }
    }, following ? PSSR_POLL_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  // rovo.open() does not resolve while the chat stays open, so never await it before updating the UI.
  const openRovo = (prompt, onFail) => {
    Promise.resolve()
      .then(() => rovo.open({ ...AGENT, prompt }))
      .catch(() => {
        if (onFail) onFail();
        setFlash({ appearance: 'error', text: 'Rovo chat could not be opened here. Check that Rovo is on for this site, then try again.' });
      });
  };

  const runReview = () => {
    setFlash(null);
    const baseline = data?.reviewedAt ?? null;
    setWaiting({ phase: 'review', baseline, pssrBaseline: data?.pssrUpdatedAt ?? null, started: Date.now(), timedOut: false });
    invoke('panelReviewRequested', { baseline }).catch(() => {});
    openRovo(`Review MOC ${data?.issueKey || issueKey}`, () => setWaiting(null));
  };

  const askGuideword = () =>
    openRovo(
      `About MOC ${data?.issueKey || issueKey}: explain the main hazards and why the risk is ${
        RISK[data?.riskLevel]?.label.toLowerCase() ?? 'what it is'
      }, and list what must still happen before it can move to Done.`
    );

  const refresh = async () => {
    setFlash(null);
    if (waiting) {
      setWaiting(null);
      invoke('panelStopWaiting').catch(() => {});
    }
    await load();
  };

  const makeMoc = async () => {
    setBusy(true);
    setFlash(null);
    try {
      const res = await invoke('panelMakeMoc');
      if (res?.ok) {
        const n = (res.detectedTags || []).length;
        setFlash({
          appearance: 'success',
          text: n ? `Labelled moc. Found ${n} equipment tag${n === 1 ? '' : 's'}: ${res.detectedTags.join(', ')}.` : 'Labelled moc. Add the equipment tags below.',
        });
        await load();
      } else setFlash({ appearance: 'error', text: res?.error || 'Could not make this an MOC.' });
    } catch {
      setFlash({ appearance: 'error', text: 'Could not reach Guideword. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const intakeSaved = async (res) => {
    setEditingIntake(false);
    setFlash({
      appearance: res.approvalsCleared ? 'warning' : 'success',
      text: res.approvalsCleared ? 'Intake saved. Sign-offs were cleared — run the AI safety review again.' : 'Intake saved.',
    });
    await load();
  };

  const confirmSign = async () => {
    if (!signRow) return;
    setSigning(signRow.role);
    setSignError(null);
    try {
      const res = await invoke('panelSignOff', { role: signRow.role, reviewedAt: data?.reviewedAt });
      if (res?.ok) {
        setFlash({ appearance: 'success', text: `Signed as ${signRow.label}.` });
        setSignRow(null);
        await load();
      } else {
        setSignError(res?.error || 'Could not sign.');
      }
    } catch {
      setSignError('Could not reach Guideword. Try again.');
    } finally {
      setSigning(null);
    }
  };

  // ---- render ---------------------------------------------------------------------------
  if (!data && !loadError) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Loading" />
        <Text color="color.text.subtle">Loading the safety review…</Text>
      </Inline>
    );
  }

  if (!data && loadError) {
    return (
      <SectionMessage appearance="error" title="Guideword could not load">
        <Stack space="space.100">
          <Text>{loadError}</Text>
          <Inline>
            <Button onClick={refresh} isDisabled={loading}>
              Try again
            </Button>
          </Inline>
        </Stack>
      </SectionMessage>
    );
  }

  const header = (
    <Inline spread="space-between" alignBlock="center">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {data.state === 'REVIEWED' && <RiskLozenge level={data.riskLevel} />}
        {data.isMoc && data.state !== 'REVIEWED' && <Lozenge appearance="inprogress">MOC</Lozenge>}
        {data.demoMode && <DemoBadge />}
        {loading && <Spinner size="small" label="Refreshing" />}
      </Inline>
      <Button appearance="subtle" spacing="compact" iconBefore="refresh" onClick={refresh} isDisabled={loading}>
        Refresh
      </Button>
    </Inline>
  );

  const banners = (
    <>
      {flash && (
        <SectionMessage appearance={flash.appearance}>
          <Text>{flash.text}</Text>
        </SectionMessage>
      )}
      {loadError && (
        <SectionMessage appearance="warning">
          <Text>{loadError}</Text>
        </SectionMessage>
      )}
    </>
  );

  if (data.state === 'NOT_MOC') {
    return (
      <Stack space="space.200">
        {banners}
        <NotMoc data={data} busy={busy} onMakeMoc={makeMoc} />
      </Stack>
    );
  }

  const waitingBlock = waiting ? (
    waiting.phase === 'pssr' ? (
      <SectionMessage appearance="discovery" title="Review saved. Waiting for the PSSR checklist…">
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" label="Waiting for PSSR items" />
          <Text>Confirm Create PSSR items in Rovo chat. The PSSR list and the gate status below update by themselves.</Text>
        </Inline>
      </SectionMessage>
    ) : waiting.timedOut ? (
      <SectionMessage appearance="information" title="No review saved yet">
        <Text>
          Guideword has not saved a review in the last 2 minutes. In Rovo chat, confirm the save when Guideword asks, then press
          Refresh.
        </Text>
      </SectionMessage>
    ) : (
      <SectionMessage appearance="discovery" title="Waiting for Guideword…">
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" label="Waiting" />
          <Text>Guideword is reading the plant documents in Rovo chat. Confirm the save there when asked; this panel updates by itself.</Text>
        </Inline>
      </SectionMessage>
    )
  ) : null;

  const rerunButton = (label, appearance) => (
    <Button appearance={appearance} onClick={runReview} isDisabled={rovoOn === false || (waiting && waiting.phase !== 'pssr' && !waiting.timedOut)}>
      {label}
    </Button>
  );

  if (data.state === 'INVALID') {
    return (
      <Stack space="space.200">
        {header}
        {banners}
        {waitingBlock}
        {editingIntake ? (
          <IntakeForm data={data} onSaved={intakeSaved} onCancel={() => setEditingIntake(false)} />
        ) : (
          <InvalidProperty problems={data.health?.property?.problems} onRerun={runReview} onEditIntake={() => setEditingIntake(true)} rovoOn={rovoOn} />
        )}
        {rovoOn === false && <RovoUnavailable />}
      </Stack>
    );
  }

  if (data.state === 'INTAKE' || editingIntake) {
    return (
      <Stack space="space.200">
        {header}
        {banners}
        <TemporaryBanner temporary={data.temporary} />
        <IntakeForm data={data} onSaved={intakeSaved} onCancel={data.state === 'INTAKE' ? null : () => setEditingIntake(false)} />
      </Stack>
    );
  }

  if (data.state === 'READY') {
    return (
      <Stack space="space.200">
        {header}
        {banners}
        <TemporaryBanner temporary={data.temporary} />
        <IntakeSummary intake={data.intake} onEdit={() => setEditingIntake(true)} />
        <FloorPreview floor={data.floorPreview} />
        <ConfluenceWarning confluence={data.health?.confluence} />
        {rovoOn === false && <RovoUnavailable />}
        {waitingBlock}
        <Box xcss={sectionStyle}>
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center">
              <Heading size="xsmall" as="h3">
                AI safety review
              </Heading>
              <Subtle>Step 2 of 3</Subtle>
            </Inline>
            <Text>
              Guideword opens in Rovo chat, reads the SOPs, HAZOP, relief basis and past incidents for this equipment, and drafts a
              HAZOP-guideword review with every hazard linked to its source. It never signs off — people do.
            </Text>
            <Inline space="space.100">{rerunButton('Run AI safety review', 'primary')}</Inline>
          </Stack>
        </Box>
      </Stack>
    );
  }

  // REVIEWED
  const r = data.review;
  return (
    <Stack space="space.200">
      {header}
      {banners}
      <TemporaryBanner temporary={data.temporary} />
      {r.stale && (
        <SectionMessage appearance="error" title="Edited after review: approvals cleared">
          <Stack space="space.100">
            <Text>
              {`The summary or description of this change was edited after the safety review${r.staleAt ? ` (${when(r.staleAt)})` : ''}. The people who signed approved an earlier version, so all sign-offs were cleared and Jira blocks Start implementation and Done. Run the AI safety review again, then sign again.`}
            </Text>
            <Inline>{rerunButton('Run AI safety review again', 'primary')}</Inline>
          </Stack>
        </SectionMessage>
      )}
      {r.intakeChangedAt && !r.stale && (
        <SectionMessage appearance="warning" title="The intake changed after this review">
          <Stack space="space.100">
            <Text>This review may be out of date and sign-offs are paused. Run the AI safety review again.</Text>
            <Inline>{rerunButton('Run AI safety review again', 'primary')}</Inline>
          </Stack>
        </SectionMessage>
      )}
      {waitingBlock}
      <IntakeSummary intake={data.intake} onEdit={() => setEditingIntake(true)} />
      <RiskSection data={data} />
      <HazardsSection hazards={r.hazards} />
      <SignOffsSection data={data} onSign={(row) => { setSignError(null); setSignRow(row); }} signing={signing} />
      <PssrSection pssr={data.pssr} error={data.subtasksError} missing={data.gate?.pssrMissing} />
      <GatesSection gate={data.gate} />
      {rovoOn === false && <RovoUnavailable />}
      <Inline space="space.100" shouldWrap>
        <Button appearance="discovery" onClick={askGuideword} isDisabled={rovoOn === false}>
          Ask Guideword about this change
        </Button>
        {!r.intakeChangedAt && !r.stale && rerunButton('Run the review again', 'subtle')}
      </Inline>
      <SignModal row={signRow} data={data} onConfirm={confirmSign} onClose={() => !signing && setSignRow(null)} busy={!!signing} error={signError} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
