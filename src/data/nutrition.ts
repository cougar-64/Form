import type { SQLiteDatabase } from 'expo-sqlite';
import { assertDate, localDate } from './dates.ts';

type Database = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync' | 'getFirstAsync' | 'getAllAsync' | 'runAsync'>;
type Reader = Pick<SQLiteDatabase, 'getFirstAsync'>;
export type FoodEntry = { id: number; entry_date: string; name: string; calories: number; protein_tenths: number;
  revision: number; created_at: string; updated_at: string };
export type NutritionTarget = { effective_from: string; calories: number | null; protein_tenths: number | null; revision: number };
export type FoodDraft = { id: number | null; revision: number | null; date: string; name: string; calories: string; protein: string };
export type NutritionDay = { date: string; entries: FoodEntry[]; calories: number; proteinTenths: number; target: NutritionTarget | null };

function calorieValue(input: string, optional = false): number | null {
  const value = input.trim();
  if (optional && !value) return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 100000) {
    throw new Error('Enter whole estimated calories from 0 to 100,000.');
  }
  return Number(value);
}
function proteinValue(input: string, optional = false): number | null {
  const value = input.trim();
  if (optional && !value) return null;
  const match = /^(\d*)(?:\.(\d))?$/.exec(value);
  const tenths = Number(match?.[1] || 0) * 10 + Number(match?.[2] || 0);
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(tenths) || tenths > 100000) {
    throw new Error('Enter estimated protein from 0 to 10,000 grams, with at most one decimal place.');
  }
  return tenths;
}
function editableDate(date: string, today: string) {
  assertDate(date); assertDate(today);
  if (date > today) throw new Error('Choose today or a past date to record food.');
}
export function formatProtein(tenths: number): string { return String(tenths / 10); }

async function readTarget(db: Reader, date: string): Promise<NutritionTarget | null> {
  return db.getFirstAsync<NutritionTarget>('SELECT * FROM nutrition_targets WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1', date);
}

export async function getNutritionDay(db: Database, date: string): Promise<NutritionDay> {
  assertDate(date);
  let day!: NutritionDay;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const entries = await tx.getAllAsync<FoodEntry>('SELECT * FROM food_entries WHERE entry_date = ? ORDER BY id', date);
    day = { date, entries, calories: entries.reduce((sum, e) => sum + e.calories, 0),
      proteinTenths: entries.reduce((sum, e) => sum + e.protein_tenths, 0), target: await readTarget(tx, date) };
  });
  return day;
}

export async function saveFood(db: Database, draft: FoodDraft, now = new Date()): Promise<number> {
  editableDate(draft.date, localDate(now));
  const name = draft.name.trim();
  if (!name || name.length > 120) throw new Error('Enter a food name from 1 to 120 characters.');
  const calories = calorieValue(draft.calories)!;
  const protein = proteinValue(draft.protein)!;
  const timestamp = now.toISOString();
  let id = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    if (draft.id === null) {
      if (draft.revision !== null) throw new Error('Reopen this food entry before saving.');
      id = (await tx.runAsync(`INSERT INTO food_entries (entry_date, name, calories, protein_tenths, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`, draft.date, name, calories, protein, timestamp, timestamp)).lastInsertRowId;
    } else {
      if (!Number.isSafeInteger(draft.id) || draft.id < 1 || !Number.isSafeInteger(draft.revision) || draft.revision! < 0) throw new Error('Choose an existing food entry.');
      const result = await tx.runAsync(`UPDATE food_entries SET name = ?, calories = ?, protein_tenths = ?, updated_at = ?, revision = revision + 1
        WHERE id = ? AND entry_date = ? AND revision = ?`, name, calories, protein, timestamp, draft.id, draft.date, draft.revision!);
      if (result.changes !== 1) throw new Error('This food entry changed or was deleted. Cancel editing and reopen it before saving.');
      id = draft.id;
    }
  });
  return id;
}

export async function deleteFood(db: Database, entry: Pick<FoodEntry, 'id' | 'entry_date' | 'revision'>, now = new Date()): Promise<void> {
  editableDate(entry.entry_date, localDate(now));
  if (!Number.isSafeInteger(entry.id) || entry.id < 1 || !Number.isSafeInteger(entry.revision) || entry.revision < 0) throw new Error('Choose an existing food entry.');
  const result = await db.runAsync('DELETE FROM food_entries WHERE id = ? AND entry_date = ? AND revision = ?', entry.id, entry.entry_date, entry.revision);
  if (result.changes !== 1) throw new Error('This food entry changed or was deleted. Reload this day before deleting it.');
}

/** Empty values mean no target; explicit zero remains a target of zero. */
export async function saveNutritionTargets(db: Database, calories: string, protein: string,
  expected: NutritionTarget | null, effectiveDate: string, now = new Date()): Promise<void> {
  assertDate(effectiveDate);
  if (effectiveDate !== localDate(now)) throw new Error('Targets can change only from today. Reopen the target editor for the current date.');
  const nextCalories = calorieValue(calories, true);
  const nextProtein = proteinValue(protein, true);
  await db.withExclusiveTransactionAsync(async (tx) => {
    const current = await readTarget(tx, effectiveDate);
    if ((current?.effective_from ?? null) !== (expected?.effective_from ?? null)
      || (current?.revision ?? null) !== (expected?.revision ?? null)) throw new Error('Your targets changed elsewhere. Cancel and reopen the target editor.');
    await tx.runAsync(`INSERT INTO nutrition_targets (effective_from, calories, protein_tenths) VALUES (?, ?, ?)
      ON CONFLICT(effective_from) DO UPDATE SET calories = excluded.calories, protein_tenths = excluded.protein_tenths, revision = revision + 1`,
    effectiveDate, nextCalories, nextProtein);
  });
}
