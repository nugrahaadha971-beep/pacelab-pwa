import { useState } from 'react';
import { Award, CheckCircle2, Lock } from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import BadgeEmblem, { TIER_THEME } from './BadgeEmblem';
import { fmtDate } from './format';
import Sheet from './Sheet';

type BadgeFilter = 'all' | 'unlocked' | 'locked';

const FILTERS: ReadonlyArray<{ id: BadgeFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'unlocked', label: 'Terbuka' },
  { id: 'locked', label: 'Terkunci' },
];

export default function AchievementsSection({
  statuses,
  className = '',
}: {
  statuses: ReadonlyArray<AchievementStatus>;
  className?: string;
}) {
  const [selected, setSelected] = useState<AchievementStatus | null>(null);
  const [filter, setFilter] = useState<BadgeFilter>('all');

  const totalLevelsUnlocked = statuses.reduce((sum, s) => sum + s.level, 0);
  const maxLevelsTotal = statuses.length * 4;
  const unlockedCategories = statuses.filter((s) => s.level > 0).length;

  const filtered = statuses.filter((s) => {
    if (filter === 'unlocked') return s.level > 0;
    if (filter === 'locked') return s.level === 0;
    return true;
  });

  return (
    <section aria-label="Pencapaian dan Badge" className={`sport-card p-5 ${className}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Award size={16} className="text-[#A3E635]" aria-hidden />
            <h2 className="font-display text-base font-bold text-white">
              Pencapaian &amp; Badge
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {unlockedCategories} dari {statuses.length} kategori aktif · eksklusif sesi lari lokal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#A3E635]/35 bg-[#A3E635]/10 px-3 py-1.5 font-mono text-xs font-extrabold tabular-nums text-[#A3E635]">
            <span>
              {totalLevelsUnlocked} / {maxLevelsTotal} Level Terbuka
            </span>
          </div>
        </div>
      </div>

      {/* Filter Tab Kecil */}
      <div
        role="tablist"
        aria-label="Filter badge pencapaian"
        className="mt-3.5 inline-grid grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-[#121215] p-1"
      >
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(f.id)}
              className={`min-h-[40px] whitespace-nowrap rounded-xl px-3.5 font-display text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] ${
                active
                  ? 'bg-[#A3E635] text-[#09090B]'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 bg-zinc-900/50 px-4 py-8 text-center text-xs text-zinc-400">
          {filter === 'unlocked'
            ? 'Belum ada badge yang terbuka. Catat sesi lari minimal 3 km atau 30 menit untuk mulai membuka Lv.1 Perunggu.'
            : 'Selamat! Seluruh 10 kategori badge telah terbuka minimal Level 1.'}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          {filtered.map((item) => {
            const theme = TIER_THEME[item.level];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelected(item)}
                className={`group flex flex-col justify-between rounded-2xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] ${theme.cardBorder}`}
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tracking-tight ${theme.pill}`}
                  >
                    {item.tierPillLabel}
                  </span>
                  {item.isMax && (
                    <span className="inline-flex items-center rounded-full bg-[#A3E635] px-1.5 py-0.5 font-mono text-[9px] font-black tracking-wider text-[#09090B]">
                      MAX
                    </span>
                  )}
                </div>

                <div className="mt-3 flex flex-col items-center text-center">
                  <BadgeEmblem icon={item.icon} level={item.level} size="md" />

                  <div className="mt-3 w-full">
                    <div
                      className={`truncate font-display text-sm font-bold ${
                        item.unlocked ? 'text-white' : 'text-zinc-400'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div
                      className={`mt-0.5 line-clamp-1 text-[11px] ${
                        item.unlocked ? 'text-zinc-300' : 'text-zinc-500'
                      }`}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                </div>

                <div className="mt-3 border-t border-white/[0.06] pt-2.5">
                  <div className="flex items-center justify-between gap-1 text-[11px]">
                    <span className={item.unlocked ? theme.textAccent : 'text-zinc-500'}>
                      {item.isMax
                        ? 'Puncak Berlian'
                        : item.unlocked && item.nextLevel
                          ? `Menuju Lv.${item.nextLevel}`
                          : 'Target Lv.1'}
                    </span>
                    <span
                      className={`truncate font-mono font-semibold tabular-nums ${
                        item.unlocked ? 'text-zinc-200' : 'text-zinc-400'
                      }`}
                    >
                      {item.progressLabel}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`Progres ${item.title}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={item.progressPct}
                    className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${theme.bar}`}
                      style={{ width: `${item.progressPct}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <Sheet
          title={selected.title}
          titleId="badge-detail-judul"
          onClose={() => setSelected(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-col items-center rounded-2xl border border-white/[0.08] bg-[#18181D]/70 px-4 py-5 text-center">
              <BadgeEmblem icon={selected.icon} level={selected.level} size="lg" />

              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                    TIER_THEME[selected.level].pill
                  }`}
                >
                  {selected.tierPillLabel}
                </span>
                {selected.isMax && (
                  <span className="inline-flex items-center rounded-full bg-[#A3E635] px-2 py-0.5 font-mono text-[10px] font-black tracking-wider text-[#09090B]">
                    MAX
                  </span>
                )}
              </div>

              <div className="mt-2 font-display text-base font-extrabold text-white">
                {selected.subtitle}
              </div>
              <p className="mt-1 text-xs text-zinc-400">{selected.description}</p>
            </div>

            <div className="sport-subcard p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-zinc-400">
                  {selected.isMax
                    ? 'Capaian Maksimal'
                    : selected.nextLevel
                      ? `Progres ke Level ${selected.nextLevel}`
                      : 'Progres Saat Ini'}
                </span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    TIER_THEME[selected.level].textAccent
                  }`}
                >
                  {selected.progressLabel}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={`Detail progres ${selected.title}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={selected.progressPct}
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-800"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    TIER_THEME[selected.level].bar
                  }`}
                  style={{ width: `${selected.progressPct}%` }}
                />
              </div>
              <p className="mt-2 text-zinc-300">{selected.detailNote}</p>
            </div>

            {/* Riwayat Daftar Keempat Level */}
            <div className="sport-subcard p-3.5 text-xs">
              <div className="font-semibold text-zinc-300">Daftar Tingkatan (4 Level)</div>
              <ul className="mt-2.5 space-y-2">
                {selected.tiers.map((tier) => {
                  const tierTheme = TIER_THEME[tier.level];
                  const isNext = !tier.unlocked && selected.nextLevel === tier.level;
                  return (
                    <li
                      key={tier.level}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                        tier.unlocked
                          ? 'border-white/10 bg-white/[0.04]'
                          : isNext
                            ? 'border-white/15 bg-zinc-900/90'
                            : 'border-white/[0.04] bg-zinc-950/60 opacity-65'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {tier.unlocked ? (
                          <CheckCircle2
                            size={16}
                            className={`shrink-0 ${tierTheme.textAccent}`}
                            aria-hidden
                          />
                        ) : (
                          <Lock size={15} className="shrink-0 text-zinc-500" aria-hidden />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`font-display text-xs font-bold ${tier.unlocked ? 'text-white' : 'text-zinc-300'}`}>
                              {tier.pillLabel}
                            </span>
                            {isNext && (
                              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                                Berikutnya
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400">
                            Target: {tier.targetLabel}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                        {tier.unlocked ? (
                          <span className={tierTheme.textAccent}>
                            {tier.unlockedAt != null ? fmtDate(tier.unlockedAt) : 'Diraih'}
                          </span>
                        ) : (
                          <span className="text-zinc-500">Terkunci</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="sport-subcard p-3.5 text-xs leading-relaxed">
              <div className="font-semibold text-zinc-400">Kriteria Kategori</div>
              <p className="mt-1 text-zinc-200">{selected.criteriaText}</p>
            </div>
          </div>
        </Sheet>
      )}
    </section>
  );
}
