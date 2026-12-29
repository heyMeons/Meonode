import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONTENT_DIR, ensureRuntimeDirs } from '../server/config';
import { getDb, getItemBySlug, nowIso, upsertItem } from '../server/db';
import {
  COLLECTIONS,
  FrontmatterSchema,
  normalizeTaxonomy,
  parseMdx,
  scanItemAssets,
  serializeMdx,
  type CollectionType,
} from '../server/schema';
import { runItemQa } from '../server/qa';

ensureRuntimeDirs();
const db = getDb();

interface IntakeMetaFile {
  queueId?: string;
  reviewNote?: string;
  skillId?: string;
  evolutionProposals?: Array<{
    title: string;
    blindSpot: string;
    evidenceFromWork?: string;
    targetLayer: string;
    targetFile: string;
    proposedChange: string;
    antiBloatNote?: string;
  }>;
}

let synced = 0;
let passed = 0;
let failed = 0;
let evoAdded = 0;

for (const collection of COLLECTIONS) {
  const colDir = path.join(CONTENT_DIR, collection);
  if (!fs.existsSync(colDir)) continue;

  const dirs = fs
    .readdirSync(colDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();

  for (const slug of dirs) {
    const itemDir = path.join(colDir, slug);
    const mdxPath = path.join(itemDir, 'index.mdx');
    if (!fs.existsSync(mdxPath)) continue;

    const raw = fs.readFileSync(mdxPath, 'utf8');
    const { data, body } = parseMdx(raw);

    let intakeMeta: IntakeMetaFile = {};
    const metaPath = path.join(itemDir, '.intake-meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        intakeMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch {
        // ignore
      }
    }

    const taxonomy =
      collection === 'works'
        ? normalizeTaxonomy(typeof data.taxonomy === 'string' ? data.taxonomy : undefined) ||
          '产品体验'
        : undefined;

    const VALID_REL_TYPES = new Set([
      'references',
      'applied_in',
      'related',
      'series',
      'planned_extension',
    ]);
    const normalizedRelations = Array.isArray(data.relations)
      ? (data.relations as Array<any>)
          .map((r) => {
            if (typeof r === 'string') {
              return { type: 'related', targetSlug: r };
            }
            if (!r || typeof r !== 'object') return null;
            const targetSlug = String(r.targetSlug || r.slug || '').trim();
            if (!targetSlug) return null;
            const rawType = String(r.type || r.kind || 'related').trim().toLowerCase();
            const type = VALID_REL_TYPES.has(rawType)
              ? rawType
              : rawType.includes('series')
                ? 'series'
                : rawType.includes('ref')
                  ? 'references'
                  : rawType.includes('applied')
                    ? 'applied_in'
                    : 'related';
            const out: Record<string, string> = { type, targetSlug };
            if (r.targetCollection && (COLLECTIONS as readonly string[]).includes(String(r.targetCollection))) {
              out.targetCollection = String(r.targetCollection);
            }
            const label = r.label || r.note || r.title;
            if (label) out.label = String(label);
            return out;
          })
          .filter(Boolean)
      : [];

    const parsed = FrontmatterSchema.safeParse({
      ...data,
      collection,
      slug,
      taxonomy,
      affiliate:
        (typeof data.affiliate === 'string' && data.affiliate) ||
        (typeof data.client === 'string' && data.client) ||
        undefined,
      date:
        (typeof data.date === 'string' && data.date) ||
        (typeof data.dateRange === 'string' && data.dateRange) ||
        undefined,
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      legacySlugs: Array.isArray(data.legacySlugs) ? data.legacySlugs.map(String) : [],
      relations: normalizedRelations,
    });

    if (parsed.success) {
      fs.writeFileSync(mdxPath, serializeMdx(parsed.data, body), 'utf8');
    }

    const assets = scanItemAssets(itemDir);
    const hasPreview = fs.existsSync(path.join(itemDir, 'index.html'));
    const existing = getItemBySlug(collection as CollectionType, slug);
    const qa = await runItemQa(collection as CollectionType, slug);

    const fm = parsed.success ? parsed.data : null;
    const defaultStatus = qa.passed ? 'in_review' : 'qa_failed';

    upsertItem({
      id: existing?.id || crypto.randomUUID(),
      collection: collection as CollectionType,
      slug,
      title: fm?.title || String(data.title || slug),
      subtitle: fm?.subtitle ?? null,
      taxonomy: fm?.taxonomy ?? null,
      affiliate: fm?.affiliate ?? null,
      date_label: fm?.date ?? null,
      summary: fm?.summary || String(data.summary || ''),
      tags: fm?.tags || [],
      legacySlugs: fm?.legacySlugs || [],
      relations: fm?.relations || [],
      extra: {
        disclosure: fm?.disclosure,
        featured: fm?.featured,
        sortOrder: fm?.sortOrder ?? (existing?.display_order ?? undefined),
        subMode: fm?.subMode,
        role: fm?.role,
        outcome: fm?.outcome,
        stage: fm?.stage,
        series: fm?.series,
        brandTokens: fm?.brandTokens,
        vibe: fm?.vibe,
        opensource: fm?.opensource,
        article: fm?.article,
        queueId: intakeMeta.queueId,
      },
      displayOrder: fm?.sortOrder ?? existing?.display_order ?? null,
      status:
        existing &&
        ['approved', 'synced', 'published', 'archived', 'needs_decision'].includes(existing.status)
          ? existing.status
          : defaultStatus,
      preserveStatus: Boolean(
        existing &&
          ['approved', 'synced', 'published', 'archived', 'needs_decision'].includes(existing.status)
      ),
      hasPreview,
      previewEntry: hasPreview ? 'index.html' : null,
      assetCount: assets.length,
      qaPassed: qa.passed,
      qaReport: qa,
      sourceOrigin: intakeMeta.queueId ? `queue:${intakeMeta.queueId}` : existing?.source_origin ?? 'disk-sync',
      reviewNote: intakeMeta.reviewNote ?? existing?.review_note ?? null,
    });

    // Upsert evolution proposals deduplicated by (skill_id, title)
    if (Array.isArray(intakeMeta.evolutionProposals)) {
      for (const rawP of intakeMeta.evolutionProposals as Array<Record<string, any>>) {
        const title =
          String(rawP.title || rawP.id || '').trim() ||
          String(rawP.gap || rawP.finding || '').slice(0, 48).trim();
        const blindSpot = String(
          rawP.blindSpot || rawP.rationale || rawP.gap || rawP.finding || rawP.summary || ''
        ).trim();
        const proposedChange = String(
          rawP.proposedChange || rawP.proposal || rawP.summary || ''
        ).trim();
        if (!title || !proposedChange) continue;

        const skillId = String(rawP.targetSkill || intakeMeta.skillId || 'meon-portfolio-case');
        const targetLayer = String(rawP.targetLayer || rawP.layer || 'branch-reference');
        const targetFile = String(
          rawP.targetFile || rawP.targetReference || rawP.target || rawP.layer || 'SKILL.md'
        );
        const evidence = String(rawP.evidenceFromWork || `${collection}/${slug}`);
        const antiBloatNote = rawP.antiBloatNote ? String(rawP.antiBloatNote) : null;

        const dup = db
          .query<{ id: string }, [string, string]>(
            'SELECT id FROM evolution_proposals WHERE skill_id = ? AND title = ?'
          )
          .get(skillId, title);
        if (!dup) {
          const pid = `evo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
          db.query(
            `INSERT INTO evolution_proposals (
              id, skill_id, source_slug, title, blind_spot, evidence,
              target_layer, target_file, proposed_change, anti_bloat_note, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
          ).run(
            pid,
            skillId,
            slug,
            title,
            blindSpot || title,
            evidence,
            targetLayer,
            targetFile,
            proposedChange,
            antiBloatNote,
            nowIso()
          );
          evoAdded += 1;
        }
      }
    }

    synced += 1;
    if (qa.passed) passed += 1;
    else {
      failed += 1;
      console.log(`  [QA FAIL] ${collection}/${slug}:`, [...qa.schemaErrors, ...qa.scriptIssues]);
    }
  }
}

console.log(`Synced: ${synced}, QA passed: ${passed}, QA failed: ${failed}, New evolution proposals: ${evoAdded}`);
