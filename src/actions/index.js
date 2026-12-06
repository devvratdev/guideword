import { createPssrItemsHandler } from './createPssrItems';
import { findLessonsLearnedHandler } from './findLessonsLearned';
import { getChangeContextHandler } from './getChangeContext';
import { getGateStatusHandler } from './getGateStatus';
import { saveSafetyReviewHandler } from './saveSafetyReview';
import { safeAction } from './shared';

/**
 * Rovo action entry points (manifest: function handler index.<name>).
 * Each is wrapped so it never throws to Rovo and logs one short line per call.
 */
export const getChangeContext = safeAction('get-change-context', getChangeContextHandler);
export const saveSafetyReview = safeAction('save-safety-review', saveSafetyReviewHandler);
export const createPssrItems = safeAction('create-pssr-items', createPssrItemsHandler);
export const getGateStatus = safeAction('get-gate-status', getGateStatusHandler);
export const findLessonsLearned = safeAction('find-lessons-learned', findLessonsLearnedHandler);
