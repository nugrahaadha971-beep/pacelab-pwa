import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, RefreshCw } from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import {
  buildDefaultGeneratorConfig,
  buildFlexibleProgramPreview,
  defaultConfigFromPreset,
  FOCUS_META,
  FOCUS_ORDER,
  isHardPair,
  PROGRAM_BUILDER_PRESETS,
  type FocusId,
  type ProgramGeneratorConfig,
  type ProgramProgressionRate,
} from '../plans/programBuilder';
import type { CustomProgram } from '../plans/customProgramStore';

interface FlexibleProgramBuilderPanelProps {
  profile: UserProfile;
  workouts: Workout[];
  todayIso: string;
  hasActiveProgram: boolean;
  onApplyProgram: (program: CustomProgram, mode: 'replace' | 'remaining_weeks') => Promise<void>;
}

const PROGRESSION_OPTIONS: Array<{ id: ProgramProgressionRate; label: string }> = [
  { id: 'conservative', label: 'Santai (+5%/minggu)' },
  { id: 'normal', label: 'Normal (+8%/minggu)' },
  { id: 'progressive', label: 'Progresif (+10%/minggu)' },
];

function DarkToggle({
  label,
  checked,
  disabled = false,
  onChange,
  compact = false,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 border border-white/[0.08] text-left text-zinc-200 transition duration-150 hover:border-white/25 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${
        compact
          ? 'rounded-lg bg-[#0C0C0E] px-2.5 py-2 text-[11px]'
          : 'rounded-xl bg-[#0C0C0E] px-3 py-2 text-xs'
      }`}
    >
      <span className="min-w-0 leading-snug">{label}</span>
      <span
        aria-hidden
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-accent bg-accent'
            : 'border-white/15 bg-[#151518]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
            checked
              ? 'translate-x-[18px] bg-[#0C0C0E]'
              : 'translate-x-[3px] bg-zinc-400'
          }`}
        />
      </span>
    </button>
  );
}

