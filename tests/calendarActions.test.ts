import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { sqliteAdapter } from './sqlite.ts';
import { migrateDatabase } from '../src/data/migrations.ts';
import { getDatedPlan, initializeSchedule } from '../src/data/schedule.ts';
import { listExercises, loadWorkout, saveWorkout } from '../src/data/workouts.ts';
import { datedDraft, moveWorkout, previewMove, saveDatedWorkout, setSkipped } from '../src/data/calendarActions.ts';
import { backfillWorkout, finishWorkout, loadSession, saveActualSets, saveSetDraft, startWorkout } from '../src/data/sessions.ts';
import { exportBackup, parseBackup, restoreBackup } from '../src/data/backup.ts';

async function template(db: SQLiteDatabase, day: number, name: string, date = '2026-11-02') {
  const bench = (await listExercises(db, 'Barbell bench press'))[0]!;
  return saveWorkout(db, { ...await loadWorkout(db, day), name, rest: false, warmup: name + ' warmup',
    exercises: [{ ...bench, key: 'bench', sets: '3', reps: '8', weight: '135', unit: 'lb' }] }, date);
}
async function setup(db: SQLiteDatabase) {
  await migrateDatabase(db); await initializeSchedule(db, '2026-11-02');
  await template(db, 1, 'Push A'); await template(db, 2, 'Pull'); await template(db, 4, 'Push B');
}
async function withDB(action: (db: SQLiteDatabase, raw: DatabaseSync) => Promise<void>) {
  const raw = new DatabaseSync(':memory:');
  try { const db = sqliteAdapter(raw); await setup(db); await action(db, raw); }
  finally { raw.close(); }
}
const at = (date: string) => new Date(`${date}T12:00:00`);

test('one-day edits stay independent and survive later recurring changes without changing another Push weekday', async () => withDB(async (db) => {
  const plan = await getDatedPlan(db, '2026-11-09', '2026-11-09');
  await saveDatedWorkout(db, plan.date, { ...datedDraft(plan), name: 'One-off push' }, plan.revision, 'once', null, '2026-11-09');
  await template(db, 1, 'New Monday', '2026-11-09');
  assert.equal((await getDatedPlan(db, plan.date, '2026-11-09')).name, 'One-off push');
  assert.equal((await getDatedPlan(db, '2026-11-16', '2026-11-09')).name, 'New Monday');
  assert.equal((await getDatedPlan(db, '2026-11-12', '2026-11-09')).name, 'Push B');
  assert.equal((await loadWorkout(db, 4)).name, 'Push B');
}));

test('this date and future edits replace later rules while keeping other one-off dates and earlier plans', async () => withDB(async (db) => {
  const exception = await getDatedPlan(db, '2026-11-23', '2026-11-09');
  await saveDatedWorkout(db, exception.date, { ...datedDraft(exception), name: 'Keep me' }, exception.revision, 'once', null, '2026-11-09');
  await template(db, 1, 'Later scheduled change', '2026-11-30');
  const plan = await getDatedPlan(db, '2026-11-16', '2026-11-09');
  await saveDatedWorkout(db, plan.date, { ...datedDraft(plan), name: 'Future Mondays' }, plan.revision, 'future', (await loadWorkout(db, 1)).versionId, '2026-11-09');
  assert.equal((await getDatedPlan(db, '2026-11-09', '2026-11-09')).name, 'Push A');
  assert.equal((await getDatedPlan(db, '2026-11-16', '2026-11-09')).name, 'Future Mondays');
  assert.equal((await getDatedPlan(db, '2026-11-23', '2026-11-09')).name, 'Keep me');
  assert.equal((await getDatedPlan(db, '2026-12-07', '2026-11-09')).name, 'Future Mondays');
}));

test('unlogged days need attention until explicitly skipped, recorded, or moved; skipped can be undone', async () => withDB(async (db, raw) => {
  let plan = await getDatedPlan(db, '2026-11-09', '2026-11-10');
  assert.equal(plan.attention, true);
  await setSkipped(db, plan.date, plan.revision, true, '2026-11-10');
  plan = await getDatedPlan(db, plan.date, '2026-11-10');
  assert.equal(plan.resolution, 'skipped'); assert.equal(plan.attention, false);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM workout_sessions').get()?.n, 0);
  await assert.rejects(startWorkout(db, at('2026-11-09')), /skipped or moved/);
  await setSkipped(db, plan.date, plan.revision, false, '2026-11-10');
  assert.equal((await getDatedPlan(db, plan.date, '2026-11-10')).attention, true);
  const future = await getDatedPlan(db, '2026-11-16', '2026-11-10');
  await assert.rejects(setSkipped(db, future.date, future.revision, true, '2026-11-10'), /scheduled day or later/);
}));

