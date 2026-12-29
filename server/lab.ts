import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  EXPORTS_DIR,
  LAB_EXPORT_PATH,
  LAB_ICONS_DIR,
  TARGET_SITE_REPO,
  assertInside,
} from './config';
import { getDb, nowIso } from './db';

export type LabSlideGroup = 'studio' | 'products' | 'about';
export type LabEmblemType = 'meon-mark' | 'aperture' | 'grid-cube' | 'about-mark';

export interface LabGlyphPalette {
  bg: string;
  ink: string;
  mid: string;
  accent: string;
  dim: string;
}

export interface LabMetric {
  value: string;
  label: string;
}

export interface LabPrinciple {
  title: string;
  desc: string;
}

export interface LabSlideConfig {
  id: string;
  group: LabSlideGroup;
  visible: boolean;
  sortOrder: number;
  name: string;
  indexTag?: string;
  detailTag?: string;
  headline?: string;
  summary: string;
  statusText?: string;
  statusLive?: boolean;
  iconSrc?: string;
  emblem?: LabEmblemType;
  fieldWord: string;
  fieldSeed: number;
  metrics?: LabMetric[];
  principles?: LabPrinciple[];
  link?: { label: string; href: string };
  palette: { light: LabGlyphPalette; dark: LabGlyphPalette };
}

export interface LabSlidesResponse {
  slides: LabSlideConfig[];
  labChanged: boolean;
  visibleCount: number;
  hiddenCount: number;
}

export class LabError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'LabError';
    this.status = status;
  }
}

interface LabSlideRow {
  id: string;
  group_name: string;
  sort_order: number;
  visible: number;
  payload_json: string;
  created_at: string;
  updated_at: string;
}

const SITE_LAB_SLIDES_PATH = path.join(
  TARGET_SITE_REPO,
  'site',
  'src',
  'data',
  'lab-slides.json'
);
const SITE_LAB_ICONS_DIR = path.join(
  TARGET_SITE_REPO,
  'site',
  'public',
  'media',
  'lab'
);

const GROUP_RANK: Record<LabSlideGroup, number> = {
  studio: 0,
  products: 1,
  about: 2,
};

const VALID_GROUPS = new Set<LabSlideGroup>(['studio', 'products', 'about']);
const VALID_EMBLEMS = new Set<LabEmblemType>([
  'meon-mark',
  'aperture',
  'grid-cube',
  'about-mark',
]);
const ALLOWED_ICON_EXTS = new Set(['.webp', '.png', '.jpg', '.jpeg', '.svg']);
const MAX_ICON_BYTES = 5 * 1024 * 1024; // 5 MB

const LAB_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PALETTE_KEYS: ReadonlyArray<keyof LabGlyphPalette> = [
  'bg',
  'ink',
  'mid',
  'accent',
  'dim',
];

const DEFAULT_PALETTE: { light: LabGlyphPalette; dark: LabGlyphPalette } = {
  light: {
    bg: '#EFF4FC',
    ink: '#2252D8',
    mid: '#5B83E8',
    accent: '#8AABF3',
    dim: '#BDD1FA',
  },
  dark: {
    bg: '#063BD4',
    ink: '#EAF6FF',
    mid: '#A4CFFF',
    accent: '#76B0FF',
    dim: '#4F86FF',
  },
};

