import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronRight,
  Copy,
  FileText,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  Square,
  Star,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api, STATUS_LABELS } from '../api';
import type {
  CategoryInfo,
  CollectionType,
  RepoStatus,
  StudioItem,
  SyncBatch,
} from '../types';
import { Modal } from './Modal';
import { UNCATEGORIZED_KEY } from './Sidebar';
import { SlideToConfirm } from './SlideToConfirm';

interface DeployViewProps {
  items: StudioItem[];
  categories?: CategoryInfo[];
  onChanged: () => void | Promise<void>;
  onJumpToItem: (collection: CollectionType, slug: string) => void;
  onOpenLive: () => void;
  onToast: (msg: string) => void;
}

function itemKey(it: Pick<StudioItem, 'collection' | 'slug'>): string {
  return `${it.collection}/${it.slug}`;
}

function parseJsonStringArray(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function CoverThumbSm({ src, title }: { src?: string | null; title: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <span className="cover-thumb-sm" aria-hidden="true">
      {src && !failed ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <FileText size={14} strokeWidth={1.6} />
      )}
    </span>
  );
}

function formatBatchSummary(batch: SyncBatch): string {
  const added = parseJsonStringArray(batch.item_slugs_json);
  const removed = parseJsonStringArray(batch.removed_slugs_json);
  const parts: string[] = [];
  if (added.length > 0) parts.push(`含 ${added.length} 篇内容`);
  if (removed.length > 0) parts.push(`下线 ${removed.length} 篇`);
  if (parts.length === 0) {
    parts.push(batch.batch_kind === 'lab' ? 'Lab 页面配置更新' : '含线上变更');
  }
  return `${parts.join(' · ')} · 校验通过`;
}

function formatStageLabel(batch: SyncBatch): string {
  if (batch.stage === 'released_main') return '已发版上线';
  if (batch.stale) return '已失效';
  if (batch.stage === 'pushed_branch') return '已推预览分支';
  return '待发版';
}

