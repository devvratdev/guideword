import Resolver from '@forge/resolver';
import { route } from '@forge/api';
import { confluenceAsApp, describeError, jiraAsUser } from '../lib/http';
import {
  ROLES,
  ROLE_LABELS,
  getDemoMode,
  getRoleMap,
  getTargets,
  setDemoMode,
  setRoleMap,
  setTargets,
} from '../lib/settings';
import { getDemoStatus, loadNext, resetNext } from '../demo/loader';
import { projectStyleLabel } from '../demo/plan';
import { changeTextOf, gatherContext } from '../context/gather';
import { pssrTemplate, ruleFloor } from '../engine/rules';
import { definePanelResolvers } from './panel';
import { defineRegisterResolvers } from './register';
import { runTemporaryCheck } from '../triggers/watchdog';

/**
 * Resolvers for the "Guideword setup" admin page.
 * Identity always comes from Forge (asUser calls / invocation context), never from payloads.
 *
 * ONE resolver function serves the setup page, the issue panel and the MOC Register, so any
 * module could call any key below. That is why every setup resolver except getHealth checks on
 * the backend that the caller is a Jira administrator — reads too (listSpaces runs as the app and
 * would otherwise show Confluence space names to any Jira user).
 */
const resolver = new Resolver();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** True when the current user holds the Jira global permission ADMINISTER. */
async function isJiraAdmin() {
  const res = await jiraAsUser(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  return { ok: res.ok, admin: res.ok && res.body?.permissions?.ADMINISTER?.havePermission === true, res };
}

const NOT_ADMIN = {
  ok: false,
  error: 'Only Jira administrators can change Guideword setup.',
};

const CRASHED = { ok: false, error: 'Something went wrong. Reload the page; if it happens again, check the Guideword app logs.' };

/** Never throws to the UI: uniform error shape and one log line. */
const safe = (name, fn) => async (req) => {
  try {
    return await fn(req);
  } catch (err) {
    console.error(`Setup resolver ${name} error: ${err?.message}`);
    return CRASHED;
  }
};

/** Backend admin check (Jira global permission ADMINISTER) + safe(). */
const adminOnly = (name, fn) =>
  safe(name, async (req) => {
    const { admin } = await isJiraAdmin();
    if (!admin) return NOT_ADMIN;
    return fn(req);
  });

async function fetchProjects() {
  const projects = [];
  for (let startAt = 0, page = 0; page < 10; page += 1) {
    const res = await jiraAsUser(
      route`/rest/api/3/project/search?startAt=${String(startAt)}&maxResults=50&orderBy=name`
    );
    if (!res.ok) return { ok: false, error: describeError(res) };
    for (const p of res.body?.values ?? []) {
      projects.push({
        id: String(p.id),
        key: p.key,
        name: p.name,
        style: p.style ?? null,
        styleLabel: projectStyleLabel(p.style),
        projectTypeKey: p.projectTypeKey ?? null,
      });
    }
    if (res.body?.isLast !== false) break;
    startAt += 50;
  }
  return { ok: true, projects };
}

async function fetchSpaces() {
  const spaces = [];
  let cursor = null;
  for (let page = 0; page < 10; page += 1) {
    const res = cursor
      ? await confluenceAsApp(route`/wiki/api/v2/spaces?limit=100&status=current&cursor=${cursor}`)
      : await confluenceAsApp(route`/wiki/api/v2/spaces?limit=100&status=current`);
    if (!res.ok) return { ok: false, status: res.status, error: describeError(res) };
    for (const s of res.body?.results ?? []) {
      spaces.push({ id: String(s.id), key: s.key, name: s.name, type: s.type ?? null });
    }
    const next = res.body?._links?.next;
    const m = next && /[?&]cursor=([^&]+)/.exec(next);
    if (!m) break;
    cursor = decodeURIComponent(m[1]);
  }
  spaces.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, spaces };
}

// ---------------------------------------------------------------------------
// Read resolvers
// ---------------------------------------------------------------------------

