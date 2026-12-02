import type { SQLiteDatabase } from 'expo-sqlite';
import { SCHEMA_VERSION } from './migrations.ts';
import { assertDate, weekday } from './dates.ts';
import { parseDraft } from './sessions.ts';

// File contents never supply SQL, table names, or column names to execute.
export const BACKUP_TABLES = ['settings', 'exercises', 'routine_days', 'routine_versions',
  'planned_exercises', 'schedule_config', 'schedule_rules', 'workout_occurrences',
  'workout_sessions', 'session_exercises', 'actual_sets', 'food_entries', 'nutrition_targets', 'sqlite_sequence'] as const;
type Table = typeof BACKUP_TABLES[number];
type Cell = string | number | null;
type Row = Record<string, Cell>;
type Tables = Record<Table, Row[]>;
export type Backup = { format: 'form-backup'; formatVersion: 1; schemaVersion: number; createdAt: string; tables: Tables };
export const MAX_BACKUP_SIZE = 25 * 1024 * 1024;
const autoTables = ['exercises', 'routine_versions', 'planned_exercises', 'schedule_rules',
  'workout_occurrences', 'workout_sessions', 'session_exercises', 'actual_sets', 'food_entries'];
type Column = { name: string; type: string; notnull: number; pk: number };

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function check(condition: unknown, message = 'The backup contains invalid or incomplete data.'): asserts condition {
  if (!condition) throw new Error(message);
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  check(Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)));
}

export function parseBackup(text: string): Backup {
  check(text.length <= MAX_BACKUP_SIZE, 'This backup is too large (maximum 25 MB).');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Choose a valid Form backup file.'); }
  check(object(value) && value.format === 'form-backup', 'Choose a Form backup, not a different kind of file.');
  check(value.formatVersion === 1, 'This backup format is unsupported. Update Form before restoring it.');
  check(value.schemaVersion === 4 || value.schemaVersion === 5 || value.schemaVersion === SCHEMA_VERSION, 'This backup uses a different database version. Restore it with a compatible version of Form.');
  const sourceVersion = value.schemaVersion;
  exactKeys(value, ['format', 'formatVersion', 'schemaVersion', 'createdAt', 'tables']);
  check(typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)));
  check(object(value.tables));
  const incomingTables = sourceVersion < 6 ? BACKUP_TABLES.filter((table) => table !== 'food_entries' && table !== 'nutrition_targets') : BACKUP_TABLES;
  exactKeys(value.tables, incomingTables);
  for (const table of incomingTables) {
    const rows = value.tables[table];
    check(Array.isArray(rows));
    for (const row of rows) {
      check(object(row));
      check(Object.values(row).every((cell) => cell === null || typeof cell === 'string'
        || (typeof cell === 'number' && Number.isFinite(cell))));
    }
  }
  if (value.schemaVersion === 4) {
    for (const row of value.tables.workout_occurrences as Row[]) {
      exactKeys(row, ['id', 'scheduled_date', 'weekday', 'routine_version_id', 'plan_locked']);
      Object.assign(row, { resolution: 'planned', origin_date: null, moved_to: null, revision: 0 });
    }
    for (const row of value.tables.workout_sessions as Row[]) {
      check(!Object.hasOwn(row, 'entry_kind'));
      row.entry_kind = 'live';
    }
  }
  if (sourceVersion < 6) Object.assign(value.tables, { food_entries: [], nutrition_targets: [] });
  value.schemaVersion = SCHEMA_VERSION;
  return value as Backup;
}

