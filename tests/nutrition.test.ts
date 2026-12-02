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
import { deleteFood, getNutritionDay, saveFood, saveNutritionTargets, type FoodDraft, type FoodEntry } from '../src/data/nutrition.ts';
import { exportBackup, parseBackup, restoreBackup } from '../src/data/backup.ts';

const at = (date: string) => new Date(`${date}T12:00:00`);
const today = '2026-12-02';
const food = (date = today): FoodDraft => ({ id: null, revision: null, date, name: 'Greek yogurt', calories: '140', protein: '17.5' });
const edit = (entry: FoodEntry): FoodDraft => ({ id: entry.id, revision: entry.revision, date: entry.entry_date,
  name: entry.name, calories: String(entry.calories), protein: String(entry.protein_tenths / 10) });
async function setup(db: SQLiteDatabase) { await migrateDatabase(db); await initializeSchedule(db, '2026-11-02'); }
async function withDB(action: (db: SQLiteDatabase, raw: DatabaseSync) => Promise<void>) {
  const raw = new DatabaseSync(':memory:');
  try { const db = sqliteAdapter(raw); await setup(db); await action(db, raw); }
  finally { raw.close(); }
}

test('nutrition starts empty without prescribed targets; only saved entries contribute to exact totals', async () => withDB(async (db) => {
  const initial = await getNutritionDay(db, today);
  assert.deepEqual(initial, { date: today, entries: [], calories: 0, proteinTenths: 0, target: null });
  await saveFood(db, { ...food(), calories: '1', protein: '0.1' }, at(today));
  await saveFood(db, { ...food(), name: 'Another estimate', calories: '2', protein: '0.2' }, at(today));
  const day = await getNutritionDay(db, today);
  assert.equal(day.entries.length, 2); assert.equal(day.calories, 3); assert.equal(day.proteinTenths, 3);
  assert.equal(day.target, null);
}));

test('yesterday can be added, edited and deleted without changing today or the original entry identity', async () => withDB(async (db) => {
  const id = await saveFood(db, food('2026-12-01'), at(today));
  await saveFood(db, food(), at(today));
  const entry = (await getNutritionDay(db, '2026-12-01')).entries[0]!;
  await saveFood(db, { ...edit(entry), name: 'Ice cream', calories: '250', protein: '4.5' }, at(today));
  const corrected = (await getNutritionDay(db, '2026-12-01')).entries[0]!;
  assert.equal(corrected.id, id); assert.equal(corrected.created_at, entry.created_at);
  assert.equal(corrected.revision, 1); assert.equal(corrected.protein_tenths, 45);
  assert.equal((await getNutritionDay(db, today)).calories, 140);
  await deleteFood(db, corrected, at(today));
  assert.equal((await getNutritionDay(db, '2026-12-01')).calories, 0);
  assert.equal((await getNutritionDay(db, today)).entries.length, 1);
}));

test('invalid food dates, numbers and names never create entries; zero estimates are valid', async () => withDB(async (db) => {
  const invalid: Array<Partial<FoodDraft>> = [{ name: ' ' }, { name: 'x'.repeat(121) }, { calories: '' },
    { calories: '-1' }, { calories: '1.5' }, { calories: 'Infinity' }, { calories: '100001' },
    { protein: '' }, { protein: '-1' }, { protein: '1.25' }, { protein: 'NaN' }, { protein: '10000.1' },
    { date: '2026-02-30' }, { date: '2026-12-03' }];
  for (const change of invalid) await assert.rejects(saveFood(db, { ...food(), ...change }, at(today)));
  assert.equal((await getNutritionDay(db, today)).entries.length, 0);
  await saveFood(db, { ...food(), calories: '0', protein: '0' }, at(today));
  assert.equal((await getNutritionDay(db, today)).entries.length, 1);
}));

test('stale food editors cannot overwrite, delete, move or resurrect an entry', async () => withDB(async (db) => {
  await saveFood(db, food(), at(today));
  const entry = (await getNutritionDay(db, today)).entries[0]!;
  await saveFood(db, { ...edit(entry), calories: '180' }, at(today));
  await assert.rejects(saveFood(db, { ...edit(entry), calories: '200' }, at(today)), /changed or was deleted/);
  await assert.rejects(deleteFood(db, entry, at(today)), /changed or was deleted/);
  const current = (await getNutritionDay(db, today)).entries[0]!;
  await assert.rejects(saveFood(db, { ...edit(current), date: '2026-12-01' }, at(today)), /changed or was deleted/);
  await deleteFood(db, current, at(today));
  await assert.rejects(saveFood(db, edit(current), at(today)), /changed or was deleted/);
  assert.equal((await getNutritionDay(db, today)).entries.length, 0);
}));

