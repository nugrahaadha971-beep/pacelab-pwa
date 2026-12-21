import type { ActivityHrOptions } from '../analytics/activityAnalysis.ts';
import { buildActivityInsights, type ActivityInsights } from '../analytics/activityInsights.ts';
import type { WorkoutType } from '../analytics/types.ts';
import type { Activity } from './core/activityModel.ts';
import { fitToActivity } from './core/fitActivity.ts';
import { gpxToActivity, type GpxParseOptions } from './core/gpxActivity.ts';
import { toDraft, type Draft } from './core/toDraft.ts';
import { detectActivityCategory, type ActivityCategoryDetection } from './detectActivityCategory.ts';

export interface AnalyzedImport {
  activity: Activity;
  draft: Draft;
  insights: ActivityInsights;
  detection: ActivityCategoryDetection;
  recommendedWorkoutType: WorkoutType;
}

export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;

function assertWithinImportLimit(byteLength: number, formatLabel: 'FIT' | 'GPX'): void {
  if (byteLength > MAX_IMPORT_BYTES) {
    throw new Error(`Ukuran berkas ${formatLabel} melebihi batas maksimal 15 MB.`);
  }
}

function measureUtf8Bytes(text: string): number {
  if (text.length > MAX_IMPORT_BYTES) return text.length;
  if (text.length * 3 <= MAX_IMPORT_BYTES) return text.length;
  return new TextEncoder().encode(text).byteLength;
}

/** Parsing + analisis mendalam berkas .FIT sambil menghasilkan draft siap simpan ke IndexedDB. */
export function analyzeFitImport(
  buf: ArrayBuffer,
  profileMaxHr?: number,
  hrOpts?: ActivityHrOptions,
): AnalyzedImport {
  assertWithinImportLimit(buf.byteLength, 'FIT');
  const activity = fitToActivity(buf);
  const isGeneric = activity.sport === 'generic' || activity.sport.startsWith('generic:');
  if (activity.sportKind !== 'running' && activity.sportKind !== 'walking' && !isGeneric) {
    throw new Error('Berkas FIT ini bukan aktivitas lari/jalan (mis. sepeda atau renang).');
  }
  const draft = toDraft(activity, profileMaxHr, hrOpts);
  const insights = buildActivityInsights(activity);
  const detection = detectActivityCategory(activity, draft);
  return {
    activity,
    draft,
    insights,
    detection,
    recommendedWorkoutType: detection.recommendedWorkoutType,
  };
}

/** Parsing + analisis mendalam berkas .GPX sambil menghasilkan draft siap simpan ke IndexedDB. */
export function analyzeGpxImport(
  xml: string,
  profileMaxHr?: number,
  opts?: GpxParseOptions,
  hrOpts?: ActivityHrOptions,
): AnalyzedImport {
  assertWithinImportLimit(measureUtf8Bytes(xml), 'GPX');
  const activity = gpxToActivity(xml, opts);
  const draft = toDraft(activity, profileMaxHr, hrOpts);
  const insights = buildActivityInsights(activity);
  const detection = detectActivityCategory(activity, draft);
  return {
    activity,
    draft,
    insights,
    detection,
    recommendedWorkoutType: detection.recommendedWorkoutType,
  };
}
