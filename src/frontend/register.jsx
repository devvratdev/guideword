import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Tooltip,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { filterRows } from '../register/model';

/**
 * MOC Register — Jira project page (UI Kit). One resolver call (registerGetData) returns every
 * row and the KPI counts; filters run in the browser on that data (no extra calls).
 */

const RISK = {
  LOW: { label: 'Low', appearance: 'success', bold: false, rank: 1 },
  MEDIUM: { label: 'Medium', appearance: 'warning', bold: false, rank: 2 },
  HIGH: { label: 'High', appearance: 'danger', bold: false, rank: 3 },
  VERY_HIGH: { label: 'Very high', appearance: 'danger', bold: true, rank: 4 },
};

const RISK_OPTIONS = [
  { value: 'ALL', label: 'All risk levels' },
  { value: 'VERY_HIGH', label: 'Very high' },
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
  { value: 'NONE', label: 'Not reviewed yet' },
];

const GATE_OPTIONS = [
  { value: 'ALL', label: 'All gate states' },
  { value: 'NO_REVIEW', label: 'Needs AI safety review' },
  { value: 'AWAITING_SIGNOFF', label: 'Awaiting sign-off' },
  { value: 'PSSR_OPEN', label: 'PSSR open' },
  { value: 'READY', label: 'Ready to close' },
];

const tileStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
  minWidth: '170px',
});
const tileAlertStyle = xcss({
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
  minWidth: '170px',
  backgroundColor: 'color.background.danger',
});
const filterStyle = xcss({ width: '240px' });

const Tile = ({ value, label, hint, alert }) => (
  <Box xcss={alert ? tileAlertStyle : tileStyle}>
    <Stack space="space.050">
      <Heading size="large" as="h2">
        {String(value)}
      </Heading>
      <Text weight="semibold">{label}</Text>
      <Text size="small" color="color.text.subtle">
        {hint}
      </Text>
    </Stack>
  </Box>
);

const RiskLozenge = ({ level }) =>
  level ? (
    <Lozenge appearance={RISK[level].appearance} isBold={RISK[level].bold}>
      {RISK[level].label}
    </Lozenge>
  ) : (
    <Lozenge appearance="default">Not reviewed</Lozenge>
  );

const AuthLozenge = ({ row }) => {
  if (row.gateStatus === 'NO_REVIEW') {
    return (
      <Tooltip content={row.auth.message ?? 'Run the AI safety review first.'}>
        <Lozenge appearance="default">Auth: no review</Lozenge>
      </Tooltip>
    );
  }
  if (row.auth.stale) {
    return (
      <Tooltip content={row.auth.message}>
        <Lozenge appearance="removed">Auth: edited after review</Lozenge>
      </Tooltip>
    );
  }
  return row.auth.passes ? (
    <Lozenge appearance="success">Auth: passed</Lozenge>
  ) : (
    <Tooltip content={row.auth.message}>
      <Lozenge appearance="removed">Auth: blocked</Lozenge>
    </Tooltip>
  );
};

const PssrLozenge = ({ pssr }) => {
  if (pssr.missing) {
    return (
      <Tooltip content="Reviewed, but the PSSR checklist was not created. Jira blocks Done.">
        <Lozenge appearance="removed">PSSR: not created</Lozenge>
      </Tooltip>
    );
  }
  if (pssr.total === 0) return <Lozenge appearance="default">PSSR: none</Lozenge>;
  return pssr.passes ? (
    <Lozenge appearance="success">{`PSSR: ${pssr.done}/${pssr.total} done`}</Lozenge>
  ) : (
    <Tooltip content={`Open: ${pssr.open.join(', ')}`}>
      <Lozenge appearance="removed">{`PSSR: ${pssr.done}/${pssr.total} done`}</Lozenge>
    </Tooltip>
  );
};

const TempCell = ({ temporary }) => {
  if (!temporary) return <Text color="color.text.subtlest">Permanent</Text>;
  // Closed MOC: the temporary change is finished, so it is never flagged overdue.
  if (temporary.closed) return <Text color="color.text.subtlest">{temporary.expiry ? `Closed (was ${temporary.expiry})` : 'Closed'}</Text>;
  if (!temporary.expiry) return <Lozenge appearance="moved">No expiry date</Lozenge>;
  if (temporary.overdue) {
    return (
      <Inline space="space.075" alignBlock="center" shouldWrap>
        <Lozenge appearance="removed" isBold>
          OVERDUE
        </Lozenge>
        <Text>{`${temporary.daysOverdue} ${temporary.daysOverdue === 1 ? 'day' : 'days'} overdue (expired ${temporary.expiry})`}</Text>
      </Inline>
    );
  }
  return <Text>{temporary.expiry}</Text>;
};

const STATUS_APPEARANCE = { new: 'default', indeterminate: 'inprogress', done: 'success' };
const STATUS_RANK = { new: 1, indeterminate: 2, done: 3 };

const StatusLozenge = ({ row }) => (
  <Lozenge appearance={STATUS_APPEARANCE[row.statusCategory] ?? 'default'}>{row.status ?? 'Unknown'}</Lozenge>
);

const HEAD = {
  cells: [
    { key: 'key', content: 'Key', isSortable: true, width: 7 },
    { key: 'summary', content: 'Summary', isSortable: true, width: 27 },
    { key: 'status', content: 'Status', isSortable: true, width: 9 },
    { key: 'type', content: 'Type', isSortable: true, width: 9 },
    { key: 'risk', content: 'Risk', isSortable: true, width: 9 },
    { key: 'gates', content: 'Gates (Auth / PSSR)', width: 17 },
    { key: 'signoffs', content: 'Sign-offs', isSortable: true, width: 7 },
    { key: 'expiry', content: 'Temporary expiry', isSortable: true, width: 15 },
  ],
};

