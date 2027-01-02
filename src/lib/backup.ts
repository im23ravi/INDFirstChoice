import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { sql, type SQL } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { db } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import { ADMIN_CREDENTIAL_KEY, TWO_FACTOR_KEY_PREFIX } from '../db/credentials.ts';
import { UserFacingError } from './orders.ts';

/*
 * A backup is one gzip file with a JSON value per line: a header, every row, and an end line.
 * It is made with plain SQL, so it works the same on PostgreSQL and on the laptop's PGlite.
 * Login secrets are left out (see credentials.ts), and so are one-time OTPs.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type BackupKind = 'auto' | 'manual' | 'before-restore';
export interface BackupFile {
  name: string;
  kind: BackupKind;
  createdAt: string;
  sizeBytes: number;
}

const APP_ID = 'indfirstchoice';
const FORMAT = 1;
const BATCH = 200;
const AUTO_EVERY_MS = 6 * 60 * 60_000;
const KEEP_BEFORE_RESTORE = 5;
const DAY_MS = 86_400_000;
const NAME_PATTERN = /^indfirstchoice-(auto|manual|before-restore)-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})\.json\.gz$/;

/** Parents before children, because rows are restored in this order. */
export const BACKUP_TABLES: PgTable[] = [
  schema.users,
  schema.categories,
  schema.brands,
  schema.products,
  schema.coupons,
  schema.orders,
  schema.quotations,
  schema.reviews,
  schema.supportTickets,
  schema.stockAdjustments,
  schema.banners,
  schema.cmsPages,
  schema.siteSettings,
  schema.counters,
  schema.auditLogs,
];

const TABLES = BACKUP_TABLES.map((table) => {
  const config = getTableConfig(table);
  const columns = config.columns.map((c) => c.name);
  return { name: config.name, columns, key: columns.includes('id') ? 'id' : 'key' };
});

/** Tables left out on purpose: login codes and their delivery log are of no use after a restore. */
const NOT_BACKED_UP: PgTable[] = [schema.phoneOtps, schema.otpDeliveries];

function assertAllTablesListed() {
  const missing = Object.values(schema).find(
    (v) => v instanceof PgTable && !BACKUP_TABLES.includes(v) && !NOT_BACKED_UP.includes(v),
  );
  if (missing) throw new Error(`table ${getTableConfig(missing as PgTable).name} is not in BACKUP_TABLES`);
}

const notCredentials = sql`key <> ${ADMIN_CREDENTIAL_KEY} AND key NOT LIKE ${`${TWO_FACTOR_KEY_PREFIX}%`}`;
const rowFilter = (table: string): SQL => (table === 'site_settings' ? notCredentials : sql`true`);

export const backupFolder = () => path.resolve(process.env['BACKUP_DIR'] || 'backups');

let lastError = '';
export const backupError = () => lastError;

// One backup or restore at a time
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export function backupPath(name: string): string {
  const full = path.join(backupFolder(), name);
  if (!NAME_PATTERN.test(name) || !fs.existsSync(full)) throw new UserFacingError('That backup was not found.', 404);
  return full;
}