/** Server-side health checks (Rovo is checked in the browser with rovo.isEnabled()). */
resolver.define('getHealth', safe('getHealth', async () => {
  const [me, conf, perm] = await Promise.all([
    jiraAsUser(route`/rest/api/3/myself`),
    confluenceAsApp(route`/wiki/api/v2/spaces?limit=1`),
    isJiraAdmin(),
  ]);
  let siteUrl = null;
  try {
    siteUrl = me.ok && me.body?.self ? new URL(me.body.self).origin : null;
  } catch {
    siteUrl = null;
  }
  const checks = [
    {
      id: 'jira',
      label: 'Jira connection',
      ok: me.ok,
      detail: me.ok ? `Signed in as ${me.body?.displayName ?? 'current user'}` : describeError(me),
      hint: 'Reinstall or upgrade Guideword on this site (Apps → Manage apps), then reload this page.',
    },
    {
      id: 'confluence',
      label: 'Confluence connection',
      ok: conf.ok,
      detail: conf.ok ? 'Guideword can read your Confluence plant documents' : describeError(conf),
      hint: 'Add Confluence to the Guideword installation (Atlassian Administration → Apps → Guideword → connect Confluence), then reload.',
    },
    {
      id: 'admin',
      label: 'Current user is a Jira administrator',
      ok: perm.admin,
      detail: perm.ok ? (perm.admin ? 'You can configure Guideword (Jira administrator)' : 'You are not a Jira administrator') : describeError(perm.res),
      hint: 'Ask an organization admin to give you the "Administer Jira" global permission.',
    },
  ];
  console.log(`Health: ${checks.map((c) => `${c.id}=${c.ok ? 'ok' : 'FAIL'}`).join(', ')}`);
  return { ok: true, checks, siteUrl };
}));

/** Everything the setup page needs on load (except health and the dropdown lists). Admin only. */
resolver.define('getSettings', adminOnly('getSettings', async () => {
  const [targets, demoMode, roleMap, demo] = await Promise.all([
    getTargets(),
    getDemoMode(),
    getRoleMap(),
    getDemoStatus(),
  ]);
  return {
    ok: true,
    targets,
    demoMode,
    roleMap,
    roles: ROLES.map((r) => ({ key: r, label: ROLE_LABELS[r] })),
    demo,
  };
}));

resolver.define('listProjects', adminOnly('listProjects', async () => fetchProjects()));
resolver.define('listSpaces', adminOnly('listSpaces', async () => fetchSpaces()));
resolver.define('getDemoStatus', adminOnly('getDemoStatus', async () => ({ ok: true, ...(await getDemoStatus()) })));

// ---------------------------------------------------------------------------
// Write resolvers (admin only)
// ---------------------------------------------------------------------------

/**
 * Saves the target project and space. Names and styles are looked up server side,
 * so the stored values never come from the browser.
 */
resolver.define(
  'saveTargets',
  adminOnly('saveTargets', async ({ payload }) => {
    const projectKey = String(payload?.projectKey ?? '');
    const spaceId = String(payload?.spaceId ?? '');
    const [projects, spaces] = await Promise.all([fetchProjects(), fetchSpaces()]);
    if (!projects.ok) return { ok: false, error: `Could not read Jira projects (${projects.error}).` };
    // Confluence is optional (app.compatibility): with no space chosen and Confluence unreachable,
    // the project is saved alone. A chosen space must still exist.
    if (!spaces.ok && spaceId) return { ok: false, error: `Could not read Confluence spaces (${spaces.error}).` };
    const project = projects.projects.find((p) => p.key === projectKey);
    const space = spaces.ok ? spaces.spaces.find((s) => s.id === spaceId) ?? null : null;
    if (!project) return { ok: false, error: 'Choose a Jira project from the list.' };
    if (!space && spaces.ok) return { ok: false, error: 'Choose a Confluence space from the list.' };
    const targets = {
      projectId: project.id,
      projectKey: project.key,
      projectName: project.name,
      projectStyle: project.style,
      spaceId: space?.id ?? null,
      spaceKey: space?.key ?? null,
      spaceName: space?.name ?? null,
      savedAt: new Date().toISOString(),
    };
    await setTargets(targets);
    console.log(`Targets saved: project ${project.key} (${project.style}), space ${space?.key ?? 'none'}`);
    return { ok: true, targets };
  })
);

