import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Link,
  List,
  ListItem,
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
  Text,
  Textfield,
  Toggle,
  UserPicker,
  xcss,
} from '@forge/react';
import { invoke as bridgeInvoke, rovo } from '@forge/bridge';

/** Resolver call that never rejects: a lost connection becomes a normal { ok: false, error } result. */
const invoke = (key, payload) =>
  bridgeInvoke(key, payload).catch(() => ({ ok: false, error: 'Could not reach Guideword. Check your connection and try again.' }));

/**
 * Guideword setup (Jira admin page).
 * Sections: (a) Health check, (b) Targets, (c) Demo plant, (d) Demo mode, (e) Role map, (h) Watchdog,
 * (f) Validator setup guide, (g) Context check. All writes go through admin-checked resolvers.
 */

// ---------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------

const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.300',
  backgroundColor: 'elevation.surface',
});

const Section = ({ letter, title, children }) => (
  <Box xcss={cardStyle}>
    <Stack space="space.200">
      <Heading size="small">{`${letter}) ${title}`}</Heading>
      {children}
    </Stack>
  </Box>
);

const StatusLozenge = ({ ok, pending }) =>
  pending ? (
    <Lozenge appearance="default">Checking</Lozenge>
  ) : ok ? (
    <Lozenge appearance="success">OK</Lozenge>
  ) : (
    <Lozenge appearance="removed">Fix needed</Lozenge>
  );

const DemoModeBadge = () => (
  <Lozenge appearance="moved" isBold>
    DEMO MODE
  </Lozenge>
);

// ---------------------------------------------------------------------------
// (a) Health check
// ---------------------------------------------------------------------------

