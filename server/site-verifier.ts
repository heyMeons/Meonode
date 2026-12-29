import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  DEPLOY_CONSOLE_URL,
  SITE_DEBUG_URL,
  TARGET_SITE_REPO,
  TARGET_SITE_URL,
  assertInside,
  buildAugmentedPath,
} from './config';
import { deleteSetting, getDb, getSetting, setSetting, type ItemRow } from './db';
import type { CollectionType } from './schema';

export type SiteVerifyTarget = 'auto' | 'production' | 'esa_debug';

export type RemoteSiteStatus =
  | 'reachable'
  | 'auth_expired'
  | 'dns_pending'
  | 'unreachable'
  | 'unconfigured';

export type ItemPresenceState =
  | 'live_verified'
  | 'live_missing'
  | 'local_ready_remote_blocked'
  | 'pending_push'
  | 'missing_in_site';

export type ItemRemoteStatus =
  | 'live_ok'
  | 'live_missing'
  | 'auth_expired'
  | 'dns_pending'
  | 'unreachable'
  | 'skipped';

export interface SiteItemVerification {
  key: string;
  collection: CollectionType;
  slug: string;
  inManifest: boolean;
  inDist: boolean;
  localSiteUrl: string;
  localStaticUrl: string;
  remoteStatus: ItemRemoteStatus;
  remoteHttpStatus: number | null;
  remoteSiteUrl: string | null;
  remoteStaticUrl: string | null;
  presenceState: ItemPresenceState;
  detail: string;
}

export interface SiteVerificationSettings {
  verifyTarget: SiteVerifyTarget;
  productionUrl: string;
  esaDebugUrl: string;
  esaConsoleUrl: string;
  hasEsaAuthParams: boolean;
}

export interface SiteVerificationReport {
  checkedAt: string;
  settings: SiteVerificationSettings;
  localSite: {
    distReady: boolean;
    distStale: boolean;
    distBuiltAt: string | null;
    manifestCount: number;
    aheadOfOriginMain: number;
    homeUrl: string;
    labUrl: string;
  };
  remoteSite: {
    probedTarget: 'production' | 'esa_debug';
    probedOrigin: string;
    status: RemoteSiteStatus;
    httpStatus: number | null;
    llmsReachable: boolean | null;
    message: string;
    openUrl: string | null;
  };
  summary: {
    totalPublished: number;
    liveVerifiedCount: number;
    liveMissingCount: number;
    localReadyCount: number;
    missingInSiteCount: number;
  };
  items: Record<string, SiteItemVerification>;
}

export class SiteVerifyError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'SiteVerifyError';
    this.status = status;
  }
}

export const SITE_DIR = path.join(TARGET_SITE_REPO, 'site');
export const SITE_DIST_DIR = path.join(SITE_DIR, 'dist');
const SITE_MANIFEST_PATH = path.join(SITE_DIR, 'src', 'data', 'studio-manifest.json');

const SETTING_VERIFY_TARGET = 'site_verify.target';
const SETTING_PRODUCTION_URL = 'site_verify.production_url';
const SETTING_ESA_DEBUG_URL = 'site_verify.esa_debug_url';

export const DEFAULT_VERIFY_TARGET: SiteVerifyTarget = 'auto';
export const DEFAULT_PRODUCTION_URL = TARGET_SITE_URL;
export const DEFAULT_ESA_DEBUG_URL = SITE_DEBUG_URL;
export const ESA_CONSOLE_URL = DEPLOY_CONSOLE_URL;

const CACHE_TTL_MS = 30_000;
const SINGLE_REQ_TIMEOUT_MS = 6_000;
const AUTO_PROD_TIMEOUT_MS = 3_500;
const DNS_CHECK_TIMEOUT_MS = 2_000;
const MAX_REDIRECT_HOPS = 3;
const ITEM_PROBE_CONCURRENCY = 4;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const VALID_TARGETS = new Set<SiteVerifyTarget>(['auto', 'production', 'esa_debug']);

interface RemoteItemProbeResult {
  remoteStatus: ItemRemoteStatus;
  remoteHttpStatus: number | null;
}

interface CachedRemoteProbe {
  cacheKey: string;
  checkedAt: string;
  expiresAt: number;
  remoteSite: SiteVerificationReport['remoteSite'];
  itemProbes: Record<string, RemoteItemProbeResult>;
}

let remoteProbeCache: CachedRemoteProbe | null = null;
let rebuildInFlight: Promise<SiteVerificationReport> | null = null;

export function invalidateSiteVerifyCache(): void {
  remoteProbeCache = null;
}

function hasQueryParams(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).search.length > 1;
  } catch {
    return false;
  }
}

