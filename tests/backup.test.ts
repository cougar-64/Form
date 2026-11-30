import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SQLiteDatabase } from 'expo-sqlite';
import { sqliteAdapter } from './sqlite.ts';
import { migrateDatabase } from '../src/data/migrations.ts';
import { initializeSchedule } from '../src/data/schedule.ts';
import { listExercises, loadWorkout, saveWorkout } from '../src/data/workouts.ts';
import { addSessionExercise, discardSetDraft, finishWorkout, loadSession, loadSessionExercise, saveActualSets, saveSetDraft, startWorkout } from '../src/data/sessions.ts';
import { BACKUP_TABLES, exportBackup, MAX_BACKUP_SIZE, parseBackup, restoreBackup, type Backup } from '../src/data/backup.ts';

const timestamp = new Date('2026-11-16T12:00:00Z');
async function setup(db: SQLiteDatabase) {
  await migrateDatabase(db);
  await initializeSchedule(db, '2026-11-09');
  const bench = (await listExercises(db, 'Barbell bench press'))[0]!;
  await saveWorkout(db, { ...await loadWorkout(db, 1), name: 'Monday push', rest: false, warmup: 'Light sets', exercises: [
    { ...bench, key: 'bench', sets: '3', reps: '8-12', weight: '25', unit: 'kg' },
  ] }, '2026-11-09');
  const sessionId = await startWorkout(db, new Date('2026-11-09T12:00:00'));
  const exerciseId = (await loadSession(db, sessionId)).exercises[0]!.id;
  let revision = await saveSetDraft(db, exerciseId, [{ key: 'actual', weight: '25.125', reps: '8', unit: 'kg' }], 0);
  await saveActualSets(db, exerciseId, revision);
  revision = (await loadSessionExercise(db, exerciseId)).revision;
  await saveSetDraft(db, exerciseId, [{ key: 'actual', weight: '27.', reps: '', unit: 'kg' }], revision);
  await db.runAsync("UPDATE settings SET value = 'kg' WHERE key = 'weight_unit'");
  // Deleted IDs must not be reused after restoring to another installation.
  const removed = await db.runAsync("INSERT INTO exercises (name, loading) VALUES ('Deleted exercise', 'machine')");
  await db.runAsync('DELETE FROM exercises WHERE id = ?', removed.lastInsertRowId);
  return { sessionId, exerciseId, removedId: removed.lastInsertRowId };
}

test('backup round-trip preserves every table, identities, dates, active workout and incomplete drafts after file reopen', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'form-backup-'));
  const source = new DatabaseSync(':memory:');
  const path = join(directory, 'restored.db');
  let destination = new DatabaseSync(path);
  try {
    const db = sqliteAdapter(source);
    const ids = await setup(db);
    const text = await exportBackup(db, timestamp);
    await migrateDatabase(sqliteAdapter(destination));
    await restoreBackup(sqliteAdapter(destination), text);
    assert.deepEqual(parseBackup(await exportBackup(sqliteAdapter(destination), timestamp)), parseBackup(text));
    destination.close(); destination = new DatabaseSync(path);
    await migrateDatabase(sqliteAdapter(destination));
    const session = await loadSession(sqliteAdapter(destination), ids.sessionId);
    assert.equal(session.status, 'in_progress');
    assert.equal(session.performed_date, '2026-11-09');
    const exercise = await loadSessionExercise(sqliteAdapter(destination), ids.exerciseId);
    assert.equal(exercise.actual[0]?.weight_milli, 25125);
    assert.equal(exercise.draft?.[0]?.weight, '27.');
    assert.equal(exercise.draft?.[0]?.reps, '');
    assert.equal(destination.prepare("SELECT value FROM settings WHERE key = 'weight_unit'").get()?.value, 'kg');
    const added = destination.prepare("INSERT INTO exercises (name, loading) VALUES ('New exercise', 'total')").run();
    assert.ok(Number(added.lastInsertRowid) > ids.removedId);
  } finally { source.close(); destination.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('restore replaces current data rather than merging and supports repeated restores', async () => {
  const source = new DatabaseSync(':memory:');
  const target = new DatabaseSync(':memory:');
  try {
    await setup(sqliteAdapter(source));
    await migrateDatabase(sqliteAdapter(target));
    await initializeSchedule(sqliteAdapter(target), '2026-11-16');
    target.exec("INSERT INTO exercises (name, loading) VALUES ('Target only', 'total')");
    const text = await exportBackup(sqliteAdapter(source), timestamp);
    for (let index = 0; index < 2; index++) {
      await restoreBackup(sqliteAdapter(target), text);
      assert.equal(await exportBackup(sqliteAdapter(target), timestamp), text);
    }
    assert.equal(target.prepare("SELECT id FROM exercises WHERE name = 'Target only'").get(), undefined);
  } finally { source.close(); target.close(); }
});

test('completed workouts retain their finish timestamp and history alongside bodyweight sets in a later active session', async () => {
  const source = new DatabaseSync(':memory:');
  const target = new DatabaseSync(':memory:');
  try {
    const db = sqliteAdapter(source);
    const { sessionId, exerciseId } = await setup(db);
    await discardSetDraft(db, exerciseId, (await loadSessionExercise(db, exerciseId)).revision);
    await finishWorkout(db, sessionId, true, new Date('2026-11-09T14:00:00'));
    const completed = await loadSession(db, sessionId);
    const activeId = await startWorkout(db, new Date('2026-11-16T12:00:00'));
    const pullup = (await listExercises(db, 'Pull-up'))[0]!;
    await addSessionExercise(db, activeId, pullup.id);
    const body = (await loadSession(db, activeId)).exercises[1]!;
    const revision = await saveSetDraft(db, body.id, [{ key: 'body', weight: '', reps: '7', unit: 'lb' }], body.revision);
    await saveActualSets(db, body.id, revision);
    await migrateDatabase(sqliteAdapter(target));
    await restoreBackup(sqliteAdapter(target), await exportBackup(db));
    assert.deepEqual(await loadSession(sqliteAdapter(target), sessionId), completed);
    const active = await loadSession(sqliteAdapter(target), activeId);
    assert.equal(active.status, 'in_progress');
    assert.equal(active.exercises[0]?.previous?.sets[0]?.weight_milli, 25125);
    assert.equal(active.exercises[1]?.actual[0]?.weight_milli, null);
    assert.equal(active.exercises[1]?.actual[0]?.reps, 7);
  } finally { source.close(); target.close(); }
});

test('malformed, foreign, oversized and incompatible backups are rejected before restore', () => {
  assert.throws(() => parseBackup('{bad'), /valid Form backup/);
  assert.throws(() => parseBackup('{}'), /Choose a Form backup/);
  assert.throws(() => parseBackup(' '.repeat(MAX_BACKUP_SIZE + 1)), /too large/);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'form-backup', formatVersion: 99 })), /format is unsupported/);
  for (const version of [0, 3, 5]) assert.throws(() => parseBackup(JSON.stringify({
    format: 'form-backup', formatVersion: 1, schemaVersion: version,
  })), /different database version/);
});