test('moves preserve original schedule and one-off exercises, support chains, and never change recurrence', async () => withDB(async (db) => {
  const plan = await getDatedPlan(db, '2026-11-09', '2026-11-09');
  const draft = datedDraft(plan); draft.exercises[0]!.weight = '155';
  await saveDatedWorkout(db, plan.date, draft, plan.revision, 'once', null, '2026-11-09');
  await moveWorkout(db, await previewMove(db, plan.date, '2026-11-11', '2026-11-09'), 'move', '2026-11-09');
  assert.equal((await getDatedPlan(db, plan.date, '2026-11-10')).resolution, 'moved');
  assert.equal((await getDatedPlan(db, plan.date, '2026-11-10')).attention, false);
  let moved = await getDatedPlan(db, '2026-11-11', '2026-11-09');
  assert.equal(moved.originDate, plan.date); assert.equal(moved.exercises[0]?.weight, 155);
  await moveWorkout(db, await previewMove(db, moved.date, '2026-11-13', '2026-11-09'), 'move', '2026-11-09');
  moved = await getDatedPlan(db, '2026-11-13', '2026-11-09');
  assert.equal(moved.originDate, plan.date);
  await template(db, 5, 'Friday legs', '2026-11-09');
  assert.equal((await getDatedPlan(db, moved.date, '2026-11-09')).name, 'Push A');
  assert.equal((await getDatedPlan(db, '2026-11-20', '2026-11-09')).name, 'Friday legs');
  assert.equal((await getDatedPlan(db, '2026-11-16', '2026-11-09')).name, 'Push A');
  assert.equal((await getDatedPlan(db, plan.date, '2026-11-09')).movedTo, moved.date);
  await moveWorkout(db, await previewMove(db, moved.date, plan.date, '2026-11-09'), 'move', '2026-11-09');
  const returned = await getDatedPlan(db, plan.date, '2026-11-09');
  assert.equal(returned.resolution, 'planned'); assert.equal(returned.originDate, null);
  assert.equal(returned.exercises[0]?.weight, 155);
  await exportBackup(db);
}));

test('occupied destinations require an explicit swap and preserve both routines and origin dates', async () => withDB(async (db) => {
  const preview = await previewMove(db, '2026-11-09', '2026-11-10', '2026-11-09');
  assert.equal(preview.occupied, true);
  const before = await exportBackup(db);
  await assert.rejects(moveWorkout(db, preview, 'move', '2026-11-09'), /Swap or Cancel/);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables, parseBackup(before).tables);
  await moveWorkout(db, preview, 'swap', '2026-11-09');
  const source = await getDatedPlan(db, '2026-11-09', '2026-11-09');
  const target = await getDatedPlan(db, '2026-11-10', '2026-11-09');
  assert.equal(source.name, 'Pull'); assert.equal(target.name, 'Push A');
  assert.equal(source.originDate, target.date); assert.equal(target.originDate, source.date);
  assert.equal((await loadWorkout(db, 1)).name, 'Push A'); assert.equal((await loadWorkout(db, 2)).name, 'Pull');
  // Cross-weekday copies must satisfy the same relationships used by backup validation.
  await exportBackup(db);
}));

test('stale edits and move previews cannot overwrite skipped, modified, or started plans', async () => withDB(async (db) => {
  const preview = await previewMove(db, '2026-11-09', '2026-11-11', '2026-11-09');
  const destination = preview.destination;
  await saveDatedWorkout(db, destination.date, { ...datedDraft(destination), name: 'Rest exception', rest: true }, destination.revision, 'once', null, '2026-11-09');
  await assert.rejects(moveWorkout(db, preview, 'move', '2026-11-09'), /changed elsewhere/);
  const source = preview.source;
  await setSkipped(db, source.date, source.revision, true, '2026-11-09');
  await assert.rejects(saveDatedWorkout(db, source.date, datedDraft(source), source.revision, 'once', null, '2026-11-09'), /skipped or moved/);
  const skipped = await getDatedPlan(db, source.date, '2026-11-09');
  await setSkipped(db, source.date, skipped.revision, false, '2026-11-09');
  await startWorkout(db, at(source.date));
  await assert.rejects(previewMove(db, source.date, destination.date, '2026-11-09'), /has started/);
  await assert.rejects(previewMove(db, '2026-11-10', source.date, '2026-11-09'), /has started/);
}));

