import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CONTENT_DIR,
  DIST_WEB_DIR,
  HOST,
  LAB_ICONS_DIR,
  META_CASE_ARCHIVE_DIR,
  META_CASE_SEED_PATH,
  PORT,
  SCHEMA_DIR,
  TARGET_SITE_REPO,
  assertInside,
  buildAugmentedPath,
  ensureRuntimeDirs,
  readReservedQueue,
  readSkillsRegistry,
  resolveAgyBin,
} from './config';
import {
  CategoryError,
  computeBacklinks,
  countIntakeQueueStats,
  createCategory,
  deleteCategory,
  enqueueIntakeItems,
  ensureCategoryExists,
  getDb,
  getItemBySlug,
  listCategories,
  listIntakeQueue,
  listItems,
  nowIso,
  renameCategory,
  reorderCategories,
  seedCategoriesIfNeeded,
  seedIntakeQueueIfEmpty,
  updateIntakeQueueStatus,
  upsertItem,
  validateCategoryName,
  type ItemRow,
  type JobRow,
} from './db';
import {
  COLLECTIONS,
  FrontmatterSchema,
  ITEM_STATUSES,
  getItemDir,
  normalizeTaxonomy,
  parseMdx,
  scanItemAssets,
  serializeMdx,
  slugify,
  type CollectionType,
  type ItemStatus,
} from './schema';
import { runItemQa } from './qa';
import { cancelJob, recoverOrphanedJobs, startAgentJob, subscribeJob } from './agy-runner';
import {
  buildEvolutionDigest,
  createManualProposal,
  dismissProposal,
  dismissProposalIds,
  getSkillOverview,
  listEvolutionProposals,
  listPromotionTasks,
  recoverOrphanedPromotingProposals,
  rollbackProposal,
  startPromoteCluster,
  startPromoteProposal,
  subscribePromotionTasks,
} from './evolution';
import {
  deletePendingBatch,
  getRepoStatus,
  listSyncBatches,
  pushContentBranchOnly,
  releaseBatchToMain,
  syncApprovedToContentBranch,
} from './publisher';
import { generateAndWriteLlms } from './llms';
import {
  LabError,
  createLabSlide,
  deleteLabSlide,
  getLabSlidesResponse,
  reorderLabSlides,
  resetLabSlidesFromSite,
  saveLabSlideIcon,
  seedLabSlidesIfNeeded,
  setLabSlideVisibility,
  updateLabSlide,
} from './lab';
import {
  SITE_DIST_DIR,
  SiteVerifyError,
  invalidateSiteVerifyCache,
  rebuildLocalSiteDist,
  updateSiteVerificationSettings,
  verifyLiveSite,
} from './site-verifier';

ensureRuntimeDirs();
getDb();
seedCategoriesIfNeeded();
seedIntakeQueueIfEmpty(readReservedQueue()?.items);
seedLabSlidesIfNeeded();
const recoveredOrphans = recoverOrphanedPromotingProposals();
if (recoveredOrphans > 0) {
  console.log(`Recovered ${recoveredOrphans} orphaned promoting proposal(s) back to pending.`);
}
const recoveredJobs = recoverOrphanedJobs();
if (recoveredJobs.recoveredJobs > 0 || recoveredJobs.recoveredItems > 0) {
  console.log(
    `Recovered ${recoveredJobs.recoveredJobs} orphaned job(s) and ${recoveredJobs.recoveredItems} stuck item(s).`
  );
}
try {
  generateAndWriteLlms();
} catch (err) {
  console.warn('[meon-studio/llms] Initial generation skipped:', err);
}

const ALLOWED_HOSTS = new Set([
  `127.0.0.1:${PORT}`,
  `localhost:${PORT}`,
  '127.0.0.1:4390',
  'localhost:4390',
  '127.0.0.1:5173',
  'localhost:5173',
]);
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  'http://127.0.0.1:4390',
  'http://localhost:4390',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
]);

function checkCsrfGuard(req: Request): Response | null {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return null;
  }
  const host = (req.headers.get('host') || '').trim().toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    return errorJson(`非法 Host 头（${host || 'missing'}），仅允许本机回环访问`, 403);
  }
  const origin = req.headers.get('origin');
  if (origin) {
    if (origin === 'null' || !ALLOWED_ORIGINS.has(origin.toLowerCase())) {
      return errorJson(`跨站请求被拦截（Origin: ${origin}）`, 403);
    }
  }
  const referer = req.headers.get('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin.toLowerCase();
      if (!ALLOWED_ORIGINS.has(refOrigin)) {
        return errorJson(`跨站请求被拦截（Referer: ${refOrigin}）`, 403);
      }
    } catch {
      return errorJson('跨站请求被拦截（无效 Referer）', 403);
    }
  }
  return null;
}

const AGY_VERSION_TTL_MS = 5 * 60 * 1000;
let cachedAgyVersion: { value: string | null; checkedAt: number } | null = null;

async function getCachedAgyVersion(): Promise<string | null> {
  const agyPath = resolveAgyBin();
  if (!agyPath) {
    cachedAgyVersion = { value: null, checkedAt: Date.now() };
    return null;
  }
  const now = Date.now();
  if (cachedAgyVersion && now - cachedAgyVersion.checkedAt < AGY_VERSION_TTL_MS) {
    return cachedAgyVersion.value;
  }
  let version: string | null = null;
  try {
    const p = Bun.spawn([agyPath, '--version'], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, PATH: buildAugmentedPath() },
    });
    const out = await new Response(p.stdout).text();
    await p.exited;
    const m = out.match(/\b(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)\b/i);
    version = m ? m[1] : null;
  } catch {
    version = null;
  }
  cachedAgyVersion = { value: version, checkedAt: now };
  return version;
}