const keyNum = (k) => Number(String(k).split('-').pop()) || 0;

function toTableRow(r) {
  return {
    key: r.key,
    cells: [
      { key: keyNum(r.key), content: <Link href={r.url}>{r.key}</Link> },
      { key: r.summary.toLowerCase(), content: <Text>{r.summary}</Text> },
      { key: `${STATUS_RANK[r.statusCategory] ?? 0}${r.status ?? ''}`, content: <StatusLozenge row={r} /> },
      { key: r.changeType ?? '~', content: <Text>{r.changeType ?? 'Not set'}</Text> },
      { key: (r.riskLevel ? RISK[r.riskLevel].rank : 0) * 100000 + keyNum(r.key), content: <RiskLozenge level={r.riskLevel} /> },
      {
        key: r.gateStatus,
        content: (
          <Inline space="space.050" shouldWrap>
            <AuthLozenge row={r} />
            <PssrLozenge pssr={r.pssr} />
          </Inline>
        ),
      },
      {
        key: r.signOffs.required ? r.signOffs.signed / r.signOffs.required : -1,
        content: <Text>{r.signOffs.required ? `${r.signOffs.signed}/${r.signOffs.required}` : '—'}</Text>,
      },
      {
        key: r.temporary?.overdue ? `0${r.temporary.expiry}` : r.temporary?.expiry ? `1${r.temporary.expiry}` : '2',
        content: <TempCell temporary={r.temporary} />,
      },
    ],
  };
}

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [risk, setRisk] = useState(RISK_OPTIONS[0]);
  const [gate, setGate] = useState(GATE_OPTIONS[0]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    invoke('registerGetData')
      .then((r) => (r?.ok ? setData(r) : setError(r?.error ?? 'Could not load the MOC Register.')))
      .catch(() => setError('Could not load the MOC Register. Reload the page to try again.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(() => {
    if (!data?.rows) return [];
    return filterRows(data.rows, { risk: risk.value, gate: gate.value });
  }, [data, risk, gate]);

  if (loading && !data) return <Spinner size="large" label="Loading the MOC Register" />;
  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="The MOC Register could not load">
        <Text>{error}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }

  const k = data.kpis;
  const filtered = risk.value !== 'ALL' || gate.value !== 'ALL';

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Inline space="space.100" alignBlock="center">
          <Text>{`Plant Alpha, Unit 200 · every work item labelled moc in ${data.projectKey}`}</Text>
          {data.demoMode && (
            <Tooltip content="Demo mode is on: the requester may sign their own change. Turn it off in Guideword setup.">
              <Lozenge appearance="moved" isBold>
                DEMO MODE
              </Lozenge>
            </Tooltip>
          )}
        </Inline>
        <Button onClick={load} isDisabled={loading} iconBefore="refresh">
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Inline>

      {data.warning && (
        <SectionMessage appearance="warning">
          <Text>{data.warning}</Text>
        </SectionMessage>
      )}

      {k.total === 0 ? (
        <Stack space="space.200" alignInline="center">
          <EmptyState
            header="No MOCs in this project yet"
            description="Label a work item moc (or open it and choose Make this an MOC in the Guideword panel), or load the Plant Alpha demo data from Guideword setup."
          />
          <Link href={data.setupUrl}>Open Guideword setup</Link>
        </Stack>
      ) : (
        <>
          <Inline space="space.200" shouldWrap>
            <Tile value={k.total} label="Total MOCs" hint="In this project" />
            <Tile value={k.highOrAbove} label="High or very high risk" hint="Final risk after rule floors" />
            <Tile value={k.pendingSignOffs} label="Pending sign-offs" hint="Reviewed, not yet authorized" />
            <Tile value={k.overdueTemporary} label="Overdue temporary" hint="Past the approved expiry" alert={k.overdueTemporary > 0} />
          </Inline>

          <Inline space="space.200" alignBlock="end" shouldWrap>
            <Box xcss={filterStyle}>
              <Stack space="space.050">
                <Label labelFor="gw-filter-risk">Risk level</Label>
                <Select inputId="gw-filter-risk" options={RISK_OPTIONS} value={risk} onChange={(v) => setRisk(v ?? RISK_OPTIONS[0])} />
              </Stack>
            </Box>
            <Box xcss={filterStyle}>
              <Stack space="space.050">
                <Label labelFor="gw-filter-gate">Gate status</Label>
                <Select inputId="gw-filter-gate" options={GATE_OPTIONS} value={gate} onChange={(v) => setGate(v ?? GATE_OPTIONS[0])} />
              </Stack>
            </Box>
            {filtered && (
              <Button
                appearance="subtle"
                onClick={() => {
                  setRisk(RISK_OPTIONS[0]);
                  setGate(GATE_OPTIONS[0]);
                }}
              >
                Clear filters
              </Button>
            )}
            <Text color="color.text.subtle">{`Showing ${rows.length} of ${k.total}`}</Text>
          </Inline>

          <DynamicTable
            caption="All MOCs"
            head={HEAD}
            rows={rows.map(toTableRow)}
            rowsPerPage={25}
            isLoading={loading}
            defaultSortKey="risk"
            defaultSortOrder="DESC"
            emptyView={<Text>No MOCs match these filters. Clear the filters to see every MOC.</Text>}
          />
          <Text size="small" color="color.text.subtlest">
            {`Sorted by risk, highest first. Gate states use the same logic as the Jira workflow validators. Dates in UTC (today ${data.today}).`}
          </Text>
          {data.truncated && <Text size="small">Showing the newest 500 MOCs.</Text>}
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
