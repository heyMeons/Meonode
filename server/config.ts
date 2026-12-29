import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const STUDIO_ROOT = path.resolve(import.meta.dir, '..');
export const DATA_DIR = path.join(STUDIO_ROOT, 'data');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
export const LAB_EXPORT_PATH = path.join(EXPORTS_DIR, 'lab-slides.json');
export const LAB_ICONS_DIR = path.join(DATA_DIR, 'lab-icons');
export const CONTENT_DIR = path.join(DATA_DIR, 'content');
export const JOBS_DIR = path.join(DATA_DIR, 'jobs');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups', 'skills');
export const DB_PATH = path.join(DATA_DIR, 'studio.db');
export const DIST_WEB_DIR = path.join(STUDIO_ROOT, 'dist', 'web');
export const SCHEMA_DIR = path.join(STUDIO_ROOT, 'schema');
export const CONFIG_DIR = path.join(STUDIO_ROOT, 'config');

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.STUDIO_PORT || 4390);

function expandHome(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function resolveEnvPath(rawValue: string | undefined, fallback: string): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return fallback;
  const expanded = expandHome(trimmed);
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(STUDIO_ROOT, expanded);
}

export function buildAugmentedPath(): string {
  const home = os.homedir();
  const extra = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  const existing = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return Array.from(new Set([...extra, ...existing])).join(path.delimiter);
}

function detectDefaultAgyBin(): string {
  const envBin = (process.env.MEON_STUDIO_AGY_BIN || '').trim();
  if (envBin) {
    return expandHome(envBin);
  }
  const localBin = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(localBin)) {
    return localBin;
  }
  return 'agy';
}

export const AGY_BIN = detectDefaultAgyBin();

export function resolveAgyBin(): string | null {
  if (!AGY_BIN) return null;
  if (AGY_BIN.includes(path.sep) || AGY_BIN.includes('/')) {
    return fs.existsSync(AGY_BIN) ? AGY_BIN : null;
  }
  return Bun.which(AGY_BIN, { PATH: buildAugmentedPath() });
}

export const SKILLS_ROOT = resolveEnvPath(
  process.env.MEON_STUDIO_SKILLS_ROOT,
  path.join(os.homedir(), '.gemini', 'config', 'skills')
);
export const CURATOR_QA_SCRIPT = path.join(
  SKILLS_ROOT,
  'meon-portfolio-case',
  'scripts',
  'preflight-qa.py'
);

export const NAS_READONLY_ROOT = resolveEnvPath(
  process.env.MEON_STUDIO_READONLY_ROOT,
  path.join(STUDIO_ROOT, 'data', 'readonly-inbox')
);
export const TARGET_SITE_REPO = resolveEnvPath(
  process.env.MEON_STUDIO_SITE_REPO,
  path.resolve(STUDIO_ROOT, '../my-site')
);

export const TARGET_SITE_URL = (process.env.MEON_STUDIO_SITE_URL || '')
  .trim()
  .replace(/\/+$/, '');
export const TARGET_SITE_NAME =
  (process.env.MEON_STUDIO_SITE_NAME || '').trim() || '目标站点';
export const SITE_DEBUG_URL = (process.env.MEON_STUDIO_DEBUG_URL || '').trim();
export const DEPLOY_CONSOLE_URL = (
  process.env.MEON_STUDIO_DEPLOY_CONSOLE_URL || ''
).trim();
export const PII_PATTERNS_ENV = (process.env.MEON_STUDIO_PII_PATTERNS || '').trim();
export const RELEASE_PASSPHRASE = (
  process.env.MEON_STUDIO_RELEASE_PASSPHRASE || ''
).trim();
export const DEFAULT_MODEL_ID = (
  process.env.MEON_STUDIO_DEFAULT_MODEL || ''
).trim();

export const RESERVED_QUEUE_PATH = path.join(DATA_DIR, 'intake-queue.json');
export const META_CASE_SEED_PATH = path.join(DATA_DIR, 'meta-case-seed.md');
export const META_CASE_ARCHIVE_DIR = path.join(DATA_DIR, 'meta-case');

export function readReservedQueue() {
  if (!fs.existsSync(RESERVED_QUEUE_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(RESERVED_QUEUE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function ensureRuntimeDirs() {
  for (const dir of [
    DATA_DIR,
    EXPORTS_DIR,
    LAB_ICONS_DIR,
    CONTENT_DIR,
    path.join(CONTENT_DIR, 'works'),
    path.join(CONTENT_DIR, 'vibe'),
    path.join(CONTENT_DIR, 'opensource'),
    path.join(CONTENT_DIR, 'articles'),
    JOBS_DIR,
    BACKUPS_DIR,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function assertInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Path escapes allowed boundary: ${targetPath}`);
  }
  return resolvedTarget;
}

export function isInsideNas(p: string): boolean {
  if (!NAS_READONLY_ROOT) return false;
  const resolved = path.resolve(p);
  const nas = path.resolve(NAS_READONLY_ROOT);
  return resolved === nas || resolved.startsWith(nas + path.sep);
}

function resolveSkillEntryPath(rawPath: string): string {
  const replaced = rawPath.replace(/^\$\{SKILLS_ROOT\}/, SKILLS_ROOT);
  const expanded = expandHome(replaced);
  if (path.isAbsolute(expanded)) return path.resolve(expanded);
  return path.resolve(SKILLS_ROOT, expanded);
}

export function readSkillsRegistry(): {
  skills: Array<{
    id: string;
    name: string;
    path: string;
    collections: string[];
    supportsEvolution: boolean;
    evolutionProtocol?: string;
    qaScript?: string;
    description: string;
  }>;
  models: Array<{ id: string; label: string; recommended?: boolean }>;
} {
  const raw = fs.readFileSync(path.join(CONFIG_DIR, 'skills-registry.json'), 'utf8');
  const parsed = JSON.parse(raw) as {
    skills: Array<{
      id: string;
      name: string;
      path: string;
      collections: string[];
      supportsEvolution: boolean;
      evolutionProtocol?: string;
      qaScript?: string;
      description: string;
    }>;
    models: Array<{ id: string; label: string; recommended?: boolean }>;
  };

  const skills = (parsed.skills || []).map((s) => ({
    ...s,
    path: resolveSkillEntryPath(s.path),
    ...(s.evolutionProtocol
      ? { evolutionProtocol: resolveSkillEntryPath(s.evolutionProtocol) }
      : {}),
    ...(s.qaScript ? { qaScript: resolveSkillEntryPath(s.qaScript) } : {}),
  }));

  const models = Array.isArray(parsed.models) && parsed.models.length > 0
    ? parsed.models.map((m) => ({ ...m }))
    : [{ id: 'default', label: '默认可用模型（本机 agy CLI）', recommended: true }];

  if (DEFAULT_MODEL_ID && DEFAULT_MODEL_ID !== 'default') {
    const existing = models.find((m) => m.id === DEFAULT_MODEL_ID);
    for (const m of models) m.recommended = false;
    if (existing) {
      existing.recommended = true;
    } else {
      models.unshift({
        id: DEFAULT_MODEL_ID,
        label: `${DEFAULT_MODEL_ID}（环境变量默认）`,
        recommended: true,
      });
    }
  }

  return { skills, models };
}