export const DEFAULT_LAB_SLIDES: LabSlideConfig[] = [
  {
    id: 'studio',
    group: 'studio',
    visible: true,
    sortOrder: 0,
    name: 'Studio',
    headline: 'Quiet, local-first software.',
    summary:
      '独立构思、设计与工程落地的桌面软件与视觉创作工具。把复杂的工作流收进克制、顺手、可长期陪伴的软件形态里。',
    statusText: 'Open-Source Local Workbench',
    statusLive: true,
    emblem: 'meon-mark',
    fieldWord: 'STUDIO',
    fieldSeed: 31,
    palette: {
      light: {
        bg: '#EFF4FC',
        ink: '#2252D8',
        mid: '#5B83E8',
        accent: '#8AABF3',
        dim: '#BDD1FA',
      },
      dark: {
        bg: '#063BD4',
        ink: '#EAF6FF',
        mid: '#A4CFFF',
        accent: '#76B0FF',
        dim: '#4F86FF',
      },
    },
  },
  {
    id: 'atlas-grid',
    group: 'products',
    visible: true,
    sortOrder: 1,
    name: 'Atlas Grid',
    indexTag: 'Web & Desktop',
    detailTag: 'v1.0.0 · Local-First',
    summary:
      '面向设计工程与组件系统的模块化网格排布画布。支持离线文件目录直读、实时视觉标注与多端视口并行校样。',
    emblem: 'grid-cube',
    fieldWord: 'ATLASGRID',
    fieldSeed: 47,
    metrics: [
      { value: '60 fps', label: '纯前端矢量网格引擎' },
      { value: '0 Cloud', label: '明文目录 · 本地优先' },
      { value: 'MIT', label: '开放源码与插件扩展' },
    ],
    link: {
      label: 'example.com/atlas-grid',
      href: 'https://example.com/atlas-grid',
    },
    palette: {
      light: {
        bg: '#EFF3FA',
        ink: '#3A4EE0',
        mid: '#5C8CE8',
        accent: '#8D7AE8',
        dim: '#BFC9F4',
      },
      dark: {
        bg: '#0A1022',
        ink: '#ECF8FF',
        mid: '#8AD6FF',
        accent: '#9D8BFF',
        dim: '#435A99',
      },
    },
  },
  {
    id: 'mono-keymap',
    group: 'products',
    visible: true,
    sortOrder: 2,
    name: 'MonoKeymap',
    indexTag: 'CLI & Utility',
    detailTag: 'v0.9.0 · macOS & Linux',
    summary:
      '轻量级键盘驱动命令面板与快捷键映射工具。以零延迟本地索引串联常用工作流与代码片段，用极简界面保持专注。',
    emblem: 'aperture',
    fieldWord: 'MONOKEY',
    fieldSeed: 63,
    metrics: [
      { value: '< 10ms', label: '本地模糊索引响应' },
      { value: 'JSON', label: '明文配置 · 易于同步' },
      { value: 'Native', label: '零常驻后台依赖' },
    ],
    link: {
      label: 'example.com/mono-keymap',
      href: 'https://example.com/mono-keymap',
    },
    palette: {
      light: {
        bg: '#ECF5F7',
        ink: '#0F6A80',
        mid: '#3B95AC',
        accent: '#6CB8CC',
        dim: '#B0D9E3',
      },
      dark: {
        bg: '#07242D',
        ink: '#E8FCFF',
        mid: '#84D9EC',
        accent: '#49B0CA',
        dim: '#215D70',
      },
    },
  },
  {
    id: 'about-lab',
    group: 'about',
    visible: true,
    sortOrder: 3,
    name: 'About',
    headline: 'Design Engineer’s independent lab.',
    summary:
      '把日常设计、视觉工程与 AI 工作流里的真实痛点，打磨成轻量、克制、能长期陪伴的独立软件。',
    emblem: 'about-mark',
    fieldWord: 'STUDIO',
    fieldSeed: 19,
    principles: [
      { title: 'Local-First', desc: '明文目录与本地优先，把数据与控制权留给创作者。' },
      { title: 'Quiet Chrome', desc: '退后的中性外壳，把视觉焦点与色彩留给内容本身。' },
      { title: 'Native Speed', desc: '追求低延迟与自然物理手感，不以浮夸牺牲流畅度。' },
      { title: 'Design × Code', desc: '从产品定义、视觉打磨到代码工程，端到端闭环实现。' },
    ],
    palette: {
      light: {
        bg: '#EFF4FC',
        ink: '#2252D8',
        mid: '#5B83E8',
        accent: '#8AABF3',
        dim: '#BDD1FA',
      },
      dark: {
        bg: '#063BD4',
        ink: '#EAF6FF',
        mid: '#A4CFFF',
        accent: '#76B0FF',
        dim: '#4F86FF',
      },
    },
  },
];

function cloneDefaultPalette(): { light: LabGlyphPalette; dark: LabGlyphPalette } {
  return {
    light: { ...DEFAULT_PALETTE.light },
    dark: { ...DEFAULT_PALETTE.dark },
  };
}

function writeFileAtomic(filePath: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  if (typeof data === 'string') {
    fs.writeFileSync(tmpPath, data, 'utf8');
  } else {
    fs.writeFileSync(tmpPath, data);
  }
  fs.renameSync(tmpPath, filePath);
}

function sortSlidesCanonical(slides: LabSlideConfig[]): LabSlideConfig[] {
  return [...slides].sort((a, b) => {
    const ga = GROUP_RANK[a.group] ?? 99;
    const gb = GROUP_RANK[b.group] ?? 99;
    if (ga !== gb) return ga - gb;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id, 'en');
  });
}

function trimOptionalString(raw: unknown, label: string, maxLen: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new LabError(`${label}格式无效`, 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLen) {
    throw new LabError(`${label}不能超过 ${maxLen} 个字符`, 400);
  }
  return trimmed;
}

function sanitizeIconSrc(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new LabError('图标路径格式无效', 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('\0') || trimmed.includes('\\') || /\s/.test(trimmed)) {
    throw new LabError('图标路径包含非法字符', 400);
  }
  if (trimmed.startsWith('/')) {
    const segs = trimmed.split('/').filter(Boolean);
    if (segs.some((seg) => seg === '..' || seg.startsWith('.'))) {
      throw new LabError('图标路径不合法', 400);
    }
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // fall through
  }
  throw new LabError('图标路径必须是站内路径（如 /media/lab/...）或 http(s) 链接', 400);
}

