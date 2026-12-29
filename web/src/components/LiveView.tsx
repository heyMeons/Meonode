import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  GripVertical,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
} from 'lucide-react';
import { api } from '../api';
import type {
  CollectionType,
  ItemPresenceState,
  RepoStatus,
  SiteVerificationReport,
  SiteVerifyTarget,
  StudioItem,
} from '../types';
import { Modal } from './Modal';
import { SitePreviewModal, type SitePreviewItem } from './SitePreviewModal';
import { copyTextToClipboard, openExternalUrl } from '../utils/openExternal';

interface LiveViewProps {
  items: StudioItem[];
  onChanged: () => void | Promise<void>;
  onJumpToItem: (collection: CollectionType, slug: string) => void;
  onOpenDeploy: () => void;
  onToast: (msg: string) => void;
}

type PublishedTrackTab = 'all' | 'works' | 'articles' | 'lab';

type PreviewModalTarget =
  | { kind: 'site' }
  | {
      kind: 'item';
      collection: CollectionType;
      slug: string;
      title: string;
      fallbackPreviewUrl: string | null;
    };

const PRESENCE_BADGE: Record<
  ItemPresenceState,
  { label: string; pillClass: string }
> = {
  live_verified: { label: '线上可见', pillClass: 'published' },
  live_missing: { label: '线上未命中', pillClass: 'in_review' },
  local_ready_remote_blocked: { label: '已入正式站', pillClass: 'synced' },
  pending_push: { label: '待推远端', pillClass: 'in_review' },
  missing_in_site: { label: '未入站点', pillClass: 'qa_failed' },
};

function hasQueryParams(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    return new URL(trimmed).search.length > 1;
  } catch {
    return trimmed.includes('?');
  }
}

function stripQueryParams(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    const idx = trimmed.indexOf('?');
    return idx >= 0 ? trimmed.slice(0, idx) : trimmed;
  }
}

function summarizeSiteVerifyToast(report: SiteVerificationReport): string {
  const { remoteSite, summary } = report;
  if (remoteSite.status === 'reachable') {
    if (summary.liveMissingCount === 0) {
      return `线上核验完成：${summary.liveVerifiedCount}/${summary.totalPublished} 篇可见`;
    }
    return `线上核验完成：${summary.liveMissingCount} 篇未命中，可能云端构建中`;
  }
  if (remoteSite.status === 'auth_expired') {
    return `云端调试预览 Token 已失效（${remoteSite.httpStatus || 401}），可先查看本地正式站`;
  }
  if (remoteSite.status === 'dns_pending') {
    return '正式域名 DNS 尚未解析，本地正式站已就绪';
  }
  if (remoteSite.status === 'unconfigured') {
    return '尚未配置检测地址，请先在配置中填入站点链接';
  }
  return '远程站点暂不可达，可先查看本地正式站';
}

function itemKey(it: Pick<StudioItem, 'collection' | 'slug'>): string {
  return `${it.collection}/${it.slug}`;
}

function sortByDisplayOrder(list: StudioItem[]): StudioItem[] {
  return [...list].sort((a, b) => {
    const ao =
      typeof a.displayOrder === 'number'
        ? a.displayOrder
        : Number.POSITIVE_INFINITY;
    const bo =
      typeof b.displayOrder === 'number'
        ? b.displayOrder
        : Number.POSITIVE_INFINITY;
    if (ao !== bo) return ao - bo;
    const ad = a.date || '';
    const bd = b.date || '';
    if (ad !== bd) return bd.localeCompare(ad);
    return a.slug.localeCompare(b.slug);
  });
}

function matchesPublishedTab(
  col: CollectionType,
  tab: PublishedTrackTab
): boolean {
  if (tab === 'all') return true;
  if (tab === 'lab') return col === 'opensource' || col === 'vibe';
  return col === tab;
}

function CoverThumbMd({ src, title }: { src?: string | null; title: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <span className="cover-thumb-md" aria-hidden="true">
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <FileText size={16} strokeWidth={1.6} />
      )}
    </span>
  );
}

