import { Database } from 'bun:sqlite';
import { DB_PATH, ensureRuntimeDirs } from './config';
import type { CollectionType, ItemStatus } from './schema';

export interface ItemRow {
  id: string;
  collection: CollectionType;
  slug: string;
  title: string;
  subtitle: string | null;
  taxonomy: string | null;
  affiliate: string | null;
  date_label: string | null;
  summary: string;
  tags_json: string;
  legacy_slugs_json: string;
  relations_json: string;
  extra_json: string;
  status: ItemStatus;
  has_preview: number;
  preview_entry: string | null;
  asset_count: number;
  qa_passed: number | null;
  qa_report_json: string | null;
  last_conversation_id: string | null;
  source_origin: string | null;
  review_note: string | null;
  display_order: number | null;
  created_at: string;
  updated_at: string;
}

export interface JobRow {
  id: string;
  kind: 'create' | 'revise' | 'evolve';
  collection: CollectionType | null;
  target_slug: string | null;
  skill_id: string | null;
  model_id: string;
  prompt: string;
  source_path: string | null;
  status: 'queued' | 'running' | 'completed' | 'qa_failed' | 'failed' | 'cancelled';
  conversation_id: string | null;
  workspace_dir: string | null;
  result_json: string | null;
  error_text: string | null;
  usage_json: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface EvolutionProposalRow {
  id: string;
  skill_id: string;
  job_id: string | null;
  source_slug: string | null;
  title: string;
  blind_spot: string;
  evidence: string | null;
  target_layer: string;
  target_file: string;
  proposed_change: string;
  anti_bloat_note: string | null;
  status: 'pending' | 'promoting' | 'promoted' | 'dismissed' | 'rolled_back';
  backup_path: string | null;
  diff_text: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface SyncBatchRow {
  id: string;
  branch_name: string;
  item_slugs_json: string;
  commit_hash: string | null;
  diff_summary: string | null;
  changes_draft: string | null;
  stage: 'synced_local' | 'pushed_branch' | 'released_main';
  removed_slugs_json: string | null;
  cumulative_count: number | null;
  batch_kind: string | null;
  created_at: string;
  updated_at: string;
}

export interface IntakeQueueRow {
  id: string;
  name: string;
  zone: string;
  track: string;
  taxonomy: string;
  input_mode: string;
  date_label: string;
  paths_json: string;
  summary: string;
  nda_caution: number;
  status: 'pending' | 'translating' | 'converted' | 'dismissed';
  converted_collection: string | null;
  converted_slug: string | null;
  created_at: string;
  updated_at: string;
}

export interface CategoryRow {
  name: string;
  sort_order: number;
  created_at: string;
}

export interface CategoryInfo {
  name: string;
  sortOrder: number;
}

export interface AffectedCategoryItem {
  collection: CollectionType;
  slug: string;
  title: string;
  summary: string;
}

export const DEFAULT_CATEGORIES = [
  '产品体验',
  '品牌视觉',
  '设计体系',
  'AI 实验',
  '方法论',
] as const;

export const RESERVED_CATEGORY_NAMES = new Set(['全部', '未分类', '__uncategorized__']);
export const MAX_CATEGORY_NAME_LEN = 24;

export class CategoryError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CategoryError';
    this.status = status;
  }
}

export function validateCategoryName(
  raw: unknown
): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: '分类名称不能为空' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '分类名称不能为空' };
  }
  if (trimmed.length > MAX_CATEGORY_NAME_LEN) {
    return { ok: false, error: `分类名称不能超过 ${MAX_CATEGORY_NAME_LEN} 个字符` };
  }
  if (RESERVED_CATEGORY_NAMES.has(trimmed)) {
    return { ok: false, error: `「${trimmed}」为系统保留名称，不可用作分类名` };
  }
  return { ok: true, name: trimmed };
}

let _db: Database | null = null;

