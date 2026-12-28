import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { db } from '../db/database';
import { isDuplicate } from '../db/validate';
import { finalizeWorkout } from '../analytics/workload';
import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../analytics/thresholds';
import type { ActivityInsights } from '../analytics/activityInsights';
import type { UserProfile, WorkoutType } from '../analytics/types';
import { analyzeFitImport, analyzeGpxImport } from '../parsers/analyzeImport';
import { parseDuration } from '../parsers/manual';
import { distanceToKm } from '../analytics/predictor';
import type { Workout } from '../analytics/types';
import {
  applyCheckpointMatch,
  matchBatchWorkoutsToCheckpoints,
  type PendingCheckpointConfirm,
} from '../plans/raceCheckpoints';
import { getLastScheduleSaveError, loadScheduleState, saveScheduleState } from '../plans/scheduleStore';
import { getDefaultShoeId, loadShoes } from '../plans/shoeStore';
import ActivityInsightsCard from './ActivityInsightsCard';
import ImportConfirmationModal, {
  type ImportSkippedItem,
  type PendingImportItem,
  type RunningWorkoutType,
} from './ImportConfirmationModal';
import { todayStr } from './format';
import { Field, PrimaryButton, SegmentedTabs, SelectField } from './ui';

const TYPES: { id: WorkoutType; label: string; desc: string }[] = [
  { id: 'easy', label: 'Easy', desc: 'Santai & aerobik' },
  { id: 'long_run', label: 'Long Run', desc: 'Jarak jauh santai' },
  { id: 'tempo', label: 'Tempo', desc: 'Cepat stabil' },
  { id: 'interval', label: 'Interval', desc: 'Ulangan cepat' },
  { id: 'race', label: 'Race', desc: 'Hari lomba' },
  { id: 'walk', label: 'Jalan Kaki', desc: 'Jalan santai / recovery' },
];
const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const CLOSE_DELAY_MS = 1200;
const MIN_PACE_SEC = 120;  // 2:00 /km
const MAX_PACE_SEC = 1200; // 20:00 /km

type Tab = 'manual' | 'impor';
interface Msg { text: string; ok: boolean }
interface Errs {
  date?: string;
  duration?: string;
  distance?: string;
  rpe?: string;
  avgHr?: string;
  maxHr?: string;
  avgCadence?: string;
}

const chip = (on: boolean) =>
  `flex min-h-[44px] flex-col items-start justify-center rounded-2xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
    on ? 'border-accent/70 bg-accent/10 text-white' : 'border-white/15 bg-[#18181D] text-zinc-200 hover:border-white/25'
  }`;

function rpeFeedback(v: number): { title: string; tone: string } {
  if (v <= 3) return { title: '1–3: Sangat ringan', tone: 'border-sky-400/30 bg-sky-400/10 text-sky-300' };
  if (v <= 6) return { title: '4–6: Sedang & nyaman', tone: 'border-accent/30 bg-accent/10 text-accent' };
  if (v <= 8) return { title: '7–8: Berat', tone: 'border-amber-400/30 bg-amber-400/10 text-amber-300' };
  return { title: '9–10: Maksimal', tone: 'border-rose-500/35 bg-rose-500/10 text-rose-400' };
}

