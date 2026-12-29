import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  LAB_EXPORT_PATH,
  LAB_ICONS_DIR,
  RELEASE_PASSPHRASE,
  STUDIO_ROOT,
  TARGET_SITE_NAME,
  TARGET_SITE_REPO,
  buildAugmentedPath,
} from './config';
import { getDb, getItemBySlug, nowIso, type ItemRow, type SyncBatchRow } from './db';
import { getItemDir, type CollectionType } from './schema';
import { runItemQa } from './qa';
import { generateAndWriteLlms, getProfileSiteUrl } from './llms';
import { exportLabSlidesToFile, hasLabDrift } from './lab';

const MAX_STATIC_FILES = 2000;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // 1 GB

// Process-level mutex lock to serialize all write operations against TARGET_SITE_REPO
let publishLockTail: Promise<void> = Promise.resolve();

async function withPublishLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = publishLockTail;
  let release!: () => void;
  publishLockTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
  }
}

async function runCmd(
  cmd: string[],
  cwd: string,
  extraEnv?: Record<string, string>
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, {
    cwd,
    env: {
      ...process.env,
      PATH: buildAugmentedPath(),
      ...(extraEnv || {}),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function git(args: string[]) {
  return runCmd(['git', ...args], TARGET_SITE_REPO);
}

function makeBranchStamp(): string {
  const ts = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:T]/g, '');
  const hex = crypto.randomBytes(2).toString('hex');
  return `${ts}-${hex}`;
}

function sanitizeRefToken(raw: string): string {
  let s = raw
    .trim()
    .replace(/\.\.+/g, '-')
    .replace(/\.lock(?=[/.-]|$)/gi, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[./-]+|[./-]+$/g, '');
  s = s.replace(/\.lock$/i, '').replace(/^[./-]+|[./-]+$/g, '');
  return s.slice(0, 48);
}

async function allocateUniqueContentBranch(branchSuffix?: string): Promise<string> {
  const stamp = makeBranchStamp();
  const cleanedPrefix = branchSuffix ? sanitizeRefToken(branchSuffix) : '';
  const baseBranchName = cleanedPrefix
    ? `content/sync-${cleanedPrefix}-${stamp}`
    : `content/sync-${stamp}`;

  let candidate = baseBranchName;
  let seq = 2;
  while ((await git(['show-ref', '--verify', '--quiet', `refs/heads/${candidate}`])).code === 0) {
    candidate = `${baseBranchName}-${seq}`;
    seq += 1;
  }
  return candidate;
}

function hasDevLlmsLinkEnabled(): boolean {
  const workbenchPath = path.join(TARGET_SITE_REPO, 'site', 'src', 'components', 'WorkbenchApp.tsx');
  if (!fs.existsSync(workbenchPath)) return false;
  try {
    const src = fs.readFileSync(workbenchPath, 'utf8');
    return /const\s+SHOW_DEV_LLMS_LINK\s*=\s*true\b/.test(src);
  } catch {
    return false;
  }
}

function scanDistBudget(distDir: string): {
  fileCount: number;
  totalBytes: number;
  maxFileBytes: number;
  maxFileRel: string;
} {
  let fileCount = 0;
  let totalBytes = 0;
  let maxFileBytes = 0;
  let maxFileRel = '';

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const size = fs.statSync(full).size;
        fileCount++;
        totalBytes += size;
        if (size > maxFileBytes) {
          maxFileBytes = size;
          maxFileRel = path.relative(distDir, full);
        }
      }
    }
  }
  walk(distDir);
  return { fileCount, totalBytes, maxFileBytes, maxFileRel };
}

export interface PendingRemovalItem {
  key: string;
  collection: string;
  slug: string;
  title: string;
  currentStatus: string;
}

export interface EnrichedSyncBatch extends SyncBatchRow {
  stale: boolean;
  staleReasons: string[];
  branchExists: boolean;
  isLatestPending: boolean;
}

interface SiteManifestItem {
  c: string;
  s: string;
  t: string;
  tax: string;
  aff: string;
  d: string;
  feat: boolean;
  pe: string;
}

function readSiteManifest(): { generatedAtMs: number; items: SiteManifestItem[] } {
  const manifestPath = path.join(TARGET_SITE_REPO, 'site', 'src', 'data', 'studio-manifest.json');
  if (!fs.existsSync(manifestPath)) return { generatedAtMs: 0, items: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      generatedAt?: string;
      items?: Array<{
        c?: string;
        s?: string;
        t?: string;
        tax?: string;
        aff?: string;
        d?: string;
        feat?: boolean;
        pe?: string;
      }>;
    };
    const parsedTs = parsed.generatedAt ? Date.parse(parsed.generatedAt) : Number.NaN;
    const generatedAtMs = Number.isFinite(parsedTs)
      ? parsedTs
      : fs.statSync(manifestPath).mtimeMs;
    const items = (parsed.items || [])
      .filter((x): x is { c: string; s: string } & typeof x => Boolean(x.c && x.s))
      .map((x) => ({
        c: x.c,
        s: x.s,
        t: x.t || x.s,
        tax: x.tax || '',
        aff: x.aff || '',
        d: x.d || '',
        feat: Boolean(x.feat),
        pe: x.pe || 'index.html',
      }));
    return { generatedAtMs, items };
  } catch {
    return { generatedAtMs: 0, items: [] };
  }
}