/** Newest first. The time is in the name (Indian time), so it survives copying the file. */
export function listBackups(): BackupFile[] {
  if (!fs.existsSync(backupFolder())) return [];
  return fs
    .readdirSync(backupFolder())
    .flatMap((name) => {
      const m = NAME_PATTERN.exec(name);
      if (!m) return [];
      return [
        {
          name,
          kind: m[1] as BackupKind,
          createdAt: new Date(`${m[2]}T${m[3]}:${m[4]}:${m[5]}+05:30`).toISOString(),
          sizeBytes: fs.statSync(path.join(backupFolder(), name)).size,
        },
      ];
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const indianTime = (date: Date) => date.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' });

async function rowsOf<T>(tx: Tx, query: SQL): Promise<T[]> {
  return ((await tx.execute(query)) as unknown as { rows: T[] }).rows;
}

async function writeBackup(tx: Tx, kind: BackupKind): Promise<BackupFile> {
  assertAllTablesListed();
  fs.mkdirSync(backupFolder(), { recursive: true, mode: 0o700 });
  const now = new Date();
  const nameAt = (ms: number) => `indfirstchoice-${kind}-${indianTime(new Date(ms)).replace(' ', '-').replaceAll(':', '')}.json.gz`;
  let stamp = now.getTime();
  while (fs.existsSync(path.join(backupFolder(), nameAt(stamp)))) stamp += 1000; // never overwrite a backup
  const name = nameAt(stamp);
  const target = path.join(backupFolder(), name);
  const partial = `${target}.partial`;
  try {
    const gzip = createGzip();
    const file = gzip.pipe(fs.createWriteStream(partial, { mode: 0o600 }));
    const written = finished(file);
    written.catch(() => undefined); // reported by the await below
    file.on('error', (err) => gzip.destroy(err));
    const write = async (line: string) => {
      if (!gzip.write(`${line}\n`)) await once(gzip, 'drain');
    };

    const counts: Record<string, number> = {};
    for (const { name: table } of TABLES) {
      const [row] = await rowsOf<{ n: number }>(tx, sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE ${rowFilter(table)}`);
      counts[table] = Number(row.n);
    }
    await write(JSON.stringify({ app: APP_ID, format: FORMAT, createdAt: now.toISOString(), tables: counts }));
    for (const { name: table, key, columns } of TABLES) {
      const list = sql.join(columns.map((c) => sql.identifier(c)), sql`, `);
      for (let offset = 0; offset < counts[table]; offset += BATCH) {
        const rows = await rowsOf<{ r: string }>(
          tx,
          sql`SELECT row_to_json(t)::text AS r FROM (SELECT ${list} FROM ${sql.identifier(table)} WHERE ${rowFilter(table)} ORDER BY ${sql.identifier(key)} LIMIT ${BATCH} OFFSET ${offset}) t`,
        );
        for (const { r } of rows) await write(`{"t":${JSON.stringify(table)},"r":${r}}`);
      }
    }
    await write('{"end":true}');
    gzip.end();
    await written;
    await checkBackup(partial); // a backup that can't be read back is worse than none
    fs.renameSync(partial, target);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }
  return listBackups().find((f) => f.name === name)!;
}

interface Row {
  t: string;
  r: Record<string, unknown>;
}

async function* backupLines(file: string): AsyncGenerator<Record<string, unknown>> {
  const source = fs.createReadStream(file);
  const gunzip = source.pipe(createGunzip());
  source.on('error', (err) => gunzip.destroy(err));
  for await (const line of readline.createInterface({ input: gunzip, crlfDelay: Infinity })) {
    yield JSON.parse(line) as Record<string, unknown>;
  }
}

/** Reads the whole file and makes sure it is complete and made by this app, before anything is changed. */
async function checkBackup(file: string): Promise<{ createdAt: string; tables: Record<string, number> }> {
  const damaged = 'This file is damaged or is not a backup of this app.';
  const known = new Map(TABLES.map((t) => [t.name, new Set(t.columns)]));
  const seen: Record<string, number> = {};
  let header: { createdAt: string; tables: Record<string, number> } | null = null;
  let ended = false;
  try {
    for await (const line of backupLines(file)) {
      if (!header) {
        if (line['app'] !== APP_ID || typeof line['tables'] !== 'object') throw new UserFacingError(damaged);
        if (line['format'] !== FORMAT) throw new UserFacingError('This backup was made by a newer version of the app.');
        header = line as unknown as { createdAt: string; tables: Record<string, number> };
        continue;
      }
      if (line['end']) {
        ended = true;
        continue;
      }
      const { t, r } = line as unknown as Row;
      const columns = known.get(t);
      if (!columns || Object.keys(r).some((c) => !columns.has(c))) {
        throw new UserFacingError('This backup was made by a newer version of the app. Update the app first.');
      }
      seen[t] = (seen[t] ?? 0) + 1;
    }
  } catch (err) {
    if (err instanceof UserFacingError) throw err;
    throw new UserFacingError(damaged);
  }
  if (!header || !ended || Object.entries(header.tables).some(([t, n]) => (seen[t] ?? 0) !== n)) {
    throw new UserFacingError(damaged);
  }
  return header;
}

async function insertRows(tx: Tx, table: string, rows: Row['r'][]) {
  // Columns that are newer than the backup keep their default. Settings get new ids, because the login rows stay in place.
  const columns = Object.keys(rows[0]).filter((c) => !(table === 'site_settings' && c === 'id'));
  const list = sql.join(columns.map((c) => sql.identifier(c)), sql`, `);
  await tx.execute(
    sql`INSERT INTO ${sql.identifier(table)} (${list}) SELECT ${list} FROM json_populate_recordset(NULL::${sql.identifier(table)}, ${JSON.stringify(rows)}::json)`,
  );
}

/**
 * Replaces all shop data with the backup, in one transaction: either everything is restored or nothing changes.
 * The current data is saved first, so a restore can be undone. The passcode and 2-step login stay as they are.
 */
export function restoreBackup(file: string): Promise<{ from: string; safetyCopy: BackupFile }> {
  return exclusive(async () => {
    const header = await checkBackup(file);
    const safetyCopy = await db.transaction(async (tx) => {
      const all = sql.join(TABLES.map((t) => sql.identifier(t.name)), sql`, `);
      await tx.execute(sql`LOCK TABLE ${all} IN SHARE ROW EXCLUSIVE MODE`); // no order may arrive half way
      const safety = await writeBackup(tx, 'before-restore');
      const serials = await rowsOf<{ key: string; value: number }>(tx, sql`SELECT key, value FROM counters`);

      for (const { name } of [...TABLES].reverse()) {
        await tx.execute(sql`DELETE FROM ${sql.identifier(name)} WHERE ${rowFilter(name)}`);
      }
      let batch: Row[] = [];
      const flush = async () => {
        if (batch.length > 0) await insertRows(tx, batch[0].t, batch.map((b) => b.r));
        batch = [];
      };
      for await (const line of backupLines(file)) {
        if (!('t' in line)) continue;
        const row = line as unknown as Row;
        if (batch.length > 0 && (batch[0].t !== row.t || batch.length >= BATCH)) await flush();
        batch.push(row);
      }
      await flush();

      for (const { name, key } of TABLES) {
        if (key !== 'id' || name === 'site_settings') continue;
        await tx.execute(
          sql`SELECT setval(pg_get_serial_sequence(${name}, 'id'), (SELECT coalesce(max(id), 0) + 1 FROM ${sql.identifier(name)}), false)`,
        );
      }
      // An invoice number that was already given to a customer must never be used again
      for (const { key, value } of serials) {
        await tx.execute(
          sql`INSERT INTO counters (key, value) VALUES (${key}, ${value}) ON CONFLICT (key) DO UPDATE SET value = greatest(counters.value, excluded.value)`,
        );
      }
      return safety;
    });
    prune();
    return { from: header.createdAt, safetyCopy };
  });
}

/** Keeps every automatic backup of two days, then the last one of each day for a month and of each month for a year. */
function prune() {
  const files = listBackups();
  const kept = new Set<string>();
  const removable: BackupFile[] = files.filter((f) => f.kind === 'before-restore').slice(KEEP_BEFORE_RESTORE);
  for (const f of files.filter((x) => x.kind === 'auto')) {
    const age = Date.now() - Date.parse(f.createdAt);
    if (age < 2 * DAY_MS) continue;
    const day = indianTime(new Date(f.createdAt)).slice(0, 10);
    const period = age < 30 * DAY_MS ? day : age < 365 * DAY_MS ? day.slice(0, 7) : '';
    if (period && !kept.has(period)) kept.add(period);
    else removable.push(f);
  }
  for (const f of removable) fs.rmSync(path.join(backupFolder(), f.name), { force: true });
  // Left behind if the app was closed in the middle of a backup or upload
  for (const name of fs.readdirSync(backupFolder()).filter((n) => n.endsWith('.partial'))) {
    const full = path.join(backupFolder(), name);
    if (Date.now() - fs.statSync(full).mtimeMs > DAY_MS) fs.rmSync(full, { force: true });
  }
}

export function createBackup(kind: BackupKind): Promise<BackupFile> {
  return exclusive(async () => {
    try {
      const file = await db.transaction((tx) => writeBackup(tx, kind), { isolationLevel: 'repeatable read' });
      lastError = '';
      prune();
      return file;
    } catch (err) {
      lastError = `The last backup failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      throw err;
    }
  });
}

/** Makes an automatic backup when the newest one is older than `maxAgeMs`. Safe to call often. */
export async function backupIfDue(maxAgeMs = AUTO_EVERY_MS): Promise<void> {
  const newest = listBackups().find((f) => f.kind === 'auto');
  if (newest && Date.now() - Date.parse(newest.createdAt) < maxAgeMs) return;
  const [row] = await db.select({ id: schema.products.id }).from(schema.products).limit(1);
  if (row) await createBackup('auto'); // an empty, brand new shop has nothing to save
}

export const uploadPath = () => {
  fs.mkdirSync(backupFolder(), { recursive: true, mode: 0o700 });
  return path.join(backupFolder(), `upload-${Date.now()}.partial`);
};
