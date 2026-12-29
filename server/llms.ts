import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, DATA_DIR, PII_PATTERNS_ENV, TARGET_SITE_URL } from './config';
import { getDb, type ItemRow } from './db';

export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const LLMS_TXT_PATH = path.join(EXPORTS_DIR, 'llms.txt');
export const LLMS_FULL_TXT_PATH = path.join(EXPORTS_DIR, 'llms-full.txt');
const PROFILE_LLMS_PATH = path.join(CONFIG_DIR, 'profile-llms.json');
const PROFILE_LLMS_EXAMPLE_PATH = path.join(CONFIG_DIR, 'profile-llms.example.json');

interface CareerEntry {
  era: string;
  period: string;
  org: string;
  role: string;
  detail: string;
}

interface ProfileLlmsConfig {
  owner: string;
  title: string;
  siteUrl: string;
  location: string;
  philosophy: string;
  summary: string;
  career: CareerEntry[];
  sanitizationStatement: string[];
}

const FALLBACK_PROFILE_CONFIG: ProfileLlmsConfig = {
  owner: 'Studio Author',
  title: 'Independent Design Engineer',
  siteUrl: TARGET_SITE_URL || 'https://example.com',
  location: 'Remote',
  philosophy: 'Quiet interfaces, local-first workflows.',
  summary: 'Curated portfolio and engineering publications managed by Meon Studio.',
  career: [],
  sanitizationStatement: [
    'All published entries are reviewed and sanitized for public disclosure.',
  ],
};