function sanitizeEmblem(raw: unknown): LabEmblemType | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new LabError('内置点阵徽标格式无效', 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!VALID_EMBLEMS.has(trimmed as LabEmblemType)) {
    throw new LabError(
      '内置点阵徽标仅支持 meon-mark、aperture、grid-cube 或 about-mark',
      400
    );
  }
  return trimmed as LabEmblemType;
}

function deriveFieldWord(raw: unknown, name: string, id: string): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 24);
  if (typeof raw === 'string') {
    const fromRaw = clean(raw);
    if (fromRaw) return fromRaw;
  }
  const fromName = clean(name);
  if (fromName) return fromName;
  const fromId = clean(id);
  if (fromId) return fromId;
  return 'STUDIO';
}

function allocateDefaultFieldSeed(existingSlides: LabSlideConfig[]): number {
  const used = new Set(existingSlides.map((s) => s.fieldSeed));
  const preferred = [19, 31, 47, 63, 79, 95, 111, 127, 143, 159];
  for (const candidate of preferred) {
    if (!used.has(candidate)) return candidate;
  }
  let maxSeed = 95;
  for (const s of existingSlides) {
    if (Number.isInteger(s.fieldSeed) && s.fieldSeed > maxSeed) {
      maxSeed = s.fieldSeed;
    }
  }
  return maxSeed + 16;
}

function sanitizeFieldSeed(raw: unknown, fallbackSeed: number): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallbackSeed;
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) {
    throw new LabError('形态种子 (fieldSeed) 必须为正整数', 400);
  }
  return num;
}

function sanitizeLink(raw: unknown): { label: string; href: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') {
    throw new LabError('外链配置格式无效', 400);
  }
  const obj = raw as { label?: unknown; href?: unknown };
  const label = typeof obj.label === 'string' ? obj.label.trim() : '';
  const href = typeof obj.href === 'string' ? obj.href.trim() : '';

  if (!label && !href) {
    return undefined;
  }
  if (!href) {
    throw new LabError('填写外链显示文案时必须同时填写目标链接 (href)', 400);
  }
  if (/\s/.test(href)) {
    throw new LabError('外链地址不能包含空白字符', 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    throw new LabError('外链地址格式无效，请输入合法的 http:// 或 https:// 链接', 400);
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new LabError('外链地址仅支持 http:// 或 https:// 协议', 400);
  }
  const finalLabel =
    label || `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  return { label: finalLabel.slice(0, 120), href };
}

function sanitizeMetrics(raw: unknown): LabMetric[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new LabError('关键指标 (metrics) 必须是数组', 400);
  }
  const cleaned: LabMetric[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const value = typeof (item as { value?: unknown }).value === 'string'
      ? (item as { value: string }).value.trim()
      : '';
    const label = typeof (item as { label?: unknown }).label === 'string'
      ? (item as { label: string }).label.trim()
      : '';
    if (!value || !label) continue;
    cleaned.push({ value: value.slice(0, 48), label: label.slice(0, 96) });
    if (cleaned.length >= 4) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizePrinciples(raw: unknown): LabPrinciple[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new LabError('核心理念 (principles) 必须是数组', 400);
  }
  const cleaned: LabPrinciple[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const title = typeof (item as { title?: unknown }).title === 'string'
      ? (item as { title: string }).title.trim()
      : '';
    const desc = typeof (item as { desc?: unknown }).desc === 'string'
      ? (item as { desc: string }).desc.trim()
      : '';
    if (!title || !desc) continue;
    cleaned.push({ title: title.slice(0, 64), desc: desc.slice(0, 200) });
    if (cleaned.length >= 6) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeSinglePalette(
  raw: unknown,
  mode: 'light' | 'dark',
  fallback: LabGlyphPalette
): LabGlyphPalette {
  if (raw === undefined || raw === null) {
    return { ...fallback };
  }
  if (typeof raw !== 'object') {
    throw new LabError(`调色板 ${mode} 格式无效`, 400);
  }
  const src = raw as Record<string, unknown>;
  const out = {} as LabGlyphPalette;
  for (const key of PALETTE_KEYS) {
    const val = src[key];
    if (typeof val !== 'string') {
      throw new LabError(`调色板 ${mode}.${key} 必须是合法的十六进制色值（#RGB 或 #RRGGBB）`, 400);
    }
    const trimmed = val.trim();
    if (!HEX_COLOR_RE.test(trimmed)) {
      throw new LabError(
        `调色板 ${mode}.${key} 色值「${trimmed}」无效，仅支持 #RGB 或 #RRGGBB`,
        400
      );
    }
    out[key] = trimmed.toUpperCase();
  }
  return out;
}

function sanitizePalette(
  raw: unknown,
  fallback: { light: LabGlyphPalette; dark: LabGlyphPalette } = cloneDefaultPalette()
): { light: LabGlyphPalette; dark: LabGlyphPalette } {
  if (raw === undefined || raw === null) {
    return {
      light: { ...fallback.light },
      dark: { ...fallback.dark },
    };
  }
  if (typeof raw !== 'object') {
    throw new LabError('调色板 (palette) 格式无效', 400);
  }
  const obj = raw as { light?: unknown; dark?: unknown };
  return {
    light: sanitizeSinglePalette(obj.light, 'light', fallback.light),
    dark: sanitizeSinglePalette(obj.dark, 'dark', fallback.dark),
  };
}