resolver.define(
  'setDemoMode',
  adminOnly('setDemoMode', async ({ payload }) => {
    const enabled = payload?.enabled === true;
    await setDemoMode(enabled);
    console.log(`Demo mode set to ${enabled}`);
    return { ok: true, demoMode: enabled };
  })
);

resolver.define(
  'saveRoleMap',
  adminOnly('saveRoleMap', async ({ payload }) => {
    const roleMap = await setRoleMap(payload?.roleMap);
    console.log(`Role map saved: ${ROLES.map((r) => `${r}=${roleMap[r] ? 'set' : 'empty'}`).join(', ')}`);
    return { ok: true, roleMap };
  })
);

resolver.define('loadDemoNext', adminOnly('loadDemoNext', async () => loadNext()));
resolver.define('resetDemoNext', adminOnly('resetDemoNext', async () => resetNext()));

// ---------------------------------------------------------------------------
// Diagnostics (admin only, read only): context engine + rule floor on one work item
// ---------------------------------------------------------------------------

resolver.define(
  'runContextCheck',
  adminOnly('runContextCheck', async ({ payload }) => {
    const ctx = await gatherContext(payload?.issueKey);
    if (!ctx.ok) return { ok: false, error: ctx.error, warnings: ctx.warnings ?? [] };
    const floor = ruleFloor({
      changeType: ctx.intake.changeType,
      tags: ctx.tags,
      text: changeTextOf(ctx),
      temporary: ctx.intake.temporary,
      contextPages: ctx.pages,
    });
    const pssr = pssrTemplate(ctx.intake.changeType, ctx.tags, {
      reliefBasis: ctx.pages.some((p) => p.labels.includes('relief-basis')),
    });
    // Counts only: page titles and floor reasons are content, not needed in logs.
    console.log(
      `Context check ${ctx.issueKey}: tags=${ctx.tags.length} pages=${ctx.pages.length} procedure=${ctx.mocProcedure ? 'yes' : 'no'} related=${
        ctx.relatedMocs.length
      } floor=${floor.floor} bytes=${ctx.stats.bytes} ms=${ctx.stats.ms} warnings=${ctx.warnings.length}`
    );
    return {
      ok: true,
      issueKey: ctx.issueKey,
      summary: ctx.issue.summary,
      tags: ctx.tags,
      knowledgeSpace: ctx.knowledgeSpace,
      pages: ctx.pages.map((p) => ({ title: p.title, url: p.url, labels: p.labels, tagsMentioned: p.tagsMentioned })),
      mocProcedure: ctx.mocProcedure ? { title: ctx.mocProcedure.title, url: ctx.mocProcedure.url } : null,
      relatedMocs: ctx.relatedMocs,
      floor,
      pssr,
      warnings: ctx.warnings,
      stats: ctx.stats,
    };
  })
);

// Temporary-change watchdog on demand (admin only). Same code as the daily scheduled trigger,
// which runs as the app; idempotent: at most one overdue comment per MOC per day.
resolver.define(
  'runTemporaryCheckNow',
  adminOnly('runTemporaryCheckNow', async () => {
    const r = await runTemporaryCheck({ trigger: 'manual' });
    return { ok: r.ok, result: r, error: r.ok ? null : r.errors[0] };
  })
);

// Issue panel resolvers (no admin check: every rule is enforced per call in panel.js).
definePanelResolvers(resolver);
// MOC Register (project page): read-only, runs as the user.
defineRegisterResolvers(resolver);

export const handler = resolver.getDefinitions();