test('invalid constraints, references, required data and drafts roll back without touching existing data', async () => {
  const raw = new DatabaseSync(':memory:');
  try {
    const db = sqliteAdapter(raw);
    await setup(db);
    const original = await exportBackup(db, timestamp);
    const corruptions: Array<(backup: Backup) => void> = [
      (b) => { b.tables.actual_sets[0]!.session_exercise_id = 9999; },
      (b) => { b.tables.actual_sets[0]!.reps = 0; },
      (b) => { b.tables.actual_sets[0]!.reps = '8'; },
      (b) => { b.tables.actual_sets[0]!.weight_milli = null; },
      (b) => { b.tables.exercises.push({ ...b.tables.exercises[0]! }); },
      (b) => { b.tables.settings = []; },
      (b) => { b.tables.routine_days.pop(); },
      (b) => { b.tables.schedule_config = []; },
      (b) => { b.tables.schedule_rules = []; },
      (b) => { b.tables.workout_occurrences[0]!.scheduled_date = '2026-02-30'; },
      (b) => { b.tables.workout_occurrences[0]!.plan_locked = 0; },
      (b) => { b.tables.session_exercises[0]!.draft_json = '{bad'; },
      (b) => { b.tables.session_exercises[0]!.draft_json = '[{"key":"a"}]'; },
      (b) => { b.tables.sqlite_sequence[0]!.seq = -1; },
      (b) => { b.tables.sqlite_sequence.push({ name: 'settings', seq: 10 }); },
      (b) => { delete b.tables.exercises[0]!.name; },
      (b) => { b.tables.exercises[0]!.unknown = 'not a column'; },
      (b) => { (b.tables as Record<string, unknown>).unexpected_table = []; },
    ];
    for (const mutate of corruptions) {
      const backup = parseBackup(original);
      mutate(backup);
      await assert.rejects(restoreBackup(db, JSON.stringify(backup)));
      assert.equal(await exportBackup(db, timestamp), original);
      assert.equal(raw.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
      assert.equal(raw.prepare('PRAGMA defer_foreign_keys').get()?.defer_foreign_keys, 0);
    }
  } finally { raw.close(); }
});

test('a failure after deletion and partial insertion restores the entire original database', async () => {
  const raw = new DatabaseSync(':memory:');
  try {
    const db = sqliteAdapter(raw);
    await setup(db);
    const original = await exportBackup(db, timestamp);
    raw.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON actual_sets BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END");
    await assert.rejects(restoreBackup(db, original), /simulated disk failure/);
    assert.equal(await exportBackup(db, timestamp), original);
    for (const table of BACKUP_TABLES) assert.ok(raw.prepare(`SELECT count(*) AS n FROM ${table}`).get());
  } finally { raw.close(); }
});

test('staging validation leaves the live database unchanged and fresh initialized data can round-trip', async () => {
  const live = new DatabaseSync(':memory:');
  const staging = new DatabaseSync(':memory:');
  try {
    const db = sqliteAdapter(live);
    await migrateDatabase(db);
    await initializeSchedule(db, '2026-11-16');
    const original = await exportBackup(db, timestamp);
    await migrateDatabase(sqliteAdapter(staging));
    await restoreBackup(sqliteAdapter(staging), original);
    assert.equal(await exportBackup(db, timestamp), original);
    assert.equal(await exportBackup(sqliteAdapter(staging), timestamp), original);
  } finally { live.close(); staging.close(); }
});