function writeFileAtomic(filePath: string, content: string) {
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function resolveTaxonomyForSave(name: string): string {
  if (listCategories().some((c) => c.name === name)) {
    return name;
  }
  return normalizeTaxonomy(name) ?? name;
}

function syncMdxTaxonomy(
  collection: CollectionType,
  slug: string,
  nextTaxonomy: string | null,
  fallback?: { title: string; summary: string }
): void {
  const mdxPath = path.join(getItemDir(collection, slug), 'index.mdx');
  if (!fs.existsSync(mdxPath)) return;
  try {
    const prev = parseMdx(fs.readFileSync(mdxPath, 'utf8'));
    if (prev.parseError) return;
    const nextFm: Record<string, unknown> = {
      ...prev.data,
      collection,
      slug,
    };
    if (fallback) {
      if (!nextFm.title) nextFm.title = fallback.title;
      if (!nextFm.summary) nextFm.summary = fallback.summary;
    }
    if (nextTaxonomy) {
      nextFm.taxonomy = nextTaxonomy;
    } else {
      delete nextFm.taxonomy;
    }
    const validated = FrontmatterSchema.safeParse(nextFm);
    if (validated.success) {
      writeFileAtomic(mdxPath, serializeMdx(validated.data, prev.body));
    }
  } catch (err) {
    console.warn(
      `[meon-studio/categories] Failed to sync index.mdx taxonomy for ${collection}/${slug}:`,
      err
    );
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorJson(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function serializeItemRow(row: ItemRow) {
  const coverExists = fs.existsSync(path.join(getItemDir(row.collection, row.slug), 'cover.jpg'));
  return {
    id: row.id,
    collection: row.collection,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    taxonomy: row.taxonomy,
    affiliate: row.affiliate,
    date: row.date_label,
    summary: row.summary,
    tags: JSON.parse(row.tags_json || '[]'),
    legacySlugs: JSON.parse(row.legacy_slugs_json || '[]'),
    relations: JSON.parse(row.relations_json || '[]'),
    extra: JSON.parse(row.extra_json || '{}'),
    status: row.status,
    hasPreview: Boolean(row.has_preview),
    previewUrl: row.has_preview
      ? `/preview/${row.collection}/${row.slug}/${row.preview_entry || 'index.html'}`
      : null,
    coverUrl: coverExists ? `/preview/${row.collection}/${row.slug}/cover.jpg` : null,
    assetCount: row.asset_count,
    qaPassed: row.qa_passed === null ? null : Boolean(row.qa_passed),
    qaReport: row.qa_report_json ? JSON.parse(row.qa_report_json) : null,
    lastConversationId: row.last_conversation_id,
    sourceOrigin: row.source_origin,
    reviewNote: row.review_note,
    displayOrder: row.display_order ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isValidCollection(c: string): c is CollectionType {
  return (COLLECTIONS as readonly string[]).includes(c);
}

function renderMissingDistHtml(routeLabel: string): Response {
  const html = `<!doctype html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>本地正式站尚未构建 — Meon Studio</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      background: #f6f6f7;
      color: #18181b;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #111113; color: #f4f4f5; }
      .box { background: #18181b; border-color: rgba(255,255,255,0.1); }
      .desc { color: #a1a1aa; }
      code { background: rgba(255,255,255,0.08); }
    }
    .box {
      max-width: 440px;
      padding: 24px 28px;
      border-radius: 12px;
      background: #ffffff;
      border: 1px solid rgba(0,0,0,0.08);
      text-align: center;
    }
    h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
    .desc { margin: 0; font-size: 13px; line-height: 1.6; color: #52525b; }
    code { padding: 2px 6px; border-radius: 4px; background: rgba(0,0,0,0.06); font-size: 12px; }
  </style>
</head>
<body>
  <div class="box">
    <h1>本地正式站预览尚未就绪</h1>
    <p class="desc">未找到 ${routeLabel} 对应的静态产物（<code>&lt;TARGET_SITE_REPO&gt;/site/dist</code>）。请在上方点击「重建本地正式站」，或在目标站点 <code>site/</code> 目录运行 <code>bun run build</code> 后刷新。</p>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

const SITE_PUBLIC_LAB_ICONS_DIR = path.join(TARGET_SITE_REPO, 'site', 'public', 'media', 'lab');

function serveLabMediaAsset(relName: string): Response | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(relName);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return new Response('Forbidden', { status: 403 });
  }
  const segments = decoded.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    return new Response('Forbidden', { status: 403 });
  }

  // 1. Prefer locally uploaded icons in Studio's LAB_ICONS_DIR (instant preview without cache)
  if (fs.existsSync(LAB_ICONS_DIR)) {
    let localPath: string;
    try {
      localPath = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, ...segments));
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
    if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
      const realRoot = fs.realpathSync(LAB_ICONS_DIR);
      const realTarget = fs.realpathSync(localPath);
      if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(Bun.file(localPath), {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }

  // 2. Fallback to compiled site/dist/media/lab/*
  const distRes = serveSiteDistAsset(`media/lab/${decoded}`);
  if (distRes) return distRes;

  // 3. Final read-only fallback to site/public/media/lab/* when site/dist is not yet built
  if (fs.existsSync(SITE_PUBLIC_LAB_ICONS_DIR)) {
    let pubPath: string;
    try {
      pubPath = assertInside(
        SITE_PUBLIC_LAB_ICONS_DIR,
        path.join(SITE_PUBLIC_LAB_ICONS_DIR, ...segments)
      );
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
    if (fs.existsSync(pubPath) && fs.statSync(pubPath).isFile()) {
      const realRoot = fs.realpathSync(SITE_PUBLIC_LAB_ICONS_DIR);
      const realTarget = fs.realpathSync(pubPath);
      if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(Bun.file(pubPath), {
        headers: { 'Cache-Control': 'no-cache' },
      });
    }
  }

  return null;
}

function serveSiteDistAsset(relPath: string): Response | null {
  if (!fs.existsSync(SITE_DIST_DIR)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(relPath);
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return new Response('Forbidden', { status: 403 });
  }
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    return new Response('Forbidden', { status: 403 });
  }

  let fullPath: string;
  try {
    fullPath = assertInside(SITE_DIST_DIR, path.join(SITE_DIST_DIR, ...segments));
  } catch {
    return new Response('Forbidden', { status: 403 });
  }

  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
    try {
      fullPath = assertInside(SITE_DIST_DIR, path.join(fullPath, 'index.html'));
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
  }

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return null;
  }

  const realRoot = fs.realpathSync(SITE_DIST_DIR);
  const realTarget = fs.realpathSync(fullPath);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    return new Response('Forbidden', { status: 403 });
  }

  const lower = fullPath.toLowerCase();
  const isHtml = lower.endsWith('.html') || lower.endsWith('.htm');
  const isTxt = lower.endsWith('.txt');
  const headers: Record<string, string> = {
    'Cache-Control': isHtml ? 'no-store' : 'no-cache',
  };
  if (isHtml) {
    headers['Content-Type'] = 'text/html; charset=utf-8';
  } else if (isTxt) {
    headers['Content-Type'] = 'text/plain; charset=utf-8';
  }

  return new Response(Bun.file(fullPath), { headers });
}

const IDLE_TTL_MS = Math.max(0, Number(process.env.MEON_STUDIO_IDLE_TTL_MS || 0));
const TEARDOWN_GRACE_MS = Math.max(
  0,
  Number(process.env.MEON_STUDIO_TEARDOWN_GRACE_MS || 60_000)
);
let lastActivityAt = Date.now();
let teardownRequestedAt: number | null = null;
let activeSseClients = 0;
let shuttingDown = false;
let lifecycleTimer: ReturnType<typeof setInterval> | null = null;

function getActiveWorkCounts() {
  const db = getDb();
  const activeJobs =
    db
      .query<{ cnt: number }, []>(
        "SELECT COUNT(*) as cnt FROM jobs WHERE status IN ('queued', 'running')"
      )
      .get()?.cnt ?? 0;
  const activePromoting =
    db
      .query<{ cnt: number }, []>(
        "SELECT COUNT(*) as cnt FROM evolution_proposals WHERE status = 'promoting'"
      )
      .get()?.cnt ?? 0;
  return { activeJobs, activePromoting };
}

function touchActivity() {
  lastActivityAt = Date.now();
  teardownRequestedAt = null;
}

function trackSseClient(): () => void {
  activeSseClients += 1;
  touchActivity();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSseClients = Math.max(0, activeSseClients - 1);
    lastActivityAt = Date.now();
  };
}

function shutdownServer(reason: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (lifecycleTimer) clearInterval(lifecycleTimer);
  console.log(`Meon Studio shutting down (${reason})`);
  try {
    void server.stop(true);
  } catch {
    // ignore
  }
  setTimeout(() => process.exit(0), 50).unref?.();
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: 255,
  async fetch(req) {
    const csrfBlocked = checkCsrfGuard(req);
    if (csrfBlocked) return csrfBlocked;

    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method;
    const isHealthProbe =
      pathname === '/api/health' && method === 'GET' && url.searchParams.get('probe') === '1';
    const isTeardownReq = pathname === '/api/runtime/teardown' && method === 'POST';
    if (!isHealthProbe && !isTeardownReq) {
      touchActivity();
    }

    try {
      // ===== Runtime Lifecycle =====
      if (isTeardownReq) {
        const { activeJobs, activePromoting } = getActiveWorkCounts();
        teardownRequestedAt = Date.now();
        const busy = activeJobs > 0 || activePromoting > 0 || activeSseClients > 0;
        return json({
          ok: true,
          scheduled: true,
          busy,
          graceMs: TEARDOWN_GRACE_MS,
          activeJobsCount: activeJobs,
          activePromotingCount: activePromoting,
          activeSseClients,
        });
      }

      // ===== Health & Meta =====
      if (pathname === '/api/health' && method === 'GET') {
        const db = getDb();
        const counts = db
          .query<{ collection: string; status: string; cnt: number }, []>(
            'SELECT collection, status, COUNT(*) as cnt FROM items GROUP BY collection, status'
          )
          .all();
        const pendingEvo = db
          .query<{ cnt: number }, []>(
            "SELECT COUNT(*) as cnt FROM evolution_proposals WHERE status = 'pending'"
          )
          .get()?.cnt ?? 0;
        const { activeJobs, activePromoting } = getActiveWorkCounts();

        const agyVersion = await getCachedAgyVersion();
        const queueStats = countIntakeQueueStats();
        const categories = listCategories();

        return json({
          ok: true,
          studio: 'meon-studio',
          bind: `${HOST}:${PORT}`,
          agyAvailable: Boolean(resolveAgyBin()),
          agyVersion,
          counts,
          pendingEvolutionCount: pendingEvo,
          activeJobsCount: activeJobs,
          activePromotingCount: activePromoting,
          activeSseClients,
          idleTtlMs: IDLE_TTL_MS,
          lastActivityAt,
          teardownScheduled: teardownRequestedAt !== null,
          reservedQueueCount: queueStats.pending,
          pendingTranslateCount: queueStats.pending,
          reservedQueueTotal: queueStats.total,
          reservedQueueConverted: queueStats.converted,
          categories,
          taxonomies: categories.map((c) => c.name),
          statuses: ITEM_STATUSES,
          collections: COLLECTIONS,
          registry: readSkillsRegistry(),
        });
      }

      // ===== Unified Content Categories =====
      if (pathname === '/api/categories' && method === 'GET') {
        return json({ categories: listCategories() });
      }

      if (pathname === '/api/categories' && method === 'POST') {
        const body = (await req.json().catch(() => ({}))) as { name?: unknown };
        const check = validateCategoryName(body.name);
        if (!check.ok) return errorJson(check.error, 400);
        const category = createCategory(check.name);
        return json({ category, categories: listCategories() }, 201);
      }

      if (pathname === '/api/categories/reorder' && method === 'PATCH') {
        const body = (await req.json().catch(() => ({}))) as { names?: unknown };
        if (!Array.isArray(body.names)) {
          return errorJson('请提供有效的分类排序列表 names', 400);
        }
        const categories = reorderCategories(body.names.map((x) => String(x)));
        return json({ categories });
      }

      const categoryMatch = pathname.match(/^\/api\/categories\/([^/]+)$/);
      if (categoryMatch) {
        let categoryName: string;
        try {
          categoryName = decodeURIComponent(categoryMatch[1]);
        } catch {
          return errorJson('分类名称编码无效', 400);
        }

        if (method === 'PATCH') {
          const body = (await req.json().catch(() => ({}))) as { newName?: unknown };
          const check = validateCategoryName(body.newName);
          if (!check.ok) return errorJson(check.error, 400);
          const result = renameCategory(categoryName, check.name);
          for (const item of result.affectedItems) {
            syncMdxTaxonomy(item.collection, item.slug, check.name, item);
          }
          try {
            generateAndWriteLlms();
          } catch {}
          return json({
            categories: result.categories,
            updatedItems: result.updatedItems,
          });
        }

        if (method === 'DELETE') {
          const result = deleteCategory(categoryName);
          for (const item of result.affectedItems) {
            syncMdxTaxonomy(item.collection, item.slug, null, item);
          }
          try {
            generateAndWriteLlms();
          } catch {}
          return json({
            categories: result.categories,
            movedToUncategorized: result.movedToUncategorized,
          });
        }
      }

      if (pathname === '/api/intake-queue' && method === 'GET') {
        const items = listIntakeQueue();
        const legacy = readReservedQueue();
        return json({
          items,
          metaCaseStudySeed: legacy?.metaCaseStudySeed ?? null,
          policy: legacy?.policy ?? null,
        });
      }

      if (pathname === '/api/intake-queue' && method === 'POST') {
        const body = (await req.json()) as
          | { items: Parameters<typeof enqueueIntakeItems>[0] }
          | Parameters<typeof enqueueIntakeItems>[0][number];
        const list = 'items' in body && Array.isArray(body.items) ? body.items : [body as Parameters<typeof enqueueIntakeItems>[0][number]];
        const valid = list.filter((x) => x && typeof x.name === 'string' && x.name.trim());
        if (valid.length === 0) return errorJson('请提供至少一条带名称的待转译素材');
        const ids = enqueueIntakeItems(valid);
        return json({ ok: true, ids, items: listIntakeQueue() }, 201);
      }

      const queueItemMatch = pathname.match(/^\/api\/intake-queue\/([^/]+)$/);
      if (queueItemMatch && method === 'DELETE') {
        const id = decodeURIComponent(queueItemMatch[1]);
        updateIntakeQueueStatus(id, 'dismissed');
        return json({ ok: true, id });
      }

      if (pathname === '/api/meta-case' && method === 'GET') {
        const seedMarkdown = fs.existsSync(META_CASE_SEED_PATH)
          ? fs.readFileSync(META_CASE_SEED_PATH, 'utf8')
          : null;
        const archiveFiles = fs.existsSync(META_CASE_ARCHIVE_DIR)
          ? fs.readdirSync(META_CASE_ARCHIVE_DIR).filter((f) => !f.startsWith('.'))
          : [];
        return json({
          seedPath: META_CASE_SEED_PATH,
          archiveDir: META_CASE_ARCHIVE_DIR,
          seedMarkdown,
          archiveFiles,
        });
      }

      if (pathname === '/api/schema' && method === 'GET') {
        const raw = fs.readFileSync(path.join(SCHEMA_DIR, 'content.schema.json'), 'utf8');
        return new Response(raw, {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }

      // ===== Items List & Create =====
      if (pathname === '/api/items' && method === 'GET') {
        const col = url.searchParams.get('collection') || undefined;
        const status = url.searchParams.get('status') || undefined;
        const taxonomy = url.searchParams.get('taxonomy') || undefined;
        const q = url.searchParams.get('q') || undefined;

        const rows = listItems({
          collection: col && isValidCollection(col) ? col : undefined,
          status: status && (ITEM_STATUSES as readonly string[]).includes(status) ? (status as ItemStatus) : undefined,
          taxonomy: taxonomy || undefined,
          q: q || undefined,
        });
        return json({ items: rows.map(serializeItemRow) });
      }

      if (pathname === '/api/items' && method === 'POST') {
        const body = (await req.json()) as {
          collection: CollectionType;
          slug?: string;
          title: string;
          subtitle?: string;
          taxonomy?: string;
          affiliate?: string;
          date?: string;
          summary: string;
          tags?: string[];
          mdxBody?: string;
          vibeCode?: string;
          opensource?: Record<string, unknown>;
          article?: Record<string, unknown>;
        };

        if (!isValidCollection(body.collection)) {
          return errorJson('无效的内容轨道');
        }
        const slug = slugify(body.slug || body.title) || `item-${Date.now()}`;
        if (getItemBySlug(body.collection, slug)) {
          return errorJson(`该轨道下已存在相同 Slug: ${slug}`, 409);
        }

        let normalizedTaxonomy: string | undefined;
        if (typeof body.taxonomy === 'string' && body.taxonomy.trim()) {
          const trimmedTax = body.taxonomy.trim();
          if (trimmedTax === '__uncategorized__' || trimmedTax === '未分类') {
            normalizedTaxonomy = undefined;
          } else {
            const check = validateCategoryName(trimmedTax);
            if (!check.ok) return errorJson(check.error, 400);
            normalizedTaxonomy = resolveTaxonomyForSave(check.name);
          }
        }

        const parsed = FrontmatterSchema.safeParse({
          collection: body.collection,
          slug,
          title: body.title,
          subtitle: body.subtitle || undefined,
          taxonomy: normalizedTaxonomy,
          affiliate: body.affiliate || undefined,
          date: body.date || new Date().toISOString().slice(0, 7),
          summary: body.summary,
          tags: body.tags || [],
          opensource: body.opensource,
          article: body.article,
          vibe: body.collection === 'vibe' ? { runtime: 'html', entry: 'index.html', dependencies: [] } : undefined,
        });
        if (!parsed.success) {
          return errorJson(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'));
        }

        if (parsed.data.taxonomy) {
          ensureCategoryExists(parsed.data.taxonomy);
        }

        const dir = getItemDir(body.collection, slug);
        fs.mkdirSync(dir, { recursive: true });
        const mdxText = serializeMdx(
          parsed.data,
          body.mdxBody?.trim() || `## 概述\n\n${parsed.data.summary}`
        );
        fs.writeFileSync(path.join(dir, 'index.mdx'), mdxText, 'utf8');

        let hasPreview = false;
        if (body.collection === 'vibe') {
          const starterHtml =
            body.vibeCode?.trim() ||
            `<!DOCTYPE html>\n<html lang="zh-Hans"><head><meta charset="UTF-8" /><title>${parsed.data.title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0f10;color:#f4f4f5;font-family:-apple-system,PingFang SC,sans-serif;}</style></head><body><div><h2>${parsed.data.title}</h2><p>${parsed.data.summary}</p></div></body></html>`;
          fs.writeFileSync(path.join(dir, 'index.html'), starterHtml, 'utf8');
          hasPreview = true;
        }

        const qa = await runItemQa(body.collection, slug);
        const row = upsertItem({
          id: crypto.randomUUID(),
          collection: body.collection,
          slug,
          title: parsed.data.title,
          subtitle: parsed.data.subtitle ?? null,
          taxonomy: parsed.data.taxonomy ?? null,
          affiliate: parsed.data.affiliate ?? null,
          date_label: parsed.data.date ?? null,
          summary: parsed.data.summary,
          tags: parsed.data.tags,
          legacySlugs: parsed.data.legacySlugs,
          relations: parsed.data.relations,
          extra: {
            vibe: parsed.data.vibe,
            opensource: parsed.data.opensource,
            article: parsed.data.article,
          },
          status: 'draft',
          hasPreview,
          previewEntry: hasPreview ? 'index.html' : null,
          assetCount: 0,
          qaPassed: qa.passed,
          qaReport: qa,
          sourceOrigin: 'studio-manual',
        });

        return json({ item: serializeItemRow(row) }, 201);
      }

      // ===== Batch Status Update =====
      if (pathname === '/api/items/batch-status' && method === 'PATCH') {
        const payload = (await req.json()) as {
          items?: Array<{ collection: CollectionType; slug: string }>;
          status?: ItemStatus;
          reviewNote?: string;
        };
        if (!payload.status || !(ITEM_STATUSES as readonly string[]).includes(payload.status)) {
          return errorJson('无效的状态值');
        }
        const targets = Array.isArray(payload.items) ? payload.items : [];
        if (targets.length === 0) return errorJson('请至少选择 1 篇内容');

        const db = getDb();
        const now = nowIso();
        let updatedCount = 0;
        const tx = db.transaction(() => {
          const stmt = db.query(
            'UPDATE items SET status = ?, review_note = COALESCE(?, review_note), updated_at = ? WHERE collection = ? AND slug = ?'
          );
          for (const t of targets) {
            if (!t?.collection || !isValidCollection(t.collection) || !t.slug) continue;
            const res = stmt.run(payload.status!, payload.reviewNote ?? null, now, t.collection, t.slug);
            updatedCount += res.changes;
          }
        });
        tx();
        try { generateAndWriteLlms(); } catch {}
        return json({ ok: true, updatedCount });
      }

      // ===== Display Order Reorder / Reset =====
      if (pathname === '/api/items/reorder' && method === 'PATCH') {
        const payload = (await req.json()) as {
          items?: Array<{ collection: CollectionType; slug: string }>;
          reset?: boolean;
          collections?: CollectionType[];
          status?: ItemStatus;
        };
        const db = getDb();
        const now = nowIso();
        let updatedCount = 0;

        if (payload.reset) {
          const targetStatus: ItemStatus =
            payload.status && (ITEM_STATUSES as readonly string[]).includes(payload.status)
              ? payload.status
              : 'published';
          const cols =
            Array.isArray(payload.collections) && payload.collections.length > 0
              ? payload.collections.filter((c) => isValidCollection(c))
              : [...COLLECTIONS];
          const placeholders = cols.map(() => '?').join(', ');
          const rows = db
            .query<ItemRow, string[]>(
              `SELECT * FROM items WHERE status = ? AND collection IN (${placeholders})`
            )
            .all(targetStatus, ...cols);

          const tx = db.transaction(() => {
            const stmt = db.query(
              'UPDATE items SET display_order = NULL, extra_json = ?, updated_at = ? WHERE id = ?'
            );
            for (const row of rows) {
              let extra: Record<string, unknown> = {};
              try {
                extra = JSON.parse(row.extra_json || '{}') as Record<string, unknown>;
              } catch {}
              delete extra.sortOrder;
              stmt.run(JSON.stringify(extra), now, row.id);
              updatedCount++;
            }
          });
          tx();

          for (const row of rows) {
            const mdxPath = path.join(getItemDir(row.collection, row.slug), 'index.mdx');
            if (fs.existsSync(mdxPath)) {
              try {
                const prev = parseMdx(fs.readFileSync(mdxPath, 'utf8'));
                const nextFm = { ...prev.data, collection: row.collection, slug: row.slug } as Record<string, unknown>;
                delete nextFm.sortOrder;
                const validated = FrontmatterSchema.safeParse(nextFm);
                if (validated.success) {
                  writeFileAtomic(mdxPath, serializeMdx(validated.data, prev.body));
                }
              } catch {}
            }
          }
          try { generateAndWriteLlms(); } catch {}
          return json({ ok: true, updatedCount });
        }

        const targets = Array.isArray(payload.items) ? payload.items : [];
        if (targets.length === 0) return errorJson('排序列表不能为空');

        const resolvedRows: Array<{ row: ItemRow; order: number }> = [];
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (!t?.collection || !isValidCollection(t.collection) || !t.slug) {
            return errorJson(`排序参数无效（第 ${i + 1} 项）`);
          }
          const existing = getItemBySlug(t.collection, t.slug);
          if (!existing) continue;
          resolvedRows.push({ row: existing, order: resolvedRows.length + 1 });
        }

        const tx = db.transaction(() => {
          const stmt = db.query(
            'UPDATE items SET display_order = ?, extra_json = ?, updated_at = ? WHERE id = ?'
          );
          for (const { row, order } of resolvedRows) {
            let extra: Record<string, unknown> = {};
            try {
              extra = JSON.parse(row.extra_json || '{}') as Record<string, unknown>;
            } catch {}
            extra.sortOrder = order;
            stmt.run(order, JSON.stringify(extra), now, row.id);
            updatedCount++;
          }
        });
        tx();

        for (const { row, order } of resolvedRows) {
          const mdxPath = path.join(getItemDir(row.collection, row.slug), 'index.mdx');
          if (fs.existsSync(mdxPath)) {
            try {
              const prev = parseMdx(fs.readFileSync(mdxPath, 'utf8'));
              const nextFm = {
                ...prev.data,
                sortOrder: order,
                collection: row.collection,
                slug: row.slug,
              };
              const validated = FrontmatterSchema.safeParse(nextFm);
              if (validated.success) {
                fs.writeFileSync(mdxPath, serializeMdx(validated.data, prev.body), 'utf8');
              }
            } catch {}
          }
        }

        try { generateAndWriteLlms(); } catch {}
        return json({ ok: true, updatedCount });
      }

      // ===== Single Item Detail / Update / Status / QA / Code =====
      const itemMatch = pathname.match(/^\/api\/items\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/);
      if (itemMatch) {
        const [, rawCol, rawSlug, subAction] = itemMatch;
        if (!isValidCollection(rawCol)) return errorJson('无效的内容轨道');
        const slug = decodeURIComponent(rawSlug);
        const existing = getItemBySlug(rawCol, slug);
        if (!existing) return errorJson('内容条目不存在', 404);
        const itemDir = getItemDir(rawCol, slug);

        if (!subAction && method === 'GET') {
          const mdxPath = path.join(itemDir, 'index.mdx');
          const rawMdx = fs.existsSync(mdxPath) ? fs.readFileSync(mdxPath, 'utf8') : '';
          const { data, body } = parseMdx(rawMdx);
          const assets = scanItemAssets(itemDir);
          const backlinks = computeBacklinks(rawCol, slug);
          const vibeCode =
            rawCol === 'vibe' && fs.existsSync(path.join(itemDir, 'index.html'))
              ? fs.readFileSync(path.join(itemDir, 'index.html'), 'utf8')
              : null;
          const db = getDb();
          const relatedProposals = db
            .query('SELECT * FROM evolution_proposals WHERE source_slug = ? ORDER BY created_at DESC')
            .all(slug);
          const recentJobs = db
            .query<JobRow, [string]>(
              'SELECT * FROM jobs WHERE target_slug = ? ORDER BY created_at DESC LIMIT 8'
            )
            .all(slug);

          return json({
            item: serializeItemRow(existing),
            frontmatter: data,
            mdxBody: body,
            rawMdx,
            vibeCode,
            assets,
            backlinks,
            relatedProposals,
            recentJobs,
          });
        }

        if (!subAction && method === 'PUT') {
          const payload = (await req.json()) as {
            frontmatter?: Record<string, unknown>;
            mdxBody?: string;
            vibeCode?: string;
            reviewNote?: string;
          };

          const mdxPath = path.join(itemDir, 'index.mdx');
          const prevRaw = fs.existsSync(mdxPath) ? fs.readFileSync(mdxPath, 'utf8') : '';
          const prev = parseMdx(prevRaw);

          const nextFmInput: Record<string, unknown> = {
            ...prev.data,
            ...(payload.frontmatter || {}),
            collection: rawCol,
            slug,
          };

          if (
            nextFmInput.taxonomy === null ||
            nextFmInput.taxonomy === undefined ||
            (typeof nextFmInput.taxonomy === 'string' &&
              (!nextFmInput.taxonomy.trim() ||
                nextFmInput.taxonomy.trim() === '__uncategorized__' ||
                nextFmInput.taxonomy.trim() === '未分类'))
          ) {
            delete nextFmInput.taxonomy;
          } else if (typeof nextFmInput.taxonomy === 'string') {
            const check = validateCategoryName(nextFmInput.taxonomy);
            if (!check.ok) return errorJson(check.error, 400);
            nextFmInput.taxonomy = resolveTaxonomyForSave(check.name);
          }

          const validated = FrontmatterSchema.safeParse(nextFmInput);
          if (!validated.success) {
            return errorJson(
              validated.error.issues.map((i) => `${i.path.join('.') || 'meta'}: ${i.message}`).join('；')
            );
          }

          if (validated.data.taxonomy) {
            ensureCategoryExists(validated.data.taxonomy);
          }

          const nextBody = payload.mdxBody !== undefined ? payload.mdxBody : prev.body;
          writeFileAtomic(mdxPath, serializeMdx(validated.data, nextBody));

          let hasPreview = Boolean(existing.has_preview);
          if (rawCol === 'vibe' && payload.vibeCode !== undefined) {
            writeFileAtomic(path.join(itemDir, 'index.html'), payload.vibeCode);
            hasPreview = true;
          }

          const assets = scanItemAssets(itemDir);
          const qa = await runItemQa(rawCol, slug);

          let prevExtra: Record<string, unknown> = {};
          try {
            prevExtra = JSON.parse(existing.extra_json || '{}') as Record<string, unknown>;
          } catch {}

          const updated = upsertItem({
            id: existing.id,
            collection: rawCol,
            slug,
            title: validated.data.title,
            subtitle: validated.data.subtitle ?? null,
            taxonomy: validated.data.taxonomy ?? null,
            affiliate: validated.data.affiliate ?? null,
            date_label: validated.data.date ?? null,
            summary: validated.data.summary,
            tags: validated.data.tags,
            legacySlugs: validated.data.legacySlugs,
            relations: validated.data.relations,
            extra: {
              ...prevExtra,
              disclosure: validated.data.disclosure,
              featured: validated.data.featured,
              sortOrder: validated.data.sortOrder ?? (existing.display_order ?? undefined),
              subMode: validated.data.subMode,
              role: validated.data.role,
              outcome: validated.data.outcome,
              stage: validated.data.stage,
              series: validated.data.series,
              brandTokens: validated.data.brandTokens,
              vibe: validated.data.vibe,
              opensource: validated.data.opensource,
              article: validated.data.article,
            },
            displayOrder: validated.data.sortOrder ?? existing.display_order ?? null,
            preserveStatus: true,
            hasPreview,
            previewEntry: hasPreview ? existing.preview_entry || 'index.html' : null,
            assetCount: assets.length,
            qaPassed: qa.passed,
            qaReport: qa,
            reviewNote: payload.reviewNote !== undefined ? payload.reviewNote : existing.review_note,
          });

          try { generateAndWriteLlms(); } catch {}
          return json({ item: serializeItemRow(updated), qa });
        }

        if (!subAction && method === 'DELETE') {
          const trashDir = path.join(path.dirname(CONTENT_DIR), 'trash');
          fs.mkdirSync(trashDir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const trashPath = path.join(trashDir, `${stamp}-${rawCol}-${slug}`);
          if (fs.existsSync(itemDir)) {
            fs.renameSync(itemDir, trashPath);
          }
          const db = getDb();
          const now = nowIso();
          db.query('DELETE FROM items WHERE id = ?').run(existing.id);
          db.query(
            "UPDATE intake_queue SET status = 'pending', converted_collection = NULL, converted_slug = NULL, updated_at = ? WHERE converted_collection = ? AND converted_slug = ?"
          ).run(now, rawCol, slug);

          let linkedQueueId: string | null = null;
          if (existing.source_origin?.startsWith('queue:')) {
            linkedQueueId = existing.source_origin.slice(6);
          } else {
            try {
              const ex = JSON.parse(existing.extra_json || '{}') as { queueId?: unknown };
              if (typeof ex.queueId === 'string' && ex.queueId) linkedQueueId = ex.queueId;
            } catch {}
          }
          if (linkedQueueId) {
            db.query(
              "UPDATE intake_queue SET status = 'pending', converted_collection = NULL, converted_slug = NULL, updated_at = ? WHERE id = ?"
            ).run(now, linkedQueueId);
          }

          try { generateAndWriteLlms(); } catch {}
          return json({ ok: true, collection: rawCol, slug, trashPath });
        }

        if (subAction === 'status' && method === 'PATCH') {
          const payload = (await req.json()) as { status: ItemStatus; reviewNote?: string };
          if (!(ITEM_STATUSES as readonly string[]).includes(payload.status)) {
            return errorJson('无效的状态值');
          }
          const db = getDb();
          db.query(
            'UPDATE items SET status = ?, review_note = COALESCE(?, review_note), updated_at = ? WHERE id = ?'
          ).run(payload.status, payload.reviewNote ?? null, nowIso(), existing.id);
          const refreshed = getItemBySlug(rawCol, slug)!;
          try { generateAndWriteLlms(); } catch {}
          return json({ item: serializeItemRow(refreshed) });
        }

        if (subAction === 'featured' && method === 'PATCH') {
          const payload = (await req.json()) as { featured: boolean };
          const nextFeatured = Boolean(payload.featured);
          const extra = JSON.parse(existing.extra_json || '{}') as Record<string, unknown>;
          extra.featured = nextFeatured;

          // Also sync `featured` into index.mdx frontmatter cleanly
          const mdxPath = path.join(itemDir, 'index.mdx');
          if (fs.existsSync(mdxPath)) {
            try {
              const prev = parseMdx(fs.readFileSync(mdxPath, 'utf8'));
              const nextFm = { ...prev.data, featured: nextFeatured, collection: rawCol, slug };
              const validated = FrontmatterSchema.safeParse(nextFm);
              if (validated.success) {
                fs.writeFileSync(mdxPath, serializeMdx(validated.data, prev.body), 'utf8');
              }
            } catch {
              // keep db update authoritative if legacy frontmatter has extra keys
            }
          }

          const db = getDb();
          db.query('UPDATE items SET extra_json = ?, updated_at = ? WHERE id = ?').run(
            JSON.stringify(extra),
            nowIso(),
            existing.id
          );
          const refreshed = getItemBySlug(rawCol, slug)!;
          let llmsMeta: { featuredCount: number; updatedAt: string } | null = null;
          try {
            const exp = generateAndWriteLlms();
            llmsMeta = { featuredCount: exp.featuredCount, updatedAt: exp.updatedAt };
          } catch {}
          return json({ item: serializeItemRow(refreshed), llms: llmsMeta });
        }

        if (subAction === 'taxonomy' && method === 'PATCH') {
          const payload = (await req.json().catch(() => ({}))) as { taxonomy?: string | null };
          let nextTaxonomy: string | null = null;
          if (payload.taxonomy !== null && payload.taxonomy !== undefined) {
            if (typeof payload.taxonomy !== 'string') {
              return errorJson('无效的分类值', 400);
            }
            const trimmed = payload.taxonomy.trim();
            if (!trimmed || trimmed === '__uncategorized__' || trimmed === '未分类') {
              nextTaxonomy = null;
            } else {
              const check = validateCategoryName(trimmed);
              if (!check.ok) return errorJson(check.error, 400);
              nextTaxonomy = resolveTaxonomyForSave(check.name);
            }
          }

          if (nextTaxonomy) {
            ensureCategoryExists(nextTaxonomy);
          }

          const db = getDb();
          db.query('UPDATE items SET taxonomy = ?, updated_at = ? WHERE id = ?').run(
            nextTaxonomy,
            nowIso(),
            existing.id
          );
          syncMdxTaxonomy(rawCol, slug, nextTaxonomy, existing);

          const refreshed = getItemBySlug(rawCol, slug)!;
          try {
            generateAndWriteLlms();
          } catch {}
          return json({
            item: serializeItemRow(refreshed),
            categories: listCategories(),
          });
        }

        if (subAction === 'qa' && method === 'POST') {
          const qa = await runItemQa(rawCol, slug);
          const refreshed = getItemBySlug(rawCol, slug)!;
          return json({ qa, item: serializeItemRow(refreshed) });
        }
      }

      // ===== Agent Jobs (Intake / Revise / Stream / Cancel) =====
      if (pathname === '/api/jobs' && method === 'GET') {
        const db = getDb();
        const jobs = db
          .query<JobRow, []>('SELECT * FROM jobs ORDER BY created_at DESC LIMIT 30')
          .all();
        return json({ jobs });
      }

      if (pathname === '/api/jobs' && method === 'POST') {
        const contentType = req.headers.get('content-type') || '';
        let input: Parameters<typeof startAgentJob>[0];

        if (contentType.includes('multipart/form-data')) {
          const form = await req.formData();
          const collection = String(form.get('collection') || 'works') as CollectionType;
          const kind = String(form.get('kind') || 'create') as 'create' | 'revise';
          const prompt = String(form.get('prompt') || '').trim();
          if (!prompt) return errorJson('请输入需求描述或修订指令');

          const uploadedFiles: Array<{ name: string; data: Uint8Array }> = [];
          for (const file of form.getAll('files')) {
            if (file instanceof File && file.size > 0) {
              uploadedFiles.push({
                name: file.name,
                data: new Uint8Array(await file.arrayBuffer()),
              });
            }
          }

          input = {
            kind,
            collection,
            targetSlug: form.get('targetSlug') ? String(form.get('targetSlug')) : undefined,
            queueItemId: form.get('queueItemId') ? String(form.get('queueItemId')) : undefined,
            skillId: form.get('skillId') ? String(form.get('skillId')) : undefined,
            modelId: form.get('modelId') ? String(form.get('modelId')) : undefined,
            prompt,
            sourcePath: form.get('sourcePath') ? String(form.get('sourcePath')) : undefined,
            resumeConversation: form.get('resumeConversation') === 'true',
            uploadedFiles,
          };
        } else {
          const body = (await req.json()) as Parameters<typeof startAgentJob>[0];
          if (!body.prompt?.trim()) return errorJson('请输入需求描述或修订指令');
          input = body;
        }

        const job = startAgentJob(input);
        return json({ job }, 201);
      }

      const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)(?:\/([^/]+))?$/);
      if (jobMatch) {
        const [, jobId, subAction] = jobMatch;
        const db = getDb();
        const job = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(jobId);
        if (!job) return errorJson('任务不存在', 404);

        if (!subAction && method === 'GET') {
          const events = db
            .query<{ id: number; event_type: string; payload_json: string; created_at: string }, [string]>(
              'SELECT id, event_type, payload_json, created_at FROM job_events WHERE job_id = ? ORDER BY id ASC'
            )
            .all(jobId)
            .map((e) => ({
              id: e.id,
              eventType: e.event_type,
              payload: JSON.parse(e.payload_json),
              createdAt: e.created_at,
            }));
          return json({ job, events });
        }

        if (subAction === 'cancel' && method === 'POST') {
          const killed = cancelJob(jobId);
          return json({ ok: true, killed });
        }

        if (subAction === 'stream' && method === 'GET') {
          const encoder = new TextEncoder();
          const lastEventIdHeader = Number(req.headers.get('last-event-id') || '0') || 0;
          let cleanupJobStream: (() => void) | null = null;
          const stream = new ReadableStream({
            start(controller) {
              const releaseSse = trackSseClient();
              let unsub: (() => void) | null = null;
              let heartbeat: ReturnType<typeof setInterval> | null = null;
              let lastSentId = lastEventIdHeader;
              const cleanup = () => {
                if (heartbeat) {
                  clearInterval(heartbeat);
                  heartbeat = null;
                }
                unsub?.();
                unsub = null;
                releaseSse();
              };
              cleanupJobStream = cleanup;
              const send = (event: string, data: unknown, eventId?: number) => {
                try {
                  const idPrefix = typeof eventId === 'number' && eventId > 0 ? `id: ${eventId}\n` : '';
                  controller.enqueue(
                    encoder.encode(`${idPrefix}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
                  );
                } catch {
                  cleanup();
                }
              };

              // Replay existing events after Last-Event-ID
              const history = db
                .query<{ id: number; event_type: string; payload_json: string; created_at: string }, [string, number]>(
                  'SELECT id, event_type, payload_json, created_at FROM job_events WHERE job_id = ? AND id > ? ORDER BY id ASC'
                )
                .all(jobId, lastSentId);

              for (const h of history) {
                lastSentId = Math.max(lastSentId, h.id);
                send(
                  'job_event',
                  {
                    id: h.id,
                    eventType: h.event_type,
                    payload: JSON.parse(h.payload_json),
                    createdAt: h.created_at,
                  },
                  h.id
                );
              }

              const latest = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(jobId);
              if (latest && ['completed', 'qa_failed', 'failed', 'cancelled'].includes(latest.status)) {
                send('done', { status: latest.status });
                cleanup();
                controller.close();
                return;
              }

              heartbeat = setInterval(() => {
                try {
                  controller.enqueue(encoder.encode(': ping\n\n'));
                } catch {
                  cleanup();
                }
              }, 15_000);

              unsub = subscribeJob(jobId, (ev) => {
                const evData = ev.data as { id?: number; payload?: { status?: string } };
                if (typeof evData?.id === 'number') {
                  if (evData.id <= lastSentId) return;
                  lastSentId = evData.id;
                }
                send('job_event', ev.data, evData?.id);
                if (
                  ev.type === 'status' &&
                  ['completed', 'qa_failed', 'failed', 'cancelled'].includes(
                    evData?.payload?.status || ''
                  )
                ) {
                  send('done', ev.data);
                  cleanup();
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                }
              });

              req.signal.addEventListener('abort', () => {
                cleanup();
                try {
                  controller.close();
                } catch {
                  // ignore
                }
              });
            },
            cancel() {
              cleanupJobStream?.();
            },
          });

          return new Response(stream, {
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
            },
          });
        }
      }

      // ===== Skill Self-Evolution =====
      if (pathname === '/api/skills' && method === 'GET') {
        return json({ skills: getSkillOverview() });
      }

      if (pathname === '/api/evolution/digest' && method === 'GET') {
        return json(buildEvolutionDigest());
      }

      if (pathname === '/api/evolution/tasks/stream' && method === 'GET') {
        const encoder = new TextEncoder();
        let cleanupEvoStream: (() => void) | null = null;
        const stream = new ReadableStream({
          start(controller) {
            const releaseSse = trackSseClient();
            let unsub: (() => void) | null = null;
            let heartbeat: ReturnType<typeof setInterval> | null = null;
            const cleanup = () => {
              if (heartbeat) {
                clearInterval(heartbeat);
                heartbeat = null;
              }
              unsub?.();
              unsub = null;
              releaseSse();
            };
            cleanupEvoStream = cleanup;
            const send = (event: string, data: unknown) => {
              try {
                controller.enqueue(
                  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
                );
              } catch {
                cleanup();
              }
            };
            send('snapshot', { tasks: listPromotionTasks() });
            heartbeat = setInterval(() => {
              try {
                controller.enqueue(encoder.encode(': ping\n\n'));
              } catch {
                cleanup();
              }
            }, 15_000);
            unsub = subscribePromotionTasks((ev) => {
              send(ev.type, ev.task);
            });
            req.signal.addEventListener('abort', () => {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore
              }
            });
          },
          cancel() {
            cleanupEvoStream?.();
          },
        });
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          },
        });
      }

      if (pathname === '/api/evolution/clusters/dismiss' && method === 'POST') {
        const body = (await req.json()) as { ids?: string[]; dismissAllSkip?: boolean };
        if (body.dismissAllSkip) {
          const digest = buildEvolutionDigest();
          const skipIds = digest.clusters
            .filter((c) => c.tier === 'skip')
            .flatMap((c) => c.memberIds);
          const dismissedCount = dismissProposalIds(skipIds);
          return json({ dismissedCount });
        }
        const dismissedCount = dismissProposalIds(body.ids || []);
        return json({ dismissedCount });
      }

      if (pathname === '/api/evolution/clusters/promote' && method === 'POST') {
        const body = (await req.json()) as { clusterId: string; modelId?: string };
        if (!body.clusterId) return errorJson('缺少 clusterId');
        const task = startPromoteCluster(body.clusterId, body.modelId);
        return json({ task }, 202);
      }

      if (pathname === '/api/evolution' && method === 'GET') {
        const status = url.searchParams.get('status') || undefined;
        return json({ proposals: listEvolutionProposals(status) });
      }

      if (pathname === '/api/evolution' && method === 'POST') {
        const body = (await req.json()) as Parameters<typeof createManualProposal>[0];
        if (!body.title?.trim() || !body.blindSpot?.trim() || !body.proposedChange?.trim()) {
          return errorJson('请填写提案标题、盲区描述与建议规则改动');
        }
        const proposal = createManualProposal(body);
        return json({ proposal }, 201);
      }

      const evoMatch = pathname.match(/^\/api\/evolution\/([^/]+)\/(promote|dismiss|rollback)$/);
      if (evoMatch && method === 'POST') {
        const [, id, action] = evoMatch;
        if (action === 'dismiss') {
          return json({ proposal: dismissProposal(id) });
        }
        if (action === 'rollback') {
          return json({ proposal: await rollbackProposal(id) });
        }
        if (action === 'promote') {
          const body = (await req.json().catch(() => ({}))) as { modelId?: string };
          const task = startPromoteProposal(id, body.modelId);
          return json({ task }, 202);
        }
      }

      // ===== Canonical llms.txt & llms-full.txt Export =====
      if ((pathname === '/api/llms' && method === 'GET') || (pathname === '/api/llms/export' && method === 'POST')) {
        const result = generateAndWriteLlms();
        return json(result);
      }

      // ===== Controlled Publisher (Two-Stage Safety Gate) =====
      if (pathname === '/api/publish/status' && method === 'GET') {
        const repo = await getRepoStatus();
        const batches = await listSyncBatches(repo.contentBranches);
        return json({ repo, batches });
      }

      if (pathname === '/api/publish/sync' && method === 'POST') {
        const body = (await req.json()) as {
          targets?: Array<{ collection: CollectionType; slug: string }>;
          branchSuffix?: string;
          allowReconcile?: boolean;
        };
        const batch = await syncApprovedToContentBranch(body.targets || [], body.branchSuffix, {
          allowReconcile: Boolean(body.allowReconcile),
        });
        invalidateSiteVerifyCache();
        return json({ batch }, 201);
      }

      const pubDeleteMatch = pathname.match(/^\/api\/publish\/([^/]+)$/);
      if (pubDeleteMatch && method === 'DELETE') {
        const batchId = decodeURIComponent(pubDeleteMatch[1]);
        const result = await deletePendingBatch(batchId);
        return json(result);
      }

      const pubMatch = pathname.match(/^\/api\/publish\/([^/]+)\/(push-branch|release-main)$/);
      if (pubMatch && method === 'POST') {
        const [, rawBatchId, action] = pubMatch;
        const batchId = decodeURIComponent(rawBatchId);
        if (action === 'push-branch') {
          const batch = await pushContentBranchOnly(batchId);
          return json({ batch });
        }
        if (action === 'release-main') {
          const body = (await req.json().catch(() => ({}))) as {
            confirmed?: boolean;
            confirmPhrase?: string;
          };
          const batch = await releaseBatchToMain(batchId, {
            confirmed: body.confirmed,
            confirmPhrase: body.confirmPhrase,
          });
          invalidateSiteVerifyCache();
          return json({ batch });
        }
      }

      // ===== Live Site Verification & Local Preview Rebuild =====
      if (pathname === '/api/site/verify' && method === 'GET') {
        const force =
          url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true';
        const report = await verifyLiveSite({ force });
        return json(report);
      }

      if (pathname === '/api/site/settings' && method === 'PUT') {
        const body = (await req.json().catch(() => ({}))) as {
          verifyTarget?: unknown;
          productionUrl?: unknown;
          esaDebugUrl?: unknown;
        };
        updateSiteVerificationSettings(body);
        const report = await verifyLiveSite({ force: true });
        return json(report);
      }

      if (pathname === '/api/site/rebuild-preview' && method === 'POST') {
        const report = await rebuildLocalSiteDist();
        return json(report);
      }

      // ===== Lab Slides Management (/lab/ Page Config) =====
      if (pathname === '/api/lab/slides' && method === 'GET') {
        return json(getLabSlidesResponse());
      }

      if (pathname === '/api/lab/slides' && method === 'POST') {
        const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        return json(createLabSlide(body), 201);
      }

      if (pathname === '/api/lab/slides/reset' && method === 'POST') {
        return json(resetLabSlidesFromSite());
      }

      if (pathname === '/api/lab/slides/reorder' && method === 'PATCH') {
        const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
        if (!Array.isArray(body.ids)) {
          return errorJson('请提供有效的排序列表 ids', 400);
        }
        return json(reorderLabSlides(body.ids.map((x) => String(x))));
      }

      const labSlideMatch = pathname.match(/^\/api\/lab\/slides\/([^/]+)(?:\/([^/]+))?$/);
      if (labSlideMatch) {
        let slideId: string;
        try {
          slideId = decodeURIComponent(labSlideMatch[1]);
        } catch {
          return errorJson('Lab 条目 ID 编码无效', 400);
        }
        const subAction = labSlideMatch[2];

        if (!subAction && method === 'PUT') {
          const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
          return json(updateLabSlide(slideId, body));
        }

        if (!subAction && method === 'DELETE') {
          return json(deleteLabSlide(slideId));
        }

        if (subAction === 'visibility' && method === 'PATCH') {
          const body = (await req.json().catch(() => ({}))) as { visible?: unknown };
          if (typeof body.visible !== 'boolean') {
            return errorJson('请提供有效的布尔值 visible', 400);
          }
          return json(setLabSlideVisibility(slideId, body.visible));
        }

        if (subAction === 'icon' && method === 'POST') {
          const contentType = req.headers.get('content-type') || '';
          if (!contentType.includes('multipart/form-data')) {
            return errorJson('上传图标请使用 multipart/form-data 格式', 400);
          }
          const form = await req.formData();
          const iconFile = form.get('icon');
          if (!(iconFile instanceof File)) {
            return errorJson('缺少图标文件字段 icon', 400);
          }
          const result = await saveLabSlideIcon(slideId, iconFile);
          return json(result);
        }
      }

      // ===== Preview Static File Serving (/preview/<collection>/<slug>/*) =====
      if (pathname.startsWith('/preview/')) {
        const rel = decodeURIComponent(pathname.slice('/preview/'.length));
        const segments = rel.split('/').filter(Boolean);
        if (
          segments.length === 0 ||
          segments.some((seg) => seg.startsWith('.') || seg === '..') ||
          /\.mdx$/i.test(segments[segments.length - 1])
        ) {
          return new Response('Forbidden', { status: 403 });
        }

        const fullPath = assertInside(CONTENT_DIR, path.join(CONTENT_DIR, rel));
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          const realRoot = fs.realpathSync(CONTENT_DIR);
          const realTarget = fs.realpathSync(fullPath);
          if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
            return new Response('Forbidden', { status: 403 });
          }

          // If serving HTML preview, inject a tiny theme relay (reads ?theme=, syncs on DOMContentLoaded, listens to postMessage)
          if (fullPath.endsWith('.html')) {
            let html = fs.readFileSync(fullPath, 'utf8');
            const relayScript = `<script>(function(){var q=new URLSearchParams(location.search).get('theme');function apply(t){if(t==='dark'||t==='light'){document.documentElement.setAttribute('data-theme',t);}}apply(q);document.addEventListener('DOMContentLoaded',function(){apply(q);});window.addEventListener('message',function(e){if(e.data&&e.data.type==='meon-studio-theme'){q=e.data.theme;apply(q);}});})();</script>`;
            html = /<\/head>/i.test(html)
              ? html.replace(/<\/head>/i, (m) => `${relayScript}${m}`)
              : /<\/body>/i.test(html)
                ? html.replace(/<\/body>/i, (m) => `${relayScript}${m}`)
                : html + relayScript;
            return new Response(html, {
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            });
          }
          return new Response(Bun.file(fullPath), {
            headers: { 'Cache-Control': 'no-cache' },
          });
        }
        return new Response('Preview asset not found', { status: 404 });
      }

      // ===== Guard against unknown /api/* falling through to SPA HTML =====
      if (pathname.startsWith('/api/')) {
        return errorJson('API 路由不存在', 404);
      }

      // ===== Same-Origin Read-Only Mount of Local Compiled Target Site (site/dist) =====
      if (method === 'GET' || method === 'HEAD') {
        if (pathname === '/site-live' || pathname === '/site-live/') {
          return serveSiteDistAsset('index.html') ?? renderMissingDistHtml('/site-live');
        }
        if (pathname === '/lab' || pathname === '/lab/') {
          return serveSiteDistAsset('lab/index.html') ?? renderMissingDistHtml('/lab/');
        }
        if (pathname.startsWith('/media/lab/')) {
          return (
            serveLabMediaAsset(pathname.slice('/media/lab/'.length)) ??
            new Response('Lab icon not found', { status: 404 })
          );
        }
        if (
          pathname.startsWith('/_astro/') ||
          pathname.startsWith('/media/') ||
          pathname.startsWith('/studio-content/') ||
          pathname.startsWith('/lab/') ||
          pathname === '/llms.txt' ||
          pathname === '/llms-full.txt' ||
          pathname === '/robots.txt'
        ) {
          return (
            serveSiteDistAsset(pathname.slice(1)) ??
            new Response('Site asset not found', { status: 404 })
          );
        }
      }

      // ===== Built Frontend SPA Static Serving =====
      if (fs.existsSync(DIST_WEB_DIR)) {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        try {
          const candidate = assertInside(DIST_WEB_DIR, path.join(DIST_WEB_DIR, cleanPath));
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return new Response(Bun.file(candidate));
          }
        } catch {
          // fallback to index.html
        }
        const indexHtml = path.join(DIST_WEB_DIR, 'index.html');
        if (fs.existsSync(indexHtml)) {
          return new Response(Bun.file(indexHtml), {
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
      }

      return new Response('Meon Studio API running. Build frontend with `bun run build` or run `bun run dev:web`.', {
        status: 200,
      });
    } catch (err) {
      if (
        err instanceof CategoryError ||
        err instanceof SiteVerifyError ||
        err instanceof LabError
      ) {
        return errorJson(err.message, err.status);
      }
      const msg = err instanceof Error ? err.message : String(err);
      return errorJson(msg, 500);
    }
  },
});

const watchBaseMs = Math.min(IDLE_TTL_MS || 60_000, TEARDOWN_GRACE_MS || 60_000);
const watchIntervalMs = Math.min(15_000, Math.max(500, Math.floor(watchBaseMs / 2)));
lifecycleTimer = setInterval(() => {
  if (shuttingDown) return;
  const now = Date.now();
  const { activeJobs, activePromoting } = getActiveWorkCounts();
  if (activeJobs > 0 || activePromoting > 0 || activeSseClients > 0) {
    lastActivityAt = now;
    if (teardownRequestedAt !== null) teardownRequestedAt = now;
    return;
  }
  if (teardownRequestedAt !== null && now - teardownRequestedAt >= TEARDOWN_GRACE_MS) {
    shutdownServer(`teardown grace ${TEARDOWN_GRACE_MS}ms elapsed`);
    return;
  }
  if (IDLE_TTL_MS > 0 && now - lastActivityAt >= IDLE_TTL_MS) {
    shutdownServer(`idle TTL ${IDLE_TTL_MS}ms elapsed`);
  }
}, watchIntervalMs);
lifecycleTimer.unref?.();

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => shutdownServer(sig));
}

console.log(
  `Meon Studio running at http://${HOST}:${PORT}` +
    (IDLE_TTL_MS > 0 ? ` (idle TTL ${Math.round(IDLE_TTL_MS / 1000)}s)` : '')
);
export default server;
