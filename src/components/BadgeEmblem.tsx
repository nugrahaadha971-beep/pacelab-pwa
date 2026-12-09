import {
  CalendarCheck,
  Flame,
  Footprints,
  Gauge,
  HeartPulse,
  Lock,
  Medal,
  Sunrise,
  Timer,
  Trophy,
  Zap,
} from 'lucide-react';
import type { AchievementIconName, AchievementTierLevel } from '../analytics/achievements';

type EmblemSize = 'sm' | 'md' | 'lg';

const SIZE_MAP: Record<
  EmblemSize,
  { outer: string; icon: number; lockBadge: string; lockIcon: number }
> = {
  sm: { outer: 'h-12 w-12', icon: 20, lockBadge: 'h-4 w-4 -bottom-0.5 -right-0.5', lockIcon: 9 },
  md: { outer: 'h-16 w-16', icon: 26, lockBadge: 'h-5 w-5 -bottom-0.5 -right-0.5', lockIcon: 11 },
  lg: { outer: 'h-24 w-24', icon: 38, lockBadge: 'h-6 w-6 bottom-0 right-0', lockIcon: 13 },
};

const HEX_CLIP =
  '[clip-path:polygon(50%_2%,94%_25%,94%_75%,50%_98%,6%_75%,6%_25%)]';

export interface TierVisualTheme {
  rim: string;
  plate: string;
  icon: string;
  glow: string;
  cardBorder: string;
  pill: string;
  bar: string;
  textAccent: string;
}

export const TIER_THEME: Record<AchievementTierLevel, TierVisualTheme> = {
  0: {
    rim: 'bg-zinc-800/90',
    plate: 'bg-zinc-900/95',
    icon: 'text-zinc-600',
    glow: 'opacity-75 grayscale',
    cardBorder: 'border-white/[0.06] bg-zinc-900/80 hover:border-white/15',
    pill: 'border-zinc-700/70 bg-zinc-800/80 text-zinc-400',
    bar: 'bg-zinc-500',
    textAccent: 'text-zinc-400',
  },
  1: {
    rim: 'bg-gradient-to-br from-amber-400 via-amber-600/80 to-amber-800',
    plate: 'bg-gradient-to-b from-[#2A2018] via-[#191410] to-[#100D0B]',
    icon: 'text-amber-400 drop-shadow-[0_0_6px_rgba(217,119,6,0.4)]',
    glow: 'shadow-[0_0_16px_rgba(217,119,6,0.22)]',
    cardBorder:
      'border-amber-600/45 bg-gradient-to-b from-[#221B15] via-[#151312] to-[#111315] hover:border-amber-500/70',
    pill: 'border-amber-600/50 bg-amber-600/15 text-amber-300',
    bar: 'bg-amber-500',
    textAccent: 'text-amber-400',
  },
  2: {
    rim: 'bg-gradient-to-br from-slate-100 via-slate-300 to-slate-500',
    plate: 'bg-gradient-to-b from-[#272C33] via-[#171A1F] to-[#0E1013]',
    icon: 'text-slate-200 drop-shadow-[0_0_6px_rgba(203,213,225,0.4)]',
    glow: 'shadow-[0_0_16px_rgba(203,213,225,0.22)]',
    cardBorder:
      'border-slate-300/40 bg-gradient-to-b from-[#1E2228] via-[#15171A] to-[#111315] hover:border-slate-300/70',
    pill: 'border-slate-300/45 bg-slate-300/15 text-slate-200',
    bar: 'bg-slate-300',
    textAccent: 'text-slate-200',
  },
  3: {
    rim: 'bg-gradient-to-br from-yellow-200 via-yellow-400 to-amber-500',
    plate: 'bg-gradient-to-b from-[#2D2513] via-[#1A160E] to-[#100E0A]',
    icon: 'text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.45)]',
    glow: 'shadow-[0_0_18px_rgba(250,204,21,0.28)]',
    cardBorder:
      'border-yellow-400/50 bg-gradient-to-b from-[#252013] via-[#161512] to-[#111315] hover:border-yellow-400/80',
    pill: 'border-yellow-400/50 bg-yellow-400/15 text-yellow-300',
    bar: 'bg-yellow-400',
    textAccent: 'text-yellow-300',
  },
  4: {
    rim: 'bg-gradient-to-br from-[#ECFCCB] via-[#A3E635] to-[#4D7C0F]',
    plate: 'bg-gradient-to-b from-[#1F2C14] via-[#141911] to-[#0B0E0A]',
    icon: 'text-[#A3E635] drop-shadow-[0_0_10px_rgba(163,230,53,0.55)]',
    glow: 'shadow-[0_0_20px_rgba(163,230,53,0.35)]',
    cardBorder:
      'border-[#A3E635]/55 bg-gradient-to-b from-[#1B2315] via-[#141813] to-[#111315] shadow-[0_0_20px_rgba(163,230,53,0.14)] hover:border-[#A3E635]/85',
    pill: 'border-[#A3E635]/50 bg-[#A3E635]/15 text-[#A3E635]',
    bar: 'bg-[#A3E635]',
    textAccent: 'text-[#A3E635]',
  },
};

function EmblemIcon({
  name,
  size,
  className,
}: {
  name: AchievementIconName;
  size: number;
  className: string;
}) {
  switch (name) {
    case 'Trophy':
      return <Trophy size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Medal':
      return <Medal size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'HeartPulse':
      return <HeartPulse size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Flame':
      return <Flame size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Gauge':
      return <Gauge size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Footprints':
      return <Footprints size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'CalendarCheck':
      return <CalendarCheck size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Sunrise':
      return <Sunrise size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Timer':
      return <Timer size={size} strokeWidth={2.2} className={className} aria-hidden />;
    case 'Zap':
      return <Zap size={size} strokeWidth={2.2} className={className} aria-hidden />;
  }
}

export default function BadgeEmblem({
  icon,
  level,
  unlocked,
  size = 'md',
}: {
  icon: AchievementIconName;
  level?: AchievementTierLevel;
  unlocked?: boolean;
  size?: EmblemSize;
}) {
  const effectiveLevel: AchievementTierLevel =
    level !== undefined ? level : unlocked ? 4 : 0;
  const cfg = SIZE_MAP[size];
  const theme = TIER_THEME[effectiveLevel];
  const isUnlocked = effectiveLevel > 0;

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-2xl transition ${cfg.outer} ${theme.glow}`}
    >
      {/* Outer Hex Metallic / Tier Rim */}
      <div className={`relative flex h-full w-full items-center justify-center ${HEX_CLIP} ${theme.rim}`}>
        {/* Inner Dark-Titanium Plate */}
        <div
          className={`relative flex h-[calc(100%-4px)] w-[calc(100%-4px)] items-center justify-center overflow-hidden ${HEX_CLIP} ${theme.plate}`}
        >
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-x-0 top-0 h-1/2 ${
              isUnlocked
                ? 'bg-gradient-to-b from-white/[0.14] to-transparent'
                : 'bg-gradient-to-b from-white/[0.03] to-transparent'
            }`}
          />
          <EmblemIcon
            name={icon}
            size={cfg.icon}
            className={`relative z-10 ${theme.icon}`}
          />
        </div>
      </div>

      {!isUnlocked && (
        <span
          aria-hidden
          className={`absolute flex items-center justify-center rounded-full border border-zinc-700 bg-[#111315] text-zinc-500 ${cfg.lockBadge}`}
        >
          <Lock size={cfg.lockIcon} strokeWidth={2.4} />
        </span>
      )}
    </div>
  );
}
