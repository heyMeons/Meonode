import { z } from 'zod';
import yaml from 'js-yaml';
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT_DIR, assertInside } from './config';

export const COLLECTIONS = ['works', 'vibe', 'opensource', 'articles'] as const;
export type CollectionType = (typeof COLLECTIONS)[number];

export const ITEM_STATUSES = [
  'draft',
  'generating',
  'qa_failed',
  'needs_decision',
  'in_review',
  'revising',
  'approved',
  'synced',
  'published',
  'archived',
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const WORK_TAXONOMIES = [
  '方法论',
  '产品体验',
  '品牌视觉',
  'AI 实验',
  '设计体系',
] as const;
export type WorkTaxonomy = (typeof WORK_TAXONOMIES)[number];

/** Reserved English mapping for future bilingual site launch */
export const WORK_TAXONOMY_EN: Record<WorkTaxonomy, string> = {
  方法论: 'Playbook',
  产品体验: 'Product',
  品牌视觉: 'Brand',
  'AI 实验': 'AI Lab',
  设计体系: 'Systems',
};

export const TAXONOMY_ALIASES: Record<string, WorkTaxonomy> = {
  // Canonical Chinese
  方法论: '方法论',
  产品体验: '产品体验',
  品牌视觉: '品牌视觉',
  'AI 实验': 'AI 实验',
  设计体系: '设计体系',
  // Legacy Chinese (auto-migrated cleanly)
  方法论沉淀: '方法论',
  体验与商业改版: '产品体验',
  '品牌与 VI 识别': '品牌视觉',
  '产品演进与 AI 0→1': 'AI 实验',
  设计体系与大型组件库: '设计体系',
  // English & slug aliases
  Playbook: '方法论',
  Product: '产品体验',
  Brand: '品牌视觉',
  'AI Lab': 'AI 实验',
  Systems: '设计体系',
  methodology: '方法论',
  experience: '产品体验',
  brand: '品牌视觉',
  'product-evolution': 'AI 实验',
  'design-system': '设计体系',
};

export const RelationSchema = z.object({
  type: z.enum(['references', 'applied_in', 'related', 'series', 'planned_extension']),
  targetCollection: z.enum(COLLECTIONS).optional(),
  targetSlug: z.string().min(1),
  label: z.string().optional(),
});

export const SeriesSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  order: z.number().int().positive(),
  total: z.number().int().positive(),
});

export const FrontmatterSchema = z.object({
  collection: z.enum(COLLECTIONS),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug 仅允许小写英文、数字与短横线'),
  legacySlugs: z.array(z.string()).default([]),
  title: z.string().min(1, '标题不能为空'),
  subtitle: z.string().optional(),
  summary: z.string().min(1, '摘要不能为空'),
  date: z.string().optional(),
  tags: z.array(z.string()).default([]),
  disclosure: z.string().optional(),
  featured: z.boolean().default(false),
  sortOrder: z.number().int().positive().optional(),
  relations: z.array(RelationSchema).default([]),
  // Taxonomy (unified across all collections, free-form up to 32 chars)
  taxonomy: z.string().trim().min(1).max(32).optional(),
  affiliate: z.string().optional(),
  subMode: z.string().optional(),
  role: z.string().optional(),
  outcome: z.string().optional(),
  stage: z.string().optional(),
  series: SeriesSchema.optional(),
  brandTokens: z.record(z.string()).optional(),
  // Vibe specific
  vibe: z
    .object({
      runtime: z.enum(['html', 'react', 'canvas']).default('html'),
      entry: z.string().default('index.html'),
      dependencies: z.array(z.string()).default([]),
      aspectRatio: z.string().optional(),
    })
    .optional(),
  // Open-source specific
  opensource: z
    .object({
      repoUrl: z.string().optional(),
      installCmd: z.string().optional(),
      version: z.string().optional(),
      releaseStatus: z.enum(['released', 'local_ready', 'planned']).default('planned'),
      license: z.string().optional(),
      skillPath: z.string().optional(),
    })
    .optional(),
  // Articles specific
  article: z
    .object({
      category: z.string().optional(),
      readingMinutes: z.number().int().positive().optional(),
    })
    .optional(),
});

export type ContentFrontmatter = z.infer<typeof FrontmatterSchema>;

export function normalizeTaxonomy(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return TAXONOMY_ALIASES[trimmed] ?? trimmed;
}

function normalizeYamlValue(val: unknown): unknown {
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    return val.toISOString().slice(0, 10);
  }
  if (Array.isArray(val)) {
    return val.map(normalizeYamlValue);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeYamlValue(v);
    }
    return out;
  }
  return val;
}

export function parseMdx(raw: string): {
  data: Record<string, unknown>;
  body: string;
  parseError?: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { data: {}, body: raw };
  }
  try {
    const loaded = yaml.load(match[1]);
    if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
      const normalized = normalizeYamlValue(loaded) as Record<string, unknown>;
      return { data: normalized, body: match[2].trimStart() };
    }
    return { data: {}, body: match[2].trimStart() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      data: {},
      body: match[2].trimStart(),
      parseError: `Frontmatter YAML 解析失败: ${msg}`,
    };
  }
}

export function serializeMdx(frontmatter: ContentFrontmatter, body: string): string {
  const clean: Record<string, unknown> = {};
  const orderedKeys: Array<keyof ContentFrontmatter> = [
    'collection',
    'title',
    'subtitle',
    'slug',
    'legacySlugs',
    'taxonomy',
    'affiliate',
    'date',
    'tags',
    'featured',
    'sortOrder',
    'subMode',
    'role',
    'stage',
    'outcome',
    'series',
    'brandTokens',
    'disclosure',
    'relations',
    'vibe',
    'opensource',
    'article',
    'summary',
  ];

  for (const key of orderedKeys) {
    const val = frontmatter[key];
    if (val === undefined || val === null || val === '') continue;
    if (Array.isArray(val) && val.length === 0 && key !== 'tags') continue;
    if (key === 'featured' && val === false) continue;
    clean[key] = val;
  }

  const yamlStr = yaml
    .dump(clean, {
      lineWidth: 120,
      noRefs: true,
      quotingType: '"',
      forceQuotes: false,
    })
    .trimEnd();

  return `---\n${yamlStr}\n---\n\n${body.trim()}\n`;
}

export function getItemDir(collection: CollectionType, slug: string): string {
  return assertInside(CONTENT_DIR, path.join(CONTENT_DIR, collection, slug));
}

export function scanItemAssets(itemDir: string): Array<{
  name: string;
  relPath: string;
  sizeBytes: number;
  ext: string;
}> {
  const assetsDir = path.join(itemDir, 'assets');
  if (!fs.existsSync(assetsDir)) return [];
  const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => {
      const full = path.join(assetsDir, e.name);
      const stat = fs.statSync(full);
      return {
        name: e.name,
        relPath: `./assets/${e.name}`,
        sizeBytes: stat.size,
        ext: path.extname(e.name).toLowerCase(),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}
