// Adapter I/O untuk memuat daftar sepatu dari storage sebelum memanggil analyzer Hari H murni.
import {
  buildLocalRaceDayAnalysis,
  buildRaceDaySnapshot,
  type RaceDayAnalysis,
  type RaceDayAnalyzerInput,
  type RaceDaySnapshot,
} from '../analytics/raceDayAnalyzer.ts';
import { loadShoes } from './shoeStore.ts';

function resolveShoesInput(input: RaceDayAnalyzerInput): RaceDayAnalyzerInput {
  return input.shoes !== undefined ? input : { ...input, shoes: loadShoes() };
}

export function buildRaceDaySnapshotFromStorage(input: RaceDayAnalyzerInput): RaceDaySnapshot {
  return buildRaceDaySnapshot(resolveShoesInput(input));
}

export function buildLocalRaceDayAnalysisFromStorage(input: RaceDayAnalyzerInput): RaceDayAnalysis {
  return buildLocalRaceDayAnalysis(resolveShoesInput(input));
}