test('backfill separates scheduled/performed/entry dates, requires Finish, and enforces one workout per performed day', async () => withDB(async (db) => {
  const plan = await getDatedPlan(db, '2026-11-09', '2026-11-16');
  const id = await backfillWorkout(db, plan.date, '2026-11-10', plan.revision, at('2026-11-16'));
  let session = await loadSession(db, id);
  assert.equal(session.performed_date, '2026-11-10'); assert.equal(session.entry_kind, 'backfill');
  assert.equal(session.started_at, at('2026-11-16').toISOString()); assert.equal(session.status, 'in_progress');
  const scheduled = await getDatedPlan(db, plan.date, '2026-11-16');
  assert.equal(scheduled.date, '2026-11-09'); assert.equal(scheduled.performedDate, '2026-11-10'); assert.equal(scheduled.attention, false);
  assert.equal(await backfillWorkout(db, plan.date, '2026-11-10', plan.revision, at('2026-11-16')), id);
  const pending = await getDatedPlan(db, '2026-11-12', '2026-11-16');
  await assert.rejects(backfillWorkout(db, pending.date, '2026-11-12', pending.revision, at('2026-11-16')), /Finish your workout in progress/);
  const exercise = session.exercises[0]!;
  const revision = await saveSetDraft(db, exercise.id, [{ key: 'one', weight: '135', reps: '8', unit: 'lb' }], exercise.revision);
  await saveActualSets(db, exercise.id, revision);
  await assert.rejects(finishWorkout(db, id), /Some planned sets/);
  await finishWorkout(db, id, true);
  session = await loadSession(db, id); assert.equal(session.status, 'completed');
  const another = await getDatedPlan(db, '2026-11-12', '2026-11-16');
  await assert.rejects(backfillWorkout(db, another.date, '2026-11-10', another.revision, at('2026-11-16')), /already has a workout/);
  await assert.rejects(backfillWorkout(db, another.date, '2026-11-17', another.revision, at('2026-11-16')), /no later than today/);
}));

test('a failed move rolls back both slots, copies and revisions', async () => withDB(async (db, raw) => {
  const preview = await previewMove(db, '2026-11-09', '2026-11-11', '2026-11-09');
  const before = parseBackup(await exportBackup(db)).tables;
  raw.exec(`CREATE TRIGGER refuse_move BEFORE UPDATE ON workout_occurrences WHEN NEW.resolution = 'moved'
    BEGIN SELECT RAISE(ABORT, 'simulated calendar write failure'); END`);
  await assert.rejects(moveWorkout(db, preview, 'move', '2026-11-09'), /simulated calendar write failure/);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables, before);
}));

test('schema 4 upgrades and old backups remain readable without changing session identities or drafts', async () => withDB(async (db, raw) => {
  const id = await startWorkout(db, at('2026-11-09'));
  const session = await loadSession(db, id);
  await saveSetDraft(db, session.exercises[0]!.id, [{ key: 'draft', weight: '2.', reps: '', unit: 'kg' }], 0);
  const legacy = parseBackup(await exportBackup(db)); legacy.schemaVersion = 4;
  delete (legacy.tables as Record<string, unknown>).food_entries;
  delete (legacy.tables as Record<string, unknown>).nutrition_targets;
  for (const row of legacy.tables.workout_occurrences) for (const key of ['resolution', 'origin_date', 'moved_to', 'revision']) delete row[key];
  for (const row of legacy.tables.workout_sessions) delete row.entry_kind;
  const oldText = JSON.stringify(legacy);
  raw.exec(`DROP TABLE food_entries; DROP TABLE nutrition_targets; ALTER TABLE workout_occurrences DROP COLUMN resolution; ALTER TABLE workout_occurrences DROP COLUMN origin_date;
    ALTER TABLE workout_occurrences DROP COLUMN moved_to; ALTER TABLE workout_occurrences DROP COLUMN revision;
    ALTER TABLE workout_sessions DROP COLUMN entry_kind; PRAGMA user_version = 4;`);
  await migrateDatabase(db);
  const upgraded = await loadSession(db, id);
  assert.equal(upgraded.id, id); assert.equal(upgraded.exercises[0]?.draft?.[0]?.weight, '2.');
  assert.equal(upgraded.entry_kind, 'live');
  await restoreBackup(db, oldText);
  assert.deepEqual(await loadSession(db, id), upgraded);
}));

test('backups round-trip moved, swapped and skipped occurrences plus a separate backfilled date', async () => withDB(async (db) => {
  await moveWorkout(db, await previewMove(db, '2026-11-09', '2026-11-11', '2026-11-09'), 'move', '2026-11-09');
  await moveWorkout(db, await previewMove(db, '2026-11-16', '2026-11-17', '2026-11-09'), 'swap', '2026-11-09');
  const skipped = await getDatedPlan(db, '2026-11-12', '2026-11-16');
  await setSkipped(db, skipped.date, skipped.revision, true, '2026-11-16');
  const plan = await getDatedPlan(db, '2026-11-11', '2026-11-16');
  await backfillWorkout(db, plan.date, '2026-11-13', plan.revision, at('2026-11-16'));
  const text = await exportBackup(db);
  await restoreBackup(db, text);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables, parseBackup(text).tables);
}));

test('moved-from links follow swaps instead of pointing to the other workout', async () => withDB(async (db) => {
  await moveWorkout(db, await previewMove(db, '2026-11-09', '2026-11-11', '2026-11-09'), 'move', '2026-11-09');
  await moveWorkout(db, await previewMove(db, '2026-11-11', '2026-11-12', '2026-11-09'), 'swap', '2026-11-09');
  const original = await getDatedPlan(db, '2026-11-09', '2026-11-09');
  assert.equal(original.movedTo, '2026-11-12');
  assert.equal((await getDatedPlan(db, original.movedTo!, '2026-11-09')).name, 'Push A');
  await exportBackup(db);
}));