function generateUniqueSlideId(name: string, existingIds: Set<string>): string {
  const baseRaw = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  const base = baseRaw || 'lab-item';
  if (!existingIds.has(base)) return base;
  for (let seq = 2; seq < 1000; seq++) {
    const suffix = `-${seq}`;
    const candidate = `${base.slice(0, 48 - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `lab-${crypto.randomBytes(4).toString('hex')}`;
}

function validateExplicitId(rawId: unknown): string {
  if (typeof rawId !== 'string') {
    throw new LabError('ID 格式无效', 400);
  }
  const trimmed = rawId.trim();
  if (!LAB_ID_RE.test(trimmed)) {
    throw new LabError(
      'ID 仅支持 1–48 位小写字母、数字与连字符，且首尾须为字母或数字',
      400
    );
  }
  return trimmed;
}

function normalizeSlideConfig(
  input: Partial<LabSlideConfig> & Record<string, unknown>,
  options: {
    id: string;
    defaultGroup: LabSlideGroup;
    defaultVisible: boolean;
    defaultSortOrder: number;
    defaultFieldSeed: number;
    fallbackPalette?: { light: LabGlyphPalette; dark: LabGlyphPalette };
  }
): LabSlideConfig {
  const groupRaw = input.group ?? options.defaultGroup;
  if (typeof groupRaw !== 'string' || !VALID_GROUPS.has(groupRaw as LabSlideGroup)) {
    throw new LabError('分组仅支持 studio、products 或 about', 400);
  }
  const group = groupRaw as LabSlideGroup;

  if (typeof input.name !== 'string' || !input.name.trim()) {
    throw new LabError('条目名称不能为空', 400);
  }
  const name = input.name.trim();
  if (name.length > 64) {
    throw new LabError('条目名称不能超过 64 个字符', 400);
  }

  if (typeof input.summary !== 'string' || !input.summary.trim()) {
    throw new LabError('简介不能为空', 400);
  }
  const summary = input.summary.trim();
  if (summary.length > 400) {
    throw new LabError('简介不能超过 400 个字符', 400);
  }

  const visible =
    input.visible !== undefined ? Boolean(input.visible) : options.defaultVisible;
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isInteger(input.sortOrder) && input.sortOrder >= 0
      ? input.sortOrder
      : options.defaultSortOrder;

  const indexTag = trimOptionalString(input.indexTag, '目录副标 (indexTag)', 64);
  const detailTag = trimOptionalString(input.detailTag, '详情副标 (detailTag)', 96);
  const headline = trimOptionalString(input.headline, '主标题 (headline)', 120);
  const statusText = trimOptionalString(input.statusText, '状态文案 (statusText)', 120);
  const statusLive = Boolean(input.statusLive) && Boolean(statusText);
  const iconSrc = sanitizeIconSrc(input.iconSrc);
  const emblem = sanitizeEmblem(input.emblem);
  const fieldWord = deriveFieldWord(input.fieldWord, name, options.id);
  const fieldSeed = sanitizeFieldSeed(input.fieldSeed, options.defaultFieldSeed);
  const metrics = sanitizeMetrics(input.metrics);
  const principles = sanitizePrinciples(input.principles);
  const link = sanitizeLink(input.link);
  const palette = sanitizePalette(input.palette, options.fallbackPalette ?? cloneDefaultPalette());

  const slide: LabSlideConfig = {
    id: options.id,
    group,
    visible,
    sortOrder,
    name,
    summary,
    fieldWord,
    fieldSeed,
    palette,
  };

  if (indexTag) slide.indexTag = indexTag;
  if (detailTag) slide.detailTag = detailTag;
  if (headline) slide.headline = headline;
  if (statusText) slide.statusText = statusText;
  if (statusLive) slide.statusLive = true;
  if (iconSrc) slide.iconSrc = iconSrc;
  if (emblem) slide.emblem = emblem;
  if (metrics) slide.metrics = metrics;
  if (principles) slide.principles = principles;
  if (link) slide.link = link;

  return slide;
}

/** Canonical fixed-key representation used for both JSON export and drift comparison */
function toCanonicalSlide(slide: LabSlideConfig): LabSlideConfig {
  const out: LabSlideConfig = {
    id: slide.id,
    group: slide.group,
    visible: Boolean(slide.visible),
    sortOrder: slide.sortOrder,
    name: slide.name,
    ...(slide.indexTag ? { indexTag: slide.indexTag } : {}),
    ...(slide.detailTag ? { detailTag: slide.detailTag } : {}),
    ...(slide.headline ? { headline: slide.headline } : {}),
    summary: slide.summary,
    ...(slide.statusText ? { statusText: slide.statusText } : {}),
    ...(slide.statusLive && slide.statusText ? { statusLive: true } : {}),
    ...(slide.iconSrc ? { iconSrc: slide.iconSrc } : {}),
    ...(slide.emblem ? { emblem: slide.emblem } : {}),
    fieldWord: slide.fieldWord,
    fieldSeed: slide.fieldSeed,
    ...(slide.metrics && slide.metrics.length > 0 ? { metrics: slide.metrics } : {}),
    ...(slide.principles && slide.principles.length > 0
      ? { principles: slide.principles }
      : {}),
    ...(slide.link ? { link: { label: slide.link.label, href: slide.link.href } } : {}),
    palette: {
      light: {
        bg: slide.palette.light.bg.toUpperCase(),
        ink: slide.palette.light.ink.toUpperCase(),
        mid: slide.palette.light.mid.toUpperCase(),
        accent: slide.palette.light.accent.toUpperCase(),
        dim: slide.palette.light.dim.toUpperCase(),
      },
      dark: {
        bg: slide.palette.dark.bg.toUpperCase(),
        ink: slide.palette.dark.ink.toUpperCase(),
        mid: slide.palette.dark.mid.toUpperCase(),
        accent: slide.palette.dark.accent.toUpperCase(),
        dim: slide.palette.dark.dim.toUpperCase(),
      },
    },
  };
  return out;
}

function parseSlideListFromJsonFile(filePath: string): LabSlideConfig[] | null {
  if (!fs.existsSync(filePath)) return null;
  const rawText = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(rawText) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const seenIds = new Set<string>();
  const normalized: LabSlideConfig[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (!entry || typeof entry !== 'object') {
      throw new LabError(`lab-slides.json 第 ${i + 1} 项格式无效`, 400);
    }
    const obj = entry as Partial<LabSlideConfig> & Record<string, unknown>;
    const id = validateExplicitId(obj.id);
    if (seenIds.has(id)) {
      throw new LabError(`lab-slides.json 存在重复 ID：${id}`, 400);
    }
    seenIds.add(id);
    const slide = normalizeSlideConfig(obj, {
      id,
      defaultGroup: 'products',
      defaultVisible: true,
      defaultSortOrder: i,
      defaultFieldSeed: 19 + i * 16,
    });
    normalized.push(toCanonicalSlide(slide));
  }

  return resequenceSlides(normalized);
}

function resequenceSlides(slides: LabSlideConfig[]): LabSlideConfig[] {
  return sortSlidesCanonical(slides).map((s, idx) =>
    toCanonicalSlide({ ...s, sortOrder: idx })
  );
}

function persistSlidesTransaction(slides: LabSlideConfig[]): LabSlideConfig[] {
  const ordered = resequenceSlides(slides);
  const db = getDb();
  const now = nowIso();

  const tx = db.transaction(() => {
    const existingTimestamps = new Map<string, string>();
    const rows = db
      .query<{ id: string; created_at: string }, []>('SELECT id, created_at FROM lab_slides')
      .all();
    for (const r of rows) {
      existingTimestamps.set(r.id, r.created_at);
    }

    db.query('DELETE FROM lab_slides').run();
    const insertStmt = db.query(`
      INSERT INTO lab_slides (
        id, group_name, sort_order, visible, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of ordered) {
      insertStmt.run(
        s.id,
        s.group,
        s.sortOrder,
        s.visible ? 1 : 0,
        JSON.stringify(s),
        existingTimestamps.get(s.id) ?? now,
        now
      );
    }
  });
  tx();

  writeLabExportAtomic(ordered);
  return ordered;
}