export function getDb(): Database {
  if (_db) return _db;
  ensureRuntimeDirs();
  const db = new Database(DB_PATH, { create: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 15000;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      collection TEXT NOT NULL,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT,
      taxonomy TEXT,
      affiliate TEXT,
      date_label TEXT,
      summary TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      legacy_slugs_json TEXT NOT NULL DEFAULT '[]',
      relations_json TEXT NOT NULL DEFAULT '[]',
      extra_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'in_review',
      has_preview INTEGER NOT NULL DEFAULT 0,
      preview_entry TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0,
      qa_passed INTEGER,
      qa_report_json TEXT,
      last_conversation_id TEXT,
      source_origin TEXT,
      review_note TEXT,
      display_order INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(collection, slug)
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      collection TEXT,
      target_slug TEXT,
      skill_id TEXT,
      model_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      source_path TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      conversation_id TEXT,
      workspace_dir TEXT,
      result_json TEXT,
      error_text TEXT,
      usage_json TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS job_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evolution_proposals (
      id TEXT PRIMARY KEY,
      skill_id TEXT NOT NULL,
      job_id TEXT,
      source_slug TEXT,
      title TEXT NOT NULL,
      blind_spot TEXT NOT NULL,
      evidence TEXT,
      target_layer TEXT NOT NULL,
      target_file TEXT NOT NULL,
      proposed_change TEXT NOT NULL,
      anti_bloat_note TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      backup_path TEXT,
      diff_text TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_batches (
      id TEXT PRIMARY KEY,
      branch_name TEXT NOT NULL,
      item_slugs_json TEXT NOT NULL,
      commit_hash TEXT,
      diff_summary TEXT,
      changes_draft TEXT,
      stage TEXT NOT NULL DEFAULT 'synced_local',
      removed_slugs_json TEXT,
      cumulative_count INTEGER,
      batch_kind TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS intake_queue (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      zone TEXT NOT NULL DEFAULT 'scan',
      track TEXT NOT NULL DEFAULT 'works',
      taxonomy TEXT NOT NULL DEFAULT '',
      input_mode TEXT NOT NULL DEFAULT 'design-only',
      date_label TEXT NOT NULL DEFAULT '',
      paths_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      nda_caution INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      converted_collection TEXT,
      converted_slug TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      name TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS studio_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lab_slides (
      id TEXT PRIMARY KEY,
      group_name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      visible INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_items_collection_status ON items(collection, status);
    CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events(job_id, id);
    CREATE INDEX IF NOT EXISTS idx_evolution_status ON evolution_proposals(status);
    CREATE INDEX IF NOT EXISTS idx_intake_queue_status ON intake_queue(status);
    CREATE INDEX IF NOT EXISTS idx_lab_slides_group_order ON lab_slides(group_name, sort_order);
  `);

  // Idempotent migration: add display_order column on existing studio.db
  const itemCols = db.query<{ name: string }, []>('PRAGMA table_info(items)').all();
  if (!itemCols.some((c) => c.name === 'display_order')) {
    db.exec('ALTER TABLE items ADD COLUMN display_order INTEGER;');
  }

  // Idempotent migration: extend sync_batches metadata columns on existing studio.db
  const batchCols = db.query<{ name: string }, []>('PRAGMA table_info(sync_batches)').all();
  if (!batchCols.some((c) => c.name === 'removed_slugs_json')) {
    db.exec('ALTER TABLE sync_batches ADD COLUMN removed_slugs_json TEXT;');
  }
  if (!batchCols.some((c) => c.name === 'cumulative_count')) {
    db.exec('ALTER TABLE sync_batches ADD COLUMN cumulative_count INTEGER;');
  }
  if (!batchCols.some((c) => c.name === 'batch_kind')) {
    db.exec('ALTER TABLE sync_batches ADD COLUMN batch_kind TEXT;');
  }

  _db = db;
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function upsertItem(input: {
  id: string;
  collection: CollectionType;
  slug: string;
  title: string;
  subtitle?: string | null;
  taxonomy?: string | null;
  affiliate?: string | null;
  date_label?: string | null;
  summary: string;
  tags: string[];
  legacySlugs: string[];
  relations: unknown[];
  extra: Record<string, unknown>;
  status?: ItemStatus;
  hasPreview?: boolean;
  previewEntry?: string | null;
  assetCount?: number;
  qaPassed?: boolean | null;
  qaReport?: unknown | null;
  lastConversationId?: string | null;
  sourceOrigin?: string | null;
  reviewNote?: string | null;
  displayOrder?: number | null;
  preserveStatus?: boolean;
}): ItemRow {
  const db = getDb();
  const existing = db
    .query<ItemRow, [string, string]>(
      'SELECT * FROM items WHERE collection = ? AND slug = ?'
    )
    .get(input.collection, input.slug);

  const now = nowIso();
  const status =
    input.preserveStatus && existing
      ? existing.status
      : input.status ?? existing?.status ?? 'in_review';

  if (existing) {
    db.query(
      `UPDATE items SET
        title = ?, subtitle = ?, taxonomy = ?, affiliate = ?, date_label = ?,
        summary = ?, tags_json = ?, legacy_slugs_json = ?, relations_json = ?,
        extra_json = ?, status = ?, has_preview = ?, preview_entry = ?,
        asset_count = ?, qa_passed = COALESCE(?, qa_passed),
        qa_report_json = COALESCE(?, qa_report_json),
        last_conversation_id = COALESCE(?, last_conversation_id),
        source_origin = COALESCE(?, source_origin),
        review_note = COALESCE(?, review_note),
        display_order = COALESCE(?, display_order),
        updated_at = ?
      WHERE id = ?`
    ).run(
      input.title,
      input.subtitle ?? null,
      input.taxonomy ?? null,
      input.affiliate ?? null,
      input.date_label ?? null,
      input.summary,
      JSON.stringify(input.tags),
      JSON.stringify(input.legacySlugs),
      JSON.stringify(input.relations),
      JSON.stringify(input.extra),
      status,
      input.hasPreview ? 1 : 0,
      input.previewEntry ?? null,
      input.assetCount ?? 0,
      input.qaPassed === undefined || input.qaPassed === null
        ? null
        : input.qaPassed
          ? 1
          : 0,
      input.qaReport === undefined || input.qaReport === null
        ? null
        : JSON.stringify(input.qaReport),
      input.lastConversationId ?? null,
      input.sourceOrigin ?? null,
      input.reviewNote ?? null,
      input.displayOrder ?? null,
      now,
      existing.id
    );
    return db.query<ItemRow, [string]>('SELECT * FROM items WHERE id = ?').get(existing.id)!;
  }

  db.query(
    `INSERT INTO items (
      id, collection, slug, title, subtitle, taxonomy, affiliate, date_label,
      summary, tags_json, legacy_slugs_json, relations_json, extra_json,
      status, has_preview, preview_entry, asset_count, qa_passed, qa_report_json,
      last_conversation_id, source_origin, review_note, display_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.collection,
    input.slug,
    input.title,
    input.subtitle ?? null,
    input.taxonomy ?? null,
    input.affiliate ?? null,
    input.date_label ?? null,
    input.summary,
    JSON.stringify(input.tags),
    JSON.stringify(input.legacySlugs),
    JSON.stringify(input.relations),
    JSON.stringify(input.extra),
    status,
    input.hasPreview ? 1 : 0,
    input.previewEntry ?? null,
    input.assetCount ?? 0,
    input.qaPassed === undefined || input.qaPassed === null
      ? null
      : input.qaPassed
        ? 1
        : 0,
    input.qaReport === undefined || input.qaReport === null
      ? null
      : JSON.stringify(input.qaReport),
    input.lastConversationId ?? null,
    input.sourceOrigin ?? null,
    input.reviewNote ?? null,
    input.displayOrder ?? null,
    now,
    now
  );
  return db.query<ItemRow, [string]>('SELECT * FROM items WHERE id = ?').get(input.id)!;
}

export function listItems(filters?: {
  collection?: CollectionType;
  status?: ItemStatus;
  taxonomy?: string;
  q?: string;
}): ItemRow[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];

  if (filters?.collection) {
    clauses.push('collection = ?');
    params.push(filters.collection);
  }
  if (filters?.status) {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.taxonomy) {
    if (filters.taxonomy === '__uncategorized__') {
      clauses.push("(taxonomy IS NULL OR TRIM(taxonomy) = '')");
    } else {
      clauses.push('taxonomy = ?');
      params.push(filters.taxonomy);
    }
  }
  if (filters?.q) {
    clauses.push('(title LIKE ? OR slug LIKE ? OR affiliate LIKE ? OR summary LIKE ? OR tags_json LIKE ?)');
    const like = `%${filters.q}%`;
    params.push(like, like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .query<ItemRow, string[]>(
      `SELECT * FROM items ${where} ORDER BY
        CASE status
          WHEN 'generating' THEN 0
          WHEN 'revising' THEN 1
          WHEN 'qa_failed' THEN 2
          WHEN 'needs_decision' THEN 3
          WHEN 'in_review' THEN 4
          WHEN 'draft' THEN 5
          WHEN 'approved' THEN 6
          WHEN 'synced' THEN 7
          WHEN 'published' THEN 8
          ELSE 9
        END,
        CASE WHEN display_order IS NOT NULL THEN 0 ELSE 1 END,
        display_order ASC,
        date_label DESC,
        updated_at DESC,
        slug ASC`
    )
    .all(...params);
}

export function getItemBySlug(collection: CollectionType, slug: string): ItemRow | null {
  const db = getDb();
  return db
    .query<ItemRow, [string, string]>(
      'SELECT * FROM items WHERE collection = ? AND slug = ?'
    )
    .get(collection, slug);
}

export function computeBacklinks(collection: CollectionType, slug: string) {
  const db = getDb();
  const all = db.query<ItemRow, []>('SELECT * FROM items').all();
  const backlinks: Array<{
    fromCollection: CollectionType;
    fromSlug: string;
    fromTitle: string;
    type: string;
    label?: string;
  }> = [];

  for (const row of all) {
    if (row.collection === collection && row.slug === slug) continue;
    try {
      const rels = JSON.parse(row.relations_json || '[]') as Array<{
        type: string;
        targetCollection?: string;
        targetSlug: string;
        label?: string;
      }>;
      for (const r of rels) {
        if (
          r.targetSlug === slug &&
          (!r.targetCollection || r.targetCollection === collection)
        ) {
          backlinks.push({
            fromCollection: row.collection,
            fromSlug: row.slug,
            fromTitle: row.title,
            type: r.type,
            label: r.label,
          });
        }
      }
    } catch {
      // ignore malformed relation json
    }
  }
  return backlinks;
}

function buildConvertedQueueLookup(db: Database): Map<string, { collection: string; slug: string }> {
  const map = new Map<string, { collection: string; slug: string }>();
  const rows = db
    .query<{ collection: string; slug: string; source_origin: string | null; extra_json: string | null }, []>(
      'SELECT collection, slug, source_origin, extra_json FROM items'
    )
    .all();
  for (const r of rows) {
    if (r.source_origin?.startsWith('queue:')) {
      map.set(r.source_origin.slice(6), { collection: r.collection, slug: r.slug });
    }
    if (r.extra_json && r.extra_json.includes('queueId')) {
      try {
        const ex = JSON.parse(r.extra_json) as { queueId?: unknown };
        if (typeof ex.queueId === 'string' && ex.queueId) {
          map.set(ex.queueId, { collection: r.collection, slug: r.slug });
        }
      } catch {
        // ignore malformed json
      }
    }
  }
  return map;
}

export function seedIntakeQueueIfEmpty(
  legacyItems?: Array<{
    id: string;
    zone?: string;
    name: string;
    track?: string;
    taxonomy?: string;
    inputMode?: string;
    date?: string;
    paths?: string[];
    summary?: string;
    ndaCaution?: boolean;
  }>
): void {
  const db = getDb();
  // Recover any orphaned 'translating' rows from an interrupted server run
  db.query("UPDATE intake_queue SET status = 'pending', updated_at = ? WHERE status = 'translating'").run(
    nowIso()
  );

  const existingCount =
    db.query<{ cnt: number }, []>('SELECT COUNT(*) as cnt FROM intake_queue').get()?.cnt ?? 0;
  if (existingCount > 0 || !legacyItems || legacyItems.length === 0) return;

  const convertedMap = buildConvertedQueueLookup(db);
  const now = nowIso();
  const stmt = db.query(`
    INSERT OR IGNORE INTO intake_queue (
      id, name, zone, track, taxonomy, input_mode, date_label, paths_json,
      summary, nda_caution, status, converted_collection, converted_slug, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const it of legacyItems) {
    const conv = convertedMap.get(it.id);
    stmt.run(
      it.id,
      it.name,
      it.zone || 'scan',
      it.track || 'works',
      it.taxonomy || '',
      it.inputMode || 'design-only',
      it.date || '',
      JSON.stringify(it.paths || []),
      it.summary || '',
      it.ndaCaution ? 1 : 0,
      conv ? 'converted' : 'pending',
      conv?.collection ?? null,
      conv?.slug ?? null,
      now,
      now
    );
  }
}

export function listIntakeQueue(): Array<{
  id: string;
  zone: string;
  name: string;
  track: string;
  taxonomy: string;
  inputMode: string;
  date: string;
  paths: string[];
  summary: string;
  ndaCaution: boolean;
  status: IntakeQueueRow['status'];
  convertedCollection: string | null;
  convertedSlug: string | null;
}> {
  const db = getDb();
  const convertedMap = buildConvertedQueueLookup(db);
  const rows = db
    .query<IntakeQueueRow, []>(
      `SELECT * FROM intake_queue WHERE status != 'dismissed'
       ORDER BY CASE status WHEN 'translating' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
       created_at DESC, id ASC`
    )
    .all();

  const now = nowIso();
  return rows.map((r) => {
    let status = r.status;
    let convCol = r.converted_collection;
    let convSlug = r.converted_slug;
    const conv = convertedMap.get(r.id);
    if (conv && status !== 'converted') {
      status = 'converted';
      convCol = conv.collection;
      convSlug = conv.slug;
      db.query(
        "UPDATE intake_queue SET status = 'converted', converted_collection = ?, converted_slug = ?, updated_at = ? WHERE id = ?"
      ).run(convCol, convSlug, now, r.id);
    }
    return {
      id: r.id,
      zone: r.zone,
      name: r.name,
      track: r.track,
      taxonomy: r.taxonomy,
      inputMode: r.input_mode,
      date: r.date_label,
      paths: JSON.parse(r.paths_json || '[]') as string[],
      summary: r.summary,
      ndaCaution: Boolean(r.nda_caution),
      status,
      convertedCollection: convCol,
      convertedSlug: convSlug,
    };
  });
}

export function enqueueIntakeItems(
  items: Array<{
    id?: string;
    name: string;
    zone?: string;
    track?: string;
    taxonomy?: string;
    inputMode?: string;
    date?: string;
    paths?: string[];
    summary?: string;
    ndaCaution?: boolean;
  }>
): string[] {
  const db = getDb();
  const now = nowIso();
  const inserted: string[] = [];
  const stmt = db.query(`
    INSERT INTO intake_queue (
      id, name, zone, track, taxonomy, input_mode, date_label, paths_json,
      summary, nda_caution, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      zone = excluded.zone,
      track = excluded.track,
      taxonomy = excluded.taxonomy,
      input_mode = excluded.input_mode,
      date_label = excluded.date_label,
      paths_json = excluded.paths_json,
      summary = excluded.summary,
      nda_caution = excluded.nda_caution,
      status = CASE WHEN intake_queue.status = 'converted' THEN 'converted' ELSE 'pending' END,
      updated_at = excluded.updated_at
  `);

  for (const it of items) {
    const id = it.id?.trim() || `Q${Date.now().toString(36).toUpperCase().slice(-5)}${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
    stmt.run(
      id,
      it.name.trim(),
      it.zone || 'scan',
      it.track || 'works',
      it.taxonomy || '',
      it.inputMode || 'design-only',
      it.date || new Date().toISOString().slice(0, 7),
      JSON.stringify(it.paths || []),
      it.summary || '',
      it.ndaCaution ? 1 : 0,
      now,
      now
    );
    inserted.push(id);
  }
  return inserted;
}

export function updateIntakeQueueStatus(
  id: string,
  status: IntakeQueueRow['status'],
  converted?: { collection: string; slug: string }
): void {
  const db = getDb();
  db.query(
    `UPDATE intake_queue
     SET status = ?,
         converted_collection = COALESCE(?, converted_collection),
         converted_slug = COALESCE(?, converted_slug),
         updated_at = ?
     WHERE id = ?`
  ).run(status, converted?.collection ?? null, converted?.slug ?? null, nowIso(), id);
}

export function countIntakeQueueStats(): { pending: number; converted: number; total: number } {
  const db = getDb();
  const rows = db
    .query<{ status: string; cnt: number }, []>(
      "SELECT status, COUNT(*) as cnt FROM intake_queue WHERE status != 'dismissed' GROUP BY status"
    )
    .all();
  let pending = 0;
  let converted = 0;
  let total = 0;
  for (const r of rows) {
    total += r.cnt;
    if (r.status === 'pending' || r.status === 'translating') {
      pending += r.cnt;
    } else if (r.status === 'converted') {
      converted += r.cnt;
    }
  }
  return { pending, converted, total };
}

export function seedCategoriesIfNeeded(): void {
  const db = getDb();
  const now = nowIso();
  const tx = db.transaction(() => {
    const count =
      db.query<{ cnt: number }, []>('SELECT COUNT(*) as cnt FROM categories').get()?.cnt ?? 0;

    if (count === 0) {
      const seedStmt = db.query(
        'INSERT OR IGNORE INTO categories (name, sort_order, created_at) VALUES (?, ?, ?)'
      );
      DEFAULT_CATEGORIES.forEach((catName, idx) => {
        seedStmt.run(catName, idx + 1, now);
      });
    }

    const existingRows = db
      .query<{ name: string; sort_order: number }, []>('SELECT name, sort_order FROM categories')
      .all();
    const existingNames = new Set(existingRows.map((r) => r.name));
    let maxOrder = existingRows.reduce((acc, r) => Math.max(acc, r.sort_order), 0);

    const itemTaxonomies = db
      .query<{ tax: string }, []>(
        "SELECT DISTINCT TRIM(taxonomy) as tax FROM items WHERE taxonomy IS NOT NULL AND TRIM(taxonomy) != '' ORDER BY tax ASC"
      )
      .all();

    const appendStmt = db.query(
      'INSERT OR IGNORE INTO categories (name, sort_order, created_at) VALUES (?, ?, ?)'
    );
    for (const { tax } of itemTaxonomies) {
      if (!tax || existingNames.has(tax) || RESERVED_CATEGORY_NAMES.has(tax)) continue;
      maxOrder += 1;
      appendStmt.run(tax, maxOrder, now);
      existingNames.add(tax);
    }
  });
  tx();
}

export function listCategories(): CategoryInfo[] {
  const db = getDb();
  return db
    .query<CategoryRow, []>(
      'SELECT name, sort_order, created_at FROM categories ORDER BY sort_order ASC, created_at ASC, name ASC'
    )
    .all()
    .map((r) => ({ name: r.name, sortOrder: r.sort_order }));
}

export function ensureCategoryExists(rawName: string): CategoryInfo | null {
  const trimmed = rawName.trim();
  if (!trimmed || RESERVED_CATEGORY_NAMES.has(trimmed)) return null;
  const db = getDb();
  const existing = db
    .query<CategoryRow, [string]>('SELECT name, sort_order, created_at FROM categories WHERE name = ?')
    .get(trimmed);
  if (existing) {
    return { name: existing.name, sortOrder: existing.sort_order };
  }
  const maxOrder =
    db.query<{ m: number | null }, []>('SELECT MAX(sort_order) as m FROM categories').get()?.m ?? 0;
  const nextOrder = maxOrder + 1;
  db.query('INSERT OR IGNORE INTO categories (name, sort_order, created_at) VALUES (?, ?, ?)').run(
    trimmed,
    nextOrder,
    nowIso()
  );
  const inserted = db
    .query<CategoryRow, [string]>('SELECT name, sort_order, created_at FROM categories WHERE name = ?')
    .get(trimmed);
  return inserted ? { name: inserted.name, sortOrder: inserted.sort_order } : null;
}

export function createCategory(name: string): CategoryInfo {
  const check = validateCategoryName(name);
  if (!check.ok) {
    throw new CategoryError(check.error, 400);
  }
  const db = getDb();
  const existing = db
    .query<{ name: string }, [string]>('SELECT name FROM categories WHERE name = ?')
    .get(check.name);
  if (existing) {
    throw new CategoryError(`分类「${check.name}」已存在`, 409);
  }
  const maxOrder =
    db.query<{ m: number | null }, []>('SELECT MAX(sort_order) as m FROM categories').get()?.m ?? 0;
  const sortOrder = maxOrder + 1;
  db.query('INSERT INTO categories (name, sort_order, created_at) VALUES (?, ?, ?)').run(
    check.name,
    sortOrder,
    nowIso()
  );
  return { name: check.name, sortOrder };
}

export function renameCategory(
  oldName: string,
  newName: string
): {
  categories: CategoryInfo[];
  updatedItems: number;
  affectedItems: AffectedCategoryItem[];
} {
  const oldTrimmed = oldName.trim();
  const check = validateCategoryName(newName);
  if (!check.ok) {
    throw new CategoryError(check.error, 400);
  }

  const db = getDb();
  const existing = db
    .query<CategoryRow, [string]>('SELECT name, sort_order, created_at FROM categories WHERE name = ?')
    .get(oldTrimmed);
  if (!existing) {
    throw new CategoryError(`分类「${oldTrimmed}」不存在`, 404);
  }

  if (check.name === oldTrimmed) {
    return { categories: listCategories(), updatedItems: 0, affectedItems: [] };
  }

  const conflict = db
    .query<{ name: string }, [string]>('SELECT name FROM categories WHERE name = ?')
    .get(check.name);
  if (conflict) {
    throw new CategoryError(`分类「${check.name}」已存在`, 409);
  }

  const now = nowIso();
  const tx = db.transaction(() => {
    const affectedItems = db
      .query<AffectedCategoryItem, [string]>(
        'SELECT collection, slug, title, summary FROM items WHERE taxonomy = ?'
      )
      .all(oldTrimmed);
    db.query('UPDATE categories SET name = ? WHERE name = ?').run(check.name, oldTrimmed);
    db.query('UPDATE items SET taxonomy = ?, updated_at = ? WHERE taxonomy = ?').run(
      check.name,
      now,
      oldTrimmed
    );
    return affectedItems;
  });

  const affectedItems = tx();
  return {
    categories: listCategories(),
    updatedItems: affectedItems.length,
    affectedItems,
  };
}

export function reorderCategories(names: string[]): CategoryInfo[] {
  const db = getDb();
  const tx = db.transaction(() => {
    const existingList = db
      .query<{ name: string }, []>(
        'SELECT name FROM categories ORDER BY sort_order ASC, created_at ASC, name ASC'
      )
      .all()
      .map((r) => r.name);
    const existingSet = new Set(existingList);
    const ordered: string[] = [];
    const seen = new Set<string>();

    for (const raw of names) {
      if (typeof raw !== 'string') continue;
      const n = raw.trim();
      if (existingSet.has(n) && !seen.has(n)) {
        seen.add(n);
        ordered.push(n);
      }
    }
    for (const n of existingList) {
      if (!seen.has(n)) {
        ordered.push(n);
      }
    }

    const updateStmt = db.query('UPDATE categories SET sort_order = ? WHERE name = ?');
    ordered.forEach((n, idx) => {
      updateStmt.run(idx + 1, n);
    });
  });

  tx();
  return listCategories();
}

export function deleteCategory(name: string): {
  categories: CategoryInfo[];
  movedToUncategorized: number;
  affectedItems: AffectedCategoryItem[];
} {
  const trimmed = name.trim();
  const db = getDb();
  const existing = db
    .query<CategoryRow, [string]>('SELECT name, sort_order, created_at FROM categories WHERE name = ?')
    .get(trimmed);
  if (!existing) {
    throw new CategoryError(`分类「${trimmed}」不存在`, 404);
  }

  const now = nowIso();
  const tx = db.transaction(() => {
    const affectedItems = db
      .query<AffectedCategoryItem, [string]>(
        'SELECT collection, slug, title, summary FROM items WHERE taxonomy = ?'
      )
      .all(trimmed);
    // Only clear items.taxonomy -> NULL; never delete any content items
    db.query('UPDATE items SET taxonomy = NULL, updated_at = ? WHERE taxonomy = ?').run(
      now,
      trimmed
    );
    db.query('DELETE FROM categories WHERE name = ?').run(trimmed);

    const remaining = db
      .query<{ name: string }, []>(
        'SELECT name FROM categories ORDER BY sort_order ASC, created_at ASC, name ASC'
      )
      .all();
    const updateOrder = db.query('UPDATE categories SET sort_order = ? WHERE name = ?');
    remaining.forEach((row, idx) => {
      updateOrder.run(idx + 1, row.name);
    });

    return affectedItems;
  });

  const affectedItems = tx();
  return {
    categories: listCategories(),
    movedToUncategorized: affectedItems.length,
    affectedItems,
  };
}

export function getSetting(key: string): string | null {
  const db = getDb();
  const row = db
    .query<{ value: string }, [string]>('SELECT value FROM studio_settings WHERE key = ?')
    .get(key);
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  const now = nowIso();
  db.query(
    `INSERT INTO studio_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  ).run(key, value, now);
}

export function deleteSetting(key: string): void {
  const db = getDb();
  db.query('DELETE FROM studio_settings WHERE key = ?').run(key);
}