function validateHttpUrl(
  raw: unknown,
  fieldLabel: string,
  options?: { allowEmptyFallback?: string; stripRootTrailingSlash?: boolean }
): string {
  if (typeof raw !== 'string') {
    throw new SiteVerifyError(`${fieldLabel}必须是有效的链接字符串`, 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options?.allowEmptyFallback !== undefined) {
      return options.allowEmptyFallback;
    }
    throw new SiteVerifyError(`${fieldLabel}不能为空`, 400);
  }
  if (/\s/.test(trimmed)) {
    throw new SiteVerifyError(`${fieldLabel}不能包含空白字符`, 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SiteVerifyError(`${fieldLabel}格式无效，请输入完整的 http:// 或 https:// 链接`, 400);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SiteVerifyError(`${fieldLabel}仅支持 http:// 或 https:// 协议`, 400);
  }
  if (!parsed.hostname) {
    throw new SiteVerifyError(`${fieldLabel}缺少有效域名`, 400);
  }
  if (options?.stripRootTrailingSlash && parsed.pathname === '/' && !parsed.search && !parsed.hash) {
    return parsed.origin;
  }
  return trimmed;
}

function safeStoredUrl(raw: string | null, fallback: string, stripRootTrailingSlash = false): string {
  const source = raw ?? fallback;
  if (!source || !source.trim()) return '';
  try {
    return validateHttpUrl(source, 'URL', { stripRootTrailingSlash });
  } catch {
    return '';
  }
}

export function getSiteVerificationSettings(): SiteVerificationSettings {
  const rawTarget = getSetting(SETTING_VERIFY_TARGET);
  const verifyTarget: SiteVerifyTarget =
    rawTarget && VALID_TARGETS.has(rawTarget as SiteVerifyTarget)
      ? (rawTarget as SiteVerifyTarget)
      : DEFAULT_VERIFY_TARGET;

  const productionUrl = safeStoredUrl(
    getSetting(SETTING_PRODUCTION_URL),
    DEFAULT_PRODUCTION_URL,
    true
  );
  const esaDebugUrl = safeStoredUrl(
    getSetting(SETTING_ESA_DEBUG_URL),
    DEFAULT_ESA_DEBUG_URL,
    false
  );

  return {
    verifyTarget,
    productionUrl,
    esaDebugUrl,
    esaConsoleUrl: ESA_CONSOLE_URL,
    hasEsaAuthParams: hasQueryParams(esaDebugUrl),
  };
}

export function updateSiteVerificationSettings(input: {
  verifyTarget?: unknown;
  productionUrl?: unknown;
  esaDebugUrl?: unknown;
}): SiteVerificationSettings {
  let nextTarget: SiteVerifyTarget | undefined;
  let nextProdUrl: string | null | undefined; // null => clear
  let nextEsaUrl: string | null | undefined; // null => clear

  if (input.verifyTarget !== undefined) {
    if (
      typeof input.verifyTarget !== 'string' ||
      !VALID_TARGETS.has(input.verifyTarget as SiteVerifyTarget)
    ) {
      throw new SiteVerifyError('检测目标无效，仅支持 auto、production 或 esa_debug', 400);
    }
    nextTarget = input.verifyTarget as SiteVerifyTarget;
  }

  if (input.productionUrl !== undefined) {
    if (
      input.productionUrl === null ||
      (typeof input.productionUrl === 'string' && !input.productionUrl.trim())
    ) {
      nextProdUrl = null;
    } else {
      nextProdUrl = validateHttpUrl(input.productionUrl, '正式站点域名', {
        stripRootTrailingSlash: true,
      });
    }
  }

  if (input.esaDebugUrl !== undefined) {
    if (input.esaDebugUrl === null || (typeof input.esaDebugUrl === 'string' && !input.esaDebugUrl.trim())) {
      nextEsaUrl = null;
    } else {
      nextEsaUrl = validateHttpUrl(input.esaDebugUrl, '调试预览链接');
    }
  }

  if (nextTarget !== undefined) {
    setSetting(SETTING_VERIFY_TARGET, nextTarget);
  }
  if (nextProdUrl !== undefined) {
    if (nextProdUrl === null) {
      deleteSetting(SETTING_PRODUCTION_URL);
    } else {
      setSetting(SETTING_PRODUCTION_URL, nextProdUrl);
    }
  }
  if (nextEsaUrl !== undefined) {
    if (nextEsaUrl === null) {
      deleteSetting(SETTING_ESA_DEBUG_URL);
    } else {
      setSetting(SETTING_ESA_DEBUG_URL, nextEsaUrl);
    }
  }

  invalidateSiteVerifyCache();
  return getSiteVerificationSettings();
}

interface ManifestItemEntry {
  c: string;
  s: string;
  pe: string;
}

function readLocalManifest(): { mtimeMs: number | null; items: ManifestItemEntry[] } {
  if (!fs.existsSync(SITE_MANIFEST_PATH)) {
    return { mtimeMs: null, items: [] };
  }
  try {
    const stat = fs.statSync(SITE_MANIFEST_PATH);
    const parsed = JSON.parse(fs.readFileSync(SITE_MANIFEST_PATH, 'utf8')) as {
      generatedAt?: string;
      items?: Array<{ c?: string; s?: string; pe?: string }>;
    };
    const parsedTs = parsed.generatedAt ? Date.parse(parsed.generatedAt) : Number.NaN;
    const effectiveMs = Number.isFinite(parsedTs) ? parsedTs : stat.mtimeMs;
    const items: ManifestItemEntry[] = (parsed.items || [])
      .filter((x): x is { c: string; s: string; pe?: string } => Boolean(x?.c && x?.s))
      .map((x) => ({
        c: x.c,
        s: x.s,
        pe: x.pe || 'index.html',
      }));
    return { mtimeMs: effectiveMs, items };
  } catch {
    return { mtimeMs: null, items: [] };
  }
}

function checkDistItemExists(collection: string, slug: string, previewEntry: string): boolean {
  if (!fs.existsSync(SITE_DIST_DIR)) return false;
  try {
    const targetPath = assertInside(
      SITE_DIST_DIR,
      path.join(SITE_DIST_DIR, 'studio-content', collection, slug, previewEntry || 'index.html')
    );
    if (!fs.existsSync(targetPath)) return false;
    const st = fs.statSync(targetPath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

async function getAheadOfOriginMain(): Promise<number> {
  if (!fs.existsSync(TARGET_SITE_REPO)) return 0;
  try {
    const proc = Bun.spawn(['git', 'rev-list', '--count', 'origin/main..HEAD'], {
      cwd: TARGET_SITE_REPO,
      env: { ...process.env, PATH: buildAugmentedPath() },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (code !== 0) return 0;
    const parsed = Number(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function encodePathSegments(rel: string): string {
  return rel
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function isAliyunLoginHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'account.aliyun.com' ||
    lower === 'signin.aliyun.com' ||
    lower.endsWith('.account.aliyun.com') ||
    lower.endsWith('.signin.aliyun.com')
  );
}

function isFake404Html(bodyText: string): boolean {
  if (!bodyText) return false;
  return bodyText.includes('<title>404') || /<title[^>]*>\s*404\b/i.test(bodyText);
}

function extractSetCookies(headers: Headers): string[] {
  const h = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === 'function') {
    return h.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeCookiesFromHeaders(
  headers: Headers,
  cookieJar: Map<string, string>,
  responseOrigin: string,
  allowedOrigin: string
): void {
  if (responseOrigin !== allowedOrigin) return;
  for (const raw of extractSetCookies(headers)) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (!name) continue;
    cookieJar.set(name, val);
  }
}

function serializeCookieJar(cookieJar: Map<string, string>): string {
  const pairs: string[] = [];
  for (const [k, v] of cookieJar.entries()) {
    pairs.push(`${k}=${v}`);
  }
  return pairs.join('; ');
}

function isDnsErrorObject(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; cause?: unknown };
  const parts = [
    typeof e.code === 'string' ? e.code : '',
    typeof e.message === 'string' ? e.message : '',
    e.cause && typeof e.cause === 'object' && typeof (e.cause as { code?: unknown }).code === 'string'
      ? String((e.cause as { code?: unknown }).code)
      : '',
    e.cause && typeof e.cause === 'object' && typeof (e.cause as { message?: unknown }).message === 'string'
      ? String((e.cause as { message?: unknown }).message)
      : '',
  ].join(' ');
  return /\b(ENOTFOUND|EAI_AGAIN|ENODATA|getaddrinfo|Unable to connect)\b/i.test(parts);
}

async function isDomainUnresolved(hostname: string): Promise<boolean> {
  if (!hostname || hostname === 'localhost' || net.isIP(hostname) !== 0) {
    return false;
  }
  try {
    await Promise.race([
      dns.lookup(hostname),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('DNS_TIMEOUT')), DNS_CHECK_TIMEOUT_MS)
      ),
    ]);
    return false;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = (err as { message?: string })?.message || '';
    return (
      code === 'ENOTFOUND' ||
      code === 'ENODATA' ||
      code === 'EAI_AGAIN' ||
      /ENOTFOUND|EAI_AGAIN|ENODATA|getaddrinfo/i.test(msg)
    );
  }
}

interface FetchProbeResult {
  ok: boolean;
  httpStatus: number | null;
  finalUrl: string;
  bodyText: string;
  authRedirected: boolean;
  dnsError: boolean;
  networkError: string | null;
}

async function fetchWithRedirects(
  targetUrl: string,
  options: {
    timeoutMs: number;
    cookieJar: Map<string, string>;
    allowedOrigin: string;
  }
): Promise<FetchProbeResult> {
  let currentUrl = targetUrl;
  let lastStatus: number | null = null;
  let lastBody = '';

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const parsedCurrent = new URL(currentUrl);
      const headers: Record<string, string> = {
        'User-Agent': 'Meon-Studio-SiteVerifier/1.0',
        Accept: 'text/html,application/xhtml+xml,text/plain,*/*;q=0.8',
      };
      if (parsedCurrent.origin === options.allowedOrigin && options.cookieJar.size > 0) {
        headers.Cookie = serializeCookieJar(options.cookieJar);
      }

      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: controller.signal,
      });

      lastStatus = res.status;
      mergeCookiesFromHeaders(res.headers, options.cookieJar, parsedCurrent.origin, options.allowedOrigin);

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        if (!location) {
          lastBody = await res.text().catch(() => '');
          return {
            ok: false,
            httpStatus: res.status,
            finalUrl: currentUrl,
            bodyText: lastBody,
            authRedirected: false,
            dnsError: false,
            networkError: null,
          };
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return {
            ok: false,
            httpStatus: res.status,
            finalUrl: currentUrl,
            bodyText: '',
            authRedirected: false,
            dnsError: false,
            networkError: null,
          };
        }

        // Discard redirect body cleanly
        try {
          await res.body?.cancel();
        } catch {}

        if (isAliyunLoginHost(nextUrl.hostname)) {
          return {
            ok: false,
            httpStatus: res.status,
            finalUrl: nextUrl.origin + nextUrl.pathname,
            bodyText: '',
            authRedirected: true,
            dnsError: false,
            networkError: null,
          };
        }

        if (hop === MAX_REDIRECT_HOPS) {
          return {
            ok: false,
            httpStatus: res.status,
            finalUrl: nextUrl.origin + nextUrl.pathname,
            bodyText: '',
            authRedirected: false,
            dnsError: false,
            networkError: '重定向次数过多',
          };
        }

        currentUrl = nextUrl.toString();
        continue;
      }

      lastBody = await res.text().catch(() => '');
      return {
        ok: res.status === 200,
        httpStatus: res.status,
        finalUrl: currentUrl,
        bodyText: lastBody,
        authRedirected: isAliyunLoginHost(parsedCurrent.hostname),
        dnsError: false,
        networkError: null,
      };
    } catch (err) {
      const hostname = new URL(currentUrl).hostname;
      let dnsErr = isDnsErrorObject(err);
      // Local HTTP proxies often close the tunnel (ECONNRESET) when DNS fails for an unconfigured domain.
      if (!dnsErr) {
        dnsErr = await isDomainUnresolved(hostname);
      }
      const errName = (err as { name?: string })?.name || '';
      const errMsg =
        errName === 'AbortError'
          ? `请求超时（>${options.timeoutMs}ms）`
          : err instanceof Error
            ? err.message
            : String(err);
      return {
        ok: false,
        httpStatus: lastStatus,
        finalUrl: currentUrl,
        bodyText: '',
        authRedirected: false,
        dnsError: dnsErr,
        networkError: errMsg,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    httpStatus: lastStatus,
    finalUrl: currentUrl,
    bodyText: lastBody,
    authRedirected: false,
    dnsError: false,
    networkError: '探测未完成',
  };
}

interface RootProbeOutcome {
  target: 'production' | 'esa_debug';
  origin: string;
  openUrl: string;
  status: RemoteSiteStatus;
  httpStatus: number | null;
  message: string;
  cookieJar: Map<string, string>;
  authSearch: string;
}

async function probeRootTarget(
  target: 'production' | 'esa_debug',
  rawUrl: string,
  timeoutMs: number
): Promise<RootProbeOutcome> {
  const parsed = new URL(rawUrl);
  const origin = parsed.origin;
  const authSearch = target === 'esa_debug' && parsed.search.length > 1 ? parsed.search : '';
  const cookieJar = new Map<string, string>();

  const res = await fetchWithRedirects(rawUrl, {
    timeoutMs,
    cookieJar,
    allowedOrigin: origin,
  });

  if (res.authRedirected || res.httpStatus === 401 || res.httpStatus === 403) {
    const statusLabel = res.httpStatus === 403 ? 'HTTP 403' : 'HTTP 401';
    const message =
      target === 'esa_debug'
        ? `调试预览链接临时鉴权已失效（${statusLabel}），请更新调试链接，或直接查看本地正式站。`
        : `目标站点访问受限（${statusLabel}），请检查站点鉴权设置或查看本地正式站。`;
    return {
      target,
      origin,
      openUrl: rawUrl,
      status: 'auth_expired',
      httpStatus: res.httpStatus ?? 401,
      message,
      cookieJar,
      authSearch,
    };
  }

  // Some proxies respond with 502/503 when upstream hostname has no DNS record
  if (
    res.dnsError ||
    ((res.httpStatus === 502 || res.httpStatus === 503) && (await isDomainUnresolved(parsed.hostname)))
  ) {
    const message =
      target === 'production'
        ? '正式域名尚未配置 DNS 解析，暂不可从公网访问。'
        : '调试预览域名暂不可解析，请检查网络或直接查看本地正式站。';
    return {
      target,
      origin,
      openUrl: rawUrl,
      status: 'dns_pending',
      httpStatus: null,
      message,
      cookieJar,
      authSearch,
    };
  }

  if (res.httpStatus === 200 && !isFake404Html(res.bodyText)) {
    const message =
      target === 'production'
        ? '正式域名线上可访问（HTTP 200）。'
        : '调试预览站线上可访问（HTTP 200）。';
    return {
      target,
      origin,
      openUrl: rawUrl,
      status: 'reachable',
      httpStatus: 200,
      message,
      cookieJar,
      authSearch,
    };
  }

  const reason = res.httpStatus
    ? `HTTP ${res.httpStatus}`
    : res.networkError || '无法建立连接';
  const message =
    target === 'production'
      ? `正式域名暂不可达（${reason}），可直接查看本地正式站。`
      : `调试预览站暂不可达（${reason}），可直接查看本地正式站。`;

  return {
    target,
    origin,
    openUrl: rawUrl,
    status: 'unreachable',
    httpStatus: res.httpStatus,
    message,
    cookieJar,
    authSearch,
  };
}

async function runWithConcurrency<T, R>(
  list: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (list.length === 0) return [];
  const results = new Array<R>(list.length);
  let cursor = 0;

  async function next() {
    while (cursor < list.length) {
      const idx = cursor++;
      results[idx] = await worker(list[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => next());
  await Promise.all(workers);
  return results;
}

function buildRemotePathUrl(origin: string, pathname: string, search?: string): string {
  if (search && search.length > 1) {
    return `${origin}${pathname}${search.startsWith('?') ? search : `?${search}`}`;
  }
  return `${origin}${pathname}`;
}

function buildRemoteReaderUrl(origin: string, slug: string, search?: string): string {
  const base = `${origin}/?state=reader&slug=${encodeURIComponent(slug)}`;
  if (search && search.length > 1) {
    const stripped = search.startsWith('?') ? search.slice(1) : search;
    return stripped ? `${base}&${stripped}` : base;
  }
  return base;
}

async function probeRemoteItemPath(
  origin: string,
  pathname: string,
  cookieJar: Map<string, string>,
  target: 'production' | 'esa_debug',
  authSearch: string
): Promise<RemoteItemProbeResult> {
  const attachAuthInitially = target === 'esa_debug' && cookieJar.size === 0 && Boolean(authSearch);
  const firstUrl = buildRemotePathUrl(origin, pathname, attachAuthInitially ? authSearch : undefined);

  let res = await fetchWithRedirects(firstUrl, {
    timeoutMs: SINGLE_REQ_TIMEOUT_MS,
    cookieJar,
    allowedOrigin: origin,
  });

  // If cookie auth failed on ESA debug target but query auth params are available, retry once with query params
  if (
    !attachAuthInitially &&
    target === 'esa_debug' &&
    Boolean(authSearch) &&
    (res.authRedirected || res.httpStatus === 401 || res.httpStatus === 403)
  ) {
    const retryUrl = buildRemotePathUrl(origin, pathname, authSearch);
    res = await fetchWithRedirects(retryUrl, {
      timeoutMs: SINGLE_REQ_TIMEOUT_MS,
      cookieJar,
      allowedOrigin: origin,
    });
  }

  if (res.authRedirected || res.httpStatus === 401 || res.httpStatus === 403) {
    return { remoteStatus: 'auth_expired', remoteHttpStatus: res.httpStatus ?? 401 };
  }
  if (res.dnsError) {
    return { remoteStatus: 'dns_pending', remoteHttpStatus: null };
  }
  if (res.httpStatus === 404 || (res.httpStatus === 200 && isFake404Html(res.bodyText))) {
    return { remoteStatus: 'live_missing', remoteHttpStatus: res.httpStatus };
  }
  if (res.httpStatus === 200) {
    return { remoteStatus: 'live_ok', remoteHttpStatus: 200 };
  }
  return { remoteStatus: 'unreachable', remoteHttpStatus: res.httpStatus };
}

async function executeRemoteProbe(
  settings: SiteVerificationSettings,
  publishedTargets: Array<{ key: string; collection: CollectionType; slug: string; previewEntry: string }>
): Promise<{
  checkedAt: string;
  remoteSite: SiteVerificationReport['remoteSite'];
  itemProbes: Record<string, RemoteItemProbeResult>;
}> {
  let outcome: RootProbeOutcome;
  const makeUnconfigured = (
    target: 'production' | 'esa_debug',
    message: string
  ): RootProbeOutcome => ({
    target,
    origin: '',
    openUrl: '',
    status: 'unconfigured',
    httpStatus: null,
    message,
    cookieJar: new Map<string, string>(),
    authSearch: '',
  });

  if (settings.verifyTarget === 'production') {
    outcome = settings.productionUrl
      ? await probeRootTarget('production', settings.productionUrl, SINGLE_REQ_TIMEOUT_MS)
      : makeUnconfigured(
          'production',
          '尚未配置正式站点域名，请在「站点配置」中填写，或直接查看本地正式站。'
        );
  } else if (settings.verifyTarget === 'esa_debug') {
    outcome = settings.esaDebugUrl
      ? await probeRootTarget('esa_debug', settings.esaDebugUrl, SINGLE_REQ_TIMEOUT_MS)
      : makeUnconfigured(
          'esa_debug',
          '尚未配置调试预览链接，请在「站点配置」中填写，或直接查看本地正式站。'
        );
  } else {
    // verifyTarget === 'auto'
    if (!settings.productionUrl && !settings.esaDebugUrl) {
      outcome = makeUnconfigured(
        'production',
        '尚未配置正式站点域名或调试预览链接，请在「站点配置」中按需填写，当前可直接查看本地正式站。'
      );
    } else if (!settings.productionUrl && settings.esaDebugUrl) {
      outcome = await probeRootTarget('esa_debug', settings.esaDebugUrl, SINGLE_REQ_TIMEOUT_MS);
    } else {
      const prodOutcome = await probeRootTarget(
        'production',
        settings.productionUrl,
        AUTO_PROD_TIMEOUT_MS
      );
      if (prodOutcome.status === 'reachable' || !settings.esaDebugUrl) {
        outcome = prodOutcome;
      } else if (settings.hasEsaAuthParams) {
        // Production is DNS pending or unreachable; fall back to debug link with auth params
        const esaOutcome = await probeRootTarget(
          'esa_debug',
          settings.esaDebugUrl,
          SINGLE_REQ_TIMEOUT_MS
        );
        if (prodOutcome.status === 'dns_pending' && esaOutcome.status === 'auth_expired') {
          esaOutcome.message = `正式域名尚未配置 DNS 解析，且调试预览链接临时鉴权已失效（HTTP ${esaOutcome.httpStatus || 401}），请更新调试链接或直接查看本地正式站。`;
        }
        outcome = esaOutcome;
      } else if (prodOutcome.status === 'dns_pending') {
        const esaOutcome = await probeRootTarget(
          'esa_debug',
          settings.esaDebugUrl,
          SINGLE_REQ_TIMEOUT_MS
        );
        if (esaOutcome.status === 'reachable') {
          outcome = esaOutcome;
        } else if (esaOutcome.status === 'auth_expired') {
          outcome = {
            ...esaOutcome,
            message: `正式域名尚未配置 DNS 解析，且调试预览链接临时鉴权已失效（HTTP ${esaOutcome.httpStatus || 401}），请更新调试链接或直接查看本地正式站。`,
          };
        } else {
          outcome = {
            ...prodOutcome,
            message:
              '正式域名尚未配置 DNS 解析，且调试预览站当前不可达，建议直接查看本地正式站。',
          };
        }
      } else {
        outcome = prodOutcome;
      }
    }
  }

  let llmsReachable: boolean | null = null;
  const itemProbes: Record<string, RemoteItemProbeResult> = {};

  if (outcome.status === 'reachable') {
    const llmsTask = probeRemoteItemPath(
      outcome.origin,
      '/llms.txt',
      outcome.cookieJar,
      outcome.target,
      outcome.authSearch
    ).then((r) => r.remoteStatus === 'live_ok');

    const itemsTask = runWithConcurrency(
      publishedTargets,
      ITEM_PROBE_CONCURRENCY,
      async (item) => {
        const encodedEntry = encodePathSegments(item.previewEntry);
        const itemPathname = `/studio-content/${item.collection}/${encodeURIComponent(item.slug)}/${encodedEntry}`;
        const probe = await probeRemoteItemPath(
          outcome.origin,
          itemPathname,
          outcome.cookieJar,
          outcome.target,
          outcome.authSearch
        );
        return { key: item.key, probe };
      }
    );

    const [llmsOk, itemResults] = await Promise.all([llmsTask, itemsTask]);
    llmsReachable = llmsOk;
    for (const r of itemResults) {
      itemProbes[r.key] = r.probe;
    }
  } else {
    const fallbackStatus: ItemRemoteStatus =
      outcome.status === 'auth_expired'
        ? 'auth_expired'
        : outcome.status === 'dns_pending'
          ? 'dns_pending'
          : outcome.status === 'unreachable'
            ? 'unreachable'
            : 'skipped';
    const fallbackHttp =
      outcome.status === 'auth_expired' || outcome.status === 'unreachable'
        ? outcome.httpStatus
        : null;
    for (const item of publishedTargets) {
      itemProbes[item.key] = {
        remoteStatus: fallbackStatus,
        remoteHttpStatus: fallbackHttp,
      };
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    remoteSite: {
      probedTarget: outcome.target,
      probedOrigin: outcome.origin,
      status: outcome.status,
      httpStatus: outcome.httpStatus,
      llmsReachable,
      message: outcome.message,
      openUrl: outcome.openUrl || null,
    },
    itemProbes,
  };
}

function buildItemDetail(params: {
  presenceState: ItemPresenceState;
  inManifest: boolean;
  inDist: boolean;
  aheadOfOriginMain: number;
  probedTarget: 'production' | 'esa_debug';
  remoteStatus: ItemRemoteStatus;
  remoteHttpStatus: number | null;
}): string {
  const {
    presenceState,
    inManifest,
    inDist,
    aheadOfOriginMain,
    probedTarget,
    remoteStatus,
    remoteHttpStatus,
  } = params;

  if (presenceState === 'live_verified') {
    const targetSuffix = probedTarget === 'esa_debug' ? '（调试预览站）' : '';
    if (!inManifest || !inDist) {
      return `线上实测 HTTP 200 可见${targetSuffix} · 本地产物待刷新`;
    }
    return `线上实测 HTTP 200 可见${targetSuffix}`;
  }

  if (presenceState === 'live_missing') {
    const codeLabel =
      remoteHttpStatus === 200
        ? '伪 404 页面'
        : remoteHttpStatus
          ? `HTTP ${remoteHttpStatus}`
          : '404 未命中';
    if (inManifest && inDist && aheadOfOriginMain === 0) {
      return `线上返回 ${codeLabel} · 本地清单 ✓ · 产物 dist ✓ · 已推 origin/main（可能云端仍在构建中）`;
    }
    if (aheadOfOriginMain > 0) {
      return `线上返回 ${codeLabel} · 本地尚有 ${aheadOfOriginMain} 个提交未推 origin/main`;
    }
    return `线上返回 ${codeLabel} · 本地清单 ${inManifest ? '✓' : '✗'} · 产物 dist ${inDist ? '✓' : '✗'}`;
  }

  if (presenceState === 'missing_in_site') {
    const parts = [
      `本地清单 ${inManifest ? '✓' : '✗'}`,
      `产物 dist ${inDist ? '✓' : '✗'}`,
    ];
    if (!inManifest) {
      parts.push('尚未同步进站点清单');
    } else if (!inDist) {
      parts.push('需重建本地正式站 dist');
    }
    return parts.join(' · ');
  }

  if (presenceState === 'pending_push') {
    return `本地清单 ✓ · 产物 dist ✓ · 尚有 ${aheadOfOriginMain} 个提交未推 origin/main`;
  }

  // local_ready_remote_blocked
  let remotePart = '远程未核验';
  if (remoteStatus === 'auth_expired') {
    remotePart = `远程 ${remoteHttpStatus || 401} Token 失效`;
  } else if (remoteStatus === 'dns_pending') {
    remotePart = '正式域名 DNS 未解析';
  } else if (remoteStatus === 'unreachable') {
    remotePart = remoteHttpStatus ? `远程不可达（HTTP ${remoteHttpStatus}）` : '远程不可达';
  }
  return `本地清单 ✓ · 产物 dist ✓ · 已推 origin/main · ${remotePart}`;
}

export async function verifyLiveSite(options?: { force?: boolean }): Promise<SiteVerificationReport> {
  const settings = getSiteVerificationSettings();

  // 1. Local site dist & manifest checks (always fast & fresh)
  const distIndexPath = path.join(SITE_DIST_DIR, 'index.html');
  let distReady = false;
  let distMtimeMs: number | null = null;
  let distBuiltAt: string | null = null;

  if (fs.existsSync(distIndexPath)) {
    try {
      const st = fs.statSync(distIndexPath);
      if (st.isFile() && st.size > 0) {
        distReady = true;
        distMtimeMs = st.mtimeMs;
        distBuiltAt = new Date(st.mtimeMs).toISOString();
      }
    } catch {}
  }

  const manifest = readLocalManifest();
  const manifestMap = new Map<string, ManifestItemEntry>();
  for (const mi of manifest.items) {
    manifestMap.set(`${mi.c}/${mi.s}`, mi);
  }

  let distStale = false;
  if (distReady && distMtimeMs !== null) {
    if (manifest.mtimeMs !== null && manifest.mtimeMs - distMtimeMs > 2000) {
      distStale = true;
    }
    if (!distStale) {
      for (const mi of manifest.items) {
        if (!checkDistItemExists(mi.c, mi.s, mi.pe)) {
          distStale = true;
          break;
        }
      }
    }
  }

  const db = getDb();
  const publishedRows = db
    .query<
      Pick<ItemRow, 'collection' | 'slug' | 'preview_entry' | 'display_order' | 'date_label'>,
      []
    >(
      `SELECT collection, slug, preview_entry, display_order, date_label
       FROM items
       WHERE status = 'published'
       ORDER BY
         CASE WHEN display_order IS NOT NULL THEN 0 ELSE 1 END,
         display_order ASC,
         date_label DESC,
         slug ASC`
    )
    .all();

  const publishedTargets = publishedRows.map((row) => {
    const key = `${row.collection}/${row.slug}`;
    const mEntry = manifestMap.get(key);
    const previewEntry = mEntry?.pe || row.preview_entry || 'index.html';
    return {
      key,
      collection: row.collection,
      slug: row.slug,
      previewEntry,
    };
  });

  // 2. Git ahead count + Remote probe (30s cache unless forced)
  const cacheKey = JSON.stringify({
    t: settings.verifyTarget,
    p: settings.productionUrl,
    e: settings.esaDebugUrl,
    items: publishedTargets.map((x) => `${x.key}:${x.previewEntry}`),
  });

  const nowMs = Date.now();
  const canUseCache =
    !options?.force &&
    remoteProbeCache !== null &&
    remoteProbeCache.cacheKey === cacheKey &&
    remoteProbeCache.expiresAt > nowMs;

  const [aheadOfOriginMain, remoteResult] = await Promise.all([
    getAheadOfOriginMain(),
    canUseCache
      ? Promise.resolve({
          checkedAt: remoteProbeCache!.checkedAt,
          remoteSite: remoteProbeCache!.remoteSite,
          itemProbes: remoteProbeCache!.itemProbes,
        })
      : executeRemoteProbe(settings, publishedTargets).then((res) => {
          remoteProbeCache = {
            cacheKey,
            checkedAt: res.checkedAt,
            expiresAt: Date.now() + CACHE_TTL_MS,
            remoteSite: res.remoteSite,
            itemProbes: res.itemProbes,
          };
          return res;
        }),
  ]);

  // 3. Assemble per-item verification and summary
  const items: Record<string, SiteItemVerification> = {};
  let liveVerifiedCount = 0;
  let liveMissingCount = 0;
  let localReadyCount = 0;
  let missingInSiteCount = 0;

  let remoteSearch: string | undefined;
  if (
    remoteResult.remoteSite.probedTarget === 'esa_debug' &&
    settings.hasEsaAuthParams &&
    settings.esaDebugUrl
  ) {
    try {
      remoteSearch = new URL(settings.esaDebugUrl).search;
    } catch {
      remoteSearch = undefined;
    }
  }

  for (const target of publishedTargets) {
    const inManifest = manifestMap.has(target.key);
    const inDist = checkDistItemExists(target.collection, target.slug, target.previewEntry);
    const encodedEntry = encodePathSegments(target.previewEntry);
    const localSiteUrl = `/site-live?state=reader&slug=${encodeURIComponent(target.slug)}`;
    const localStaticUrl = `/studio-content/${target.collection}/${encodeURIComponent(target.slug)}/${encodedEntry}`;

    const probe = remoteResult.itemProbes[target.key] ?? {
      remoteStatus: 'skipped' as const,
      remoteHttpStatus: null,
    };

    const remoteSiteUrl = remoteResult.remoteSite.probedOrigin
      ? buildRemoteReaderUrl(remoteResult.remoteSite.probedOrigin, target.slug, remoteSearch)
      : null;
    const remoteStaticUrl = remoteResult.remoteSite.probedOrigin
      ? buildRemotePathUrl(
          remoteResult.remoteSite.probedOrigin,
          localStaticUrl,
          remoteSearch
        )
      : null;

    let presenceState: ItemPresenceState;
    if (probe.remoteStatus === 'live_ok') {
      presenceState = 'live_verified';
    } else if (
      remoteResult.remoteSite.status === 'reachable' &&
      probe.remoteStatus === 'live_missing'
    ) {
      presenceState = 'live_missing';
    } else if (!inManifest || !inDist) {
      presenceState = 'missing_in_site';
    } else if (aheadOfOriginMain > 0) {
      presenceState = 'pending_push';
    } else {
      presenceState = 'local_ready_remote_blocked';
    }

    if (presenceState === 'live_verified') liveVerifiedCount += 1;
    if (presenceState === 'live_missing') liveMissingCount += 1;
    if (inManifest && inDist) localReadyCount += 1;
    if (presenceState === 'missing_in_site') missingInSiteCount += 1;

    const detail = buildItemDetail({
      presenceState,
      inManifest,
      inDist,
      aheadOfOriginMain,
      probedTarget: remoteResult.remoteSite.probedTarget,
      remoteStatus: probe.remoteStatus,
      remoteHttpStatus: probe.remoteHttpStatus,
    });

    items[target.key] = {
      key: target.key,
      collection: target.collection,
      slug: target.slug,
      inManifest,
      inDist,
      localSiteUrl,
      localStaticUrl,
      remoteStatus: probe.remoteStatus,
      remoteHttpStatus: probe.remoteHttpStatus,
      remoteSiteUrl,
      remoteStaticUrl,
      presenceState,
      detail,
    };
  }

  return {
    checkedAt: remoteResult.checkedAt,
    settings,
    localSite: {
      distReady,
      distStale,
      distBuiltAt,
      manifestCount: manifest.items.length,
      aheadOfOriginMain,
      homeUrl: '/site-live',
      labUrl: '/lab/',
    },
    remoteSite: remoteResult.remoteSite,
    summary: {
      totalPublished: publishedTargets.length,
      liveVerifiedCount,
      liveMissingCount,
      localReadyCount,
      missingInSiteCount,
    },
    items,
  };
}

export async function rebuildLocalSiteDist(): Promise<SiteVerificationReport> {
  if (rebuildInFlight) {
    return rebuildInFlight;
  }

  const run = (async () => {
    if (!fs.existsSync(SITE_DIR)) {
      throw new SiteVerifyError(`目标站点目录不存在：${SITE_DIR}`, 404);
    }

    const proc = Bun.spawn(['bun', 'run', 'build'], {
      cwd: SITE_DIR,
      env: { ...process.env, PATH: buildAugmentedPath() },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (code !== 0) {
      const snippet = (stderr || stdout || '未知构建错误').trim().slice(0, 400);
      throw new SiteVerifyError(`重建本地正式站失败：${snippet}`, 500);
    }

    invalidateSiteVerifyCache();
    return verifyLiveSite({ force: true });
  })();

  rebuildInFlight = run;
  try {
    return await run;
  } finally {
    if (rebuildInFlight === run) {
      rebuildInFlight = null;
    }
  }
}