function writeLabExportAtomic(slides: LabSlideConfig[]): void {
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
  const payload = JSON.stringify(slides.map(toCanonicalSlide), null, 2) + '\n';
  writeFileAtomic(LAB_EXPORT_PATH, payload);
}

export function exportLabSlidesToFile(): LabSlideConfig[] {
  seedLabSlidesIfNeeded();
  const slides = listLabSlides();
  writeLabExportAtomic(slides);
  return slides;
}

export function seedLabSlidesIfNeeded(): void {
  const db = getDb();
  const count =
    db.query<{ cnt: number }, []>('SELECT COUNT(*) as cnt FROM lab_slides').get()?.cnt ?? 0;

  if (count === 0) {
    let seedSlides: LabSlideConfig[] | null = null;
    try {
      seedSlides = parseSlideListFromJsonFile(SITE_LAB_SLIDES_PATH);
    } catch (err) {
      console.warn(
        '[meon-studio/lab] Failed to parse site lab-slides.json during seed, falling back to defaults:',
        err
      );
    }
    const initial = seedSlides && seedSlides.length > 0 ? seedSlides : DEFAULT_LAB_SLIDES;
    persistSlidesTransaction(initial);
    return;
  }

  if (!fs.existsSync(LAB_EXPORT_PATH)) {
    writeLabExportAtomic(listLabSlides());
  }
}