test('targets change from today forward, retaining historical values when past food is corrected', async () => withDB(async (db) => {
  await saveNutritionTargets(db, '2400', '150.5', null, '2026-12-01', at('2026-12-01'));
  const old = (await getNutritionDay(db, '2026-12-01')).target;
  await saveNutritionTargets(db, '2500', '160', old, today, at(today));
  assert.equal((await getNutritionDay(db, '2026-12-01')).target?.calories, 2400);
  assert.equal((await getNutritionDay(db, '2026-12-01')).target?.protein_tenths, 1505);
  assert.equal((await getNutritionDay(db, today)).target?.calories, 2500);
  assert.equal((await getNutritionDay(db, '2026-12-03')).target?.protein_tenths, 1600);
  await saveFood(db, food('2026-12-01'), at(today));
  assert.deepEqual((await getNutritionDay(db, '2026-12-01')).target, old);
  await assert.rejects(saveNutritionTargets(db, '2700', '180', old, '2026-12-01', at(today)), /only from today/);
}));

test('target clearing, explicit zeros, same-day corrections and stale editor checks preserve target history', async () => withDB(async (db) => {
  await saveNutritionTargets(db, '2400', '150', null, '2026-12-01', at('2026-12-01'));
  const old = (await getNutritionDay(db, today)).target;
  await saveNutritionTargets(db, '', '', old, today, at(today));
  const cleared = (await getNutritionDay(db, today)).target;
  assert.equal(cleared?.calories, null); assert.equal(cleared?.protein_tenths, null);
  await assert.rejects(saveNutritionTargets(db, '2600', '170', old, today, at(today)), /changed elsewhere/);
  await saveNutritionTargets(db, '0', '0', cleared, today, at(today));
  const zero = (await getNutritionDay(db, today)).target!;
  assert.equal(zero.calories, 0); assert.equal(zero.protein_tenths, 0); assert.equal(zero.revision, 1);
  assert.equal((await getNutritionDay(db, '2026-12-01')).target?.calories, 2400);
  await assert.rejects(saveNutritionTargets(db, '-1', '12', zero, today, at(today)));
  assert.deepEqual((await getNutritionDay(db, today)).target, zero);
}));

test('a draft crossing midnight retains its selected food date while old target editors cannot backdate changes', async () => withDB(async (db) => {
  const draft = food('2026-12-01');
  await saveFood(db, draft, new Date('2026-12-02T00:01:00'));
  assert.equal((await getNutritionDay(db, '2026-12-01')).entries.length, 1);
  assert.equal((await getNutritionDay(db, today)).entries.length, 0);
  await assert.rejects(saveNutritionTargets(db, '2300', '140', null, '2026-12-01', new Date('2026-12-02T00:01:00')), /only from today/);
}));

test('food and effective-dated targets persist after file reopen and schema initialization', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'form-nutrition-'));
  const path = join(directory, 'nutrition.db');
  let raw = new DatabaseSync(path);
  try {
    let db = sqliteAdapter(raw); await setup(db);
    await saveFood(db, food(), at(today)); await saveNutritionTargets(db, '2400', '150.5', null, today, at(today));
    const expected = await getNutritionDay(db, today);
    raw.close(); raw = new DatabaseSync(path); db = sqliteAdapter(raw); await migrateDatabase(db);
    assert.deepEqual(await getNutritionDay(db, today), expected);
  } finally { raw.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('schema 5 upgrades preserve existing data, and schema 5 backups restore with empty nutrition tables', async () => withDB(async (db, raw) => {
  const legacy = JSON.parse(await exportBackup(db)); legacy.schemaVersion = 5;
  delete legacy.tables.food_entries; delete legacy.tables.nutrition_targets;
  raw.exec('DROP TABLE food_entries; DROP TABLE nutrition_targets; PRAGMA user_version = 5');
  await migrateDatabase(db);
  assert.equal((await getNutritionDay(db, today)).entries.length, 0);
  await saveFood(db, food(), at(today));
  await restoreBackup(db, JSON.stringify(legacy));
  assert.equal((await getNutritionDay(db, today)).entries.length, 0);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables.exercises, legacy.tables.exercises);
}));

test('backups preserve food and target versions; invalid nutrition or a partial restore failure rolls back all data', async () => withDB(async (db, raw) => {
  await saveFood(db, food(), at(today)); await saveNutritionTargets(db, '2400', '150', null, today, at(today));
  const original = await exportBackup(db);
  const before = parseBackup(original).tables;
  await restoreBackup(db, original);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables, before);
  for (const mutate of [
    (b: ReturnType<typeof parseBackup>) => { b.tables.food_entries[0]!.protein_tenths = 1.5; },
    (b: ReturnType<typeof parseBackup>) => { b.tables.food_entries[0]!.entry_date = '2026-02-30'; },
    (b: ReturnType<typeof parseBackup>) => { b.tables.nutrition_targets[0]!.calories = -1; },
  ]) {
    const broken = parseBackup(original); mutate(broken);
    await assert.rejects(restoreBackup(db, JSON.stringify(broken)));
    assert.deepEqual(parseBackup(await exportBackup(db)).tables, before);
  }
  raw.exec("CREATE TRIGGER fail_food_restore BEFORE INSERT ON food_entries BEGIN SELECT RAISE(ABORT, 'simulated food restore failure'); END");
  await assert.rejects(restoreBackup(db, original), /simulated food restore failure/);
  assert.deepEqual(parseBackup(await exportBackup(db)).tables, before);
}));
