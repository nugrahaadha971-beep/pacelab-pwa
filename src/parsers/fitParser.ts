import type { WorkoutDraft } from '../analytics/types.ts';
import { fitToActivity } from './core/fitActivity.ts';
import { toDraft } from './core/toDraft.ts';

type Draft = Omit<WorkoutDraft, 'workoutType' | 'rpe'>;

/** Memakai pipeline parser FIT utama (`fitToActivity` + `toDraft`). */
export function parseFit(buf: ArrayBuffer): Draft {
  const activity = fitToActivity(buf);
  const isGeneric = activity.sport === 'generic' || activity.sport.startsWith('generic:');
  if (activity.sportKind !== 'running' && activity.sportKind !== 'walking' && !isGeneric) {
    throw new Error('Berkas FIT ini bukan aktivitas lari/jalan (mis. sepeda atau renang).');
  }
  return toDraft(activity);
}