export function listLabSlides(): LabSlideConfig[] {
  const db = getDb();
  const rows = db
    .query<LabSlideRow, []>(
      `SELECT id, group_name, sort_order, visible, payload_json, created_at, updated_at
       FROM lab_slides
       ORDER BY
         CASE group_name
           WHEN 'studio' THEN 0
           WHEN 'products' THEN 1
           WHEN 'about' THEN 2
           ELSE 9
         END,
         sort_order ASC,
         id ASC`
    )
    .all();

  const slides: LabSlideConfig[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload_json) as Partial<LabSlideConfig> &
        Record<string, unknown>;
      const slide = normalizeSlideConfig(
        {
          ...parsed,
          group: (VALID_GROUPS.has(row.group_name as LabSlideGroup)
            ? row.group_name
            : parsed.group) as LabSlideGroup,
          visible: Boolean(row.visible),
          sortOrder: row.sort_order,
        },
        {
          id: row.id,
          defaultGroup: 'products',
          defaultVisible: Boolean(row.visible),
          defaultSortOrder: row.sort_order,
          defaultFieldSeed: 31,
        }
      );
      slides.push(toCanonicalSlide(slide));
    } catch (err) {
      console.warn(`[meon-studio/lab] Skipping malformed row ${row.id}:`, err);
    }
  }
  return sortSlidesCanonical(slides);
}

export function hasLabDrift(): boolean {
  const currentSlides = listLabSlides();
  if (!fs.existsSync(SITE_LAB_SLIDES_PATH)) {
    return true;
  }

  let siteSlides: LabSlideConfig[] | null = null;
  try {
    siteSlides = parseSlideListFromJsonFile(SITE_LAB_SLIDES_PATH);
  } catch {
    return true;
  }
  if (!siteSlides) return true;

  const normCurrent = JSON.stringify(resequenceSlides(currentSlides));
  const normSite = JSON.stringify(resequenceSlides(siteSlides));
  if (normCurrent !== normSite) {
    return true;
  }

  // Check if any icon referenced via /media/lab/<file> exists in Studio's LAB_ICONS_DIR
  // and is missing or newer/different compared to <TARGET_SITE_REPO>/site/public/media/lab/<file>
  for (const slide of currentSlides) {
    if (!slide.iconSrc || !slide.iconSrc.startsWith('/media/lab/')) continue;
    const fileName = slide.iconSrc.slice('/media/lab/'.length);
    if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.startsWith('.')) {
      continue;
    }

    let studioIconPath: string;
    let siteIconPath: string;
    try {
      studioIconPath = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, fileName));
      siteIconPath = assertInside(SITE_LAB_ICONS_DIR, path.join(SITE_LAB_ICONS_DIR, fileName));
    } catch {
      continue;
    }

    if (!fs.existsSync(studioIconPath) || !fs.statSync(studioIconPath).isFile()) {
      continue;
    }
    if (!fs.existsSync(siteIconPath) || !fs.statSync(siteIconPath).isFile()) {
      return true;
    }

    const studioStat = fs.statSync(studioIconPath);
    const siteStat = fs.statSync(siteIconPath);
    if (studioStat.size !== siteStat.size) {
      return true;
    }
    const studioBuf = fs.readFileSync(studioIconPath);
    const siteBuf = fs.readFileSync(siteIconPath);
    if (Buffer.compare(studioBuf, siteBuf) !== 0) {
      return true;
    }
  }

  return false;
}

export function getLabSlidesResponse(): LabSlidesResponse {
  const slides = listLabSlides();
  const visibleCount = slides.filter((s) => s.visible).length;
  const hiddenCount = slides.length - visibleCount;
  return {
    slides,
    labChanged: hasLabDrift(),
    visibleCount,
    hiddenCount,
  };
}

export function createLabSlide(
  input: Partial<LabSlideConfig> & Record<string, unknown>
): LabSlidesResponse {
  if (!input || typeof input !== 'object') {
    throw new LabError('请提供有效的条目数据', 400);
  }
  const existing = listLabSlides();
  const existingIds = new Set(existing.map((s) => s.id));

  let id: string;
  if (typeof input.id === 'string' && input.id.trim()) {
    id = validateExplicitId(input.id);
    if (existingIds.has(id)) {
      throw new LabError(`已存在 ID 为「${id}」的 Lab 条目`, 409);
    }
  } else {
    const rawName = typeof input.name === 'string' ? input.name.trim() : '';
    if (!rawName) {
      throw new LabError('条目名称不能为空', 400);
    }
    id = generateUniqueSlideId(rawName, existingIds);
  }

  const groupRaw = input.group ?? 'products';
  if (typeof groupRaw !== 'string' || !VALID_GROUPS.has(groupRaw as LabSlideGroup)) {
    throw new LabError('分组仅支持 studio、products 或 about', 400);
  }
  const group = groupRaw as LabSlideGroup;

  // Place new item at the tail of its group
  const groupMaxOrder = existing
    .filter((s) => s.group === group)
    .reduce((acc, s) => Math.max(acc, s.sortOrder), -1);

  const slide = normalizeSlideConfig(input, {
    id,
    defaultGroup: group,
    defaultVisible: true,
    defaultSortOrder: groupMaxOrder + 1,
    defaultFieldSeed: allocateDefaultFieldSeed(existing),
    fallbackPalette: cloneDefaultPalette(),
  });

  const nextSlides = [...existing, slide];
  if (nextSlides.filter((s) => s.visible).length === 0) {
    throw new LabError('至少保留 1 个展示条目，否则 /lab/ 页面将为空', 400);
  }

  persistSlidesTransaction(nextSlides);
  return getLabSlidesResponse();
}