const HealthCheck = ({ health, rovoState, onRefresh }) => {
  const rows = [
    ...(health?.checks ?? []),
    {
      id: 'rovo',
      label: 'Rovo available on this site',
      ok: rovoState === true,
      pending: rovoState === null,
      detail:
        rovoState === true
          ? 'Rovo is active on this site'
          : rovoState === false
            ? 'Rovo is not active on this site'
            : 'Checking…',
      hint: 'Rovo is not active on this site. In Atlassian Administration → Apps, check that Rovo is part of your plan (on some plans it comes with the Teamwork Collection) and not blocked under AI and Rovo → Access, then reload.',
    },
  ];
  return (
    <Section letter="a" title="Health check">
      {!health ? (
        <Spinner label="Running health checks" />
      ) : !health.ok ? (
        <SectionMessage appearance="error" title="Health check failed">
          <Text>{health.error ?? 'Guideword could not run the checks.'}</Text>
        </SectionMessage>
      ) : (
        <Stack space="space.150">
          {rows.map((c) => (
            <Stack key={c.id} space="space.050">
              <Inline space="space.100" alignBlock="center">
                <StatusLozenge ok={c.ok} pending={c.pending} />
                <Text weight="medium">{c.label}</Text>
              </Inline>
              <Text size="small" color="color.text.subtlest">
                {c.detail}
              </Text>
              {!c.ok && !c.pending && <Text size="small" color="color.text.danger">{`How to fix: ${c.hint}`}</Text>}
            </Stack>
          ))}
        </Stack>
      )}
      <Inline>
        <Button appearance="subtle" onClick={onRefresh}>
          Run checks again
        </Button>
      </Inline>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (b) Targets
// ---------------------------------------------------------------------------

const Targets = ({ targets, onSaved, setFlash }) => {
  const [projects, setProjects] = useState(null);
  const [spaces, setSpaces] = useState(null);
  const [listError, setListError] = useState(null);
  const [spacesFailed, setSpacesFailed] = useState(false);
  const [projectKey, setProjectKey] = useState(targets?.projectKey ?? null);
  const [spaceId, setSpaceId] = useState(targets?.spaceId ?? null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    invoke('listProjects').then((r) => {
      if (r?.ok) return setProjects(r.projects);
      setProjects([]);
      setListError(`Jira projects: ${r?.error}`);
    });
    invoke('listSpaces').then((r) => {
      if (r?.ok) return setSpaces(r.spaces);
      // Confluence is optional: without it Guideword still runs (reviews cite engineering judgment only).
      setSpaces([]);
      setSpacesFailed(true);
      setListError(`Confluence spaces could not be listed (${r?.error}). You can save the Jira project alone; the demo plant and cited plant pages need Confluence.`);
    });
  }, []);

  const projectOptions = (projects ?? []).map((p) => ({
    label: `${p.name} (${p.key}) · ${p.styleLabel}`,
    value: p.key,
  }));
  const spaceOptions = (spaces ?? []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));
  const selectedProject = (projects ?? []).find((p) => p.key === projectKey);
  const notCompanyManaged = selectedProject && selectedProject.style !== 'classic';

  const save = async () => {
    setSaving(true);
    const r = await invoke('saveTargets', { projectKey, spaceId });
    setSaving(false);
    if (r?.ok) {
      onSaved(r.targets);
      setFlash({
        appearance: 'success',
        text: `Saved: project ${r.targets.projectKey}${r.targets.spaceName ? `, space ${r.targets.spaceName}` : ' (no Confluence space)'}.`,
      });
    } else {
      setFlash({ appearance: 'error', text: r?.error ?? 'Could not save targets.' });
    }
  };

  return (
    <Section letter="b" title="Targets">
      <Text>Choose where Guideword works: a company-managed Jira project for MOC work items and a Confluence space for plant knowledge.</Text>
      {listError && (
        <SectionMessage appearance={spacesFailed ? 'warning' : 'error'}>
          <Text>{listError}</Text>
        </SectionMessage>
      )}
      <Stack space="space.050">
        <Label labelFor="gw-project">Jira project (with project style)</Label>
        <Select
          inputId="gw-project"
          isLoading={!projects}
          options={projectOptions}
          value={projectOptions.find((o) => o.value === projectKey) ?? null}
          onChange={(o) => setProjectKey(o?.value ?? null)}
          placeholder="Choose a Jira project"
        />
      </Stack>
      {notCompanyManaged && (
        <SectionMessage appearance="warning" title="This is not a company-managed project">
          <Text>{`${selectedProject.name} is ${selectedProject.styleLabel.toLowerCase()}. Guideword's workflow validators can only be attached to company-managed workflows. Pick a company-managed project.`}</Text>
        </SectionMessage>
      )}
      <Stack space="space.050">
        <Label labelFor="gw-space">Confluence space</Label>
        <Select
          inputId="gw-space"
          isLoading={!spaces}
          options={spaceOptions}
          value={spaceOptions.find((o) => o.value === spaceId) ?? null}
          onChange={(o) => setSpaceId(o?.value ?? null)}
          placeholder="Choose a Confluence space"
        />
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={save} isDisabled={!projectKey || (!spaceId && !spacesFailed) || saving}>
          {saving ? 'Saving…' : 'Save targets'}
        </Button>
        {targets && (
          <Text size="small" color="color.text.subtlest">{`Saved: ${targets.projectKey} · ${targets.spaceName ?? 'no Confluence space'}`}</Text>
        )}
      </Inline>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (c) Demo plant
// ---------------------------------------------------------------------------

const DemoPlant = ({ targets, demo, siteUrl, onChanged }) => {
  const [busy, setBusy] = useState(null); // 'load' | 'reset' | null
  const [progress, setProgress] = useState(null); // 0..1
  const [message, setMessage] = useState(null); // { appearance, title, lines[] }
  const [failures, setFailures] = useState([]);
  const [failedOp, setFailedOp] = useState(null); // 'load' | 'reset' | null
  const [confirmOpen, setConfirmOpen] = useState(false);

  const runLoad = async () => {
    setBusy('load');
    setFailures([]);
    setFailedOp(null);
    setMessage(null);
    const created = [];
    const warnings = [];
    let last = null;
    for (let i = 0; i < 25; i += 1) {
      const r = await invoke('loadDemoNext');
      last = r;
      if (!r?.ok) {
        setMessage({ appearance: 'error', title: 'Demo plant not loaded', lines: [r?.error ?? 'Unknown error'] });
        break;
      }
      if (r.alreadyLoaded && i === 0) {
        setProgress(1);
        setMessage({ appearance: 'information', title: 'Demo plant already loaded', lines: ['Nothing was created. Use Reset demo first if you want a fresh copy.'] });
        break;
      }
      created.push(...r.created);
      warnings.push(...r.warnings);
      setProgress(r.progress.done / r.progress.total);
      if (r.failures.length > 0) {
        setFailures(r.failures);
        setFailedOp('load');
        setMessage({
          appearance: 'warning',
          title: `Stopped: ${r.failures.length} item(s) failed`,
          lines: [`Created so far: ${r.progress.done} of ${r.progress.total}. Retry creates only the missing items.`],
        });
        break;
      }
      if (r.complete) {
        setMessage({
          appearance: 'success',
          title: 'Demo plant loaded',
          lines: [`Created ${created.length} item(s): 1 parent page, 12 child pages and 4 MOC work items in total.`, ...warnings],
        });
        break;
      }
    }
    setBusy(null);
    onChanged();
    return last;
  };

  const runReset = async () => {
    setConfirmOpen(false);
    setBusy('reset');
    setFailures([]);
    setFailedOp(null);
    setMessage(null);
    const total = Math.max(demo?.recordedCount ?? 0, 1);
    let deleted = 0;
    const warnings = [];
    for (let i = 0; i < 25; i += 1) {
      const r = await invoke('resetDemoNext');
      if (!r?.ok) {
        setMessage({ appearance: 'error', title: 'Reset failed', lines: [r?.error ?? 'Unknown error'] });
        break;
      }
      deleted += r.deleted.length;
      warnings.push(...r.warnings);
      setProgress(1 - r.remaining / total);
      if (r.failures.length > 0) {
        setFailures(r.failures);
        setFailedOp('reset');
        setMessage({ appearance: 'warning', title: `Reset stopped: ${r.failures.length} item(s) could not be deleted`, lines: ['Retry reset deletes only what is still recorded.'] });
        break;
      }
      if (r.complete) {
        setMessage({ appearance: 'success', title: 'Demo reset', lines: [`Deleted ${deleted} item(s) created by Guideword. Nothing else was touched.`, ...warnings] });
        break;
      }
    }
    setBusy(null);
    onChanged();
  };

  const state = demo?.state;
  const canLoad = Boolean(targets?.projectKey && targets?.spaceId);

  return (
    <Section letter="c" title="Demo plant">
      <Text>Loads the fictional Plant Alpha, Unit 200 into your targets: a parent page with 12 knowledge pages (SOPs, HAZOP nodes, relief basis, incidents, MOC procedure) and 4 MOC work items labelled moc.</Text>
      {state ? (
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={demo.complete ? 'success' : 'inprogress'}>
              {demo.complete ? 'Loaded' : 'Partly loaded'}
            </Lozenge>
            <Text>{`${demo.progress.done} of ${demo.progress.total} items · project ${state.projectKey} · space ${state.spaceName ?? state.spaceKey}`}</Text>
          </Inline>
          <Inline space="space.150" shouldWrap>
            {state.parentUrl && <Link href={state.parentUrl} openNewTab>Open knowledge base</Link>}
            {siteUrl &&
              state.issueKeys.map((k) => (
                <Link key={k} href={`${siteUrl}/browse/${k}`} openNewTab>
                  {k}
                </Link>
              ))}
          </Inline>
        </Stack>
      ) : (
        <Inline space="space.100" alignBlock="center">
          <Lozenge>Not loaded</Lozenge>
          {!canLoad && <Text size="small" color="color.text.subtlest">Save targets first.</Text>}
        </Inline>
      )}
      {(busy || progress !== null) && (
        <Stack space="space.050">
          <ProgressBar
            ariaLabel={busy === 'reset' ? 'Reset progress' : 'Load progress'}
            value={progress ?? 0}
            appearance={!busy && progress === 1 ? 'success' : 'default'}
          />
          {busy && <Text size="small">{busy === 'load' ? 'Creating pages and work items…' : 'Deleting demo content…'}</Text>}
        </Stack>
      )}
      {message && (
        <SectionMessage appearance={message.appearance} title={message.title}>
          {message.lines.map((l, i) => (
            <Text key={i}>{l}</Text>
          ))}
          {failures.length > 0 && (
            <List type="unordered">
              {failures.map((f, i) => (
                <ListItem key={i}>{`${f.key}: ${f.error}`}</ListItem>
              ))}
            </List>
          )}
        </SectionMessage>
      )}
      <Inline space="space.100">
        <Button appearance="primary" onClick={runLoad} isDisabled={!canLoad || busy !== null}>
          {failedOp === 'load' && !busy ? 'Retry failed items' : 'Load demo plant'}
        </Button>
        <Button
          appearance="danger"
          onClick={() => (failedOp === 'reset' ? runReset() : setConfirmOpen(true))}
          isDisabled={busy !== null || !demo?.recordedCount}
        >
          {failedOp === 'reset' && !busy ? 'Retry reset' : 'Reset demo'}
        </Button>
      </Inline>
      <ModalTransition>
        {confirmOpen && (
          <Modal onClose={() => setConfirmOpen(false)}>
            <ModalHeader>
              <ModalTitle appearance="danger">Reset the demo plant?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>{`This permanently deletes the ${demo?.recordedCount ?? 0} item(s) Guideword created for the demo (the knowledge base pages and the MOC work items with their subtasks). Nothing else is touched.`}</Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button appearance="danger" onClick={runReset}>
                Delete demo content
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (d) Demo mode
// ---------------------------------------------------------------------------

const DemoMode = ({ demoMode, onChange, setFlash }) => {
  const [saving, setSaving] = useState(false);
  const flip = async () => {
    setSaving(true);
    const r = await invoke('setDemoMode', { enabled: !demoMode });
    setSaving(false);
    if (r?.ok) onChange(r.demoMode);
    else setFlash({ appearance: 'error', text: r?.error ?? 'Could not change demo mode.' });
  };
  return (
    <Section letter="d" title="Demo mode">
      <Inline space="space.100" alignBlock="center">
        <Toggle id="gw-demo-mode" isChecked={demoMode} isDisabled={saving} onChange={flip} />
        <Label labelFor="gw-demo-mode">Demo mode: one person may sign every role, including their own change</Label>
        {demoMode && <DemoModeBadge />}
      </Inline>
      <Text size="small" color="color.text.subtlest">
        Off by default. Use it only for demos and judging. In normal use the requester cannot sign their own change and each role needs its mapped person.
      </Text>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (e) Role map
// ---------------------------------------------------------------------------

const RoleMap = ({ roles, roleMap, onSaved, setFlash }) => {
  const [draft, setDraft] = useState(roleMap);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const r = await invoke('saveRoleMap', { roleMap: draft });
    setSaving(false);
    if (r?.ok) {
      onSaved(r.roleMap);
      setFlash({ appearance: 'success', text: 'Role map saved.' });
    } else {
      setFlash({ appearance: 'error', text: r?.error ?? 'Could not save the role map.' });
    }
  };
  return (
    <Section letter="e" title="Role map">
      <Text>Who signs off an MOC for each role. Guideword asks for the roles that the risk level requires.</Text>
      {roles.map((role) => (
        <UserPicker
          key={role.key}
          name={role.key}
          label={role.label}
          placeholder="Choose a person"
          defaultValue={roleMap[role.key] ?? undefined}
          onChange={(user) => setDraft((d) => ({ ...d, [role.key]: user?.id ?? null }))}
        />
      ))}
      <Inline>
        <Button appearance="primary" onClick={save} isDisabled={saving}>
          {saving ? 'Saving…' : 'Save role map'}
        </Button>
      </Inline>
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (f) Validator setup guide
// ---------------------------------------------------------------------------

const ValidatorGuide = ({ targets, testKey }) => (
  <Section letter="f" title="Validator setup guide">
    <Text>Guideword adds two workflow validators. Attach them once to the workflow of your MOC project so work cannot start without authorization or finish without a complete PSSR. You need a company-managed project and the Administer Jira permission.</Text>
    <List type="ordered">
      <ListItem>{`Open the project ${targets?.projectKey ?? 'you chose in Targets'} → Project settings (Space settings) → Workflows, then click Edit workflow on the workflow used by your MOC work type.`}</ListItem>
      <ListItem>If the workflow has no In Progress status, add the existing status In Progress and a transition from To Do to In Progress (for example "Start implementation").</ListItem>
      <ListItem>Select the transition INTO In Progress. In the side panel under Rules, click + next to "Validate details" and choose "Guideword: authorization gate". It blocks the move until the AI safety review is saved and every required role has signed.</ListItem>
      <ListItem>Select the transition INTO Done (the Text view lists every transition). If its From statuses has only To Do, add In Progress. Then add "Guideword: authorization gate" again, then "Guideword: PSSR gate". Both are needed here: many workflows allow To Do → Done directly, and the authorization gate on Done closes that shortcut. The PSSR gate blocks Done until the PSSR checklist exists and every PSSR item is done (removing the pssr label does not hide an item).</ListItem>
      <ListItem>If the Done transition can start from any status ("Any status" / global), the two Done validators still cover it.</ListItem>
      <ListItem>Click Update workflow. Keep a backup copy if Jira offers one.</ListItem>
      <ListItem>{`Test: open ${testKey || 'a demo MOC'} and move it to In Progress, then to Done. Jira shows the Guideword message that explains what is missing (no review, missing sign-offs, a change edited after review, or missing or open PSSR items).`}</ListItem>
    </List>
    <Text size="small" color="color.text.subtlest">Summary: In Progress ← authorization gate. Done ← authorization gate + PSSR gate. Work items that are not MOCs (no label moc and no Guideword data), such as PSSR subtasks, pass both gates. Validators work only in company-managed projects.</Text>
  </Section>
);

// ---------------------------------------------------------------------------
// (g) Context check (diagnostics, admin only, read only)
// ---------------------------------------------------------------------------

const ContextCheck = ({ defaultKey }) => {
  // Uncontrolled field (J-12): typed text lives in a ref, so fast typing is never scrambled by a
  // state round trip. State only tracks "is it empty" (for the button) and changes rarely.
  const keyRef = useRef(defaultKey ?? '');
  const [hasKey, setHasKey] = useState(!!(defaultKey ?? '').trim());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (defaultKey && !String(keyRef.current ?? '').trim()) {
      keyRef.current = defaultKey;
      setHasKey(true);
    }
  }, [defaultKey]);

  const run = async () => {
    const issueKey = String(keyRef.current ?? '').trim();
    if (!issueKey) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(await invoke('runContextCheck', { issueKey }));
    } catch {
      setResult({ ok: false, error: 'The check failed. Reload the page and try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section letter="g" title="Context check">
      <Text>Runs the context engine and the rule floor on one MOC work item, without changing anything. Use it to confirm that Guideword finds the right plant documents.</Text>
      <Inline space="space.100" alignBlock="end">
        <Stack space="space.050">
          <Label labelFor="gw-context-key">Work item key</Label>
          <Textfield
            key={`gw-context-key-${defaultKey ?? ''}`}
            id="gw-context-key"
            width={160}
            defaultValue={keyRef.current}
            placeholder="ABC-1"
            onChange={(e) => {
              keyRef.current = e.target.value;
              const filled = !!String(e.target.value ?? '').trim();
              setHasKey((h) => (h === filled ? h : filled));
            }}
          />
        </Stack>
        <Button appearance="primary" onClick={run} isDisabled={busy || !hasKey}>
          {busy ? 'Checking…' : 'Run context check'}
        </Button>
      </Inline>
      {busy && <Spinner label="Gathering context" />}
      {result && !result.ok && (
        <SectionMessage appearance="error" title="Context check failed">
          <Text>{result.error}</Text>
        </SectionMessage>
      )}
      {result?.ok && (
        <Stack space="space.150">
          <Inline space="space.100" alignBlock="center">
            <Text weight="bold">{`${result.issueKey}: rule floor`}</Text>
            <Lozenge appearance={result.floor.floor === 'LOW' ? 'success' : result.floor.floor === 'MEDIUM' ? 'moved' : 'removed'} isBold>
              {result.floor.floor}
            </Lozenge>
          </Inline>
          {result.floor.reasons.length > 0 && (
            <List type="unordered">
              {result.floor.reasons.map((r) => (
                <ListItem key={r}>{r}</ListItem>
              ))}
            </List>
          )}
          <Text>{`Equipment tags: ${result.tags.join(', ') || 'none'} · Knowledge space: ${result.knowledgeSpace ?? 'whole site'}`}</Text>
          <Text weight="bold">{`Plant documents (${result.pages.length})`}</Text>
          <List type="ordered">
            {result.pages.map((p) => (
              <ListItem key={p.url ?? p.title}>
                {p.url ? <Link href={p.url} openNewTab>{p.title}</Link> : p.title}
                {` — ${p.labels.join(', ')} · mentions ${p.tagsMentioned.join(', ')}`}
              </ListItem>
            ))}
          </List>
          <Text>{`MOC procedure: ${result.mocProcedure?.title ?? 'not found'}`}</Text>
          <Text weight="bold">{`Related MOCs (${result.relatedMocs.length})`}</Text>
          {result.relatedMocs.length > 0 ? (
            <List type="unordered">
              {result.relatedMocs.map((m) => (
                <ListItem key={m.key}>{`${m.key} ${m.summary} (${m.status ?? 'unknown status'}) · shares ${m.sharedTags.join(', ') || 'text match'}`}</ListItem>
              ))}
            </List>
          ) : (
            <Text>None</Text>
          )}
          <Text weight="bold">{`PSSR template (${result.pssr.length} items)`}</Text>
          <List type="unordered">
            {result.pssr.map((i) => (
              <ListItem key={i.title}>{`${i.title} — ${i.oshaRef}`}</ListItem>
            ))}
          </List>
          {result.warnings.length > 0 && (
            <SectionMessage appearance="warning" title="Warnings">
              {result.warnings.map((w) => (
                <Text key={w}>{w}</Text>
              ))}
            </SectionMessage>
          )}
        </Stack>
      )}
    </Section>
  );
};

// ---------------------------------------------------------------------------
// (h) Temporary-change watchdog (admin only): same code as the daily scheduled trigger
// ---------------------------------------------------------------------------

const Watchdog = () => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await invoke('runTemporaryCheckNow'));
    } catch {
      setResult({ ok: false, error: 'The check failed. Reload the page and try again.' });
    } finally {
      setBusy(false);
    }
  };

  const r = result?.result;
  return (
    <Section letter="h" title="Temporary-change watchdog">
      <Text>Every day Guideword checks temporary MOCs. When an open one is past its expiry date it is marked OVERDUE and gets one reminder comment per day. Closed MOCs (status category Done) are skipped and lose any old overdue flag. Run the same check now to test it.</Text>
      <Inline>
        <Button onClick={run} isDisabled={busy}>
          {busy ? 'Checking…' : 'Run the check now'}
        </Button>
      </Inline>
      {busy && <Spinner label="Checking temporary changes" />}
      {result && !result.ok && (
        <SectionMessage appearance="error" title="Watchdog failed">
          <Text>{result.error}</Text>
        </SectionMessage>
      )}
      {r && result.ok && (
        <SectionMessage appearance={r.overdue.length ? 'warning' : 'success'} title={`Checked ${r.checked} MOCs on ${r.today}`}>
          <Text>{`Temporary changes: ${r.temporary}. Overdue: ${r.overdue.join(', ') || 'none'}.`}</Text>
          {(r.closedSkipped ?? []).length > 0 && <Text>{`Closed, no reminder: ${r.closedSkipped.join(', ')}.`}</Text>}
          <Text>{`Reminder comments posted now: ${r.commentsPosted.join(', ') || 'none (already reminded today)'}.`}</Text>
          {r.cleared.length > 0 && <Text>{`No longer overdue: ${r.cleared.join(', ')}.`}</Text>}
          {r.errors.length > 0 && <Text>{`Problems: ${r.errors.join(' | ')}`}</Text>}
        </SectionMessage>
      )}
    </Section>
  );
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const App = () => {
  const [health, setHealth] = useState(null);
  const [rovoState, setRovoState] = useState(null);
  const [settings, setSettings] = useState(null);
  const [flash, setFlash] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const runHealth = useCallback(() => {
    setHealth(null);
    setRovoState(null);
    invoke('getHealth').then(setHealth);
    // rovo.isEnabled() is the documented bridge check; any error counts as "not available".
    rovo
      .isEnabled()
      .then((v) => setRovoState(v === true))
      .catch(() => setRovoState(false));
  }, []);

  const refreshSettings = useCallback(() => {
    invoke('getSettings')
      .then((s) => (s?.ok ? setSettings(s) : setLoadError(s?.error ?? 'Could not load settings.')));
  }, []);

  const refreshDemo = useCallback(() => {
    invoke('getDemoStatus').then((d) => d?.ok && setSettings((s) => ({ ...s, demo: d })));
  }, []);

  useEffect(() => {
    runHealth();
    refreshSettings();
  }, [runHealth, refreshSettings]);

  return (
    <Stack space="space.300">
      {/* Jira already shows the module title "Guideword setup" above this page. */}
      {settings?.demoMode && (
        <Inline>
          <DemoModeBadge />
        </Inline>
      )}
      <Text>AI Management of Change for Plant Alpha, Unit 200. Work through the sections from top to bottom.</Text>
      {flash && (
        <SectionMessage appearance={flash.appearance}>
          <Text>{flash.text}</Text>
        </SectionMessage>
      )}
      <HealthCheck health={health} rovoState={rovoState} onRefresh={runHealth} />
      {loadError ? (
        <SectionMessage appearance="error" title="Settings not loaded">
          <Text>{loadError}</Text>
        </SectionMessage>
      ) : !settings ? (
        <Spinner label="Loading settings" />
      ) : (
        <>
          <Targets
            targets={settings.targets}
            onSaved={(t) => setSettings((s) => ({ ...s, targets: t }))}
            setFlash={setFlash}
          />
          <DemoPlant targets={settings.targets} demo={settings.demo} siteUrl={health?.siteUrl} onChanged={refreshDemo} />
          <DemoMode
            demoMode={settings.demoMode}
            onChange={(v) => setSettings((s) => ({ ...s, demoMode: v }))}
            setFlash={setFlash}
          />
          <RoleMap
            roles={settings.roles}
            roleMap={settings.roleMap}
            onSaved={(m) => setSettings((s) => ({ ...s, roleMap: m }))}
            setFlash={setFlash}
          />
          <ValidatorGuide targets={settings.targets} testKey={settings.demo?.state?.issueKeys?.[0] ?? null} />
          <ContextCheck defaultKey={settings.demo?.state?.issueKeys?.[0] ?? ''} />
          <Watchdog />
        </>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