export function LiveView({
  items,
  onChanged,
  onJumpToItem,
  onOpenDeploy,
  onToast,
}: LiveViewProps) {
  const [repo, setRepo] = useState<RepoStatus | null>(null);
  const [hasReadyBatch, setHasReadyBatch] = useState(false);
  const [llmsInfo, setLlmsInfo] = useState<{
    llms: string;
    featuredCount: number;
    updatedAt: string;
    exportPaths: { llms: string; llmsFull: string };
  } | null>(null);
  const [llmsError, setLlmsError] = useState<string | null>(null);

  // Filters & local ordering state
  const [channelTab, setChannelTab] = useState<PublishedTrackTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyFeatured, setOnlyFeatured] = useState(false);
  const [orderedPublished, setOrderedPublished] = useState<StudioItem[]>([]);
  const [savingOrder, setSavingOrder] = useState(false);

  // Drag & drop state
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    key: string;
    pos: 'before' | 'after';
  } | null>(null);

  // Actions state
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [exportingLlms, setExportingLlms] = useState(false);

  // Real site verification & local site preview state
  const [siteReport, setSiteReport] = useState<SiteVerificationReport | null>(
    null
  );
  const [verifyingSite, setVerifyingSite] = useState(false);
  const [siteVerifyError, setSiteVerifyError] = useState<string | null>(null);
  const [rebuildingPreview, setRebuildingPreview] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewModalTarget | null>(
    null
  );

  // Site connection settings modal state
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [draftTarget, setDraftTarget] = useState<SiteVerifyTarget>('auto');
  const [draftEsaUrl, setDraftEsaUrl] = useState('');
  const [draftProdUrl, setDraftProdUrl] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Modals
  const [retractTarget, setRetractTarget] = useState<StudioItem | null>(null);
  const [retracting, setRetracting] = useState(false);
  const [showLlmsModal, setShowLlmsModal] = useState(false);

  const loadSiteVerify = useCallback(
    async (force = false, notify = false) => {
      setVerifyingSite(true);
      try {
        const res = await api.siteVerify(force);
        setSiteReport(res);
        setSiteVerifyError(null);
        if (notify) {
          onToast(summarizeSiteVerifyToast(res));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '站点核验失败';
        setSiteVerifyError(msg);
        if (notify) {
          onToast(msg);
        }
      } finally {
        setVerifyingSite(false);
      }
    },
    [onToast]
  );

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.publishStatus();
      setRepo(res.repo);
      const ready = res.batches.some(
        (b) =>
          b.stage !== 'released_main' &&
          !b.stale &&
          b.branchExists !== false &&
          (typeof b.isLatestPending === 'boolean' ? b.isLatestPending : true)
      );
      setHasReadyBatch(ready);
    } catch {
      // Keep page functional even if repo inspection fails
    }
  }, []);

  const loadLlms = useCallback(async () => {
    try {
      const res = await api.getLlms();
      setLlmsInfo(res);
      setLlmsError(null);
    } catch (err) {
      setLlmsError(err instanceof Error ? err.message : '读取 llms.txt 失败');
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadLlms();
    void loadSiteVerify(false, false);
  }, [loadStatus, loadLlms, loadSiteVerify]);

  const publishedFromProps = useMemo(
    () => sortByDisplayOrder(items.filter((i) => i.status === 'published')),
    [items]
  );

  useEffect(() => {
    setOrderedPublished(publishedFromProps);
  }, [publishedFromProps]);

  const tabCounts = useMemo(() => {
    let works = 0;
    let articles = 0;
    let lab = 0;
    for (const it of orderedPublished) {
      if (it.collection === 'works') works += 1;
      else if (it.collection === 'articles') articles += 1;
      else lab += 1;
    }
    return { all: orderedPublished.length, works, articles, lab };
  }, [orderedPublished]);

  const featuredLiveCount = useMemo(
    () => orderedPublished.filter((it) => Boolean(it.extra?.featured)).length,
    [orderedPublished]
  );

  const isFilteredBySearchOrStar =
    searchQuery.trim().length > 0 || onlyFeatured;

  const channelItems = useMemo(
    () =>
      orderedPublished.filter((it) =>
        matchesPublishedTab(it.collection, channelTab)
      ),
    [orderedPublished, channelTab]
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channelItems.filter((it) => {
      if (onlyFeatured && !it.extra?.featured) return false;
      if (q) {
        const hay = `${it.title} ${it.slug} ${it.taxonomy || ''} ${it.affiliate || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [channelItems, onlyFeatured, searchQuery]);

  const dirtyLiveSet = useMemo(
    () => new Set(repo?.dirtyLiveKeys ?? []),
    [repo?.dirtyLiveKeys]
  );

  const pendingRemovals = repo?.pendingRemovals ?? [];
  const orderChanged = Boolean(repo?.orderChanged);
  const llmsChanged = Boolean(repo?.llmsChanged);
  const labChanged = Boolean(repo?.labChanged);

  const driftParts = useMemo(() => {
    const parts: string[] = [];
    if (pendingRemovals.length > 0) parts.push(`待下线 ${pendingRemovals.length} 篇`);
    if (dirtyLiveSet.size > 0) parts.push(`本地改动 ${dirtyLiveSet.size} 篇`);
    if (orderChanged) parts.push('排序已调整');
    if (llmsChanged) parts.push('精选 / llms.txt 更新');
    if (labChanged) parts.push('Lab 页面配置更新');
    return parts;
  }, [pendingRemovals.length, dirtyLiveSet.size, orderChanged, llmsChanged, labChanged]);

  const hasLiveDrift = driftParts.length > 0;

  // Persist reordered channel subset back onto exact slots of orderedPublished
  const commitOrder = async (nextChannelList: StudioItem[], toastMsg: string) => {
    const slotIndices: number[] = [];
    orderedPublished.forEach((it, idx) => {
      if (matchesPublishedTab(it.collection, channelTab)) slotIndices.push(idx);
    });
    if (slotIndices.length !== nextChannelList.length) return;

    const nextFull = [...orderedPublished];
    slotIndices.forEach((slotIdx, i) => {
      nextFull[slotIdx] = { ...nextChannelList[i], displayOrder: slotIdx + 1 };
    });

    const prevFull = orderedPublished;
    setOrderedPublished(nextFull);
    setSavingOrder(true);
    try {
      await api.reorderItems(
        nextFull.map((it) => ({ collection: it.collection, slug: it.slug }))
      );
      await Promise.allSettled([
        loadStatus(),
        loadLlms(),
        Promise.resolve(onChanged()),
      ]);
      onToast(toastMsg);
    } catch (err) {
      setOrderedPublished(prevFull);
      onToast(err instanceof Error ? err.message : '保存排序失败');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleMove = (fromIdx: number, toIdx: number, customToast?: string) => {
    if (savingOrder || isFilteredBySearchOrStar) return;
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= channelItems.length) return;
    const nextList = [...channelItems];
    const [moved] = nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, moved);
    void commitOrder(
      nextList,
      customToast || `已将「${moved.title}」移至第 #${toIdx + 1} 位`
    );
  };

  const handleDropOnRow = (targetKey: string, pos: 'before' | 'after') => {
    if (!dragKey || dragKey === targetKey || isFilteredBySearchOrStar) {
      setDragKey(null);
      setDropTarget(null);
      return;
    }
    const fromIdx = channelItems.findIndex((it) => itemKey(it) === dragKey);
    const targetIdx = channelItems.findIndex((it) => itemKey(it) === targetKey);
    setDragKey(null);
    setDropTarget(null);
    if (fromIdx < 0 || targetIdx < 0) return;

    let insertIdx = pos === 'before' ? targetIdx : targetIdx + 1;
    if (fromIdx < insertIdx) insertIdx -= 1;
    if (insertIdx === fromIdx) return;

    handleMove(fromIdx, insertIdx);
  };

  const handleResetOrder = async () => {
    setSavingOrder(true);
    try {
      const cols: CollectionType[] | undefined =
        channelTab === 'all'
          ? undefined
          : channelTab === 'lab'
            ? ['opensource', 'vibe']
            : [channelTab];
      await api.resetDisplayOrder(cols, 'published');
      await Promise.allSettled([
        loadStatus(),
        loadLlms(),
        Promise.resolve(onChanged()),
      ]);
      onToast('已重置为按时间倒序排列');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重置排序失败');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleToggleFeatured = async (it: StudioItem) => {
    try {
      const next = !Boolean(it.extra?.featured);
      await api.toggleFeatured(it.collection, it.slug, next);
      await Promise.allSettled([
        loadStatus(),
        loadLlms(),
        Promise.resolve(onChanged()),
      ]);
      onToast(
        next
          ? `已标记「${it.title}」为精选（发版后同步线上）`
          : `已取消「${it.title}」精选`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新精选失败');
    }
  };

  const handleConfirmRetract = async () => {
    if (!retractTarget) return;
    setRetracting(true);
    try {
      await api.updateStatus(
        retractTarget.collection,
        retractTarget.slug,
        'approved',
        '从已上线页撤回下线'
      );
      const title = retractTarget.title;
      setRetractTarget(null);
      await Promise.allSettled([
        loadStatus(),
        loadLlms(),
        Promise.resolve(onChanged()),
      ]);
      onToast(`已将「${title}」移入待下线，打包发版后从官网下架`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤回下线失败');
    } finally {
      setRetracting(false);
    }
  };

  const handleRestoreLive = async (
    collection: string,
    slug: string,
    title: string
  ) => {
    const key = `${collection}/${slug}`;
    setRestoringKey(key);
    try {
      await api.updateStatus(
        collection as CollectionType,
        slug,
        'published',
        '恢复上线'
      );
      await Promise.allSettled([
        loadStatus(),
        loadLlms(),
        Promise.resolve(onChanged()),
      ]);
      onToast(`已恢复「${title}」为已上线状态`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '恢复上线失败');
    } finally {
      setRestoringKey(null);
    }
  };

  const handleExportLlms = async () => {
    setExportingLlms(true);
    try {
      const res = await api.exportLlms();
      setLlmsInfo(res);
      setLlmsError(null);
      await loadStatus();
      onToast(`已刷新 AI 档案 llms.txt（含 ${res.featuredCount} 项精选）`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '刷新 llms.txt 失败';
      setLlmsError(msg);
      onToast(msg);
    } finally {
      setExportingLlms(false);
    }
  };

  const handlePackageAndGoDeploy = async () => {
    setReconciling(true);
    try {
      const tag =
        pendingRemovals.length > 0
          ? 'retract'
          : orderChanged
            ? 'reorder'
            : dirtyLiveSet.size > 0
              ? 'update'
              : labChanged
                ? 'lab'
                : 'llms';
      await api.syncBatch([], tag, true);
      await Promise.allSettled([loadStatus(), Promise.resolve(onChanged())]);
      onToast('已打包线上变更，前往待部署确认发版');
      onOpenDeploy();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打包线上变更失败');
    } finally {
      setReconciling(false);
    }
  };

  const handleRebuildPreview = async () => {
    setRebuildingPreview(true);
    try {
      const res = await api.rebuildSitePreview();
      setSiteReport(res);
      setSiteVerifyError(null);
      onToast('已重建本地正式站预览');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重建本地正式站失败');
    } finally {
      setRebuildingPreview(false);
    }
  };

  const openSettingsModal = () => {
    setDraftTarget(siteReport?.settings.verifyTarget ?? 'auto');
    setDraftEsaUrl(siteReport?.settings.esaDebugUrl ?? '');
    setDraftProdUrl(siteReport?.settings.productionUrl ?? '');
    setSettingsError(null);
    setShowSettingsModal(true);
  };

  const handleSaveSettings = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const prod = draftProdUrl.trim();
    const esa = draftEsaUrl.trim();
    if (prod) {
      try {
        const parsedProd = new URL(prod);
        if (parsedProd.protocol !== 'http:' && parsedProd.protocol !== 'https:') {
          setSettingsError('正式站点域名须以 http:// 或 https:// 开头');
          return;
        }
      } catch {
        setSettingsError('正式站点域名格式无效，请填写完整 http(s):// 地址或留空');
        return;
      }
    }
    if (esa) {
      try {
        const parsedEsa = new URL(esa);
        if (parsedEsa.protocol !== 'http:' && parsedEsa.protocol !== 'https:') {
          setSettingsError('调试预览链接须以 http:// 或 https:// 开头');
          return;
        }
      } catch {
        setSettingsError('调试预览链接格式无效，请粘贴完整链接或留空');
        return;
      }
    }
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const res = await api.updateSiteSettings({
        verifyTarget: draftTarget,
        productionUrl: prod,
        esaDebugUrl: esa,
      });
      setSiteReport(res);
      setSiteVerifyError(null);
      setShowSettingsModal(false);
      onToast(summarizeSiteVerifyToast(res));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存站点配置失败';
      setSettingsError(msg);
      onToast(msg);
    } finally {
      setSavingSettings(false);
    }
  };

  const openWholeSitePreview = () => {
    setPreviewTarget({ kind: 'site' });
  };

  const openItemPreview = (it: StudioItem) => {
    setPreviewTarget({
      kind: 'item',
      collection: it.collection,
      slug: it.slug,
      title: it.title,
      fallbackPreviewUrl: it.previewUrl,
    });
  };

  const activePreviewItem: SitePreviewItem | null = useMemo(() => {
    if (!previewTarget || previewTarget.kind !== 'item') return null;
    const key = `${previewTarget.collection}/${previewTarget.slug}`;
    const v = siteReport?.items[key];
    return {
      collection: previewTarget.collection,
      slug: previewTarget.slug,
      localSiteUrl:
        v?.localSiteUrl ||
        `/site-live?state=reader&slug=${encodeURIComponent(previewTarget.slug)}`,
      localStaticUrl:
        v?.localStaticUrl ||
        previewTarget.fallbackPreviewUrl ||
        `/studio-content/${previewTarget.collection}/${encodeURIComponent(previewTarget.slug)}/index.html`,
      remoteSiteUrl: v?.remoteSiteUrl ?? null,
      remoteStaticUrl: v?.remoteStaticUrl ?? null,
      remoteReachable: Boolean(
        siteReport?.remoteSite.status === 'reachable' && v?.remoteSiteUrl
      ),
    };
  }, [previewTarget, siteReport]);

  const siteStatusSummary = useMemo(() => {
    if (siteVerifyError && !siteReport) {
      return {
        dot: 'danger' as const,
        label: '检测失败',
        sub: siteVerifyError,
      };
    }
    if (!siteReport) {
      return {
        dot: 'muted' as const,
        label: verifyingSite ? '检测中…' : '等待检测',
        sub: '正在核验正式站状态',
      };
    }
    const { remoteSite, localSite, summary } = siteReport;
    if (remoteSite.status === 'reachable' && summary.liveMissingCount === 0) {
      return {
        dot: 'ok' as const,
        label: '线上正常',
        sub:
          summary.totalPublished > 0
            ? `已核验 ${summary.liveVerifiedCount}/${summary.totalPublished} 篇 · 线上可见`
            : '线上首页可正常访问',
      };
    }
    if (remoteSite.status === 'reachable') {
      return {
        dot: 'warn' as const,
        label: '线上待同步',
        sub: `${summary.liveMissingCount} 篇未命中，可能云端构建中`,
      };
    }
    if (remoteSite.status === 'auth_expired') {
      return {
        dot: 'warn' as const,
        label: 'Token 已失效',
        sub: localSite.distReady
          ? `远程返回 ${remoteSite.httpStatus || 401} · 可看本地站`
          : `远程返回 ${remoteSite.httpStatus || 401} · 本地未构建`,
      };
    }
    if (remoteSite.status === 'dns_pending') {
      return {
        dot: (localSite.distReady ? 'muted' : 'warn') as 'muted' | 'warn',
        label: 'DNS 未解析',
        sub: localSite.distReady ? '本地正式站已就绪' : '本地正式站未构建',
      };
    }
    if (remoteSite.status === 'unconfigured') {
      return {
        dot: 'muted' as const,
        label: '未配置地址',
        sub: '点击配置检测目标',
      };
    }
    return {
      dot: 'warn' as const,
      label: '远程不可达',
      sub: localSite.distReady ? '本地正式站已就绪' : '本地正式站未构建',
    };
  }, [siteReport, siteVerifyError, verifyingSite]);

  const guideBanner = useMemo(() => {
    if (orderedPublished.length === 0 || !siteReport) return null;
    const { remoteSite, localSite, settings } = siteReport;
    const remoteNeedsGuide =
      remoteSite.status === 'auth_expired' ||
      remoteSite.status === 'dns_pending' ||
      remoteSite.status === 'unreachable';
    if (localSite.distReady && !remoteNeedsGuide) return null;

    const consoleUrl = settings.esaConsoleUrl || '';
    if (!localSite.distReady) {
      return {
        tone: 'warn' as const,
        text: '本地正式站产物尚未构建，构建后可在面板内直接查看整站与单篇',
        showConsole:
          Boolean(consoleUrl) &&
          (remoteSite.status === 'auth_expired' ||
            remoteSite.status === 'dns_pending'),
        consoleUrl,
        needBuild: true,
        configLabel:
          remoteSite.status === 'auth_expired' ? '更新调试链接' : '站点配置',
      };
    }
    if (remoteSite.status === 'auth_expired') {
      return {
        tone: 'warn' as const,
        text: `调试预览链接临时鉴权已失效（${remoteSite.httpStatus || 401}），当前无法直连云端核验`,
        showConsole: Boolean(consoleUrl),
        consoleUrl,
        needBuild: false,
        configLabel: '更新调试链接',
      };
    }
    if (remoteSite.status === 'dns_pending') {
      return {
        tone: 'quiet' as const,
        text: '正式域名 DNS 尚未解析，可先预览本地正式站',
        showConsole: Boolean(consoleUrl),
        consoleUrl,
        needBuild: false,
        configLabel: '更新调试链接',
      };
    }
    return {
      tone: 'warn' as const,
      text: `远程站点暂不可达${remoteSite.httpStatus ? `（HTTP ${remoteSite.httpStatus}）` : ''}，可先预览本地正式站`,
      showConsole: false,
      consoleUrl,
      needBuild: false,
      configLabel: '更新调试链接',
    };
  }, [orderedPublished.length, siteReport]);

  const showFloatingDock = hasLiveDrift || reconciling;

  return (
    <div className={`page-with-dock ${showFloatingDock ? 'has-dock' : ''}`}>
      <div className="page-scroll">
        <div
          style={{
            maxWidth: 1120,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* Top Flat 64px Live Summary Strip (hairline dividers, zero nested cards) */}
          <div className="live-summary-strip" aria-label="线上概览">
            <div className="live-summary-cell">
              <div className="live-summary-label">线上内容</div>
              <div className="live-summary-value tabular">
                <span>{tabCounts.all} 篇</span>
              </div>
              <div className="live-summary-sub tabular">
                案例 {tabCounts.works} · 随笔 {tabCounts.articles} · Lab{' '}
                {tabCounts.lab}
              </div>
            </div>

            <div className="live-summary-cell">
              <div className="live-summary-label">精选展示</div>
              <div className="live-summary-value tabular">
                <span>{featuredLiveCount} 篇</span>
              </div>
              <div className="live-summary-sub">同步官网精选与推荐位</div>
            </div>

            <div className="live-summary-cell">
              <div className="live-summary-label">
                <span>正式站状态</span>
                <span className="live-summary-actions">
                  <button
                    type="button"
                    className="btn btn-ghost live-summary-mini-btn"
                    disabled={verifyingSite}
                    onClick={() => void loadSiteVerify(true, true)}
                    title="立即重新核验远程与本地正式站"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={1.8}
                      className={verifyingSite ? 'icon-spin' : ''}
                    />
                    <span>检测</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost live-summary-mini-btn"
                    onClick={openSettingsModal}
                  >
                    配置
                  </button>
                </span>
              </div>
              <div className="live-summary-value">
                <span
                  className={`dot ${siteStatusSummary.dot}`}
                  aria-hidden="true"
                />
                <span>{siteStatusSummary.label}</span>
                {hasLiveDrift && (
                  <span
                    className="live-drift-tag"
                    title={driftParts.join(' · ')}
                  >
                    待发版
                  </span>
                )}
              </div>
              <div
                className="live-summary-sub tabular"
                title={siteReport?.remoteSite.message || siteStatusSummary.sub}
              >
                {siteStatusSummary.sub}
              </div>
            </div>

            <div className="live-summary-cell">
              <div className="live-summary-label">
                <span>AI 档案 llms.txt</span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 24, padding: '0 6px', fontSize: 12 }}
                  onClick={() => setShowLlmsModal(true)}
                >
                  查看
                </button>
              </div>
              <div className="live-summary-value">
                <span
                  className={`dot ${
                    llmsError ? 'danger' : llmsChanged ? 'warn' : 'ok'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {llmsError ? '读取异常' : llmsChanged ? '待随发版推送' : '已同步'}
                </span>
              </div>
              <div className="live-summary-sub">
                {llmsError ? llmsError : '随发版自动更新'}
              </div>
            </div>
          </div>

          {/* Single-Row Site Guidance Strip (Token Expired / DNS Pending / Unreachable / Dist Missing) */}
          {guideBanner && (
            <div className={`inline-alert site-guide-strip ${guideBanner.tone}`}>
              <span className="site-guide-text">{guideBanner.text}</span>
              <div className="site-guide-actions">
                {guideBanner.needBuild ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={rebuildingPreview}
                    onClick={() => void handleRebuildPreview()}
                  >
                    <RefreshCw
                      size={13}
                      strokeWidth={1.8}
                      className={rebuildingPreview ? 'icon-spin' : ''}
                    />
                    <span>{rebuildingPreview ? '构建中…' : '构建本地正式站'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={openWholeSitePreview}
                  >
                    <Globe size={13} strokeWidth={1.8} />
                    <span>本地正式站预览</span>
                  </button>
                )}

                {guideBanner.showConsole && guideBanner.consoleUrl && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      void openExternalUrl(guideBanner.consoleUrl, onToast)
                    }
                  >
                    <span>去部署控制台</span>
                    <ExternalLink size={12} strokeWidth={1.8} />
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={openSettingsModal}
                >
                  {guideBanner.configLabel}
                </button>
              </div>
            </div>
          )}

          {/* Pending Removals Strip (with 1-click Undo / Restore Live) */}
          {pendingRemovals.length > 0 && (
            <div
              className="inline-alert warn"
              style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ fontWeight: 600 }}>
                  待下线（{pendingRemovals.length}）
                </span>
                <span style={{ fontSize: 12 }}>
                  发版后从官网移除
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {pendingRemovals.map((r) => (
                  <div
                    key={r.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {r.title}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={restoringKey === r.key}
                      onClick={() =>
                        void handleRestoreLive(r.collection, r.slug, r.title)
                      }
                    >
                      <RotateCcw size={12} strokeWidth={1.8} />
                      <span>
                        {restoringKey === r.key ? '恢复中…' : '恢复上线'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Single-Row Toolbar (32px height aligned) */}
          {orderedPublished.length > 0 && (
            <div className="release-toolbar">
              <div className="release-toolbar-left">
                <div className="segmented" role="tablist" aria-label="按栏目筛选">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={channelTab === 'all'}
                    className={`seg-btn ${channelTab === 'all' ? 'active' : ''}`}
                    onClick={() => setChannelTab('all')}
                  >
                    全部 ({tabCounts.all})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={channelTab === 'works'}
                    className={`seg-btn ${channelTab === 'works' ? 'active' : ''}`}
                    onClick={() => setChannelTab('works')}
                  >
                    深度案例 ({tabCounts.works})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={channelTab === 'articles'}
                    className={`seg-btn ${channelTab === 'articles' ? 'active' : ''}`}
                    onClick={() => setChannelTab('articles')}
                  >
                    文章随笔 ({tabCounts.articles})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={channelTab === 'lab'}
                    className={`seg-btn ${channelTab === 'lab' ? 'active' : ''}`}
                    onClick={() => setChannelTab('lab')}
                  >
                    开源与代码 ({tabCounts.lab})
                  </button>
                </div>

                <div className="search-box" style={{ width: 208 }}>
                  <Search size={14} strokeWidth={1.7} />
                  <input
                    type="search"
                    className="search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索已上线内容"
                    aria-label="搜索已上线内容"
                  />
                </div>

                <button
                  type="button"
                  className={`btn-star bordered ${onlyFeatured ? 'active' : ''}`}
                  onClick={() => setOnlyFeatured((v) => !v)}
                  aria-pressed={onlyFeatured}
                >
                  <Star
                    size={13}
                    fill={onlyFeatured ? 'currentColor' : 'none'}
                    strokeWidth={1.8}
                  />
                  <span>仅精选</span>
                </button>
              </div>

              <div className="release-toolbar-right">
                {!(guideBanner && !guideBanner.needBuild) && (
                  <button
                    type="button"
                    className="btn btn-secondary release-mini-btn"
                    onClick={openWholeSitePreview}
                  >
                    <Globe size={13} strokeWidth={1.8} />
                    <span>预览本地官网</span>
                  </button>
                )}
                {channelItems.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost release-mini-btn"
                    disabled={savingOrder}
                    onClick={() => void handleResetOrder()}
                  >
                    <RotateCcw size={13} strokeWidth={1.8} />
                    <span>{savingOrder ? '保存中…' : '按时间重置排序'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Formal Live Management List (56px rows, drag-and-drop + sort controls) */}
          {orderedPublished.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                暂无已上线内容
              </div>
              <div style={{ fontSize: 13 }}>
                前往「待部署」完成首次发版后，已上线作品将集中在此管理排序、精选与下线。
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onOpenDeploy}
              >
                前往待部署
              </button>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: 13 }}>
                当前筛选条件下没有匹配的已上线内容
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery('');
                  setOnlyFeatured(false);
                }}
              >
                清空筛选
              </button>
            </div>
          ) : (
            <div className="flat-list">
              {visibleItems.map((it) => {
                const key = itemKey(it);
                const channelIdx = channelItems.findIndex(
                  (c) => itemKey(c) === key
                );
                const isDragging = dragKey === key;
                const dropPos = dropTarget?.key === key ? dropTarget.pos : null;
                const isFeatured = Boolean(it.extra?.featured);
                const hasLocalEdits = dirtyLiveSet.has(key);
                const verification = siteReport?.items[key];
                const canReorder = !savingOrder && !isFilteredBySearchOrStar;

                return (
                  <div
                    key={it.id}
                    draggable={canReorder}
                    onDragStart={(e) => {
                      if (!canReorder) return;
                      setDragKey(key);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', key);
                    }}
                    onDragOver={(e) => {
                      if (!canReorder || !dragKey || dragKey === key) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const pos: 'before' | 'after' =
                        e.clientY < rect.top + rect.height / 2
                          ? 'before'
                          : 'after';
                      setDropTarget((prev) =>
                        prev && prev.key === key && prev.pos === pos
                          ? prev
                          : { key, pos }
                      );
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDropTarget((prev) =>
                          prev?.key === key ? null : prev
                        );
                      }
                    }}
                    onDrop={(e) => {
                      if (!canReorder) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const pos: 'before' | 'after' =
                        e.clientY < rect.top + rect.height / 2
                          ? 'before'
                          : 'after';
                      handleDropOnRow(key, pos);
                    }}
                    onDragEnd={() => {
                      setDragKey(null);
                      setDropTarget(null);
                    }}
                    className={`flat-list-row live-row release-sort-row ${
                      isDragging ? 'is-dragging' : ''
                    } ${
                      dropPos === 'before'
                        ? 'drop-before'
                        : dropPos === 'after'
                          ? 'drop-after'
                          : ''
                    }`}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        className={`drag-handle ${canReorder ? '' : 'disabled'}`}
                        title={
                          canReorder
                            ? '按住拖拽调整顺序'
                            : '清空搜索与精选筛选后可拖拽排序'
                        }
                        aria-hidden="true"
                      >
                        <GripVertical size={14} strokeWidth={1.7} />
                      </span>

                      <span className="rank-badge mono tabular">
                        #{String(channelIdx + 1).padStart(2, '0')}
                      </span>

                      <CoverThumbMd src={it.coverUrl} title={it.title} />

                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 2,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 600,
                              fontSize: 14,
                              color: 'var(--ink)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={it.title}
                          >
                            {it.title}
                          </span>
                          {verification && (
                            <span
                              className={`status-pill ${PRESENCE_BADGE[verification.presenceState].pillClass}`}
                              title={verification.detail}
                            >
                              {PRESENCE_BADGE[verification.presenceState].label}
                            </span>
                          )}
                          {hasLocalEdits && (
                            <span className="status-pill in_review">
                              有本地改动
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: 12,
                            color: 'var(--ink-subtle)',
                          }}
                        >
                          <span>{it.taxonomy?.trim() || '未分类'}</span>
                          {it.date && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular">{it.date}</span>
                            </>
                          )}
                          {it.affiliate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.affiliate}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 0,
                      }}
                    >
                      <div
                        className="sort-btn-group"
                        role="group"
                        aria-label={`调整 ${it.title} 排序`}
                      >
                        <button
                          type="button"
                          className="sort-icon-btn"
                          disabled={!canReorder || channelIdx === 0}
                          title={
                            isFilteredBySearchOrStar
                              ? '清空筛选后可调整排序'
                              : '置顶'
                          }
                          aria-label="置顶"
                          onClick={() =>
                            handleMove(
                              channelIdx,
                              0,
                              `已将「${it.title}」置顶至第 #1 位`
                            )
                          }
                        >
                          <ArrowUpToLine size={13} strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          className="sort-icon-btn"
                          disabled={!canReorder || channelIdx === 0}
                          title="上移"
                          aria-label="上移"
                          onClick={() => handleMove(channelIdx, channelIdx - 1)}
                        >
                          <ArrowUp size={13} strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          className="sort-icon-btn"
                          disabled={
                            !canReorder ||
                            channelIdx === channelItems.length - 1
                          }
                          title="下移"
                          aria-label="下移"
                          onClick={() => handleMove(channelIdx, channelIdx + 1)}
                        >
                          <ArrowDown size={13} strokeWidth={1.8} />
                        </button>
                      </div>

                      <button
                        type="button"
                        className={`btn-star ${isFeatured ? 'active' : ''}`}
                        onClick={() => void handleToggleFeatured(it)}
                        title={isFeatured ? '取消精选' : '标记精选'}
                      >
                        <Star
                          size={13}
                          fill={isFeatured ? 'currentColor' : 'none'}
                          strokeWidth={1.8}
                        />
                        <span>{isFeatured ? '已精选' : '精选'}</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => onJumpToItem(it.collection, it.slug)}
                      >
                        去编辑
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => openItemPreview(it)}
                        title="在正式站中预览"
                      >
                        <Eye size={13} strokeWidth={1.8} />
                        <span>预览</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ color: 'var(--warn)' }}
                        onClick={() => setRetractTarget(it)}
                      >
                        <EyeOff size={13} strokeWidth={1.8} />
                        <span>下线</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Drift Dock (appears automatically whenever live drift exists) */}
      {showFloatingDock && (
        <div className="floating-dock" role="region" aria-label="线上变更同步栏">
          <div className="dock-left">
            {reconciling ? (
              <>
                <span className="thinking-dot" aria-hidden="true" />
                <span className="dock-status-strong">
                  正在打包线上变更并校验…
                </span>
              </>
            ) : (
              <>
                <span className="dot warn" aria-hidden="true" />
                <span className="dock-status-strong">存在未同步变更</span>
                <span className="dock-status-text">
                  {driftParts.join(' · ')}
                </span>
              </>
            )}
          </div>
          <div className="dock-right">
            {hasReadyBatch && !reconciling && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onOpenDeploy}
              >
                查看待部署
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary dock-primary-btn"
              disabled={reconciling}
              onClick={() => void handlePackageAndGoDeploy()}
            >
              {reconciling ? '打包中…' : '打包并去发版'}
            </button>
          </div>
        </div>
      )}

      {/* Retract Confirmation Modal */}
      <Modal
        open={Boolean(retractTarget)}
        title="确认下线内容"
        titleDanger
        busy={retracting}
        maxWidth={460}
        onClose={() => setRetractTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={retracting}
              onClick={() => setRetractTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              style={{ minWidth: 104 }}
              disabled={retracting}
              onClick={() => void handleConfirmRetract()}
            >
              {retracting ? '处理中…' : '确认下线'}
            </button>
          </>
        }
      >
        {retractTarget && (
          <div style={{ color: 'var(--ink)' }}>
            将「<strong>{retractTarget.title}</strong>」移回「待部署」，不会删除本地内容。点击下方「打包并去发版」完成推送后，该条目会从官网下架。
          </div>
        )}
      </Modal>

      {/* AI Archive llms.txt Preview Modal */}
      <Modal
        open={showLlmsModal}
        title="AI 档案 llms.txt"
        maxWidth={720}
        busy={exportingLlms}
        onClose={() => setShowLlmsModal(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={exportingLlms}
              onClick={() => void handleExportLlms()}
            >
              <RefreshCw size={13} strokeWidth={1.8} />
              <span>{exportingLlms ? '刷新中…' : '手动刷新'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!llmsInfo?.llms}
              onClick={() => {
                if (!llmsInfo?.llms) return;
                void copyTextToClipboard(llmsInfo.llms).then((ok) =>
                  onToast(ok ? '已复制 llms.txt 全文' : '复制失败，请手动复制')
                );
              }}
            >
              <Copy size={13} strokeWidth={1.8} />
              <span>复制全文</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowLlmsModal(false)}
            >
              关闭
            </button>
          </>
        }
      >
        {llmsError ? (
          <div className="inline-alert danger">
            <span>{llmsError}</span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadLlms()}
            >
              重试
            </button>
          </div>
        ) : llmsInfo ? (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 12,
                color: 'var(--ink-subtle)',
              }}
            >
              <span className="tabular">
                当前精选 {llmsInfo.featuredCount} 项 · 随发版自动同步至线上
              </span>
              {llmsInfo.updatedAt && (
                <span className="tabular">
                  更新于 {new Date(llmsInfo.updatedAt).toLocaleString('zh-CN')}
                </span>
              )}
            </div>
            <pre className="diff-box" style={{ maxHeight: 420 }}>
              {llmsInfo.llms}
            </pre>
          </>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>
            正在读取 llms.txt…
          </div>
        )}
      </Modal>
      {/* Site Connection Settings Modal */}
      <Modal
        open={showSettingsModal}
        title="正式站连接配置"
        maxWidth={500}
        busy={savingSettings || rebuildingPreview}
        onClose={() => setShowSettingsModal(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savingSettings || rebuildingPreview}
              onClick={() => setShowSettingsModal(false)}
            >
              取消
            </button>
            <button
              type="submit"
              form="site-settings-form"
              className="btn btn-primary"
              style={{ minWidth: 108 }}
              disabled={savingSettings || rebuildingPreview}
            >
              {savingSettings ? '保存检测中…' : '保存并检测'}
            </button>
          </>
        }
      >
        <form
          id="site-settings-form"
          noValidate
          onSubmit={(e) => void handleSaveSettings(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <div className="field">
            <span className="field-label">检测目标</span>
            <div
              className="segmented"
              role="radiogroup"
              aria-label="站点检测目标"
              style={{ alignSelf: 'flex-start' }}
            >
              {(
                [
                  { id: 'auto', label: '自动' },
                  { id: 'production', label: '正式域名' },
                  { id: 'esa_debug', label: '调试预览站' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={draftTarget === opt.id}
                  className={`seg-btn ${draftTarget === opt.id ? 'active' : ''}`}
                  onClick={() => {
                    setDraftTarget(opt.id);
                    setSettingsError(null);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <div className="field-label">
              <label htmlFor="site-settings-esa-url">调试预览链接（选填）</label>
              <span className="site-settings-label-actions">
                {siteReport?.settings.esaConsoleUrl && (
                  <button
                    type="button"
                    className="btn btn-ghost live-summary-mini-btn"
                    onClick={() =>
                      void openExternalUrl(
                        siteReport.settings.esaConsoleUrl,
                        onToast
                      )
                    }
                  >
                    <span>去控制台复制</span>
                    <ExternalLink size={12} strokeWidth={1.8} />
                  </button>
                )}
                {hasQueryParams(draftEsaUrl) && (
                  <button
                    type="button"
                    className="btn btn-ghost live-summary-mini-btn"
                    onClick={() => {
                      setDraftEsaUrl((prev) => stripQueryParams(prev));
                      setSettingsError(null);
                    }}
                  >
                    清空参数
                  </button>
                )}
              </span>
            </div>
            <input
              id="site-settings-esa-url"
              type="text"
              inputMode="url"
              autoComplete="off"
              className="input mono"
              aria-invalid={Boolean(settingsError && settingsError.includes('调试'))}
              aria-describedby={settingsError ? 'site-settings-error' : undefined}
              value={draftEsaUrl}
              onChange={(e) => {
                setDraftEsaUrl(e.target.value);
                setSettingsError(null);
              }}
              placeholder="粘贴临时预览或调试域名链接（选填）"
              spellCheck={false}
            />
          </div>

          <label className="field">
            <span className="field-label">正式站点域名（选填）</span>
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              className="input mono"
              aria-invalid={Boolean(settingsError && settingsError.includes('正式站点'))}
              aria-describedby={settingsError ? 'site-settings-error' : undefined}
              value={draftProdUrl}
              onChange={(e) => {
                setDraftProdUrl(e.target.value);
                setSettingsError(null);
              }}
              placeholder="https://example.com"
              spellCheck={false}
            />
          </label>

          {siteReport &&
            (!siteReport.localSite.distReady ||
              siteReport.localSite.distStale) && (
              <div
                className={`inline-alert ${
                  !siteReport.localSite.distReady ? 'warn' : 'quiet'
                }`}
              >
                <span style={{ fontSize: 13 }}>
                  {!siteReport.localSite.distReady
                    ? '本地正式站产物尚未构建'
                    : '本地正式站产物已落后于清单'}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={rebuildingPreview || savingSettings}
                  onClick={() => void handleRebuildPreview()}
                >
                  <RefreshCw
                    size={13}
                    strokeWidth={1.8}
                    className={rebuildingPreview ? 'icon-spin' : ''}
                  />
                  <span>{rebuildingPreview ? '构建中…' : '重建本地正式站'}</span>
                </button>
              </div>
            )}

          {settingsError && (
            <div id="site-settings-error" className="field-error" role="alert">
              {settingsError}
            </div>
          )}
        </form>
      </Modal>

      {/* Large-Viewport Compiled Local Site Preview Modal */}
      <SitePreviewModal
        open={Boolean(previewTarget)}
        title={
          previewTarget?.kind === 'item'
            ? previewTarget.title
            : '本地正式站预览'
        }
        item={activePreviewItem}
        homeUrl={siteReport?.localSite.homeUrl || '/site-live'}
        labUrl={siteReport?.localSite.labUrl || '/lab/'}
        distReady={siteReport ? siteReport.localSite.distReady : true}
        distStale={Boolean(siteReport?.localSite.distStale)}
        rebuilding={rebuildingPreview}
        onRebuild={handleRebuildPreview}
        onClose={() => setPreviewTarget(null)}
        onToast={onToast}
      />
    </div>
  );
}