function computeLiveDiff(): {
  liveItemCount: number;
  liveKeys: string[];
  pendingRemovals: PendingRemovalItem[];
  dirtyLiveKeys: string[];
  orderChanged: boolean;
  llmsChanged: boolean;
  labChanged: boolean;
} {
  const { generatedAtMs, items: siteItems } = readSiteManifest();
  const db = getDb();
  const allRows = db
    .query<
      Pick<
        ItemRow,
        | 'collection'
        | 'slug'
        | 'title'
        | 'taxonomy'
        | 'affiliate'
        | 'date_label'
        | 'status'
        | 'has_preview'
        | 'preview_entry'
        | 'display_order'
        | 'extra_json'
      >,
      []
    >(
      `SELECT collection, slug, title, taxonomy, affiliate, date_label, status, has_preview, preview_entry, display_order, extra_json
       FROM items
       ORDER BY
         CASE WHEN display_order IS NOT NULL THEN 0 ELSE 1 END,
         display_order ASC,
         date_label DESC,
         slug ASC`
    )
    .all();

  const rowMap = new Map<string, (typeof allRows)[number]>();
  for (const r of allRows) {
    rowMap.set(`${r.collection}/${r.slug}`, r);
  }

  const liveKeys: string[] = [];
  const liveKeySet = new Set<string>();
  const pendingRemovals: PendingRemovalItem[] = [];
  const dirtyLiveKeySet = new Set<string>();
  let featuredChanged = false;

  for (const si of siteItems) {
    const key = `${si.c}/${si.s}`;
    liveKeys.push(key);
    liveKeySet.add(key);
    const row = rowMap.get(key);
    if (!row || row.status !== 'published') {
      pendingRemovals.push({
        key,
        collection: si.c,
        slug: si.s,
        title: row?.title || si.t || si.s,
        currentStatus: row?.status || 'deleted',
      });
    } else {
      try {
        const extra = JSON.parse(row.extra_json || '{}') as { featured?: boolean };
        if (Boolean(extra.featured) !== Boolean(si.feat)) {
          featuredChanged = true;
        }
      } catch {}

      // Compare live metadata fields against studio-manifest.json
      const metaChanged =
        (row.title || '') !== (si.t || '') ||
        (row.taxonomy || '') !== (si.tax || '') ||
        (row.affiliate || '') !== (si.aff || '') ||
        (row.date_label || '') !== (si.d || '');

      let fileNewer = false;
      if (!metaChanged && generatedAtMs > 0) {
        try {
          const itemDir = getItemDir(row.collection, row.slug);
          const previewPath = path.join(itemDir, row.preview_entry || si.pe || 'index.html');
          if (fs.existsSync(previewPath) && fs.statSync(previewPath).mtimeMs > generatedAtMs + 1000) {
            fileNewer = true;
          }
          if (!fileNewer) {
            const coverPath = path.join(itemDir, 'cover.jpg');
            if (fs.existsSync(coverPath) && fs.statSync(coverPath).mtimeMs > generatedAtMs + 1000) {
              fileNewer = true;
            }
          }
        } catch {}
      }

      if (metaChanged || fileNewer) {
        dirtyLiveKeySet.add(key);
      }
    }
  }

  // Published rows with preview in studio.db that are missing from live manifest also need sync
  for (const r of allRows) {
    if (r.status === 'published' && r.has_preview === 1) {
      const key = `${r.collection}/${r.slug}`;
      if (!liveKeySet.has(key)) {
        dirtyLiveKeySet.add(key);
      }
    }
  }

  const livePublishedInSiteOrder = liveKeys.filter((k) => rowMap.get(k)?.status === 'published');
  const dbPublishedInDesiredOrder = allRows
    .filter((r) => r.status === 'published' && r.has_preview === 1)
    .map((r) => `${r.collection}/${r.slug}`)
    .filter((k) => liveKeySet.has(k));

  const orderChanged =
    livePublishedInSiteOrder.length > 1 &&
    livePublishedInSiteOrder.length === dbPublishedInDesiredOrder.length &&
    livePublishedInSiteOrder.some((k, idx) => k !== dbPublishedInDesiredOrder[idx]);

  let llmsChanged = featuredChanged;
  if (!llmsChanged) {
    try {
      const expected = generateAndWriteLlms({ dryRun: true });
      const siteLlmsPath = path.join(TARGET_SITE_REPO, 'site', 'public', 'llms.txt');
      const siteLlmsFullPath = path.join(TARGET_SITE_REPO, 'site', 'public', 'llms-full.txt');
      const curLlms = fs.existsSync(siteLlmsPath) ? fs.readFileSync(siteLlmsPath, 'utf8') : '';
      const curLlmsFull = fs.existsSync(siteLlmsFullPath) ? fs.readFileSync(siteLlmsFullPath, 'utf8') : '';
      if (curLlms !== expected.llms || curLlmsFull !== expected.llmsFull) {
        llmsChanged = true;
      }
    } catch {}
  }

  const labChanged = hasLabDrift();

  return {
    liveItemCount: liveKeys.length,
    liveKeys,
    pendingRemovals,
    dirtyLiveKeys: Array.from(dirtyLiveKeySet),
    orderChanged,
    llmsChanged,
    labChanged,
  };
}

