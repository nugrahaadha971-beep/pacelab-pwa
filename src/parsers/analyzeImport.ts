import { buildActivityInsights, type ActivityInsights } from '../analytics/activityInsights.ts';
import type { Activity } from './core/activityModel.ts';
import { fitToActivity } from './core/fitActivity.ts';
import { gpxToActivity, type GpxParseOptions } from './core/gpxActivity.ts';
import { toDraft, type Draft } from './core/toDraft.ts';

export interface AnalyzedImport {
  activity: Activity;
  draft: Draft;
  insights: ActivityInsights;
}

/** Parsing + analisis mendalam berkas .FIT sambil menghasilkan draft siap simpan ke IndexedDB. */
export function analyzeFitImport(buf: ArrayBuffer, profileMaxHr?: number): AnalyzedImport {
  const activity = fitToActivity(buf);
  const isGeneric = activity.sport === 'generic' || activity.sport.startsWith('generic:');
  if (activity.sportKind !== 'running' && activity.sportKind !== 'walking' && !isGeneric) {
    throw new Error('Berkas FIT ini bukan aktivitas lari/jalan (mis. sepeda atau renang).');
  }
  const draft = toDraft(activity, profileMaxHr);
  const insights = buildActivityInsights(activity);
  return { activity, draft, insights };
}

/** Parsing + analisis mendalam berkas .GPX sambil menghasilkan draft siap simpan ke IndexedDB. */
export function analyzeGpxImport(
  xml: string,
  profileMaxHr?: number,
  opts?: GpxParseOptions,
): AnalyzedImport {
  const activity = gpxToActivity(xml, opts);
  const draft = toDraft(activity, profileMaxHr);
  const insights = buildActivityInsights(activity);
  return { activity, draft, insights };
}
