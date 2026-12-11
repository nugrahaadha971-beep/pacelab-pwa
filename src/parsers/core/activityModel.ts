import type { IntervalLap, LapSplit } from '../../analytics/types.ts';

export type SportKind = 'running' | 'walking' | 'cycling' | 'swimming' | 'other';
export type CadenceUnit = 'spm' | 'rpm_per_foot' | 'unknown';

export interface ActivityPoint {
  lat: number | null;
  lon: number | null;
  ele: number | null;
  tMs: number;
  distM: number | null;
  hr: number | null;
  /** Cadence ter-normalisasi dalam spm (steps per minute) atau rpm saat bersepeda. */
  cadSpm: number | null;
  speedMs: number | null;
  stepLengthM?: number | null;
  seg: number;
}

export interface DeveloperFieldValue {
  name: string;
  value: number | string;
  units?: string;
}

export interface Activity {
  source: 'fit' | 'gpx';
  sport: string;
  sportKind: SportKind;
  explicitSportMeta?: boolean;
  deviceName: string | null;
  startedAtMs: number;
  distanceM: number;
  movingSec: number;
  elapsedSec: number;
  avgHr: number | null;
  maxHr: number | null;
  avgCadenceSpm: number | null;
  maxCadenceSpm?: number | null;
  avgStepLengthM?: number | null;
  calories?: number | null;
  cadenceUnit: CadenceUnit;
  elevationGainM: number | null;
  eleThresholdM: number;
  laps: LapSplit[];
  intervalLaps?: IntervalLap[];
  points: ActivityPoint[];
  developerFields?: DeveloperFieldValue[];
}