export default function FlexibleProgramBuilderPanel({
  profile,
  workouts,
  todayIso,
  hasActiveProgram,
  onApplyProgram,
}: FlexibleProgramBuilderPanelProps) {
  const [config, setConfig] = useState<ProgramGeneratorConfig>(() =>
    buildDefaultGeneratorConfig(profile, todayIso),
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [applying, setApplying] = useState(false);

  const preview = useMemo(
    () =>
      buildFlexibleProgramPreview({
        config,
        profile,
        workouts,
        todayIso,
      }),
    [config, profile, workouts, todayIso],
  );

  const hardPair = isHardPair(config.focusPrimary, config.focusSecondary);
  const isThreeDayHardPair = hardPair && config.daysPerWeek === 3;
  const secondaryOptions = FOCUS_ORDER.filter((id) => id !== config.focusPrimary);

  const updateConfig = (patch: Partial<ProgramGeneratorConfig>) => {
    setActivePresetId(null);
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      if (next.focusSecondary === next.focusPrimary) {
        next.focusSecondary = 'none';
      }
      if (next.mode === 'focus_block') {
        next.autoCheckpoints = false;
        if (![4, 6, 8].includes(next.weeks)) {
          next.weeks = 6;
        }
      }
      if (next.daysPerWeek === 3 && next.hardPairMode === 'two_quality') {
        next.hardPairMode = 'alternate_2_1';
      }
      if (patch.daysPerWeek != null) {
        next.trainingDays =
          patch.daysPerWeek === 4
            ? [2, 4, 5, 6]
            : patch.daysPerWeek === 5
              ? [2, 3, 4, 5, 6]
              : [2, 5, 6];
      }
      return next;
    });
  };

  const handleSelectPreset = (presetId: string) => {
    setActivePresetId(presetId);
    setConfig(defaultConfigFromPreset(presetId));
  };

  const handleSelectPrimaryFocus = (focusId: FocusId) => {
    updateConfig({
      focusPrimary: focusId,
      focusSecondary: config.focusSecondary === focusId ? 'none' : config.focusSecondary,
    });
  };

  const handleApply = async (mode: 'replace' | 'remaining_weeks') => {
    setApplying(true);
    try {
      await onApplyProgram(preview.program, mode);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="flex max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151518]">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-3 sm:px-4">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-extrabold text-white">
            Buat dari Preset Fleksibel
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            {config.mode === 'focus_block'
              ? 'Blok fokus mandiri berbasis kondisi lari saat ini, tanpa lomba & tanpa taper.'
              : 'Susun otomatis dari Target Aktif & volume latihan tanpa impor JSON.'}
          </p>
        </div>
        {preview.rotationBadge && (
          <span className="inline-flex shrink-0 items-center rounded-md border border-sky-400/35 bg-sky-500/10 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-sky-300">
            {preview.rotationBadge}
          </span>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3.5 py-3 sm:px-4">

      {/* 1. Preset Cepat */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
          Preset Cepat
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PROGRAM_BUILDER_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-semibold transition duration-150 active:scale-[0.98] ${
                  active
                    ? 'border-white/35 bg-white/[0.12] text-white'
                    : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-200 hover:border-white/25 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Tujuan */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Tujuan
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => updateConfig({ mode: 'target_race', autoCheckpoints: true })}
              className={`min-h-[44px] flex-1 rounded-xl border px-2.5 text-xs font-bold transition duration-150 active:scale-[0.98] ${
                config.mode === 'target_race'
                  ? 'border-white/35 bg-white/[0.12] text-white'
                  : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-300 hover:text-white'
              }`}
            >
              Ikut Target Aktif
            </button>
            <button
              type="button"
              onClick={() => updateConfig({ mode: 'focus_block', autoCheckpoints: false })}
              className={`min-h-[44px] flex-1 rounded-xl border px-2.5 text-xs font-bold transition duration-150 active:scale-[0.98] ${
                config.mode === 'focus_block'
                  ? 'border-white/35 bg-white/[0.12] text-white'
                  : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-300 hover:text-white'
              }`}
            >
              Blok Fokus Tanpa Lomba
            </button>
          </div>
          {config.mode === 'focus_block' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[11px] text-zinc-400">Durasi:</span>
              {([4, 6, 8] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => updateConfig({ weeks: w })}
                  className={`min-h-[44px] rounded-lg border px-3 font-mono text-xs font-bold tabular-nums transition-transform duration-150 active:scale-[0.98] ${
                    config.weeks === w
                      ? 'border-white/35 bg-white/[0.12] text-white'
                      : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-300'
                  }`}
                >
                  <span className="font-mono tabular-nums">{w}</span>{' '}
                  <span className="font-sans">minggu</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 4. Hari Inti/Minggu + Opsional */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Hari Inti / Minggu
          </div>
          <div className="flex items-center gap-1.5">
            {([3, 4, 5] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => updateConfig({ daysPerWeek: count })}
                className={`min-h-[44px] flex-1 rounded-xl border font-mono text-xs font-bold tabular-nums transition duration-150 active:scale-[0.98] ${
                  config.daysPerWeek === count
                    ? 'border-white/35 bg-white/[0.12] text-white'
                    : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-300 hover:text-white'
                }`}
              >
                {count} hari
              </button>
            ))}
          </div>
          <DarkToggle
            label="+1 hari recovery ringan (opsional)"
            checked={config.includeOptionalDay}
            onChange={(next) => updateConfig({ includeOptionalDay: next })}
          />
        </div>
      </div>

      {/* 3. Dua baris chip Fokus */}
      <div className="space-y-2.5">
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Fokus Utama (wajib 1)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FOCUS_ORDER.map((id) => {
              const meta = FOCUS_META[id];
              const active = config.focusPrimary === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectPrimaryFocus(id)}
                  className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-semibold transition duration-150 active:scale-[0.98] ${
                    active
                      ? 'border-white/35 bg-white/[0.12] text-white'
                      : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-200 hover:border-white/25'
                  }`}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Fokus Pendamping
            </span>
            {isThreeDayHardPair && (
              <span className="font-sans text-xs font-semibold tabular-nums text-zinc-300">
                {config.hardPairMode === 'alternate_1_1' ? 'Rotasi 1:1' : 'Rotasi 2:1'} · ubah di Atur Lanjutan
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => updateConfig({ focusSecondary: 'none' })}
              className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-semibold transition duration-150 active:scale-[0.98] ${
                config.focusSecondary === 'none'
                  ? 'border-white/35 bg-white/[0.12] text-white'
                  : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-300 hover:text-white'
              }`}
            >
              Tanpa Pendamping
            </button>
            {secondaryOptions.map((id) => {
              const meta = FOCUS_META[id];
              const active = config.focusSecondary === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateConfig({ focusSecondary: id })}
                  className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-semibold transition duration-150 active:scale-[0.98] ${
                    active
                      ? 'border-white/35 bg-white/[0.12] text-white'
                      : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-200 hover:border-white/25'
                  }`}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. Akordeon Atur Lanjutan (default tertutup) */}
      <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0C0C0E]">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
          className="flex min-h-[44px] w-full items-center justify-between px-3 py-2.5 text-xs font-bold text-zinc-200 transition duration-150 hover:text-white active:scale-[0.98]"
        >
          <span>Atur Lanjutan</span>
          <ChevronDown
            size={14}
            strokeWidth={1.75}
            className={`transition-transform duration-200 ${advancedOpen ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </button>

        <div
          aria-hidden={!advancedOpen}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            advancedOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="overflow-hidden">
          <div className={`space-y-3 border-t border-white/[0.08] p-3 text-xs ${advancedOpen ? '' : 'pointer-events-none'}`}>
            {hardPair && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-400">
                  Pola 2 Fokus Berat
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateConfig({ hardPairMode: 'alternate_2_1' })}
                    className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-bold transition-transform duration-150 active:scale-[0.98] ${
                      config.hardPairMode === 'alternate_2_1'
                        ? 'border-white/35 bg-white/[0.12] text-white'
                        : 'border-white/15 bg-[#121215] text-zinc-300'
                    }`}
                  >
                    Rotasi 2:1 (Default)
                  </button>
                  <button
                    type="button"
                    onClick={() => updateConfig({ hardPairMode: 'alternate_1_1' })}
                    className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-bold transition-transform duration-150 active:scale-[0.98] ${
                      config.hardPairMode === 'alternate_1_1'
                        ? 'border-white/35 bg-white/[0.12] text-white'
                        : 'border-white/15 bg-[#121215] text-zinc-300'
                    }`}
                  >
                    Rotasi 1:1
                  </button>
                  {config.daysPerWeek >= 4 && (
                    <button
                      type="button"
                      onClick={() => updateConfig({ hardPairMode: 'two_quality' })}
                      className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-bold transition-transform duration-150 active:scale-[0.98] ${
                        config.hardPairMode === 'two_quality'
                          ? 'border-white/35 bg-white/[0.12] text-white'
                          : 'border-white/15 bg-[#121215] text-zinc-300'
                      }`}
                    >
                      2 Sesi Kualitas / Minggu
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-zinc-400">
                Laju Progresi Volume
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PROGRESSION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateConfig({ progression: opt.id })}
                    className={`min-h-[44px] rounded-lg border px-2.5 text-[11px] font-bold transition-transform duration-150 active:scale-[0.98] ${
                      config.progression === opt.id
                        ? 'border-white/35 bg-white/[0.12] text-white'
                        : 'border-white/15 bg-[#121215] text-zinc-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <DarkToggle
                compact
                label="Panas (+3%)"
                checked={config.heatAdjusted}
                onChange={(next) => updateConfig({ heatAdjusted: next })}
              />

              <DarkToggle
                compact
                label="Penguatan & mobilitas ringan"
                checked={config.standingDrillsOnly}
                onChange={(next) => updateConfig({ standingDrillsOnly: next })}
              />

              <DarkToggle
                compact
                label="Checkpoint otomatis"
                checked={config.mode === 'target_race' && config.autoCheckpoints}
                disabled={config.mode !== 'target_race'}
                onChange={(next) => updateConfig({ autoCheckpoints: next })}
              />
            </div>
          </div>
          </div>
        </div>
      </div>

      {/* Guardrail Keamanan */}
      {preview.guardrail.level === 'warning' && preview.guardrail.message && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2.5 text-xs text-amber-100"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
            <span>{preview.guardrail.message}</span>
          </div>
          {preview.guardrail.suggestedConfig && (
            <button
              type="button"
              onClick={() => {
                setActivePresetId(null);
                setConfig(preview.guardrail.suggestedConfig!);
              }}
              className="min-h-[44px] shrink-0 rounded-lg border border-amber-300/50 bg-[#0C0C0E] px-3 text-[11px] font-bold text-amber-200 transition-transform duration-150 active:scale-[0.98]"
            >
              Pakai Mode Taper
            </button>
          )}
        </div>
      )}

      {/* 6. Live Preview 1 Kartu */}
      <div className="space-y-2 rounded-xl border border-white/15 bg-[#09090B] p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="font-display font-bold text-white">
              {preview.programName}
            </span>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              Acuan pace: <span className="font-semibold text-zinc-200">{preview.paceSourceLabel}</span>
              {config.mode === 'focus_block'
                ? ' · Tanpa lomba, checkpoint otomatis, atau taper'
                : preview.taperWeeks > 0
                  ? ` · Termasuk ${preview.taperWeeks} minggu taper`
                  : ''}
            </div>
          </div>
          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-emerald-300">
            {preview.volumeStartKm.toFixed(1)} → {preview.volumePeakKm.toFixed(1)} km/minggu
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="space-y-1 rounded-lg border border-white/[0.08] bg-[#121215] p-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              {preview.weekAltSummary ? 'Minggu A (Fokus Utama)' : 'Contoh Minggu 1'}
            </div>
            {preview.week1Summary.map((item) => (
              <div key={`${item.dayLabel}-${item.title}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-zinc-200">
                  <strong className="text-white">{item.dayLabel}:</strong> {item.title}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-zinc-400">
                  {item.kindLabel}
                </span>
              </div>
            ))}
          </div>

          {preview.weekAltSummary && (
            <div className="space-y-1 rounded-lg border border-white/[0.08] bg-[#121215] p-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                Minggu B (Fokus Pendamping)
              </div>
              {preview.weekAltSummary.map((item) => (
                <div key={`alt-${item.dayLabel}-${item.title}`} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-zinc-200">
                    <strong className="text-white">{item.dayLabel}:</strong> {item.title}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-zinc-400">
                    {item.kindLabel}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {preview.checkpoints.length > 0 && (
          <div className="space-y-1.5 pt-1 text-[11px] text-zinc-300">
            <div className="font-semibold text-zinc-400">Checkpoint otomatis:</div>
            <div className="flex flex-wrap gap-1.5">
              {preview.checkpoints.map((cp) => (
                <span
                  key={`${cp.role}-${cp.title}`}
                  className="inline-flex items-center rounded-md border border-sky-400/30 bg-sky-500/10 px-2 py-1 font-mono text-[11px] font-semibold leading-tight text-sky-300"
                >
                  {cp.title} · {cp.distanceKm.toFixed(1)} km
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Sticky Footer: Aksi Terapkan / Ubah Sisa Minggu */}
      <div className="flex shrink-0 flex-wrap gap-2 border-t border-white/[0.08] bg-[#151518] px-3.5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-4">
        <button
          type="button"
          disabled={applying}
          onClick={() => void handleApply('replace')}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-extrabold text-[#0C0C0E] transition duration-150 hover:bg-accent/90 active:scale-[0.98] disabled:opacity-60"
        >
          <Check size={14} strokeWidth={1.75} aria-hidden />
          <span>{applying ? 'Menerapkan…' : 'Terapkan Program'}</span>
        </button>

        {hasActiveProgram && (
          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApply('remaining_weeks')}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3.5 text-xs font-bold text-zinc-200 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] disabled:opacity-60"
          >
            <RefreshCw size={13} strokeWidth={1.75} aria-hidden />
            <span>Ubah Sisa Minggu</span>
          </button>
        )}
      </div>
    </div>
  );
}
