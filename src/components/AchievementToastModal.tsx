import { Sparkles } from 'lucide-react';
import type { AchievementStatus } from '../analytics/achievements';
import BadgeEmblem, { TIER_THEME } from './BadgeEmblem';
import Sheet from './Sheet';
import { Button, PrimaryButton } from './ui';

export default function AchievementToastModal({
  badges,
  onClose,
  onViewAll,
}: {
  badges: ReadonlyArray<AchievementStatus>;
  onClose: () => void;
  onViewAll?: () => void;
}) {
  if (badges.length === 0) return null;

  const hasLevelUp = badges.some((b) => b.previousLevel > 0);
  const single = badges.length === 1 ? badges[0] : null;
  const modalTitle =
    single && single.previousLevel > 0
      ? `Badge Naik ke Level ${single.level} (${single.tierName})!`
      : single && single.level > 1
        ? `Pencapaian Baru · Level ${single.level} (${single.tierName})!`
        : hasLevelUp
          ? 'Badge Naik Level!'
          : 'Pencapaian Baru Diraih!';

  return (
    <Sheet
      title={modalTitle}
      titleId="pencapaian-baru-judul"
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          {onViewAll && (
            <Button variant="secondary" onClick={onViewAll}>
              Lihat Semua Badge
            </Button>
          )}
          <PrimaryButton type="button" onClick={onClose}>
            Mantap, Tutup
          </PrimaryButton>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-2xl border border-[#A3E635]/35 bg-[#A3E635]/10 px-3.5 py-2.5 text-xs font-semibold text-[#A3E635]">
          <Sparkles size={16} className="shrink-0" aria-hidden />
          <span>
            {badges.length === 1
              ? badges[0].previousLevel > 0
                ? `Selamat! ${badges[0].title} naik dari Level ${badges[0].previousLevel} ke ${badges[0].tierPillLabel}.`
                : `Selamat! Kamu membuka ${badges[0].title} di ${badges[0].tierPillLabel}.`
              : `Selamat! ${badges.length} badge baru terbuka atau naik tingkat.`}
          </span>
        </div>

        <ul className="space-y-2.5">
          {badges.map((b) => {
            const theme = TIER_THEME[b.level];
            return (
              <li
                key={b.id}
                className={`flex items-center gap-3.5 rounded-2xl border p-3.5 ${theme.cardBorder}`}
              >
                <BadgeEmblem icon={b.icon} level={b.level} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-display text-sm font-extrabold text-white">{b.title}</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${theme.pill}`}
                    >
                      {b.previousLevel > 0
                        ? `Lv.${b.previousLevel} → ${b.tierPillLabel}`
                        : b.tierPillLabel}
                    </span>
                  </div>
                  <div className={`mt-0.5 text-xs font-semibold ${theme.textAccent}`}>{b.subtitle}</div>
                  <p className="mt-0.5 text-xs text-zinc-300">{b.detailNote}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
