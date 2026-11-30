import type { SQLiteDatabase } from 'expo-sqlite';
import { assertDate, localDate } from './dates.ts';
import { ensureSchedule, readPlanInTransaction, recordRoutineChange, type DatedPlan } from './schedule.ts';
import { insertWorkoutVersion, type WorkoutDatabase, type WorkoutDraft } from './workouts.ts';

export function datedDraft(plan: DatedPlan): WorkoutDraft {
  return { weekday: plan.weekday, versionId: plan.versionId, name: plan.name ?? '', warmup: plan.warmup, rest: plan.rest,
    exercises: plan.exercises.map((e, index) => ({ ...e, id: e.exercise_id, key: `dated-${index}`, sets: String(e.sets),
      reps: e.reps_min === e.reps_max ? String(e.reps_min) : `${e.reps_min}-${e.reps_max}`,
      weight: e.weight === null ? '' : String(e.weight), unit: e.weight_unit })) };
}

function editable(plan: DatedPlan) {
  if (plan.beforeStart || !plan.id) throw new Error('Choose a date on or after your schedule began.');
  if (plan.sessionId) throw new Error('This workout has started. Edit its recorded sets instead.');
  if (plan.resolution !== 'planned') throw new Error('This date was skipped or moved. Reopen its calendar entry.');
}
function unchanged(plan: DatedPlan, revision: number) {
  if (plan.revision !== revision) throw new Error('This plan changed elsewhere. Reopen it before trying again.');
}

export async function saveDatedWorkout(db: WorkoutDatabase, date: string, draft: WorkoutDraft, revision: number,
  scope: 'once' | 'future', templateVersion: number | null, today = localDate()): Promise<number> {
  assertDate(date); assertDate(today);
  let version = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const plan = await readPlanInTransaction(tx, date, today, await ensureSchedule(tx, today));
    editable(plan); unchanged(plan, revision);
    if (draft.weekday !== plan.weekday || draft.versionId !== plan.versionId) throw new Error('Reopen this date before saving.');
    if (scope === 'future') {
      if (date < today) throw new Error('Use a one-day edit for a past workout.');
      const current = await tx.getFirstAsync<{ current_version_id: number | null }>('SELECT current_version_id FROM routine_days WHERE weekday = ?', plan.weekday);
      if (current?.current_version_id !== templateVersion) throw new Error('The weekly routine changed. Reopen this date before saving.');
    }
    version = await insertWorkoutVersion(tx, draft);
    if (scope === 'future') {
      await tx.runAsync('UPDATE routine_days SET current_version_id = ? WHERE weekday = ?', version, plan.weekday);
      await recordRoutineChange(tx, plan.weekday, version, date);
    }
    await tx.runAsync('UPDATE workout_occurrences SET routine_version_id = ?, plan_locked = ?, revision = revision + 1 WHERE id = ?',
      version, scope === 'once' || plan.originDate !== null ? 1 : 0, plan.id!);
  });
  return version;
}

export async function setSkipped(db: WorkoutDatabase, date: string, revision: number, skipped: boolean, today = localDate()): Promise<void> {
  assertDate(date); assertDate(today);
  await db.withExclusiveTransactionAsync(async (tx) => {
    const plan = await readPlanInTransaction(tx, date, today, await ensureSchedule(tx, today));
    unchanged(plan, revision);
    if (!plan.id || plan.beforeStart || plan.rest || !plan.name || plan.sessionId || plan.resolution === 'moved') throw new Error('Only an unrecorded planned workout can be marked skipped.');
    if (date > today) throw new Error('Mark a workout skipped on its scheduled day or later.');
    await tx.runAsync('UPDATE workout_occurrences SET resolution = ?, plan_locked = 1, revision = revision + 1 WHERE id = ?', skipped ? 'skipped' : 'planned', plan.id);
  });
}

export type MovePreview = { source: DatedPlan; destination: DatedPlan; occupied: boolean };
async function readMove(tx: SQLiteDatabase, from: string, to: string, today: string): Promise<MovePreview> {
  assertDate(from); assertDate(to); assertDate(today);
  if (from === to) throw new Error('Choose a different destination date.');
  if (to < today) throw new Error('Move to today or a future day. Use backfill to record a past performance.');
  const start = await ensureSchedule(tx, today);
  const source = await readPlanInTransaction(tx, from, today, start);
  const destination = await readPlanInTransaction(tx, to, today, start);
  editable(source);
  const returningHome = destination.resolution === 'moved' && destination.movedTo === source.date && source.originDate === destination.date;
  if (!returningHome) editable(destination);
  if (!source.versionId || !source.name || source.rest) throw new Error('Choose a planned workout to move.');
  return { source, destination, occupied: !returningHome && Boolean(destination.name && !destination.rest) };
}

export async function previewMove(db: WorkoutDatabase, from: string, to: string, today = localDate()): Promise<MovePreview> {
  let result!: MovePreview;
  await db.withExclusiveTransactionAsync(async (tx) => { result = await readMove(tx, from, to, today); });
  return result;
}

// Keep date slots and their history stable. Copy immutable plans into the receiving
// weekday; do not move sessions or change either weekday's recurring template.
export async function moveWorkout(db: WorkoutDatabase, preview: MovePreview, mode: 'move' | 'swap', today = localDate()): Promise<void> {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const current = await readMove(tx, preview.source.date, preview.destination.date, today);
    const { source, destination, occupied } = current;
    unchanged(source, preview.source.revision); unchanged(destination, preview.destination.revision);
    if (occupied && mode !== 'swap') throw new Error('The destination has a workout. Choose Swap or Cancel.');
    // Earlier moved-from markers should keep pointing at the workout even after
    // another move or a swap, rather than opening an unrelated replacement.
    await tx.runAsync(`UPDATE workout_occurrences SET moved_to = CASE
      WHEN moved_to = ? THEN ? ELSE ? END, revision = revision + 1
      WHERE resolution = 'moved' AND (moved_to = ? OR (? = 'swap' AND moved_to = ?))`,
    source.date, destination.date, source.date, source.date, mode, destination.date);
    const moved = await insertWorkoutVersion(tx, { ...datedDraft(source), weekday: destination.weekday });
    await tx.runAsync(`UPDATE workout_occurrences SET routine_version_id = ?, origin_date = ?, moved_to = NULL,
      resolution = 'planned', plan_locked = 1, revision = revision + 1 WHERE id = ?`, moved,
    (source.originDate ?? source.date) === destination.date ? null : source.originDate ?? source.date, destination.id!);
    if (mode === 'swap') {
      if (!occupied) throw new Error('There is no workout to swap. Reopen the destination.');
      const swapped = await insertWorkoutVersion(tx, { ...datedDraft(destination), weekday: source.weekday });
      await tx.runAsync(`UPDATE workout_occurrences SET routine_version_id = ?, origin_date = ?, moved_to = NULL,
        resolution = 'planned', plan_locked = 1, revision = revision + 1 WHERE id = ?`, swapped,
      (destination.originDate ?? destination.date) === source.date ? null : destination.originDate ?? destination.date, source.id!);
    } else {
      await tx.runAsync("UPDATE workout_occurrences SET resolution = 'moved', moved_to = ?, plan_locked = 1, revision = revision + 1 WHERE id = ?", destination.date, source.id!);
    }
  });
}