export function updateLabSlide(
  id: string,
  input: Partial<LabSlideConfig> & Record<string, unknown>
): LabSlidesResponse {
  if (!input || typeof input !== 'object') {
    throw new LabError('请提供有效的条目更新数据', 400);
  }
  const existingSlides = listLabSlides();
  const idx = existingSlides.findIndex((s) => s.id === id);
  if (idx === -1) {
    throw new LabError(`找不到 Lab 条目：${id}`, 404);
  }
  const existing = existingSlides[idx];

  if (typeof input.id === 'string' && input.id.trim() && input.id.trim() !== id) {
    throw new LabError('不支持修改已有条目的 ID', 400);
  }

  // Distinguish full editor form replacement (contains name, summary & palette)
  // from sparse PATCH-like updates so clearing optional fields via `undefined` or `''`/`null` both work.
  const isFullReplacement =
    'name' in input && 'summary' in input && 'palette' in input;

  const merged: Partial<LabSlideConfig> & Record<string, unknown> = isFullReplacement
    ? {
        ...input,
        id,
        group: input.group ?? existing.group,
        visible: input.visible !== undefined ? input.visible : existing.visible,
        sortOrder: input.sortOrder !== undefined ? input.sortOrder : existing.sortOrder,
        fieldSeed: input.fieldSeed !== undefined ? input.fieldSeed : existing.fieldSeed,
      }
    : {
        ...existing,
        ...input,
        id,
      };

  const nextSlide = normalizeSlideConfig(merged, {
    id,
    defaultGroup: existing.group,
    defaultVisible: existing.visible,
    defaultSortOrder: existing.sortOrder,
    defaultFieldSeed: existing.fieldSeed,
    fallbackPalette: existing.palette,
  });

  // Protect sole studio hero from being moved out of studio group if it's the only one
  if (existing.group === 'studio' && nextSlide.group !== 'studio') {
    const studioCount = existingSlides.filter((s) => s.group === 'studio').length;
    if (studioCount <= 1) {
      throw new LabError('至少保留 1 个主视觉条目（studio）', 400);
    }
  }

  const nextSlides = existingSlides.map((s) => (s.id === id ? nextSlide : s));
  if (nextSlides.filter((s) => s.visible).length === 0) {
    throw new LabError('至少保留 1 个展示条目，否则 /lab/ 页面将为空', 400);
  }

  persistSlidesTransaction(nextSlides);
  return getLabSlidesResponse();
}

export function setLabSlideVisibility(id: string, visible: boolean): LabSlidesResponse {
  const existingSlides = listLabSlides();
  const existing = existingSlides.find((s) => s.id === id);
  if (!existing) {
    throw new LabError(`找不到 Lab 条目：${id}`, 404);
  }

  const nextVisible = Boolean(visible);
  if (!nextVisible) {
    const otherVisible = existingSlides.filter((s) => s.id !== id && s.visible).length;
    if (otherVisible === 0) {
      throw new LabError('至少保留 1 个展示条目，否则 /lab/ 页面将为空', 400);
    }
  }

  const nextSlides = existingSlides.map((s) =>
    s.id === id ? toCanonicalSlide({ ...s, visible: nextVisible }) : s
  );
  persistSlidesTransaction(nextSlides);
  return getLabSlidesResponse();
}

export function reorderLabSlides(ids: string[]): LabSlidesResponse {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new LabError('请提供有效的排序 ID 列表', 400);
  }

  const existingSlides = listLabSlides();
  const orderIndex = new Map<string, number>();
  for (let i = 0; i < ids.length; i++) {
    const key = typeof ids[i] === 'string' ? ids[i].trim() : '';
    if (key && !orderIndex.has(key)) {
      orderIndex.set(key, i);
    }
  }

  const matchedAny = existingSlides.some((s) => orderIndex.has(s.id));
  if (!matchedAny) {
    throw new LabError('排序列表中未匹配到有效的 Lab 条目', 400);
  }

  const reordered = [...existingSlides].sort((a, b) => {
    const ga = GROUP_RANK[a.group] ?? 99;
    const gb = GROUP_RANK[b.group] ?? 99;
    if (ga !== gb) return ga - gb;

    const ia = orderIndex.has(a.id) ? orderIndex.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const ib = orderIndex.has(b.id) ? orderIndex.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (ia !== ib) return ia - ib;

    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id, 'en');
  });

  const withOrders = reordered.map((s, idx) => toCanonicalSlide({ ...s, sortOrder: idx }));
  persistSlidesTransaction(withOrders);
  return getLabSlidesResponse();
}