function TypePicker({ value, onChange }: { value: WorkoutType; onChange: (t: WorkoutType) => void }) {
  return (
    <div>
      <div className="text-sm font-semibold text-zinc-200">Jenis aktivitas</div>
      <div role="radiogroup" aria-label="Jenis aktivitas" className="mt-1.5 grid grid-cols-2 gap-2">
        {TYPES.map((t) => {
          const on = value === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(t.id)}
              className={chip(on)}
            >
              <span className={`font-display text-sm font-bold ${on ? 'text-accent' : 'text-white'}`}>{t.label}</span>
              <span className={`text-[11px] leading-snug ${on ? 'text-zinc-200' : 'text-zinc-400'}`}>{t.desc}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function maskDuration(raw: string): string {
  const d = raw.replace(/\D/g, '').replace(/^0+/, '').slice(-6);
  if (d === '') return '';
  const p = d.padStart(6, '0');
  return `${p.slice(0, 2)}:${p.slice(2, 4)}:${p.slice(4)}`;
}

const CATAT_TABS = [
  { id: 'manual' as const, label: 'Catat manual' },
  { id: 'impor' as const, label: 'Impor .FIT / .GPX' },
];

function RpeScale({ value, onChange, error, hint, warn }: { value: number | null; onChange: (v: number | null) => void; error?: string; hint?: string; warn?: string }) {
  const feedback = value != null ? rpeFeedback(value) : null;
  return (
    <div>
      <div className="text-sm font-semibold text-zinc-200">
        Tingkat usaha <span className="font-normal text-zinc-400">(RPE)</span>
      </div>
      <div role="radiogroup" aria-label="Tingkat berat sesi, 1 sampai 10" className={`mt-1.5 grid grid-cols-5 gap-2 ${warn ? 'rounded-2xl p-1.5 ring-2 ring-amber-400/70' : ''}`}>
        {RPE_VALUES.map((n) => {
          const on = value === n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(on ? null : n)}
              className={`min-h-[44px] rounded-2xl border font-mono text-base font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                on ? 'border-transparent bg-accent text-[#09090B]' : 'border-white/15 bg-[#18181D] text-zinc-300 hover:border-white/25'
              }`}
            >
              {n}
            </button>
          );
        })}
      </div>
      {feedback ? (
        <div className={`mt-2 rounded-2xl border px-3 py-2 text-xs font-semibold ${feedback.tone}`} aria-live="polite">
          {feedback.title}
        </div>
      ) : (
        <div className="mt-1.5 flex justify-between text-xs text-zinc-400">
          <span>1–3: Ringan</span>
          <span>9–10: Maksimal</span>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-rose-400">{error}</p>
      ) : warn ? (
        <p role="alert" className="mt-1 text-xs font-semibold text-amber-300">{warn}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-zinc-400">{hint}</p>
      ) : null}
    </div>
  );
}

function Notice({ msg }: { msg: Msg }) {
  return msg.ok ? (
    <p role="status" className="flex items-center gap-2 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-sm font-semibold text-accent">
      <Check size={15} strokeWidth={1.75} className="shrink-0" aria-hidden />
      <span>{msg.text}</span>
    </p>
  ) : (
    <p role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-400">
      {msg.text}
    </p>
  );
}

export default function QuickLog({
  profile,
  onSaved,
  onDone,
  mode = 'default',
  defaultDate,
}: {
  profile: UserProfile;
  onSaved: () => void;
  onDone?: () => void;
  mode?: 'default' | 'free_run';
  defaultDate?: string;
}) {
  const isFreeRun = mode === 'free_run';
  const [tab, setTab] = useState<Tab>('manual');
  const [msg, setMsg] = useState<Msg | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const [activeShoes] = useState(() => loadShoes().filter((s) => !s.retired));
  const [shoeId, setShoeId] = useState(() => getDefaultShoeId(activeShoes) ?? '');

  const [manualImpType, setManualImpType] = useState<WorkoutType | null>(null);
  const [impRpe, setImpRpe] = useState<number | null>(null);
  const [impInsights, setImpInsights] = useState<ActivityInsights | null>(null);
  const [impFileName, setImpFileName] = useState<string>('');
  const [parsingFiles, setParsingFiles] = useState(false);
  const [savingImport, setSavingImport] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    items: PendingImportItem[];
    skipped: ImportSkippedItem[];
  } | null>(null);

  const initialDate =
    defaultDate && defaultDate <= todayStr() ? defaultDate : todayStr();
  const [date, setDate] = useState(initialDate);
  const [duration, setDuration] = useState('');
  const [distance, setDistance] = useState('');
  const [avgHrInput, setAvgHrInput] = useState('');
  const [maxHrInput, setMaxHrInput] = useState('');
  const [cadenceInput, setCadenceInput] = useState('');
  const [note, setNote] = useState('');
  const [manType, setManType] = useState<WorkoutType>('easy');
  const [rpe, setRpe] = useState<number | null>(null);
  const [errs, setErrs] = useState<Errs>({});

  const [pendingCpQueue, setPendingCpQueue] = useState<PendingCheckpointConfirm[]>([]);
  const pendingCpConfirm = pendingCpQueue[0] ?? null;

  const fail = (text: string) => setMsg({ text, ok: false });

  useEffect(() => {
    if (!msg?.ok || impInsights != null || pendingImport != null || pendingCpQueue.length > 0) return;
    const id = setTimeout(() => doneRef.current?.(), CLOSE_DELAY_MS);
    return () => clearTimeout(id);
  }, [msg, impInsights, pendingImport, pendingCpQueue.length]);

  const tryMatchSavedWorkouts = (savedList: (Workout & { id?: number | string })[]) => {
    if (isFreeRun || savedList.length === 0) return;
    const res = matchBatchWorkoutsToCheckpoints(loadScheduleState(), savedList, profile);
    if (res.changed && !saveScheduleState(res.state)) {
      fail(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint ke jadwal.');
    }
    if (res.pendingConfirms.length > 0) {
      setPendingCpQueue((prev) => [...prev, ...res.pendingConfirms]);
    }
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    setMsg(null);
    setErrs({});
    setImpInsights(null);
    setImpFileName('');
    setPendingImport(null);
    setManualImpType(null);
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;

    setParsingFiles(true);
    setMsg(null);
    setImpInsights(null);
    setImpFileName('');

    try {
      const existing = await db.workouts.toArray();
      const batchPool: { date: number; distanceKm: number }[] = [];
      const items: PendingImportItem[] = [];
      const skipped: ImportSkippedItem[] = [];

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        try {
          const hrOpts = { restingHr: profile.restingHr, hrMethod: profile.hrMethod };
          const analyzed = /\.fit$/i.test(file.name)
            ? analyzeFitImport(await file.arrayBuffer(), profile.maxHr, hrOpts)
            : analyzeGpxImport(await file.text(), profile.maxHr, undefined, hrOpts);

          const matchedExisting = existing.find((w) =>
            isDuplicate([{ date: w.date, distanceKm: w.distanceKm }], analyzed.draft),
          );
          if (matchedExisting) {
            const reason =
              matchedExisting.workoutType === 'walk'
                ? 'Sudah tercatat sebagai Jalan Kaki (non-lari)'
                : matchedExisting.linkedScheduleId
                  ? 'Sudah tercatat & tertaut ke jadwal'
                  : 'Sudah tercatat di Riwayat (belum tertaut ke jadwal)';
            skipped.push({ fileName: file.name, reason });
            continue;
          }

          if (isDuplicate(batchPool, analyzed.draft)) {
            skipped.push({ fileName: file.name, reason: 'Berkas duplikat dalam pilihan impor yang sama' });
            continue;
          }

          batchPool.push({ date: analyzed.draft.date, distanceKm: analyzed.draft.distanceKm });
          const defaultRunSubType: RunningWorkoutType =
            manualImpType && manualImpType !== 'walk' ? manualImpType : 'easy';
          const selectedType: WorkoutType =
            manualImpType != null
              ? manualImpType
              : analyzed.detection.category === 'walk'
                ? 'walk'
                : analyzed.detection.recommendedWorkoutType;

          items.push({
            id: `${Date.now()}-${idx}-${file.name}`,
            fileName: file.name,
            analyzed,
            selectedType,
            lastRunType: selectedType !== 'walk' ? selectedType : defaultRunSubType,
            rpe: impRpe,
          });
        } catch (err) {
          skipped.push({
            fileName: file.name,
            reason: err instanceof Error ? err.message : 'Gagal membaca berkas.',
          });
        }
      }

      if (items.length === 0) {
        if (skipped.length === 1) {
          fail(`${skipped[0].reason}.`);
        } else {
          fail(`Tidak ada berkas yang dapat diimpor (${skipped.length} berkas dilewati: ${skipped[0]?.reason ?? 'format tidak valid'}).`);
        }
        return;
      }

      setPendingImport({ items, skipped });
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Gagal membaca berkas.');
    } finally {
      setParsingFiles(false);
      input.value = '';
    }
  };

  const onUpdatePendingItem = (
    id: string,
    next: Partial<Pick<PendingImportItem, 'selectedType' | 'lastRunType' | 'rpe'>>,
  ) => {
    setPendingImport((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) => (item.id === id ? { ...item, ...next } : item)),
      };
    });
  };

  const onConfirmImport = async () => {
    if (!pendingImport || pendingImport.items.length === 0) return;
    setSavingImport(true);
    try {
      const toSave = pendingImport.items.map((item) =>
        finalizeWorkout(
          {
            ...item.analyzed.draft,
            workoutType: item.selectedType,
            rpe: item.rpe,
            ...(isFreeRun ? { isUnscheduled: true, linkedScheduleId: null } : {}),
            ...(shoeId ? { shoeId } : {}),
          },
          profile,
        ),
      );

      if (toSave.length === 1) {
        const newId = await db.workouts.add(toSave[0]);
        tryMatchSavedWorkouts([{ ...toSave[0], id: newId }]);
        const only = pendingImport.items[0];
        setImpInsights(only.analyzed.insights);
        setImpFileName(only.fileName);
        setMsg({
          text: `Sesi ${only.analyzed.draft.source.toUpperCase()}${only.selectedType === 'walk' ? ' (Jalan Kaki)' : ''} tersimpan (${only.analyzed.draft.distanceKm.toFixed(2)} km).`,
          ok: true,
        });
      } else {
        const keys = await db.workouts.bulkAdd(toSave, { allKeys: true });
        const savedList = toSave
          .map((w, i) => {
            const id = Array.isArray(keys) ? keys[i] : undefined;
            return id != null ? { ...w, id } : null;
          })
          .filter((item): item is Workout & { id: number | string } => item != null);
        tryMatchSavedWorkouts(savedList);
        const walkCount = pendingImport.items.filter((it) => it.selectedType === 'walk').length;
        const runCount = pendingImport.items.length - walkCount;
        const parts: string[] = [];
        if (runCount > 0) parts.push(`${runCount} lari`);
        if (walkCount > 0) parts.push(`${walkCount} jalan kaki`);
        const skipNote =
          pendingImport.skipped.length > 0 ? ` · ${pendingImport.skipped.length} dilewati` : '';
        setImpInsights(null);
        setImpFileName('');
        setMsg({
          text: `${pendingImport.items.length} sesi tersimpan (${parts.join(', ')}${skipNote}).`,
          ok: true,
        });
      }

      setPendingImport(null);
      setManualImpType(null);
      onSaved();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Gagal menyimpan sesi.');
    } finally {
      setSavingImport(false);
    }
  };

  const onManual = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const today = todayStr();
    const durationSec = parseDuration(duration);
    const distanceKm = Number(distance.replace(',', '.'));
    const next: Errs = {};
    if (!date || date > today) next.date = 'Tanggal tidak valid.';
    if (durationSec == null || durationSec <= 0) {
      next.duration = 'Durasi harus lebih dari 00:00:00 (jam:menit:detik).';
    }
    if (!(distanceKm > 0) || distanceKm > 300) {
      next.distance = 'Jarak harus antara 0 dan 300 km.';
    }
    if (!next.duration && !next.distance && durationSec != null) {
      const pace = durationSec / distanceKm;
      if (pace < MIN_PACE_SEC || pace > MAX_PACE_SEC) {
        next.duration = 'Pace tidak masuk akal (harus 2:00–20:00 /km). Periksa durasi dan jarak.';
      }
    }
    const parsedAvgHr =
      isFreeRun && avgHrInput.trim() !== '' ? Number(avgHrInput.replace(',', '.')) : null;
    const parsedMaxHr =
      isFreeRun && maxHrInput.trim() !== '' ? Number(maxHrInput.replace(',', '.')) : null;
    const parsedCadence =
      isFreeRun && cadenceInput.trim() !== '' ? Number(cadenceInput.replace(',', '.')) : null;

    if (
      parsedAvgHr != null &&
      (!Number.isFinite(parsedAvgHr) || parsedAvgHr < MIN_VALID_HR_BPM || parsedAvgHr > MAX_VALID_HR_BPM)
    ) {
      next.avgHr = `HR rata-rata harus ${MIN_VALID_HR_BPM}–${MAX_VALID_HR_BPM} bpm.`;
    }
    if (
      parsedMaxHr != null &&
      (!Number.isFinite(parsedMaxHr) || parsedMaxHr < MIN_VALID_HR_BPM || parsedMaxHr > MAX_VALID_HR_BPM)
    ) {
      next.maxHr = `HR maks harus ${MIN_VALID_HR_BPM}–${MAX_VALID_HR_BPM} bpm.`;
    }
    if (!next.avgHr && !next.maxHr && parsedAvgHr != null && parsedMaxHr != null && parsedMaxHr < parsedAvgHr) {
      next.maxHr = 'HR maks harus ≥ HR rata-rata.';
    }
    if (
      parsedCadence != null &&
      (!Number.isFinite(parsedCadence) || parsedCadence <= 0 || parsedCadence > MAX_VALID_CADENCE_SPM)
    ) {
      next.avgCadence = `Kadens harus 1–${MAX_VALID_CADENCE_SPM} spm.`;
    }

    if (rpe == null && !(isFreeRun && parsedAvgHr != null)) next.rpe = 'Pilih skala RPE (1–10).';
    setErrs(next);
    setMsg(null);
    if (Object.keys(next).length > 0 || durationSec == null) return;

    const ts = date === today ? Date.now() : new Date(`${date}T12:00:00`).getTime();
    try {
      const payload = finalizeWorkout({
        date: ts, source: 'manual', workoutType: manType,
        distanceKm, durationSec, avgPaceSecPerKm: durationSec / distanceKm,
        avgHr: parsedAvgHr != null ? Math.round(parsedAvgHr) : null,
        maxHr: parsedMaxHr != null ? Math.round(parsedMaxHr) : null,
        avgCadence: parsedCadence != null ? Math.round(parsedCadence) : null,
        elevationGain: null,
        rpe,
        laps: [],
        ...(isFreeRun && note.trim() ? { note: note.trim() } : {}),
        ...(isFreeRun ? { isUnscheduled: true, linkedScheduleId: null } : {}),
        ...(shoeId ? { shoeId } : {}),
      }, profile);
      const newId = await db.workouts.add(payload);
      tryMatchSavedWorkouts([{ ...payload, id: newId }]);
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Gagal menyimpan sesi.');
    }
    setDuration(''); setDistance(''); setAvgHrInput(''); setMaxHrInput(''); setCadenceInput(''); setNote(''); setRpe(null); setDate(todayStr());
    setMsg({
      text: isFreeRun
        ? 'Lari bebas tersimpan.'
        : manType === 'walk'
          ? 'Sesi jalan kaki tersimpan.'
          : 'Sesi lari tersimpan.',
      ok: true,
    });
    onSaved();
  };

  const shoePicker = activeShoes.length > 0 ? (
    <SelectField label="Sepatu" value={shoeId} onChange={(e) => setShoeId(e.target.value)}>
      {activeShoes.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}{s.isDefault ? ' (Utama)' : ''}
        </option>
      ))}
    </SelectField>
  ) : null;

  return (
    <div className="space-y-4">
      <SegmentedTabs idBase="catat" label="Cara mencatat sesi" tabs={CATAT_TABS} value={tab} onChange={switchTab} />

      {tab === 'manual' ? (
        <form id="catat-panel-manual" role="tabpanel" aria-labelledby="catat-tab-manual" onSubmit={onManual} noValidate className="space-y-4">
          <Field label="Tanggal" type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} error={errs.date} />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Durasi"
              hint="Contoh 4500 → 00:45:00"
              inputMode="numeric"
              value={duration}
              onChange={(e) => setDuration(maskDuration(e.target.value))}
              placeholder="00:45:00"
              autoComplete="off"
              error={errs.duration}
            />
            <Field
              label="Jarak"
              term="km"
              hint="Contoh 8,5"
              inputMode="decimal"
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
              placeholder="8,0"
              autoComplete="off"
              error={errs.distance}
            />
          </div>
          <TypePicker value={manType} onChange={setManType} />
          {isFreeRun && (
            <>
              <div className="grid grid-cols-3 gap-2.5">
                <Field
                  label="Avg HR"
                  term="bpm"
                  inputMode="numeric"
                  value={avgHrInput}
                  onChange={(e) => setAvgHrInput(e.target.value)}
                  placeholder="Opsional"
                  autoComplete="off"
                  error={errs.avgHr}
                />
                <Field
                  label="Max HR"
                  term="bpm"
                  inputMode="numeric"
                  value={maxHrInput}
                  onChange={(e) => setMaxHrInput(e.target.value)}
                  placeholder="Opsional"
                  autoComplete="off"
                  error={errs.maxHr}
                />
                <Field
                  label="Kadens"
                  term="spm"
                  inputMode="numeric"
                  value={cadenceInput}
                  onChange={(e) => setCadenceInput(e.target.value)}
                  placeholder="Opsional"
                  autoComplete="off"
                  error={errs.avgCadence}
                />
              </div>
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold text-zinc-200">
                  Catatan <span className="font-normal text-zinc-400">(opsional)</span>
                </span>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Mis. lari santai bareng teman, cuaca sejuk…"
                  className="w-full resize-none rounded-2xl border border-white/15 bg-[#18181D] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/30"
                />
              </label>
            </>
          )}
          {shoePicker}
          <RpeScale
            value={rpe}
            onChange={setRpe}
            error={errs.rpe}
            hint={isFreeRun && avgHrInput.trim() !== '' ? 'Opsional karena HR rata-rata sudah diisi.' : undefined}
          />
          {msg && <Notice msg={msg} />}
          <PrimaryButton type="submit">{isFreeRun ? 'Simpan lari bebas' : 'Simpan sesi'}</PrimaryButton>
        </form>
      ) : (
        <div id="catat-panel-impor" role="tabpanel" aria-labelledby="catat-tab-impor" className="space-y-4">
          <TypePicker value={manualImpType ?? 'easy'} onChange={setManualImpType} />
          {shoePicker}
          <RpeScale
            value={impRpe}
            onChange={setImpRpe}
            hint="Opsional di awal — bisa juga diisi langsung di layar konfirmasi bila file tanpa HR."
          />
          <div className="space-y-1.5">
            <label className="flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-2xl bg-accent px-4 py-2 font-display text-sm font-extrabold text-[#09090B] shadow-[0_0_20px_rgba(198,244,50,0.2)] transition hover:bg-accent/90 focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 focus-within:ring-offset-[#09090B]">
              {parsingFiles ? 'Membaca berkas…' : 'Pilih berkas .FIT / .GPX'}
              <input
                type="file"
                accept=".fit,.gpx"
                multiple
                disabled={parsingFiles}
                onChange={onImport}
                className="sr-only"
              />
            </label>
            <p className="text-center text-[11px] text-zinc-400">
              Mendukung pilih 1 atau banyak berkas sekaligus · konfirmasi sebelum simpan
            </p>
          </div>
          {msg && <Notice msg={msg} />}
          {impInsights && (
            <div className="space-y-3">
              <ActivityInsightsCard insights={impInsights} fileName={impFileName} />
              {onDone && (
                <PrimaryButton type="button" onClick={onDone}>
                  Selesai
                </PrimaryButton>
              )}
            </div>
          )}
        </div>
      )}

      {pendingCpConfirm && (
        <div
          role="alertdialog"
          aria-label="Konfirmasi tautan checkpoint"
          className="space-y-2 rounded-2xl border border-sky-400/35 bg-sky-500/10 p-3.5 text-xs text-sky-100"
        >
          <p className="font-semibold">
            {pendingCpConfirm.reason === 'tie'
              ? 'Lebih dari satu checkpoint memiliki jarak tanggal sama. Pilih checkpoint yang sesuai:'
              : 'Aktivitas ini mendekati sesi checkpoint berblok. Tautkan ke checkpoint?'}
          </p>
          <div className="flex flex-wrap gap-2">
            {pendingCpConfirm.candidates.map((cand) => (
              <button
                key={cand.checkpoint.id}
                type="button"
                onClick={() => {
                  const targetKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
                  const next = applyCheckpointMatch(
                    loadScheduleState(),
                    cand.checkpoint.id,
                    pendingCpConfirm.workout,
                    targetKm,
                  );
                  if (!saveScheduleState(next)) {
                    fail(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint.');
                    return;
                  }
                  setPendingCpQueue((prev) => prev.slice(1));
                  setMsg({ text: 'Aktivitas ditautkan ke checkpoint.', ok: true });
                }}
                className="min-h-[36px] rounded-xl bg-accent px-3 text-xs font-extrabold text-[#09090B]"
              >
                {cand.checkpoint.role === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint TT'} ·{' '}
                {cand.checkpoint.distanceKm} km
                {cand.effectiveDate ? ` (${cand.effectiveDate})` : ''}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPendingCpQueue((prev) => prev.slice(1))}
              className="min-h-[36px] rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-semibold text-zinc-200"
            >
              Lewati
            </button>
          </div>
        </div>
      )}

      {pendingImport && (
        <ImportConfirmationModal
          items={pendingImport.items}
          skipped={pendingImport.skipped}
          saving={savingImport}
          onChangeItem={onUpdatePendingItem}
          onConfirm={onConfirmImport}
          onCancel={() => setPendingImport(null)}
        />
      )}
    </div>
  );
}