export async function getRepoStatus() {
  const siteUrl = getProfileSiteUrl();
  if (!fs.existsSync(TARGET_SITE_REPO)) {
    return {
      exists: false,
      repoPath: TARGET_SITE_REPO,
      currentBranch: '',
      dirtyFiles: [] as string[],
      aheadOfOriginMain: 0,
      behindOfOriginMain: 0,
      contentBranches: [] as string[],
      liveItemCount: 0,
      pendingRemovals: [] as PendingRemovalItem[],
      dirtyLiveKeys: [] as string[],
      orderChanged: false,
      llmsChanged: false,
      labChanged: false,
      siteUrl,
      preflightWarnings: [`目标站点仓库不存在：${TARGET_SITE_REPO}`],
      icpGuardNote:
        '推送至远端 origin/main 将按目标站仓库的 CI/CD 流程触发构建发布，发版前请核对构建产物与域名解析状态。',
    };
  }

  const [branchRes, statusRes, aheadRes, behindRes, branchesRes, headRes] = await Promise.all([
    git(['rev-parse', '--abbrev-ref', 'HEAD']),
    git(['status', '--porcelain']),
    git(['rev-list', '--count', 'origin/main..HEAD']),
    git(['rev-list', '--count', 'main..origin/main']),
    git(['branch', '--list', 'content/*']),
    git(['rev-parse', '--short', 'HEAD']),
  ]);

  const currentBranch = branchRes.stdout;
  const dirtyFiles = statusRes.stdout
    ? statusRes.stdout.split('\n').filter(Boolean)
    : [];
  const contentBranches = branchesRes.stdout
    ? branchesRes.stdout
        .split('\n')
        .map((b) => b.replace(/^\*?\s*/, '').trim())
        .filter(Boolean)
    : [];
  const aheadOfOriginMain = aheadRes.code === 0 ? Number(aheadRes.stdout) || 0 : 0;
  const behindOfOriginMain = behindRes.code === 0 ? Number(behindRes.stdout) || 0 : 0;
  const liveDiff = computeLiveDiff();

  const preflightWarnings: string[] = [];
  if (currentBranch !== 'main') {
    preflightWarnings.push(
      `${TARGET_SITE_NAME} 当前位于分支「${currentBranch || 'DETACHED HEAD'}」，需切回 main 分支后才能打包发版`
    );
  }
  if (dirtyFiles.length > 0) {
    preflightWarnings.push(`${TARGET_SITE_NAME} 存在 ${dirtyFiles.length} 项未提交改动，发版前需先清理工作区`);
  }
  if (behindOfOriginMain > 0) {
    preflightWarnings.push(`本地 main 落后远端 origin/main ${behindOfOriginMain} 个提交，发版前建议先拉取同步`);
  }
  if (hasDevLlmsLinkEnabled()) {
    preflightWarnings.push('WorkbenchApp.tsx 中 SHOW_DEV_LLMS_LINK 仍为 true，正式上线前必须关闭');
  }

  return {
    exists: true,
    repoPath: TARGET_SITE_REPO,
    currentBranch,
    headCommit: headRes.stdout,
    dirtyFiles,
    aheadOfOriginMain,
    behindOfOriginMain,
    contentBranches,
    liveItemCount: liveDiff.liveItemCount,
    pendingRemovals: liveDiff.pendingRemovals,
    dirtyLiveKeys: liveDiff.dirtyLiveKeys,
    orderChanged: liveDiff.orderChanged,
    llmsChanged: liveDiff.llmsChanged,
    labChanged: liveDiff.labChanged,
    siteUrl,
    preflightWarnings,
    icpGuardNote:
      '正式发版将合并内容分支并推送至 origin/main，推送后会按目标站仓库配置触发云端构建与部署。',
  };
}

export async function listSyncBatches(knownBranches?: string[]): Promise<EnrichedSyncBatch[]> {
  const db = getDb();
  const rows = db
    .query<SyncBatchRow, []>('SELECT * FROM sync_batches ORDER BY created_at DESC LIMIT 20')
    .all();

  let branches = knownBranches;
  if (!branches && fs.existsSync(TARGET_SITE_REPO)) {
    const res = await git(['branch', '--list', 'content/*']);
    branches = res.stdout
      ? res.stdout
          .split('\n')
          .map((b) => b.replace(/^\*?\s*/, '').trim())
          .filter(Boolean)
      : [];
  }
  const branchSet = new Set(branches || []);

  const allItems = db
    .query<Pick<ItemRow, 'collection' | 'slug' | 'title' | 'status'>, []>(
      'SELECT collection, slug, title, status FROM items'
    )
    .all();
  const itemMap = new Map<string, Pick<ItemRow, 'collection' | 'slug' | 'title' | 'status'>>();
  for (const it of allItems) {
    itemMap.set(`${it.collection}/${it.slug}`, it);
  }

  const latestPendingId = rows.find((r) => r.stage !== 'released_main')?.id ?? null;

  return rows.map((batch) => {
    const branchExists = branchSet.has(batch.branch_name);
    const isLatestPending = batch.stage !== 'released_main' && batch.id === latestPendingId;
    const staleReasons: string[] = [];

    if (batch.stage !== 'released_main') {
      if (!branchExists) {
        staleReasons.push('本地内容分支已不存在');
      }
      if (!isLatestPending) {
        staleReasons.push('已有更新的待发版本包');
      }

      let slugs: string[] = [];
      try {
        slugs = JSON.parse(batch.item_slugs_json || '[]') as string[];
      } catch {}
      for (const key of slugs) {
        const cur = itemMap.get(key);
        if (!cur) {
          staleReasons.push(`包含已删除条目 ${key}`);
        } else if (!['approved', 'synced', 'published'].includes(cur.status)) {
          staleReasons.push(`「${cur.title}」已变更为 ${cur.status}`);
        }
      }

      if (batch.removed_slugs_json) {
        let removed: string[] = [];
        try {
          removed = JSON.parse(batch.removed_slugs_json) as string[];
        } catch {}
        for (const key of removed) {
          const cur = itemMap.get(key);
          if (cur && cur.status === 'published') {
            staleReasons.push(`待下架条目「${cur.title}」已恢复为已上线`);
          }
        }
      }
    }

    return {
      ...batch,
      stale: staleReasons.length > 0,
      staleReasons,
      branchExists,
      isLatestPending,
    };
  });
}

