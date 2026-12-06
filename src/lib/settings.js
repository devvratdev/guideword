import { kvs } from '@forge/kvs';

/**
 * All Guideword settings live in Forge KVS (Jira installation).
 * Keys are namespaced so later phases can add more without collisions.
 */
export const KEYS = Object.freeze({
  targets: 'settings:targets',
  demoMode: 'settings:demoMode',
  roleMap: 'settings:roleMap',
  demoState: 'demo:state',
});

/** Roles that must sign off an MOC (order = display order). */
export const ROLES = Object.freeze(['PROCESS_ENGINEER', 'OPERATIONS', 'EHS', 'PLANT_MANAGER']);

export const ROLE_LABELS = Object.freeze({
  PROCESS_ENGINEER: 'Process engineer',
  OPERATIONS: 'Operations',
  EHS: 'EHS (environment, health and safety)',
  PLANT_MANAGER: 'Plant manager',
});

const emptyRoleMap = () => Object.fromEntries(ROLES.map((r) => [r, null]));

/** { projectId, projectKey, projectName, projectStyle, spaceId, spaceKey, spaceName } or null. */
export async function getTargets() {
  return (await kvs.get(KEYS.targets)) ?? null;
}

export async function setTargets(targets) {
  await kvs.set(KEYS.targets, targets);
}

/** Demo mode defaults to false. */
export async function getDemoMode() {
  return (await kvs.get(KEYS.demoMode)) === true;
}

export async function setDemoMode(enabled) {
  await kvs.set(KEYS.demoMode, enabled === true);
}

/** Always returns every role, with null for unmapped ones. */
export async function getRoleMap() {
  const stored = (await kvs.get(KEYS.roleMap)) ?? {};
  const map = emptyRoleMap();
  for (const role of ROLES) {
    if (typeof stored[role] === 'string' && stored[role]) map[role] = stored[role];
  }
  return map;
}

/** Only known roles and non-empty string account IDs are kept. */
export async function setRoleMap(input) {
  const map = emptyRoleMap();
  for (const role of ROLES) {
    const v = input?.[role];
    if (typeof v === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(v)) map[role] = v;
  }
  await kvs.set(KEYS.roleMap, map);
  return map;
}

export async function getDemoState() {
  return (await kvs.get(KEYS.demoState)) ?? null;
}

export async function setDemoState(state) {
  await kvs.set(KEYS.demoState, state);
}

export async function clearDemoState() {
  await kvs.delete(KEYS.demoState);
}
