// Shim re-export tipis → src/engine/core/ (Fase 3–4 konsolidasi engine).
export {
  currentVdot,
  defaultWeeklyKmFor,
  distanceToKm,
  formatRaceDistanceLabel,
  isStandardRaceDistance,
  MAX_CUSTOM_RACE_KM,
  MIN_CUSTOM_RACE_KM,
  normalizeRaceDistance,
  parseCustomDistanceKm,
  PENALTY_RULES,
  penaltyPct,
  RACE_KM,
  RACE_SUITE_WINDOW_DAYS,
  vdot,
  velocityFor,
  ZONE_FRACTION,
} from '../engine/core/physiology.ts';
export { projectRiegelTimeSec, projectRiegelTimeSec as riegelProject } from '../engine/core/riegel.ts';