function readProfileConfig(): ProfileLlmsConfig {
  const candidatePath = fs.existsSync(PROFILE_LLMS_PATH)
    ? PROFILE_LLMS_PATH
    : fs.existsSync(PROFILE_LLMS_EXAMPLE_PATH)
      ? PROFILE_LLMS_EXAMPLE_PATH
      : null;

  if (!candidatePath) {
    return FALLBACK_PROFILE_CONFIG;
  }

  try {
    const raw = fs.readFileSync(candidatePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ProfileLlmsConfig>;
    return {
      ...FALLBACK_PROFILE_CONFIG,
      ...parsed,
      siteUrl: (TARGET_SITE_URL || parsed.siteUrl || FALLBACK_PROFILE_CONFIG.siteUrl).replace(
        /\/+$/,
        ''
      ),
      career: Array.isArray(parsed.career) ? parsed.career : [],
      sanitizationStatement: Array.isArray(parsed.sanitizationStatement)
        ? parsed.sanitizationStatement
        : FALLBACK_PROFILE_CONFIG.sanitizationStatement,
    };
  } catch {
    return FALLBACK_PROFILE_CONFIG;
  }
}

export function getProfileSiteUrl(): string {
  if (TARGET_SITE_URL) return TARGET_SITE_URL;
  try {
    return readProfileConfig().siteUrl || '';
  } catch {
    return '';
  }
}

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileCustomPiiPatterns(): RegExp[] {
  if (!PII_PATTERNS_ENV) return [];
  const patterns: RegExp[] = [];
  for (const token of PII_PATTERNS_ENV.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    try {
      patterns.push(new RegExp(trimmed, 'i'));
    } catch {
      patterns.push(new RegExp(escapeRegexLiteral(trimmed), 'i'));
    }
  }
  return patterns;
}

function parseExtra(row: ItemRow): Record<string, unknown> {
  try {
    return JSON.parse(row.extra_json || '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

export interface LlmsExportResult {
  llms: string;
  llmsFull: string;
  featuredCount: number;
  featuredItems: Array<{ collection: string; slug: string; title: string; date: string | null }>;
  stats: {
    works: number;
    articles: number;
    lab: number;
    total: number;
    clientsApprox: number;
  };
  updatedAt: string;
  exportPaths: {
    llms: string;
    llmsFull: string;
  };
}

export interface LlmsGenerateOptions {
  /** Explicit set of `collection/slug` keys to include (used during Stage 1 branch staging). */
  allowedKeys?: Set<string>;
  /** Override output directory instead of overwriting `data/exports/` (used during Stage 1 staging). */
  outputDir?: string;
  /** When true, do not write files to disk. */
  dryRun?: boolean;
}

export function generateAndWriteLlms(options: LlmsGenerateOptions = {}): LlmsExportResult {
  const cfg = readProfileConfig();
  const db = getDb();
  let rows: ItemRow[];
  if (options.allowedKeys) {
    const allEligible = db
      .query<ItemRow, []>(
        `SELECT * FROM items
         WHERE status NOT IN ('archived', 'needs_decision') AND has_preview = 1
         ORDER BY
           CASE WHEN display_order IS NOT NULL THEN 0 ELSE 1 END,
           display_order ASC,
           date_label DESC,
           slug ASC`
      )
      .all();
    rows = allEligible.filter((r) => options.allowedKeys!.has(`${r.collection}/${r.slug}`));
  } else {
    // Default canonical export strictly reflects items formally published to the target site
    rows = db
      .query<ItemRow, []>(
        `SELECT * FROM items
         WHERE status = 'published' AND has_preview = 1
         ORDER BY
           CASE WHEN display_order IS NOT NULL THEN 0 ELSE 1 END,
           display_order ASC,
           date_label DESC,
           slug ASC`
      )
      .all();
  }

  const works = rows.filter((r) => r.collection === 'works');
  const articles = rows.filter((r) => r.collection === 'articles');
  const lab = rows.filter((r) => r.collection === 'opensource' || r.collection === 'vibe');

  const featuredRows = rows.filter((r) => Boolean(parseExtra(r).featured));
  const affiliateSet = new Set<string>();
  for (const r of works) {
    if (r.affiliate && r.affiliate.trim()) affiliateSet.add(r.affiliate.trim());
  }
  const clientsApprox = affiliateSet.size;

  const careerBlock =
    cfg.career.length > 0
      ? cfg.career
          .map((c) => `- **${c.period}｜${c.org}**（${c.role} · ${c.era}）：${c.detail}`)
          .join('\n')
      : '- 可在 `config/profile-llms.json` 中自定义公开履历信息。';

  const sanitizationBlock = cfg.sanitizationStatement.map((s) => `- ${s}`).join('\n');

  const baseSiteUrl = cfg.siteUrl || 'https://example.com';
  const featuredLines =
    featuredRows.length > 0
      ? featuredRows
          .map((r) => {
            const entry = r.preview_entry || 'index.html';
            return `- [${r.title}](${baseSiteUrl}/studio-content/${r.collection}/${r.slug}/${entry}) (${r.collection} · ${r.date_label || '—'})`;
          })
          .join('\n')
      : '- 精选项目正通过 Meon Studio 持续筛选并按批次发布上线。';

  const clientsStatLine =
    clientsApprox > 0 ? `\n- 关联组织与合作方：${clientsApprox} 个` : '';

  const llms = `# ${cfg.owner} — ${cfg.title}

> ${cfg.summary}
> 坐标：${cfg.location}｜设计理念：${cfg.philosophy}
> 本文件由 Meon Studio 统一自动生成，作为面向 AI 与外部访问者的权威公开档案。

## 核心履历
${careerBlock}

## 已上线项目案例与开源规模
- 项目案例（Works）：${works.length} 个
- 思考文章（Articles）：${articles.length} 篇
- AI & Motion Lab（开源与活代码）：${lab.length} 项${clientsStatLine}

## 精选项目案例（由 Meon Studio 标记精选同步）
${featuredLines}

## 脱敏与保密声明
${sanitizationBlock}
`;

  const allCatalogLines =
    rows.length > 0
      ? rows
          .map((r) => {
            const sum = (r.summary || '').replace(/\s+/g, ' ').trim();
            const shortSum = sum.length > 100 ? sum.slice(0, 98) + '…' : sum;
            return `- [${r.collection}] ${r.title} (${r.date_label || '—'}${r.taxonomy ? ' · ' + r.taxonomy : ''}) — ${shortSum || r.slug}`;
          })
          .join('\n')
      : '- 暂无已上线条目，内容正通过 Meon Studio 审阅后按批次发布。';

  const llmsFull = `${llms}\n## 全部已公开项目案例与内容索引（${rows.length} 条）\n${allCatalogLines}\n`;

  // Strict PII safety assertion before writing (exclude @1x/@2x/@3x image scale suffixes)
  const piiGuardPatterns: RegExp[] = [
    /(?<!\d)1[3-9]\d{9}(?!\d)/,
    /(?<![@\w])[A-Za-z0-9._%+-]+@(?!\d+(?:\.\d+)?[xX]\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
    ...compileCustomPiiPatterns(),
  ];
  for (const pat of piiGuardPatterns) {
    if (pat.test(llms) || pat.test(llmsFull)) {
      throw new Error(`[meon-studio/llms] Guard check failed on llms export for pattern ${pat}`);
    }
  }

  const outDir = options.outputDir || EXPORTS_DIR;
  const outLlms = path.join(outDir, 'llms.txt');
  const outLlmsFull = path.join(outDir, 'llms-full.txt');
  if (!options.dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outLlms, llms, 'utf8');
    fs.writeFileSync(outLlmsFull, llmsFull, 'utf8');
  }

  return {
    llms,
    llmsFull,
    featuredCount: featuredRows.length,
    featuredItems: featuredRows.map((r) => ({
      collection: r.collection,
      slug: r.slug,
      title: r.title,
      date: r.date_label,
    })),
    stats: {
      works: works.length,
      articles: articles.length,
      lab: lab.length,
      total: rows.length,
      clientsApprox,
    },
    updatedAt: new Date().toISOString(),
    exportPaths: {
      llms: outLlms,
      llmsFull: outLlmsFull,
    },
  };
}