async function validateRows(tx: SQLiteDatabase, backup: Backup) {
  const version = await tx.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  check(version?.user_version === SCHEMA_VERSION, 'The current database is not compatible with this backup.');
  for (const table of BACKUP_TABLES) {
    const columns = await tx.getAllAsync<Column>(`PRAGMA table_info("${table}")`);
    check(columns.length > 0);
    for (const row of backup.tables[table]) {
      exactKeys(row, columns.map((column) => column.name));
      for (const column of columns) {
        const cell = row[column.name];
        if (cell === null) { check(!column.notnull && !column.pk); continue; }
        if (column.type === 'TEXT') check(typeof cell === 'string');
        if (column.type === 'INTEGER') check(typeof cell === 'number' && Number.isSafeInteger(cell));
        if (column.type === 'REAL') check(typeof cell === 'number' && Number.isFinite(cell));
        if (column.name === 'id') check(typeof cell === 'number' && Number.isSafeInteger(cell) && cell > 0);
      }
    }
  }
  check(backup.tables.routine_days.length === 7);
  check(backup.tables.schedule_config.length === 1);
  const units = backup.tables.settings.filter((row) => row.key === 'weight_unit');
  check(units.length === 1 && (units[0]?.value === 'lb' || units[0]?.value === 'kg'));
  for (const row of backup.tables.schedule_config) assertDate(String(row.start_date));
  for (const row of backup.tables.schedule_rules) assertDate(String(row.effective_from));
  for (const row of backup.tables.workout_occurrences) {
    assertDate(String(row.scheduled_date));
    check(weekday(String(row.scheduled_date)) === row.weekday);
    if (row.origin_date !== null) assertDate(String(row.origin_date));
    if (row.moved_to !== null) assertDate(String(row.moved_to));
    check((row.resolution === 'moved') === (row.moved_to !== null));
    if (row.resolution !== 'planned' || row.origin_date !== null) check(row.plan_locked === 1);
  }
  for (const row of backup.tables.workout_sessions) {
    assertDate(String(row.performed_date));
    check(typeof row.name === 'string' && row.name.trim() && typeof row.started_timezone === 'string' && row.started_timezone);
    check(typeof row.started_at === 'string' && Number.isFinite(Date.parse(row.started_at)));
    if (row.finished_at !== null) check(typeof row.finished_at === 'string'
      && Number.isFinite(Date.parse(row.finished_at)) && Date.parse(row.finished_at) >= Date.parse(String(row.started_at)));
  }
  for (const row of backup.tables.session_exercises) {
    check(typeof row.position === 'number' && row.position >= 0 && typeof row.revision === 'number' && row.revision >= 0);
    if (row.draft_json !== null) parseDraft(JSON.parse(String(row.draft_json)));
  }
  for (const row of backup.tables.actual_sets) {
    check(typeof row.position === 'number' && row.position >= 0 && typeof row.client_key === 'string'
      && row.client_key.length > 0 && row.client_key.length <= 80);
  }
  for (const row of backup.tables.food_entries) {
    assertDate(String(row.entry_date));
    check(typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at)));
    check(typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at)));
  }
  for (const row of backup.tables.nutrition_targets) assertDate(String(row.effective_from));
  const sequenceNames = new Set<Cell>();
  for (const row of backup.tables.sqlite_sequence) {
    check(typeof row.name === 'string' && autoTables.includes(row.name) && !sequenceNames.has(row.name));
    sequenceNames.add(row.name);
    check(typeof row.seq === 'number' && Number.isSafeInteger(row.seq) && row.seq >= 0);
    for (const item of backup.tables[row.name as Table]) check(typeof item.id === 'number' && item.id <= row.seq);
  }
  for (const table of autoTables) check(backup.tables[table as Table].length === 0 || sequenceNames.has(table));
}