async function cleanupObsoleteLocalBatches(keepKeys: Set<string>, excludeBranchName?: string) {
  const db = getDb();
  const oldBatches = db
    .query<SyncBatchRow, []>("SELECT * FROM sync_batches WHERE stage = 'synced_local'")
    .all();
  if (oldBatches.length === 0) return;

  const now = nowIso();
  const otherPendingRows = db
    .query<Pick<SyncBatchRow, 'item_slugs_json'>, []>(
      "SELECT item_slugs_json FROM sync_batches WHERE stage = 'pushed_branch'"
    )
    .all();
  const protectedKeys = new Set<string>(keepKeys);
  for (const r of otherPendingRows) {
    try {
      for (const k of JSON.parse(r.item_slugs_json || '[]') as string[]) {
        protectedKeys.add(k);
      }
    } catch {}
  }

  for (const old of oldBatches) {
    if (
      old.branch_name &&
      old.branch_name.startsWith('content/') &&
      old.branch_name !== excludeBranchName
    ) {
      const exists = await git(['show-ref', '--verify', '--quiet', `refs/heads/${old.branch_name}`]);
      if (exists.code === 0) {
        await git(['branch', '-D', old.branch_name]);
      }
    }

    let slugs: string[] = [];
    try {
      slugs = JSON.parse(old.item_slugs_json || '[]') as string[];
    } catch {}
    for (const key of slugs) {
      if (protectedKeys.has(key)) continue;
      const [col, slug] = key.split('/');
      if (col && slug) {
        db.query(
          "UPDATE items SET status = 'approved', updated_at = ? WHERE collection = ? AND slug = ? AND status = 'synced'"
        ).run(now, col, slug);
      }
    }

    db.query('DELETE FROM sync_batches WHERE id = ?').run(old.id);
  }
}

export async function deletePendingBatch(batchId: string): Promise<{
  ok: boolean;
  deletedBranch: boolean;
  revertedCount: number;
}> {
  return withPublishLock(async () => {
    const db = getDb();
    const batch = db
      .query<SyncBatchRow, [string]>('SELECT * FROM sync_batches WHERE id = ?')
      .get(batchId);
    if (!batch) throw new Error('同步批次不存在');
    if (batch.stage === 'released_main') {
      throw new Error('已正式发版上线的历史批次不可删除');
    }

    let deletedBranch = false;
    if (
      fs.existsSync(TARGET_SITE_REPO) &&
      batch.branch_name &&
      batch.branch_name.startsWith('content/')
    ) {
      const headRes = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
      if (headRes.stdout === batch.branch_name) {
        const statusRes = await git(['status', '--porcelain']);
        if (statusRes.stdout.trim()) {
          throw new Error(`仓库当前正位于待删分支 ${batch.branch_name} 且存在未提交改动，无法自动删除`);
        }
        const coMain = await git(['checkout', 'main']);
        if (coMain.code !== 0) {
          throw new Error(`切回 main 分支失败: ${coMain.stderr}`);
        }
      }

      const exists = await git(['show-ref', '--verify', '--quiet', `refs/heads/${batch.branch_name}`]);
      if (exists.code === 0) {
        const delRes = await git(['branch', '-D', batch.branch_name]);
        deletedBranch = delRes.code === 0;
      }
    }

    const otherPending = db
      .query<Pick<SyncBatchRow, 'item_slugs_json'>, [string]>(
        "SELECT item_slugs_json FROM sync_batches WHERE id != ? AND stage != 'released_main'"
      )
      .all(batchId);
    const otherKeys = new Set<string>();
    for (const r of otherPending) {
      try {
        for (const k of JSON.parse(r.item_slugs_json || '[]') as string[]) {
          otherKeys.add(k);
        }
      } catch {}
    }

    let slugs: string[] = [];
    try {
      slugs = JSON.parse(batch.item_slugs_json || '[]') as string[];
    } catch {}
    const now = nowIso();
    let revertedCount = 0;
    for (const key of slugs) {
      if (otherKeys.has(key)) continue;
      const [col, slug] = key.split('/');
      if (col && slug) {
        const res = db
          .query(
            "UPDATE items SET status = 'approved', updated_at = ? WHERE collection = ? AND slug = ? AND status = 'synced'"
          )
          .run(now, col, slug);
        revertedCount += res.changes;
      }
    }

    db.query('DELETE FROM sync_batches WHERE id = ?').run(batchId);
    return { ok: true, deletedBranch, revertedCount };
  });
}

/**
 * Stage 1: Curate approved/published items (and/or reconcile retracted/archived removals,
 * dirty live edits, display order, and llms.txt drift all the way down to 0 items)
 * -> sync into `<TARGET_SITE_REPO>/site` via `site/scripts/sync-studio.mjs`,
 * validate `astro check` + `astro build` + static hosting artifact quota limits, and commit
 * to an isolated `content/sync-*` branch.
 */
