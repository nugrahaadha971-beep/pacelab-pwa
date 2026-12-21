import { useState } from 'react';
import { BarChart3, History } from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import type { UserProfile, Workout } from '../analytics/types';
import Analitik from './Analitik';
import GlossarySheet from './GlossarySheet';
import Riwayat from './Riwayat';

export type StatistikSubTab = 'analitik' | 'riwayat';

interface StatistikProps {
  profile: UserProfile;
  workouts: Workout[];
  achievements?: ReadonlyArray<AchievementStatus>;
  reload: () => void;
  subTab: StatistikSubTab;
  onSubTabChange: (tab: StatistikSubTab) => void;
  onNavigateToTarget?: () => void;
}

export default function Statistik({
  profile,
  workouts,
  reload,
  subTab,
  onSubTabChange,
  onNavigateToTarget,
}: StatistikProps) {
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [glossaryTermId, setGlossaryTermId] = useState<string | null>(null);

  const openGlossary = (termId?: string) => {
    setGlossaryTermId(termId ?? null);
    setGlossaryOpen(true);
  };

  return (
    <div className="space-y-3.5 pb-28">
      {/* Header: Judul di kiri, Analitik | Riwayat + Tombol ? Kamus di kanan */}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
          Statistik
        </h1>

        <div className="flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Tampilan Statistik"
            className="inline-flex rounded-xl border border-white/10 bg-[#121216] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'analitik'}
              onClick={() => onSubTabChange('analitik')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-display text-xs transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:px-3.5 ${
                subTab === 'analitik'
                  ? 'bg-[#BEF264] font-extrabold text-[#09090B]'
                  : 'font-bold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <BarChart3 size={14} aria-hidden />
              <span>Analitik</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'riwayat'}
              onClick={() => onSubTabChange('riwayat')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-display text-xs transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:px-3.5 ${
                subTab === 'riwayat'
                  ? 'bg-[#BEF264] font-extrabold text-[#09090B]'
                  : 'font-bold text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <History size={14} aria-hidden />
              <span>Riwayat</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openGlossary()}
            aria-label="Buka Kamus Istilah Lari"
            title="Kamus Istilah Lari"
            className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#121216] font-mono text-sm font-extrabold text-[#BEF264] transition hover:border-[#BEF264]/50 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            ?
          </button>
        </div>
      </header>

      {subTab === 'analitik' ? (
        <Analitik
          profile={profile}
          workouts={workouts}
          embedded
          onOpenGlossary={openGlossary}
          onNavigateToTarget={onNavigateToTarget}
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
