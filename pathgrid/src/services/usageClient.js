/**
 * The visitor app's usage recorder (see usage.js): each thing is counted at
 * most once per visit. Firestore is loaded only when something is sent, and
 * without Firebase (demo, tests) nothing is written.
 */
import { createUsageRecorder } from './usage';

const send = async (event) => (await import('./dbService')).recordUsage(event);

/** trackUsage(buildingId, metric, key) - never throws, never waits. */
export const trackUsage = createUsageRecorder(send);