export function deleteLabSlide(id: string): LabSlidesResponse {
  const existingSlides = listLabSlides();
  const existing = existingSlides.find((s) => s.id === id);
  if (!existing) {
    throw new LabError(`找不到 Lab 条目：${id}`, 404);
  }

  if (existing.group === 'studio') {
    const studioCount = existingSlides.filter((s) => s.group === 'studio').length;
    if (studioCount <= 1) {
      throw new LabError('不可删除唯一的主视觉条目（studio），如需暂不展示请切换为隐藏', 400);
    }
  }

  const remaining = existingSlides.filter((s) => s.id !== id);
  if (remaining.filter((s) => s.visible).length === 0) {
    throw new LabError('至少保留 1 个展示条目，否则 /lab/ 页面将为空', 400);
  }

  persistSlidesTransaction(remaining);

  // Clean up unreferenced uploaded icons for this deleted slide in LAB_ICONS_DIR
  if (fs.existsSync(LAB_ICONS_DIR)) {
    const referencedFiles = new Set(
      remaining
        .map((s) => s.iconSrc)
        .filter((src): src is string => Boolean(src && src.startsWith('/media/lab/')))
        .map((src) => src.slice('/media/lab/'.length))
    );
    try {
      for (const entry of fs.readdirSync(LAB_ICONS_DIR)) {
        if (entry.startsWith(`${id}-icon.`) && !referencedFiles.has(entry)) {
          const target = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, entry));
          if (fs.existsSync(target) && fs.statSync(target).isFile()) {
            fs.unlinkSync(target);
          }
        }
      }
    } catch {
      // ignore cleanup errors
    }
  }

  return getLabSlidesResponse();
}

export async function saveLabSlideIcon(
  id: string,
  file: File
): Promise<{ iconSrc: string; response: LabSlidesResponse }> {
  const existingSlides = listLabSlides();
  const existing = existingSlides.find((s) => s.id === id);
  if (!existing) {
    throw new LabError(`找不到 Lab 条目：${id}`, 404);
  }

  if (!(file instanceof File)) {
    throw new LabError('缺少有效的图标文件', 400);
  }
  if (file.size <= 0) {
    throw new LabError('上传的图标文件为空', 400);
  }
  if (file.size > MAX_ICON_BYTES) {
    throw new LabError('图标文件大小不能超过 5 MB', 400);
  }

  const ext = path.extname(file.name || '').toLowerCase();
  if (!ALLOWED_ICON_EXTS.has(ext)) {
    throw new LabError('图标仅支持 .webp、.png、.jpg、.jpeg、.svg 格式', 400);
  }

  fs.mkdirSync(LAB_ICONS_DIR, { recursive: true });
  const fileName = `${id}-icon${ext}`;
  const destPath = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, fileName));

  // Remove any previous local icon with a different extension for the same slide ID
  for (const prevExt of ALLOWED_ICON_EXTS) {
    if (prevExt === ext) continue;
    const stalePath = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, `${id}-icon${prevExt}`));
    if (fs.existsSync(stalePath) && fs.statSync(stalePath).isFile()) {
      try {
        fs.unlinkSync(stalePath);
      } catch {
        // ignore
      }
    }
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  writeFileAtomic(destPath, bytes);

  const iconSrc = `/media/lab/${fileName}`;
  const nextSlides = existingSlides.map((s) =>
    s.id === id ? toCanonicalSlide({ ...s, iconSrc }) : s
  );
  persistSlidesTransaction(nextSlides);

  return {
    iconSrc,
    response: getLabSlidesResponse(),
  };
}

export function resetLabSlidesFromSite(): LabSlidesResponse {
  let targetSlides: LabSlideConfig[] | null = null;
  if (fs.existsSync(SITE_LAB_SLIDES_PATH)) {
    try {
      targetSlides = parseSlideListFromJsonFile(SITE_LAB_SLIDES_PATH);
    } catch (err) {
      throw new LabError(
        `读取官网 lab-slides.json 失败：${err instanceof Error ? err.message : String(err)}`,
        500
      );
    }
  }

  const slidesToRestore =
    targetSlides && targetSlides.length > 0 ? targetSlides : DEFAULT_LAB_SLIDES;

  persistSlidesTransaction(slidesToRestore);

  // Clear local staged/uploaded icon overrides so Studio cleanly matches the live site
  if (fs.existsSync(LAB_ICONS_DIR)) {
    try {
      for (const entry of fs.readdirSync(LAB_ICONS_DIR)) {
        if (entry.startsWith('.')) continue;
        const full = assertInside(LAB_ICONS_DIR, path.join(LAB_ICONS_DIR, entry));
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
        }
      }
    } catch {
      // ignore
    }
  }

  return getLabSlidesResponse();
}