async function validateRelationships(tx: SQLiteDatabase) {
  check((await tx.getAllAsync('PRAGMA foreign_key_check')).length === 0);
  check(!await tx.getFirstAsync(`SELECT 1 FROM routine_days d CROSS JOIN schedule_config c WHERE NOT EXISTS (
      SELECT 1 FROM schedule_rules r WHERE r.weekday = d.weekday AND r.effective_from = c.start_date)
    UNION ALL SELECT 1 FROM schedule_rules r CROSS JOIN schedule_config c WHERE r.effective_from < c.start_date
    UNION ALL SELECT 1 FROM workout_occurrences o CROSS JOIN schedule_config c WHERE o.scheduled_date < c.start_date
    UNION ALL SELECT 1 FROM routine_days d JOIN routine_versions v ON v.id = d.current_version_id WHERE d.weekday != v.weekday
    UNION ALL SELECT 1 FROM schedule_rules r JOIN routine_versions v ON v.id = r.routine_version_id WHERE r.weekday != v.weekday
    UNION ALL SELECT 1 FROM workout_occurrences o JOIN routine_versions v ON v.id = o.routine_version_id WHERE o.weekday != v.weekday
    UNION ALL SELECT 1 FROM workout_sessions s JOIN workout_occurrences o ON o.id = s.occurrence_id
      WHERE o.plan_locked != 1 OR o.routine_version_id != s.routine_version_id OR o.routine_version_id IS NULL OR o.resolution != 'planned'
    UNION ALL SELECT 1 FROM workout_occurrences o WHERE o.resolution = 'moved' AND NOT EXISTS (
      SELECT 1 FROM workout_occurrences target WHERE target.scheduled_date = o.moved_to)
    UNION ALL SELECT 1 FROM actual_sets a JOIN session_exercises e ON e.id = a.session_exercise_id
      WHERE (e.loading = 'bodyweight' AND a.weight_milli IS NOT NULL) OR (e.loading != 'bodyweight' AND a.weight_milli IS NULL)
    UNION ALL SELECT 1 FROM actual_sets GROUP BY session_exercise_id, position HAVING COUNT(*) > 1 LIMIT 1`));
}

/** A consistent snapshot includes drafts and ID high-water marks, not just visible logs. */
export async function exportBackup(db: SQLiteDatabase, now = new Date()): Promise<string> {
  const backup: Backup = { format: 'form-backup', formatVersion: 1, schemaVersion: SCHEMA_VERSION,
    createdAt: now.toISOString(), tables: {} as Tables };
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const table of BACKUP_TABLES) backup.tables[table] = await tx.getAllAsync<Row>(`SELECT * FROM "${table}" ORDER BY rowid`);
    await validateRows(tx, backup);
    await validateRelationships(tx);
  });
  const text = JSON.stringify(backup);
  check(text.length <= MAX_BACKUP_SIZE, 'This backup is too large (maximum 25 MB).');
  return text;
}

/** Used first against an isolated validation database, then against live data after confirmation. */
export async function restoreBackup(db: SQLiteDatabase, text: string): Promise<Backup> {
  const backup = parseBackup(text);
  await db.withExclusiveTransactionAsync(async (tx) => {
    await validateRows(tx, backup);
    // The routine-day/version relationship is cyclic; defer, then explicitly check before commit.
    await tx.execAsync('PRAGMA defer_foreign_keys = ON');
    for (const table of [...BACKUP_TABLES].reverse()) await tx.runAsync(`DELETE FROM "${table}"`);
    for (const table of BACKUP_TABLES) {
      // Inserts into AUTOINCREMENT tables create sequence rows. Replace those last.
      if (table === 'sqlite_sequence') await tx.runAsync('DELETE FROM sqlite_sequence');
      const columns = await tx.getAllAsync<Column>(`PRAGMA table_info("${table}")`);
      for (const row of backup.tables[table]) await tx.runAsync(
        `INSERT INTO "${table}" (${columns.map((c) => `"${c.name}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        ...columns.map((c) => row[c.name]!),
      );
    }
    await validateRelationships(tx);
  });
  return backup;
}

export function describeBackup(backup: Backup): string {
  return `${backup.tables.exercises.length} library exercises, ${backup.tables.workout_sessions.length} workouts, ${backup.tables.actual_sets.length} recorded sets, ${backup.tables.session_exercises.filter((row) => row.draft_json !== null).length} exercise drafts, ${backup.tables.food_entries.length} food entries, and ${backup.tables.nutrition_targets.length} nutrition target versions`;
}
