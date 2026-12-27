import { useState } from 'react';
import { BarChart3, HelpCircle, History } from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import type { PlanSession, UserProfile, Workout } from '../analytics/types';
import Analitik from './Analitik';
import GlossarySheet from './GlossarySheet';
import Riwayat from './Riwayat';

export type StatistikSubTab = 'analitik' | 'riwayat';

interface StatistikProps {
  profile: UserProfile;
  workouts: Workout[];
  plannedSessions?: ReadonlyArray<PlanSession>;
  achievements?: ReadonlyArray<AchievementStatus>;
  reload: () => void;
  subTab: StatistikSubTab;
  onSubTabChange: (tab: StatistikSubTab) => void;
  onNavigateToTarget?: () => void;
  onNavigateToProfil?: () => void;
}

export default function Statistik({
  profile,
  workouts,
  plannedSessions,
  reload,
  subTab,
  onSubTabChange,
  onNavigateToTarget,
  onNavigateToProfil,
}: StatistikProps) {
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [glossaryTermId, setGlossaryTermId] = useState<string | null>(null);

  const openGlossary = (termId?: string) => {
    setGlossaryTermId(termId ?? null);
    setGlossaryOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Header: Judul di kiri, Analitik | Riwayat + Tombol Kamus di kanan */}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold tracking-tight text-white">
          Statistik
        </h1>

        <div className="flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Tampilan Statistik"
            className="inline-flex rounded-xl border border-white/[0.08] bg-[#151518] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'analitik'}
              onClick={() => onSubTabChange('analitik')}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-display text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:px-3.5 ${
                subTab === 'analitik'
                  ? 'bg-accent font-extrabold text-[#0C0C0E]'
                  : 'font-semibold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <BarChart3 size={15} strokeWidth={1.75} aria-hidden />
              <span>Analitik</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'riwayat'}
              onClick={() => onSubTabChange('riwayat')}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-display text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:px-3.5 ${
                subTab === 'riwayat'
                  ? 'bg-accent font-extrabold text-[#0C0C0E]'
                  : 'font-semibold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <History size={15} strokeWidth={1.75} aria-hidden />
              <span>Riwayat</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openGlossary()}
            aria-label="Buka Kamus Istilah Lari"
            title="Kamus Istilah Lari"
            className="flex h-[52px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#151518] text-zinc-300 transition hover:border-white/25 hover:text-accent active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <HelpCircle size={18} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </header>

      {subTab === 'analitik' ? (
        <Analitik
          profile={profile}
          workouts={workouts}
          plannedSessions={plannedSessions}
          embedded
          onOpenGlossary={openGlossary}
          onNavigateToTarget={onNavigateToTarget}
          onNavigateToProfil={onNavigateToProfil}
        />
      ) : (
        <div className="mx-auto max-w-4xl">
          <Riwayat profile={profile} workouts={workouts} reload={reload} embedded />
        </div>
      )}

      <GlossarySheet
        open={glossaryOpen}
        initialTermId={glossaryTermId}
        onClose={() => setGlossaryOpen(false)}
      />
    </div>
  );
}