export function DeployView({
  items,
  categories = [],
  onChanged,
  onJumpToItem,
  onOpenLive,
  onToast,
}: DeployViewProps) {
  const [repo, setRepo] = useState<RepoStatus | null>(null);
  const [batches, setBatches] = useState<SyncBatch[]>([]);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // Selection & filter state (default: 0 selected)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [onlyFeatured, setOnlyFeatured] = useState(false);

  // Optional branch suffix popover inside floating dock
  const [branchSuffix, setBranchSuffix] = useState('');
  const [showBranchPopover, setShowBranchPopover] = useState(false);
  const branchPopoverRef = useRef<HTMLDivElement | null>(null);

  // Busy flags
  const [syncing, setSyncing] = useState(false);
  const [returningBatch, setReturningBatch] = useState(false);
  const [returningKey, setReturningKey] = useState<string | null>(null);
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);
  const [pushingBranchId, setPushingBranchId] = useState<string | null>(null);

  // Modals
  const [inspectBatch, setInspectBatch] = useState<SyncBatch | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<SyncBatch | null>(null);
  const [releasing, setReleasing] = useState(false);

  const loadPublishStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await api.publishStatus();
      setRepo(res.repo);
      setBatches(res.batches);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '读取发布仓库状态失败');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadPublishStatus();
  }, [loadPublishStatus]);

  // Close branch suffix popover on outside click / Escape
  useEffect(() => {
    if (!showBranchPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        branchPopoverRef.current &&
        !branchPopoverRef.current.contains(e.target as Node)
      ) {
        setShowBranchPopover(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowBranchPopover(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showBranchPopover]);

  const pendingDeployItems = useMemo(
    () => items.filter((i) => i.status === 'approved' || i.status === 'synced'),
    [items]
  );

  // Prune stale selections when items leave queue or lack preview
  useEffect(() => {
    const selectable = new Set(
      pendingDeployItems.filter((it) => it.hasPreview).map(itemKey)
    );
    setSelectedKeys((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const k of prev) {
        if (selectable.has(k)) next.add(k);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [pendingDeployItems]);

  const categoryTabs = useMemo(() => {
    const counts = new Map<string, number>();
    let uncategorized = 0;
    for (const it of pendingDeployItems) {
      const cat = (it.taxonomy || '').trim();
      if (cat) counts.set(cat, (counts.get(cat) || 0) + 1);
      else uncategorized += 1;
    }

    const ordered: Array<{ id: string; label: string; count: number }> = [];
    const seen = new Set<string>();
    for (const c of categories) {
      const cnt = counts.get(c.name) || 0;
      if (cnt > 0) {
        ordered.push({ id: c.name, label: c.name, count: cnt });
        seen.add(c.name);
      }
    }
    const extras = Array.from(counts.keys())
      .filter((name) => !seen.has(name))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    for (const name of extras) {
      ordered.push({ id: name, label: name, count: counts.get(name) || 0 });
    }
    if (uncategorized > 0) {
      ordered.push({
        id: UNCATEGORIZED_KEY,
        label: '未分类',
        count: uncategorized,
      });
    }
    return ordered;
  }, [pendingDeployItems, categories]);

  // Reset active category filter if that category no longer has pending items
  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !categoryTabs.some((t) => t.id === categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [categoryFilter, categoryTabs]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pendingDeployItems.filter((it) => {
      const cat = (it.taxonomy || '').trim();
      if (categoryFilter === UNCATEGORIZED_KEY) {
        if (cat) return false;
      } else if (categoryFilter !== 'all') {
        if (cat !== categoryFilter) return false;
      }
      if (onlyFeatured && !it.extra?.featured) return false;
      if (q) {
        const hay = `${it.title} ${it.slug} ${it.taxonomy || ''} ${it.affiliate || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pendingDeployItems, categoryFilter, onlyFeatured, searchQuery]);

  const selectableVisibleKeys = useMemo(
    () => filteredItems.filter((it) => it.hasPreview).map(itemKey),
    [filteredItems]
  );

  const visibleSelectedCount = useMemo(
    () => selectableVisibleKeys.filter((k) => selectedKeys.has(k)).length,
    [selectableVisibleKeys, selectedKeys]
  );

  const allVisibleSelected =
    selectableVisibleKeys.length > 0 &&
    visibleSelectedCount === selectableVisibleKeys.length;

  const isFiltered =
    categoryFilter !== 'all' || onlyFeatured || searchQuery.trim().length > 0;

  // Detect live drift from LiveView & LabManagerView (retractions / reorder / local edits / llms / lab)
  const pendingRemovals = repo?.pendingRemovals ?? [];
  const dirtyLiveKeys = repo?.dirtyLiveKeys ?? [];
  const orderChanged = Boolean(repo?.orderChanged);
  const llmsChanged = Boolean(repo?.llmsChanged);
  const labChanged = Boolean(repo?.labChanged);

  const driftParts = useMemo(() => {
    const parts: string[] = [];
    if (pendingRemovals.length > 0) parts.push(`待下线 ${pendingRemovals.length} 篇`);
    if (dirtyLiveKeys.length > 0) parts.push(`本地改动 ${dirtyLiveKeys.length} 篇`);
    if (orderChanged) parts.push('排序调整');
    if (llmsChanged) parts.push('精选与 AI 档案更新');
    if (labChanged) parts.push('Lab 页面配置更新');
    return parts;
  }, [pendingRemovals.length, dirtyLiveKeys.length, orderChanged, llmsChanged, labChanged]);

  const hasLiveDrift = driftParts.length > 0;

  // Blocking repository conditions (only shown when truly blocking!)
  const blockingIssues = useMemo(() => {
    const list: string[] = [];
    if (statusError) list.push(statusError);
    if (repo) {
      if (!repo.exists) {
        list.push(`未找到发布仓库目录：${repo.repoPath}`);
      } else {
        if (repo.currentBranch && repo.currentBranch !== 'main') {
          list.push(`发布仓库当前分支为 ${repo.currentBranch}（需切回 main）`);
        }
        if (repo.dirtyFiles.length > 0) {
          const preview = repo.dirtyFiles.slice(0, 3).join('、');
          const more =
            repo.dirtyFiles.length > 3 ? ` 等 ${repo.dirtyFiles.length} 个文件` : '';
          list.push(`存在未提交改动：${preview}${more}`);
        }
        if ((repo.behindOfOriginMain ?? 0) > 0) {
          list.push(`本地 main 落后远端 ${repo.behindOfOriginMain} 个提交`);
        }
        if (repo.preflightWarnings && repo.preflightWarnings.length > 0) {
          for (const w of repo.preflightWarnings) {
            if (!list.includes(w)) list.push(w);
          }
        }
      }
    }
    return list;
  }, [repo, statusError]);

  // Active ready batch (latest pending, non-stale)
  const readyBatch = useMemo(() => {
    const hasExplicitFlag = batches.some(
      (b) => typeof b.isLatestPending === 'boolean'
    );
    if (hasExplicitFlag) {
      return (
        batches.find(
          (b) =>
            b.isLatestPending &&
            b.stage !== 'released_main' &&
            !b.stale &&
            b.branchExists !== false
        ) ?? null
      );
    }
    return (
      batches.find(
        (b) =>
          b.stage !== 'released_main' && !b.stale && b.branchExists !== false
      ) ?? null
    );
  }, [batches]);

  const readyBatchSlugSet = useMemo(
    () => new Set(parseJsonStringArray(readyBatch?.item_slugs_json)),
    [readyBatch]
  );

  // Selection handlers
  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const k of selectableVisibleKeys) next.add(k);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedKeys(new Set());
    setShowBranchPopover(false);
  };

  const handleToggleFeaturedRow = async (
    it: StudioItem,
    e: React.MouseEvent
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const next = !Boolean(it.extra?.featured);
      await api.toggleFeatured(it.collection, it.slug, next);
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast(next ? `已标记「${it.title}」为精选` : `已取消「${it.title}」精选`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新精选状态失败');
    }
  };

  const handleReturnSingle = async (it: StudioItem, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const key = itemKey(it);
    setReturningKey(key);
    try {
      await api.updateStatus(
        it.collection,
        it.slug,
        'in_review',
        '从待部署退回待审阅'
      );
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast(`已将「${it.title}」退回待审阅`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '退回待审阅失败');
    } finally {
      setReturningKey(null);
    }
  };

  const handleBatchReturn = async () => {
    if (selectedKeys.size === 0) return;
    const targets = Array.from(selectedKeys).map((k) => {
      const [collection, slug] = k.split('/');
      return { collection: collection as CollectionType, slug };
    });
    setReturningBatch(true);
    try {
      const res = await api.batchUpdateStatus(
        targets,
        'in_review',
        '批量从待部署退回待审阅'
      );
      setSelectedKeys(new Set());
      setShowBranchPopover(false);
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast(`已将 ${res.updatedCount} 篇内容退回待审阅`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量退回失败');
    } finally {
      setReturningBatch(false);
    }
  };

  const handlePackage = async (reconcileOnly = false) => {
    const targets = reconcileOnly
      ? []
      : Array.from(selectedKeys).map((k) => {
          const [collection, slug] = k.split('/');
          return { collection: collection as CollectionType, slug };
        });

    if (targets.length === 0 && !hasLiveDrift) {
      onToast('请先勾选上方待部署内容');
      return;
    }

    setSyncing(true);
    setShowBranchPopover(false);
    try {
      const fallbackTag =
        targets.length === 0
          ? pendingRemovals.length > 0
            ? 'retract'
            : orderChanged
              ? 'reorder'
              : dirtyLiveKeys.length > 0
                ? 'update'
                : labChanged
                  ? 'lab'
                  : 'llms'
          : undefined;
      await api.syncBatch(
        targets,
        branchSuffix.trim() || fallbackTag,
        hasLiveDrift || reconcileOnly
      );
      setBranchSuffix('');
      setSelectedKeys(new Set());
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast('版本包已就绪，点击下方「确认发版上线」即可推送');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打包预检失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleDeleteBatch = async (batch: SyncBatch) => {
    setDeletingBatchId(batch.id);
    try {
      const res = await api.deletePublishBatch(batch.id);
      if (inspectBatch?.id === batch.id) setInspectBatch(null);
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast(
        res.revertedCount > 0
          ? `已作废版本包，${res.revertedCount} 篇内容已退回待勾选`
          : '已作废并清理当前版本包'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '作废版本包失败');
    } finally {
      setDeletingBatchId(null);
    }
  };

  const handlePushBranch = async (batch: SyncBatch) => {
    setPushingBranchId(batch.id);
    try {
      const res = await api.pushContentBranch(batch.id);
      await loadPublishStatus();
      if (inspectBatch?.id === batch.id) setInspectBatch(res.batch);
      onToast(`已推送预览分支 ${res.batch.branch_name}（未触发正式部署）`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '推送预览分支失败');
    } finally {
      setPushingBranchId(null);
    }
  };

  const handleConfirmRelease = async () => {
    if (!releaseTarget) return;
    setReleasing(true);
    try {
      await api.releaseMain(releaseTarget.id);
      setReleaseTarget(null);
      await Promise.allSettled([loadPublishStatus(), Promise.resolve(onChanged())]);
      onToast('发版成功，已触发云端自动构建');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发版失败');
    } finally {
      setReleasing(false);
    }
  };

  const handleCopyChanges = (batch: SyncBatch) => {
    if (!batch.changes_draft) {
      onToast('当前批次暂无变更记录草稿');
      return;
    }
    navigator.clipboard
      .writeText(batch.changes_draft)
      .then(() => onToast('已复制 CHANGES.md 变更记录'))
      .catch(() => onToast('复制失败，请手动复制'));
  };

  const isDockBusy =
    syncing || releasing || Boolean(deletingBatchId) || returningBatch;

  const busyLabel = syncing
    ? '正在打包与校验构建…'
    : releasing
      ? '正在推送发版上线…'
      : deletingBatchId
        ? '正在作废并清理版本包…'
        : '正在退回待审…';

  const busyBtnText = syncing
    ? '打包中…'
    : releasing
      ? '发版中…'
      : '处理中…';

  const releaseAddedCount = releaseTarget
    ? parseJsonStringArray(releaseTarget.item_slugs_json).length
    : 0;
  const releaseRemovedCount = releaseTarget
    ? parseJsonStringArray(releaseTarget.removed_slugs_json).length
    : 0;
  const releaseChangeSummary = [
    releaseAddedCount > 0 ? `上架 ${releaseAddedCount} 篇` : '',
    releaseRemovedCount > 0 ? `下线 ${releaseRemovedCount} 篇` : '',
  ]
    .filter(Boolean)
    .join('、') ||
    (releaseTarget?.batch_kind === 'lab'
      ? '同步 Lab 页面配置变更'
      : '同步线上排序与档案变更');

  return (
    <div className="page-with-dock has-dock">
      <div className="page-scroll">
        <div
          style={{
            maxWidth: 1120,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* Compact Blocking Alert (only rendered on real repo/preflight issues) */}
          {blockingIssues.length > 0 && (
            <div className="inline-alert danger" role="alert">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minWidth: 0,
                  flex: 1,
                }}
              >
                <ShieldAlert
                  size={15}
                  strokeWidth={1.8}
                  style={{ color: 'var(--danger)', flexShrink: 0 }}
                />
                <span style={{ fontWeight: 500 }}>
                  {blockingIssues.join('；')}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={loadingStatus}
                onClick={() => void loadPublishStatus()}
              >
                <RefreshCw size={13} strokeWidth={1.8} />
                <span>重新检测</span>
              </button>
            </div>
          )}

          {/* Quiet Live-Drift Notice (only rendered when LiveView has unsynced changes) */}
          {hasLiveDrift && (
            <div className="inline-alert quiet">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="dot warn" aria-hidden="true" />
                <span>
                  {readyBatch
                    ? `当前版本包已包含线上变更（${driftParts.join('、')}），发版后生效`
                    : `另有线上变更（${driftParts.join('、')}）将随本次打包一并生效`}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onOpenLive}
              >
                去已上线查看
              </button>
            </div>
          )}

          {/* Single-Row Filter Bar (strictly 32px height across all controls) */}
          {pendingDeployItems.length > 0 && (
            <div className="release-toolbar">
              <div className="release-toolbar-left">
                <div className="search-box" style={{ width: 224 }}>
                  <Search size={14} strokeWidth={1.7} />
                  <input
                    type="search"
                    className="search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索待部署内容"
                    aria-label="搜索待部署内容"
                  />
                </div>

                <div className="segmented" role="tablist" aria-label="按分类筛选">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === 'all'}
                    className={`seg-btn ${categoryFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setCategoryFilter('all')}
                  >
                    全部 ({pendingDeployItems.length})
                  </button>
                  {categoryTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter === tab.id}
                      className={`seg-btn ${categoryFilter === tab.id ? 'active' : ''}`}
                      onClick={() => setCategoryFilter(tab.id)}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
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
                <button
                  type="button"
                  className="btn btn-secondary release-mini-btn"
                  disabled={selectableVisibleKeys.length === 0 || allVisibleSelected}
                  onClick={handleSelectAllVisible}
                >
                  <CheckSquare size={13} strokeWidth={1.8} />
                  <span>
                    {isFiltered
                      ? `全选当前 (${selectableVisibleKeys.length})`
                      : '全选'}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary release-mini-btn"
                  disabled={selectedKeys.size === 0}
                  onClick={handleClearSelection}
                >
                  <Square size={13} strokeWidth={1.8} />
                  <span>取消全选</span>
                </button>
              </div>
            </div>
          )}

          {/* Main Flat List on Canvas (zero nested cards, zero 440px height cap) */}
          {pendingDeployItems.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                {readyBatch
                  ? '暂无新增待部署内容'
                  : hasLiveDrift
                    ? '暂无新增待部署内容'
                    : '暂无待部署内容'}
              </div>
              <div style={{ fontSize: 13 }}>
                {readyBatch
                  ? '下方已有校验通过的版本包，可直接确认发版上线。'
                  : hasLiveDrift
                    ? '可直接点击下方「打包线上变更」同步已上线页的调整。'
                    : '在文章库审阅通过后的内容会自动进入这里。'}
              </div>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: 13 }}>
                未找到符合当前筛选条件的待部署内容
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                  setOnlyFeatured(false);
                }}
              >
                清空筛选
              </button>
            </div>
          ) : (
            <div className="flat-list">
              {filteredItems.map((it) => {
                const key = itemKey(it);
                const checked = selectedKeys.has(key);
                const inReadyBundle = readyBatchSlugSet.has(key);
                const canSelect = Boolean(it.hasPreview);
                const isFeatured = Boolean(it.extra?.featured);

                return (
                  <div
                    key={it.id}
                    className={`flat-list-row ${checked ? 'checked' : ''} ${
                      inReadyBundle ? 'in-bundle' : ''
                    } ${!canSelect ? 'disabled-row' : ''}`}
                    onClick={() => {
                      if (canSelect) toggleKey(key);
                    }}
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
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canSelect}
                        aria-label={`选择 ${it.title}`}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => {
                          if (canSelect) toggleKey(key);
                        }}
                      />

                      <CoverThumbSm src={it.coverUrl} title={it.title} />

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
                          {!canSelect && (
                            <span className="status-pill qa_failed">缺预览页</span>
                          )}
                          {it.qaPassed === false && (
                            <span className="status-pill qa_failed">
                              <ShieldAlert size={12} strokeWidth={1.9} />
                              <span>质检未过</span>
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
                        gap: 8,
                        flexShrink: 0,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {inReadyBundle ? (
                        <span className="status-pill synced">已入包</span>
                      ) : it.status === 'synced' ? (
                        <span className="status-pill synced">{STATUS_LABELS.synced}</span>
                      ) : null}

                      <button
                        type="button"
                        className={`btn-star ${isFeatured ? 'active' : ''}`}
                        onClick={(e) => handleToggleFeaturedRow(it, e)}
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
                        查看
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={returningKey === key}
                        onClick={(e) => handleReturnSingle(it, e)}
                        title="退回待审阅（不删除内容）"
                      >
                        <RotateCcw size={13} strokeWidth={1.8} />
                        <span>{returningKey === key ? '处理中…' : '退回待审'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Collapsed Release History */}
          {batches.length > 0 && (
            <details className="log-details">
              <summary>
                <ChevronRight size={14} strokeWidth={1.8} className="log-details-chevron" />
                <span>发版记录（{batches.length}）</span>
              </summary>

              <div className="flat-list">
                {batches.map((b) => {
                  const isCurrentReady = readyBatch?.id === b.id;
                  const added = parseJsonStringArray(b.item_slugs_json);
                  const removed = parseJsonStringArray(b.removed_slugs_json);
                  const summaryText =
                    added.length > 0
                      ? `${added.length} 篇上架${removed.length > 0 ? ` · ${removed.length} 篇下线` : ''}`
                      : removed.length > 0
                        ? `${removed.length} 篇下线`
                        : b.batch_kind === 'lab'
                          ? 'Lab 页面配置更新'
                          : '线上变更同步';

                  return (
                    <div
                      key={b.id}
                      className="flat-list-row"
                      style={{ cursor: 'default' }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span
                            className="mono"
                            style={{ fontSize: 13, fontWeight: 600 }}
                          >
                            {b.branch_name}
                          </span>
                          <span
                            className={`status-pill ${
                              b.stage === 'released_main'
                                ? 'published'
                                : b.stale
                                  ? 'archived'
                                  : 'synced'
                            }`}
                          >
                            {isCurrentReady ? '当前就绪' : formatStageLabel(b)}
                          </span>
                          <span
                            className="tabular"
                            style={{ fontSize: 12, color: 'var(--ink-subtle)' }}
                          >
                            {summaryText} ·{' '}
                            {new Date(b.created_at).toLocaleString('zh-CN')}
                          </span>
                        </div>
                        {b.stale && b.staleReasons && b.staleReasons.length > 0 && (
                          <div
                            style={{ fontSize: 12, color: 'var(--ink-subtle)' }}
                          >
                            失效原因：{b.staleReasons.join('；')}
                          </div>
                        )}
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          flexShrink: 0,
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setInspectBatch(b)}
                        >
                          查看改动
                        </button>
                        {b.changes_draft && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => handleCopyChanges(b)}
                          >
                            <Copy size={13} strokeWidth={1.8} />
                            <span>复制记录</span>
                          </button>
                        )}
                        {b.stage === 'synced_local' &&
                          !b.stale &&
                          b.branchExists !== false && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              disabled={pushingBranchId === b.id}
                              onClick={() => void handlePushBranch(b)}
                            >
                              <UploadCloud size={13} strokeWidth={1.8} />
                              <span>
                                {pushingBranchId === b.id
                                  ? '推送中…'
                                  : '仅推预览分支'}
                              </span>
                            </button>
                          )}
                        {b.stage !== 'released_main' && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={deletingBatchId === b.id}
                            onClick={() => void handleDeleteBatch(b)}
                            title="清理本地预览分支并移除该记录"
                          >
                            <Trash2 size={13} strokeWidth={1.8} />
                            <span>作废</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          )}
        </div>
      </div>

      {/* Floating Bottom Deploy Dock (56px height, 16px radius, 8px padding, 40px/8px concentric CTA) */}
      <div className="floating-dock" role="region" aria-label="部署操作栏">
        {isDockBusy ? (
          <>
            <div className="dock-left">
              <span className="thinking-dot" aria-hidden="true" />
              <span className="dock-status-strong">{busyLabel}</span>
            </div>
            <div className="dock-right">
              <button
                type="button"
                className="btn btn-primary dock-primary-btn"
                disabled
              >
                {busyBtnText}
              </button>
            </div>
          </>
        ) : selectedKeys.size > 0 ? (
          <>
            <div className="dock-left">
              <span className="dock-status-strong tabular">
                已选 {selectedKeys.size} 篇
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ color: 'var(--warn)' }}
                onClick={() => void handleBatchReturn()}
              >
                退回待审
              </button>
              <div className="dock-settings-wrap" ref={branchPopoverRef}>
                <button
                  type="button"
                  className={`btn btn-ghost ${showBranchPopover || branchSuffix.trim() ? 'active' : ''}`}
                  onClick={() => setShowBranchPopover((v) => !v)}
                  title="自定义打包分支后缀"
                  aria-expanded={showBranchPopover}
                >
                  <Settings size={13} strokeWidth={1.7} />
                  <span>{branchSuffix.trim() ? `分支：${branchSuffix.trim()}` : '分支名'}</span>
                </button>
                {showBranchPopover && (
                  <div className="dock-popover" role="dialog" aria-label="自定义分支后缀">
                    <label className="field">
                      <span className="field-label">自定义分支后缀（选填）</span>
                      <input
                        className="input mono"
                        value={branchSuffix}
                        onChange={(e) => setBranchSuffix(e.target.value)}
                        placeholder="留空按时间自动生成"
                        autoFocus
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
            <div className="dock-right">
              <button
                type="button"
                className="btn btn-primary dock-primary-btn"
                onClick={() => void handlePackage(false)}
              >
                打包预检（{selectedKeys.size} 篇）
              </button>
            </div>
          </>
        ) : readyBatch ? (
          <>
            <div className="dock-left">
              <span className="dot ok" aria-hidden="true" />
              <span className="dock-status-strong">版本包已就绪</span>
              <span className="dock-status-text tabular">
                {formatBatchSummary(readyBatch)}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setInspectBatch(readyBatch)}
              >
                查看改动
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void handleDeleteBatch(readyBatch)}
              >
                作废重选
              </button>
            </div>
            <div className="dock-right">
              <button
                type="button"
                className="btn btn-primary dock-primary-btn"
                onClick={() => setReleaseTarget(readyBatch)}
              >
                <Rocket size={14} strokeWidth={1.9} />
                <span>确认发版上线</span>
              </button>
            </div>
          </>
        ) : hasLiveDrift ? (
          <>
            <div className="dock-left">
              <span className="dot warn" aria-hidden="true" />
              <span className="dock-status-text">
                检测到线上变更（{driftParts.join('、')}）
              </span>
            </div>
            <div className="dock-right">
              <button
                type="button"
                className="btn btn-primary dock-primary-btn"
                onClick={() => void handlePackage(true)}
              >
                打包线上变更
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="dock-left">
              <span className="dock-status-text">
                勾选上方内容后即可打包发版
              </span>
            </div>
            <div className="dock-right">
              <button
                type="button"
                className="btn btn-primary dock-primary-btn"
                onClick={() => void handlePackage(false)}
              >
                打包预检
              </button>
            </div>
          </>
        )}
      </div>

      {/* Inspect Batch Diff & Actions Modal */}
      <Modal
        open={Boolean(inspectBatch)}
        title="版本包改动详情"
        maxWidth={680}
        busy={Boolean(pushingBranchId)}
        onClose={() => setInspectBatch(null)}
        footer={
          inspectBatch ? (
            <>
              {inspectBatch.changes_draft && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleCopyChanges(inspectBatch)}
                >
                  <Copy size={13} strokeWidth={1.8} />
                  <span>复制 CHANGES.md</span>
                </button>
              )}
              {inspectBatch.stage === 'synced_local' &&
                !inspectBatch.stale &&
                inspectBatch.branchExists !== false && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pushingBranchId === inspectBatch.id}
                    onClick={() => void handlePushBranch(inspectBatch)}
                  >
                    <UploadCloud size={13} strokeWidth={1.8} />
                    <span>
                      {pushingBranchId === inspectBatch.id
                        ? '推送中…'
                        : '仅推预览分支'}
                    </span>
                  </button>
                )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setInspectBatch(null)}
              >
                关闭
              </button>
            </>
          ) : undefined
        }
      >
        {inspectBatch && (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span className="mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                {inspectBatch.branch_name}
              </span>
              {inspectBatch.commit_hash && (
                <span className="tag-chip mono">{inspectBatch.commit_hash}</span>
              )}
              <span className="tag-chip tabular">
                {new Date(inspectBatch.created_at).toLocaleString('zh-CN')}
              </span>
            </div>
            {inspectBatch.diff_summary ? (
              <pre className="diff-box">{inspectBatch.diff_summary}</pre>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>
                暂无文件差异摘要
              </div>
            )}
          </>
        )}
      </Modal>

      {/* Final Production Release Confirmation Modal */}
      <Modal
        open={Boolean(releaseTarget)}
        title="确认发版上线"
        titleDanger
        busy={releasing}
        maxWidth={480}
        onClose={() => setReleaseTarget(null)}
        footer={
          <button
            type="button"
            className="btn btn-secondary"
            autoFocus
            disabled={releasing}
            onClick={() => setReleaseTarget(null)}
          >
            取消
          </button>
        }
      >
        <ul
          style={{
            margin: 0,
            paddingLeft: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            color: 'var(--ink)',
          }}
        >
          <li>本次发版将更新线上内容（{releaseChangeSummary}）。</li>
          <li>AI 档案 llms.txt 与展示排序将自动随同更新并触发云端构建。</li>
          <li>推送至远端 main 后将按目标站仓库 CI/CD 流程触发构建，请确认发布窗口与域名配置无误。</li>
        </ul>

        <div style={{ marginTop: 4 }}>
          <SlideToConfirm
            label="向右滑动确认发版上线"
            confirmingLabel="正在发版上线…"
            busy={releasing}
            onConfirm={handleConfirmRelease}
          />
        </div>
      </Modal>
    </div>
  );
}