export async function syncApprovedToContentBranch(
  targets: Array<{ collection: CollectionType; slug: string }>,
  branchSuffix?: string,
  options?: { allowReconcile?: boolean }
): Promise<EnrichedSyncBatch> {
  return withPublishLock(async () => {
    const allowReconcile = Boolean(options?.allowReconcile);
    if (targets.length === 0 && !allowReconcile) {
      throw new Error('请至少选择 1 篇已通过审阅的内容，或使用「打包线上变更」对齐线上状态');
    }

    const repo = await getRepoStatus();
    if (!repo.exists) throw new Error(`目标仓库不存在: ${TARGET_SITE_REPO}`);
    if (repo.currentBranch !== 'main') {
      throw new Error(
        `${TARGET_SITE_NAME} 当前位于分支「${repo.currentBranch || 'DETACHED HEAD'}」，必须先切回 main 分支后再同步打包`
      );
    }
    if (repo.dirtyFiles.length > 0) {
      throw new Error(
        `${TARGET_SITE_NAME} 工作区存在未提交改动（${repo.dirtyFiles.length} 项：${repo.dirtyFiles.slice(0, 4).join(', ')}），为避免污染现场请先清理后再同步`
      );
    }

    const siteDir = path.join(TARGET_SITE_REPO, 'site');
    const syncScript = path.join(siteDir, 'scripts', 'sync-studio.mjs');
    if (!fs.existsSync(syncScript)) {
      throw new Error(`找不到目标站同步脚本: ${syncScript}`);
    }

    // Gate 1: Verify every selected target is approved/synced/published, passes QA, and has a preview HTML
    const validated: Array<{
      collection: CollectionType;
      slug: string;
      title: string;
      prevStatus: string;
    }> = [];
    const seenTargetKeys = new Set<string>();
    for (const t of targets) {
      const key = `${t.collection}/${t.slug}`;
      if (seenTargetKeys.has(key)) continue;
      seenTargetKeys.add(key);

      const item = getItemBySlug(t.collection, t.slug);
      if (!item) throw new Error(`找不到条目: ${key}`);
      if (!['approved', 'synced', 'published'].includes(item.status)) {
        throw new Error(`「${item.title}」当前状态为 ${item.status}，必须先标记「通过审阅」才能同步`);
      }
      const previewEntry = item.preview_entry || 'index.html';
      const previewFile = path.join(getItemDir(t.collection, t.slug), previewEntry);
      if (!item.has_preview || !fs.existsSync(previewFile)) {
        throw new Error(`「${item.title}」缺少可渲染预览页 (${previewEntry})，无法同步至官网`);
      }
      const qa = await runItemQa(t.collection, t.slug);
      if (!qa.passed) {
        throw new Error(
          `「${item.title}」未通过 QA 门禁：${[...qa.schemaErrors, ...qa.scriptIssues].join('; ')}`
        );
      }
      validated.push({
        collection: t.collection,
        slug: t.slug,
        title: item.title,
        prevStatus: item.status,
      });
    }

    const liveDiffBefore = computeLiveDiff();

    // Compute cumulative live set: union(currently published items in studio.db, newly selected targets)
    // Any item retracted/archived/moved out of `published` is automatically pruned!
    const db = getDb();
    const alreadyPublished = db
      .query<Pick<ItemRow, 'collection' | 'slug'>, []>(
        `SELECT collection, slug FROM items WHERE status = 'published' AND has_preview = 1`
      )
      .all();
    const cumulativeKeys = new Set<string>();
    for (const row of alreadyPublished) {
      cumulativeKeys.add(`${row.collection}/${row.slug}`);
    }
    for (const v of validated) {
      cumulativeKeys.add(`${v.collection}/${v.slug}`);
    }

    const prevSiteKeys = new Set(liveDiffBefore.liveKeys);
    const removedKeys = Array.from(prevSiteKeys).filter((k) => !cumulativeKeys.has(k));

    const branchName = await allocateUniqueContentBranch(branchSuffix);
    const origBranch = 'main';

    const checkoutRes = await git(['checkout', '-b', branchName, origBranch]);
    if (checkoutRes.code !== 0) {
      throw new Error(`创建内容分支失败: ${checkoutRes.stderr}`);
    }

    const tmpLlmsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-studio-llms-'));

    const abortAndRestore = async () => {
      const r1 = await git(['reset', '--hard', 'HEAD']);
      const r2 = await git([
        'clean',
        '-fd',
        'site/public/studio-content',
        'site/public/llms.txt',
        'site/public/llms-full.txt',
        'site/public/robots.txt',
        'site/src/data/lab-slides.json',
        'site/public/media/lab',
      ]);
      const r3 = await git(['checkout', origBranch]);
      if (r3.code !== 0) {
        console.error(`[publisher] Failed to checkout ${origBranch} during abort:`, r3.stderr);
      }
      const r4 = await git(['branch', '-D', branchName]);
      if (r1.code !== 0 || r2.code !== 0 || r4.code !== 0) {
        console.warn('[publisher] abortAndRestore warnings:', {
          reset: r1.stderr,
          clean: r2.stderr,
          deleteBranch: r4.stderr,
        });
      }
    };

    try {
      // 1. Generate matching staged llms.txt & llms-full.txt for the cumulative live set (isolated in tmp dir)
      generateAndWriteLlms({
        allowedKeys: cumulativeKeys,
        outputDir: tmpLlmsDir,
      });

      // 1.5 Ensure canonical Lab slides export is fresh before running sync-studio.mjs
      exportLabSlidesToFile();

      // 2. Run target site's canonical sync bridge (supports 0-item empty reset as well as explicit slugs)
      const syncArgs =
        cumulativeKeys.size === 0
          ? [
              'node',
              syncScript,
              '--mode=empty',
              `--llms-dir=${tmpLlmsDir}`,
              `--lab-file=${LAB_EXPORT_PATH}`,
              `--lab-icons-dir=${LAB_ICONS_DIR}`,
            ]
          : [
              'node',
              syncScript,
              `--slugs=${Array.from(cumulativeKeys).sort().join(',')}`,
              `--llms-dir=${tmpLlmsDir}`,
              `--lab-file=${LAB_EXPORT_PATH}`,
              `--lab-icons-dir=${LAB_ICONS_DIR}`,
            ];
      const syncRes = await runCmd(syncArgs, siteDir, { MEON_STUDIO_ROOT: STUDIO_ROOT });
      if (syncRes.code !== 0) {
        throw new Error(`sync-studio.mjs 执行失败: ${syncRes.stderr || syncRes.stdout}`);
      }

      // 3. Gate 2: Verify Astro typecheck + production static build on the staged content branch
      const checkRes = await runCmd(['bun', 'run', 'check'], siteDir);
      if (checkRes.code !== 0) {
        throw new Error(`Astro 类型检查未通过:\n${checkRes.stderr || checkRes.stdout}`);
      }

      const buildRes = await runCmd(['bun', 'run', 'build'], siteDir);
      if (buildRes.code !== 0) {
        throw new Error(`Astro 构建失败:\n${buildRes.stderr || buildRes.stdout}`);
      }

      // 4. Gate 3: Enforce static hosting artifact quota limits before committing
      const budget = scanDistBudget(path.join(siteDir, 'dist'));
      if (budget.fileCount > MAX_STATIC_FILES) {
        throw new Error(
          `构建产物文件数超出静态托管上限（${budget.fileCount} / ${MAX_STATIC_FILES}）`
        );
      }
      if (budget.maxFileBytes > MAX_SINGLE_FILE_BYTES) {
        throw new Error(
          `单文件超出静态托管 25 MB 上限：${budget.maxFileRel} (${(budget.maxFileBytes / 1048576).toFixed(1)} MB)`
        );
      }
      if (budget.totalBytes > MAX_TOTAL_BYTES) {
        throw new Error(
          `总构建产物超出静态托管 1 GB 上限（${(budget.totalBytes / 1048576).toFixed(1)} MB）`
        );
      }

      // 5. Stage & commit ONLY the curated site sync outputs
      const stagePaths = [
        'site/public/studio-content',
        'site/src/data/studio-manifest.json',
        'site/public/llms.txt',
        'site/public/llms-full.txt',
        'site/public/robots.txt',
      ];
      if (fs.existsSync(path.join(TARGET_SITE_REPO, 'site', 'src', 'data', 'lab-slides.json'))) {
        stagePaths.push('site/src/data/lab-slides.json');
      }
      if (fs.existsSync(path.join(TARGET_SITE_REPO, 'site', 'public', 'media', 'lab'))) {
        stagePaths.push('site/public/media/lab');
      }
      const addRes = await git(['add', '-A', '--', ...stagePaths]);
      if (addRes.code !== 0) {
        throw new Error(`暂存同步产物失败: ${addRes.stderr || addRes.stdout}`);
      }
      const diffStat = await git(['diff', '--cached', '--stat']);

      const enActionParts: string[] = [];
      if (validated.length > 0) enActionParts.push(`sync ${validated.length} item(s)`);
      if (removedKeys.length > 0) enActionParts.push(`retract ${removedKeys.length} item(s)`);
      if (liveDiffBefore.dirtyLiveKeys.length > 0) {
        enActionParts.push(`update ${liveDiffBefore.dirtyLiveKeys.length} live item(s)`);
      }
      if (liveDiffBefore.orderChanged) enActionParts.push('reorder live catalog');
      if (liveDiffBefore.labChanged) enActionParts.push('update /lab/ slides');
      if (liveDiffBefore.llmsChanged && enActionParts.length === 0) {
        enActionParts.push('sync llms.txt');
      }
      const actionSummary = enActionParts.length > 0 ? enActionParts.join(', ') : 'reconcile live catalog';
      const commitMsg = `content: ${actionSummary} from Meon Studio (${cumulativeKeys.size} total live)`;

      const commitRes = await git(['commit', '-m', commitMsg]);
      if (commitRes.code !== 0) {
        throw new Error(
          commitRes.stdout.includes('nothing to commit')
            ? '目标仓库现有上线内容、排序、Lab 页面配置与 llms.txt 已与 Studio 完全一致，无新增变更'
            : `Git 提交失败: ${commitRes.stderr || commitRes.stdout}`
        );
      }

      const hashRes = await git(['rev-parse', '--short', 'HEAD']);
      const commitHash = hashRes.stdout;

      // Return repo HEAD safely to main so main stays untouched until Stage 2
      const restoreRes = await git(['checkout', origBranch]);
      if (restoreRes.code !== 0) {
        throw new Error(`切回 main 分支失败: ${restoreRes.stderr}`);
      }

      const batchKind =
        validated.length > 0 && removedKeys.length > 0
          ? 'mixed'
          : validated.length > 0
            ? 'publish'
            : removedKeys.length > 0
              ? 'retract'
              : liveDiffBefore.dirtyLiveKeys.length > 0
                ? 'update'
                : liveDiffBefore.orderChanged
                  ? 'reorder'
                  : liveDiffBefore.labChanged
                    ? 'lab'
                    : liveDiffBefore.llmsChanged
                      ? 'llms'
                      : 'reconcile';

      const cnParts: string[] = [];
      if (validated.length > 0) cnParts.push(`同步 ${validated.length} 篇已审阅内容`);
      if (removedKeys.length > 0) cnParts.push(`撤回下架 ${removedKeys.length} 篇已上线内容`);
      if (liveDiffBefore.dirtyLiveKeys.length > 0) {
        cnParts.push(`更新 ${liveDiffBefore.dirtyLiveKeys.length} 篇已上线改动`);
      }
      if (liveDiffBefore.orderChanged) cnParts.push('更新展示排序');
      if (liveDiffBefore.labChanged) cnParts.push('更新 Lab 页面配置');
      if (liveDiffBefore.llmsChanged && cnParts.length === 0) {
        cnParts.push('同步 llms.txt / 精选配置');
      }
      const headlineAction = cnParts.length > 0 ? cnParts.join('、') : '对齐线上清单';

      const nowDate = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const distMb = (budget.totalBytes / 1048576).toFixed(1);
      const hasStagedLabIcons =
        fs.existsSync(LAB_ICONS_DIR) &&
        fs.readdirSync(LAB_ICONS_DIR).some((f) => !f.startsWith('.'));
      const scopeParts = [
        ...validated.map((v) => `\`site/public/studio-content/${v.collection}/${v.slug}\``),
        ...liveDiffBefore.dirtyLiveKeys
          .filter((k) => !seenTargetKeys.has(k))
          .map((k) => `更新 \`site/public/studio-content/${k}\``),
        ...removedKeys.map((k) => `下架 \`site/public/studio-content/${k}\``),
        ...(liveDiffBefore.labChanged
          ? [
              '`site/src/data/lab-slides.json`',
              ...(hasStagedLabIcons ? ['`site/public/media/lab/`'] : []),
            ]
          : []),
        '`site/src/data/studio-manifest.json`',
        '`site/public/llms*.txt`',
      ];
      const changesDraft = [
        `## ${nowDate} — 从 Meon Studio ${headlineAction}至分支 \`${branchName}\``,
        `- **改动步骤**：经 \`site/scripts/sync-studio.mjs\` 对齐 \`site/public/studio-content/\`、更新 \`studio-manifest.json\`${liveDiffBefore.labChanged ? '、`lab-slides.json`（含 `/lab/` 展示配置与图标）' : ''} 与 \`llms*.txt\`（累计上线 ${cumulativeKeys.size} 篇${removedKeys.length > 0 ? `，本次清理下架 ${removedKeys.length} 篇` : ''}${liveDiffBefore.dirtyLiveKeys.length > 0 ? `，同步本地修改 ${liveDiffBefore.dirtyLiveKeys.length} 篇` : ''}）。`,
        `- **涉及范围**：${scopeParts.join('、')}`,
        `- **回档锚点**：分支 \`${branchName}\`，Commit \`${commitHash}\`（基线 \`${origBranch}@${repo.headCommit}\`，未推送远端 \`main\`）`,
        `- **验证结果**：${validated.length > 0 ? `${validated.length}/${validated.length} 项通过 QA；` : ''}\`bun run check && bun run build\` 通过；静态产物配额检查 ${distMb} MB / ${budget.fileCount} 文件（单文件最大 ${(budget.maxFileBytes / 1048576).toFixed(1)} MB）。`,
      ].join('\n');

      // Now that the new batch committed cleanly, retire any previous unpushed synced_local batches
      const newValidatedKeys = new Set(validated.map((v) => `${v.collection}/${v.slug}`));
      await cleanupObsoleteLocalBatches(newValidatedKeys, branchName);

      const batchId = `sync_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const now = nowIso();
      db.query(
        `INSERT INTO sync_batches (
          id, branch_name, item_slugs_json, commit_hash, diff_summary, changes_draft, stage,
          removed_slugs_json, cumulative_count, batch_kind, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'synced_local', ?, ?, ?, ?, ?)`
      ).run(
        batchId,
        branchName,
        JSON.stringify(validated.map((v) => `${v.collection}/${v.slug}`)),
        commitHash,
        diffStat.stdout,
        changesDraft,
        JSON.stringify(removedKeys),
        cumulativeKeys.size,
        batchKind,
        now,
        now
      );

      // Only transition approved -> synced; keep already-published items as published
      for (const v of validated) {
        if (v.prevStatus !== 'published') {
          db.query(
            'UPDATE items SET status = ?, updated_at = ? WHERE collection = ? AND slug = ?'
          ).run('synced', now, v.collection, v.slug);
        }
      }

      const batches = await listSyncBatches();
      return batches.find((b) => b.id === batchId)!;
    } catch (err) {
      await abortAndRestore().catch(() => {});
      throw err;
    } finally {
      fs.rmSync(tmpLlmsDir, { recursive: true, force: true });
    }
  });
}

export async function pushContentBranchOnly(batchId: string): Promise<EnrichedSyncBatch> {
  return withPublishLock(async () => {
    const db = getDb();
    const batch = db
      .query<SyncBatchRow, [string]>('SELECT * FROM sync_batches WHERE id = ?')
      .get(batchId);
    if (!batch) throw new Error('同步批次不存在');
    if (batch.branch_name === 'main') {
      throw new Error('安全拦截：非生产推送接口禁止直接推送 main');
    }
    if (batch.stage === 'released_main') {
      throw new Error('该批次已正式发版上线，无需再推预览分支');
    }
    const exists = await git(['show-ref', '--verify', '--quiet', `refs/heads/${batch.branch_name}`]);
    if (exists.code !== 0) {
      throw new Error(`本地内容分支 ${batch.branch_name} 已不存在，请作废后重新打包`);
    }

    const pushRes = await git(['push', '-u', 'origin', batch.branch_name]);
    if (pushRes.code !== 0) {
      throw new Error(`推送内容分支失败: ${pushRes.stderr || pushRes.stdout}`);
    }

    db.query('UPDATE sync_batches SET stage = ?, updated_at = ? WHERE id = ?').run(
      'pushed_branch',
      nowIso(),
      batchId
    );
    const batches = await listSyncBatches();
    return batches.find((b) => b.id === batchId)!;
  });
}

export async function releaseBatchToMain(
  batchId: string,
  confirm: { confirmed?: boolean; confirmPhrase?: string } | string
): Promise<EnrichedSyncBatch> {
  return withPublishLock(async () => {
    const passphrase = RELEASE_PASSPHRASE;
    const isConfirmed =
      typeof confirm === 'string'
        ? Boolean(passphrase) && confirm.trim() === passphrase
        : Boolean(
            confirm &&
              (confirm.confirmed === true ||
                (Boolean(passphrase) &&
                  typeof confirm.confirmPhrase === 'string' &&
                  confirm.confirmPhrase.trim() === passphrase))
          );
    if (!isConfirmed) {
      throw new Error(
        passphrase
          ? '未完成发版二次确认，请通过物理滑块确认或输入已配置的发布口令'
          : '未完成发版二次确认，请通过物理滑块确认发布'
      );
    }

    const db = getDb();
    const batch = db
      .query<SyncBatchRow, [string]>('SELECT * FROM sync_batches WHERE id = ?')
      .get(batchId);
    if (!batch) throw new Error('同步批次不存在');
    if (batch.stage === 'released_main') {
      throw new Error('该批次已正式发版上线，禁止重复发布');
    }

    const branchCheck = await git([
      'show-ref',
      '--verify',
      '--quiet',
      `refs/heads/${batch.branch_name}`,
    ]);
    if (branchCheck.code !== 0) {
      throw new Error(`该批次对应的本地分支 ${batch.branch_name} 已不存在，请作废并重新打包`);
    }

    // Re-verify every staged item is still in approved / synced / published state (not retracted/archived/deleted)
    const slugs = JSON.parse(batch.item_slugs_json || '[]') as string[];
    for (const key of slugs) {
      const [col, slug] = key.split('/');
      if (!col || !slug) continue;
      const item = getItemBySlug(col as CollectionType, slug);
      if (!item) {
        throw new Error(`批次包含已删除条目「${key}」，已拦截发布，请作废该批次并重新打包`);
      }
      if (!['approved', 'synced', 'published'].includes(item.status)) {
        throw new Error(
          `批次包含已变更状态的条目「${item.title}」（当前状态：${item.status}），已拦截发布，请作废并重新打包`
        );
      }
    }

    // Also guard against releasing a stale retraction batch if a retracted item was restored to published
    if (batch.removed_slugs_json) {
      const removedSlugs = JSON.parse(batch.removed_slugs_json || '[]') as string[];
      for (const key of removedSlugs) {
        const [col, slug] = key.split('/');
        if (!col || !slug) continue;
        const item = getItemBySlug(col as CollectionType, slug);
        if (item && item.status === 'published') {
          throw new Error(
            `批次计划下架的「${item.title}」已恢复为已上线状态，已拦截发布，请作废该批次并重新打包`
          );
        }
      }
    }

    const repo = await getRepoStatus();
    if (repo.dirtyFiles.length > 0) {
      throw new Error(`${TARGET_SITE_NAME} 存在未提交改动，已中止生产发布`);
    }

    // Pre-launch guard: ensure SHOW_DEV_LLMS_LINK is false before releasing to main
    if (hasDevLlmsLinkEnabled()) {
      throw new Error(
        '上线红线拦截：site/src/components/WorkbenchApp.tsx 中 SHOW_DEV_LLMS_LINK 仍为 true，请先改为 false 再发布'
      );
    }

    const coMain = await git(['checkout', 'main']);
    if (coMain.code !== 0) throw new Error(`切换 main 失败: ${coMain.stderr}`);

    const mergeRes = await git([
      'merge',
      '--no-ff',
      batch.branch_name,
      '-m',
      `release: merge ${batch.branch_name}`,
    ]);
    if (mergeRes.code !== 0) {
      await git(['merge', '--abort']);
      throw new Error(`合并内容分支到 main 产生冲突，已自动中止: ${mergeRes.stderr}`);
    }

    const pushRes = await git(['push', 'origin', 'main']);
    if (pushRes.code !== 0) {
      throw new Error(`推送 origin/main 失败（本地已合入，请手动核查）: ${pushRes.stderr}`);
    }

    // Auto-delete merged local content/* branch to keep repo clean
    if (batch.branch_name.startsWith('content/')) {
      const delRes = await git(['branch', '-d', batch.branch_name]);
      if (delRes.code !== 0) {
        console.warn(`[publisher] Failed to clean merged branch ${batch.branch_name}:`, delRes.stderr);
      }
    }

    const now = nowIso();
    db.query('UPDATE sync_batches SET stage = ?, updated_at = ? WHERE id = ?').run(
      'released_main',
      now,
      batchId
    );

    for (const key of slugs) {
      const [col, slug] = key.split('/');
      if (col && slug) {
        db.query('UPDATE items SET status = ?, updated_at = ? WHERE collection = ? AND slug = ?').run(
          'published',
          now,
          col,
          slug
        );
      }
    }

    // Refresh Studio canonical llms.txt & llms-full.txt to match all published items
    try {
      generateAndWriteLlms();
    } catch (err) {
      console.warn('[publisher] Post-release llms.txt refresh warning:', err);
    }

    const batches = await listSyncBatches();
    return batches.find((b) => b.id === batchId)!;
  });
}
