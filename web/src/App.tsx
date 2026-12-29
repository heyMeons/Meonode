import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Globe, Plus } from 'lucide-react';
import {
  api,
  matchesStatusFilter,
  STATUS_FILTER_OPTIONS,
  type StatusFilterGroup,
} from './api';
import type {
  CategoryInfo,
  CollectionType,
  HealthResponse,
  StudioItem,
} from './types';
import { Sidebar, UNCATEGORIZED_KEY, type MainView } from './components/Sidebar';
import { ContentList } from './components/ContentList';
import { InspectorPane } from './components/InspectorPane';
import {
  LabManagerView,
  type LabManagerActions,
  type LabSummarySnapshot,
} from './components/LabManagerView';
import { IntakeView } from './components/IntakeView';
import { DeployView } from './components/DeployView';
import { LiveView } from './components/LiveView';
import { EvolutionView } from './components/EvolutionView';
import { Modal } from './components/Modal';

const CREATE_FORM_TYPE_OPTIONS: Array<{ value: CollectionType; label: string }> = [
  { value: 'works', label: '深度案例' },
  { value: 'articles', label: '文章随笔' },
  { value: 'opensource', label: '开源项目' },
  { value: 'vibe', label: '交互代码' },
];

function makeItemKey(col: CollectionType, slug: string): string {
  return `${col}/${slug}`;
}

function parseItemKey(
  key: string | null
): { collection: CollectionType; slug: string } | null {
  if (!key) return null;
  const idx = key.indexOf('/');
  if (idx <= 0) return null;
  return {
    collection: key.slice(0, idx) as CollectionType,
    slug: key.slice(idx + 1),
  };
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  });
  const [view, setView] = useState<MainView>({
    kind: 'library',
    category: null,
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [allItems, setAllItems] = useState<StudioItem[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);
  const [isDraggingItem, setIsDraggingItem] = useState(false);

  // Sidebar live drift, lab status & ready batch indicators
  const [liveDriftDot, setLiveDriftDot] = useState(false);
  const [hasReadyBatch, setHasReadyBatch] = useState(false);
  const [labSummary, setLabSummary] = useState<LabSummarySnapshot | null>(null);
  const labActionsRef = useRef<LabManagerActions | null>(null);

  // Unsaved draft guard reported by InspectorPane
  const inspectorDirtyRef = useRef(false);
  const handleInspectorDirtyChange = useCallback((dirty: boolean) => {
    inspectorDirtyRef.current = dirty;
  }, []);

  const confirmLeaveIfDirty = useCallback(() => {
    if (!inspectorDirtyRef.current) return true;
    const ok = window.confirm('当前内容有未保存的修改，确定离开吗？');
    if (ok) inspectorDirtyRef.current = false;
    return ok;
  }, []);

  // Filters for list pane
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilterGroup>('all');
  const [onlyFeatured, setOnlyFeatured] = useState(false);

  // Manual quick-create modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);
  const [createForm, setCreateForm] = useState({
    taxonomy: '',
    title: '',
    summary: '',
    tags: '',
    collection: 'works' as CollectionType,
    slug: '',
  });

  // Toast
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const toastSeqRef = useRef(0);
  const showToast = useCallback((msg: string) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, msg });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const toastTone = !toast
    ? 'ok'
    : /失败|异常|报错/.test(toast.msg)
      ? 'danger'
      : /请先|请至少|提示项|检测到问题/.test(toast.msg)
        ? 'warn'
        : 'ok';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const refreshData = useCallback(async () => {
    const [h, list] = await Promise.all([api.health(), api.listItems()]);
    setHealth(h);
    setAllItems(list.items);

    // Fetch publish status independently so repo errors never break workbench refresh
    api
      .publishStatus()
      .then((pub) => {
        const r = pub.repo;
        const drift =
          (r.pendingRemovals?.length ?? 0) > 0 ||
          Boolean(r.orderChanged) ||
          Boolean(r.llmsChanged) ||
          Boolean(r.labChanged) ||
          (r.dirtyLiveKeys?.length ?? 0) > 0;
        setLiveDriftDot(drift);

        const ready = pub.batches.some(
          (b) =>
            b.stage !== 'released_main' &&
            !b.stale &&
            b.branchExists !== false &&
            (typeof b.isLatestPending === 'boolean' ? b.isLatestPending : true)
        );
        setHasReadyBatch(ready);
      })
      .catch(() => {
        // Ignore transient publish-status read failures in background badge sync
      });

    api
      .listLabSlides()
      .then((lab) => {
        setLabSummary({
          visibleCount: lab.visibleCount,
          hiddenCount: lab.hiddenCount,
          labChanged: lab.labChanged,
        });
      })
      .catch(() => {
        // Ignore transient lab read failures in background badge sync
      });
  }, []);

  useEffect(() => {
    refreshData().catch((err) =>
      showToast(err instanceof Error ? err.message : '服务连接失败')
    );
  }, [refreshData, showToast]);

  // Unified ordered category list from health.categories (with resilient fallback)
  const categories = useMemo<CategoryInfo[]>(() => {
    const base: CategoryInfo[] =
      health?.categories && health.categories.length > 0
        ? [...health.categories].sort((a, b) => a.sortOrder - b.sortOrder)
        : (health?.taxonomies || []).map((name, idx) => ({
            name,
            sortOrder: idx + 1,
          }));
    const seen = new Set(base.map((c) => c.name));
    const extras: CategoryInfo[] = [];
    for (const it of allItems) {
      const cat = (it.taxonomy || '').trim();
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        extras.push({ name: cat, sortOrder: base.length + extras.length + 1 });
      }
    }
    return [...base, ...extras];
  }, [health?.categories, health?.taxonomies, allItems]);

  const { categoryCounts, uncategorizedCount } = useMemo(() => {
    const counts: Record<string, number> = {};
    let uncat = 0;
    for (const it of allItems) {
      const cat = (it.taxonomy || '').trim();
      if (cat) {
        counts[cat] = (counts[cat] || 0) + 1;
      } else {
        uncat += 1;
      }
    }
    return { categoryCounts: counts, uncategorizedCount: uncat };
  }, [allItems]);

  const activeCategory: string | null | undefined =
    view.kind === 'library' ? view.category : undefined;

  // Filter pipeline for Library view
  const categorySearchedItems = useMemo(() => {
    if (view.kind !== 'library') return [];
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((it) => {
      const cat = (it.taxonomy || '').trim();
      if (view.category === UNCATEGORIZED_KEY) {
        if (cat) return false;
      } else if (view.category !== null) {
        if (cat !== view.category) return false;
      }
      if (onlyFeatured && !it.extra?.featured) return false;
      if (q) {
        return (
          it.title.toLowerCase().includes(q) ||
          it.slug.toLowerCase().includes(q) ||
          (it.taxonomy || '').toLowerCase().includes(q) ||
          (it.affiliate || '').toLowerCase().includes(q) ||
          it.summary.toLowerCase().includes(q) ||
          it.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [view, allItems, onlyFeatured, searchQuery]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilterGroup, number> = {
      all: categorySearchedItems.length,
      decision: 0,
      review: 0,
      deploy: 0,
      live: 0,
      archived: 0,
      attention: 0,
    };
    for (const it of categorySearchedItems) {
      for (const opt of STATUS_FILTER_OPTIONS) {
        if (opt.id !== 'all' && opt.statuses.includes(it.status)) {
          counts[opt.id] += 1;
        }
      }
    }
    return counts;
  }, [categorySearchedItems]);

  const filteredItems = useMemo(
    () =>
      categorySearchedItems.filter((it) =>
        matchesStatusFilter(it.status, statusFilter)
      ),
    [categorySearchedItems, statusFilter]
  );

  // Continuous review position preservation using globally unique `${collection}/${slug}` key
  const prevListRef = useRef<{ filterKey: string; keys: string[] }>({
    filterKey: '',
    keys: [],
  });
  const prevSelectedRef = useRef<string | null>(null);

  useEffect(() => {
    if (view.kind !== 'library') {
      prevListRef.current = { filterKey: '', keys: [] };
      prevSelectedRef.current = null;
      return;
    }

    const filterKey = `${view.category ?? '__all__'}|${statusFilter}|${onlyFeatured ? '1' : '0'}|${searchQuery}`;
    const currentKeys = filteredItems.map((i) => makeItemKey(i.collection, i.slug));

    if (currentKeys.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      prevListRef.current = { filterKey, keys: [] };
      prevSelectedRef.current = null;
      return;
    }

    if (selectedKey && currentKeys.includes(selectedKey)) {
      prevListRef.current = { filterKey, keys: currentKeys };
      prevSelectedRef.current = selectedKey;
      return;
    }

    let nextKey = currentKeys[0];
    if (
      prevListRef.current.filterKey === filterKey &&
      prevSelectedRef.current
    ) {
      const prevIdx = prevListRef.current.keys.indexOf(prevSelectedRef.current);
      if (prevIdx >= 0) {
        nextKey = currentKeys[Math.min(prevIdx, currentKeys.length - 1)];
      }
    }

    setSelectedKey(nextKey);
    prevListRef.current = { filterKey, keys: currentKeys };
    prevSelectedRef.current = nextKey;
  }, [
    view,
    statusFilter,
    onlyFeatured,
    searchQuery,
    filteredItems,
    selectedKey,
  ]);

  const selectedParsed = useMemo(() => {
    if (!selectedKey) return null;
    const found = allItems.find(
      (it) => makeItemKey(it.collection, it.slug) === selectedKey
    );
    if (found) {
      return { collection: found.collection, slug: found.slug };
    }
    return parseItemKey(selectedKey);
  }, [selectedKey, allItems]);

  const handleChangeView = useCallback(
    (nextView: MainView) => {
      const isSame =
        view.kind === nextView.kind &&
        (view.kind !== 'library' ||
          (nextView.kind === 'library' && view.category === nextView.category));
      if (isSame) return;
      if (!confirmLeaveIfDirty()) return;

      setToast(null);
      setView(nextView);
      if (nextView.kind === 'library') {
        setSelectedKey(null);
        setStatusFilter('all');
        setOnlyFeatured(false);
        setSearchQuery('');
      }
    },
    [view, confirmLeaveIfDirty]
  );

  const handleSelectKey = useCallback(
    (nextKey: string) => {
      if (nextKey === selectedKey) return;
      if (!confirmLeaveIfDirty()) return;
      setSelectedKey(nextKey);
    },
    [selectedKey, confirmLeaveIfDirty]
  );

  const handleJumpToItem = useCallback(
    (col: CollectionType, slug: string) => {
      const nextKey = makeItemKey(col, slug);
      if (
        !(view.kind === 'library' && selectedKey === nextKey) &&
        !confirmLeaveIfDirty()
      ) {
        return;
      }
      setSearchQuery('');
      setStatusFilter('all');
      setOnlyFeatured(false);

      // Keep current category if the item matches it; otherwise show all articles so target is visible
      const item = allItems.find(
        (it) => it.collection === col && it.slug === slug
      );
      const itemCat = (item?.taxonomy || '').trim();
      let nextCategory: string | null = null;
      if (view.kind === 'library' && view.category !== null) {
        if (view.category === UNCATEGORIZED_KEY && !itemCat) {
          nextCategory = UNCATEGORIZED_KEY;
        } else if (view.category === itemCat) {
          nextCategory = itemCat;
        }
      }
      setView({ kind: 'library', category: nextCategory });
      setSelectedKey(nextKey);
    },
    [view, selectedKey, allItems, confirmLeaveIfDirty]
  );

  const openQuickCreateModal = useCallback(() => {
    const preselectedCategory =
      view.kind === 'library' &&
      view.category &&
      view.category !== UNCATEGORIZED_KEY
        ? view.category
        : '';
    setCreateForm({
      taxonomy: preselectedCategory,
      title: '',
      summary: '',
      tags: '',
      collection: 'works',
      slug: '',
    });
    setShowCreateModal(true);
  }, [view]);

  const handleManualCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingItem) return;
    setCreatingItem(true);
    try {
      const res = await api.createItem({
        collection: createForm.collection,
        taxonomy: createForm.taxonomy.trim() || undefined,
        title: createForm.title.trim(),
        slug: createForm.slug.trim() || undefined,
        summary: createForm.summary.trim(),
        tags: createForm.tags
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setShowCreateModal(false);
      await refreshData();

      const createdCat = (res.item.taxonomy || '').trim();
      let targetCategory: string | null = null;
      if (view.kind === 'library') {
        if (view.category === null) {
          targetCategory = null;
        } else if (view.category === UNCATEGORIZED_KEY && !createdCat) {
          targetCategory = UNCATEGORIZED_KEY;
        } else if (createdCat) {
          targetCategory = createdCat;
        }
      } else if (createdCat) {
        targetCategory = createdCat;
      }

      setSearchQuery('');
      setStatusFilter('all');
      setOnlyFeatured(false);
      setView({ kind: 'library', category: targetCategory });
      setSelectedKey(makeItemKey(res.item.collection, res.item.slug));
      showToast(`已创建「${res.item.title}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreatingItem(false);
    }
  };

  // Category tree mutations
  const handleCreateCategory = useCallback(
    async (name: string) => {
      try {
        const res = await api.createCategory(name);
        setHealth((prev) =>
          prev
            ? {
                ...prev,
                categories: res.categories,
                taxonomies: res.categories.map((c) => c.name),
              }
            : prev
        );
        await refreshData();
        showToast(`已新建分类「${name}」`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '新建分类失败';
        showToast(msg);
        throw err;
      }
    },
    [refreshData, showToast]
  );

  const handleRenameCategory = useCallback(
    async (oldName: string, newName: string) => {
      try {
        const res = await api.renameCategory(oldName, newName);
        setView((prev) =>
          prev.kind === 'library' && prev.category === oldName
            ? { kind: 'library', category: newName }
            : prev
        );
        setSyncVersion((v) => v + 1);
        await refreshData();
        showToast(
          res.updatedItems > 0
            ? `已重命名为「${newName}」（同步 ${res.updatedItems} 篇）`
            : `已重命名为「${newName}」`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '重命名分类失败';
        showToast(msg);
        throw err;
      }
    },
    [refreshData, showToast]
  );

  const handleReorderCategories = useCallback(
    async (names: string[]) => {
      try {
        const res = await api.reorderCategories(names);
        setHealth((prev) =>
          prev
            ? {
                ...prev,
                categories: res.categories,
                taxonomies: res.categories.map((c) => c.name),
              }
            : prev
        );
        await refreshData();
        showToast('已更新分类顺序');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '调整分类顺序失败');
      }
    },
    [refreshData, showToast]
  );

  const handleDeleteCategory = useCallback(
    async (name: string) => {
      try {
        const res = await api.deleteCategory(name);
        setView((prev) =>
          prev.kind === 'library' && prev.category === name
            ? { kind: 'library', category: null }
            : prev
        );
        setSyncVersion((v) => v + 1);
        await refreshData();
        showToast(
          res.movedToUncategorized > 0
            ? `已删除分类「${name}」，${res.movedToUncategorized} 篇文章已移入未分类`
            : `已删除分类「${name}」`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '删除分类失败';
        showToast(msg);
        throw err;
      }
    },
    [refreshData, showToast]
  );

  const handleMoveItemToCategory = useCallback(
    async (
      collection: CollectionType,
      slug: string,
      targetCategory: string | null
    ) => {
      const targetItem = allItems.find(
        (it) => it.collection === collection && it.slug === slug
      );
      const currentCat = (targetItem?.taxonomy || '').trim() || null;
      const nextCat = targetCategory ? targetCategory.trim() : null;
      if (currentCat === nextCat) return;

      try {
        await api.updateItemTaxonomy(collection, slug, nextCat);
        setSyncVersion((v) => v + 1);
        await refreshData();
        const title = targetItem?.title || slug;
        showToast(
          nextCat
            ? `已将「${title}」移入「${nextCat}」`
            : `已将「${title}」移入「未分类」`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '移动分类失败');
      }
    },
    [allItems, refreshData, showToast]
  );

  const pendingTranslate =
    health?.pendingTranslateCount ?? health?.reservedQueueCount ?? 0;
  const activeJobs = health?.activeJobsCount ?? 0;
  const pendingEvolution = health?.pendingEvolutionCount ?? 0;

  const deployCount = useMemo(
    () =>
      allItems.filter((i) => i.status === 'approved' || i.status === 'synced')
        .length,
    [allItems]
  );

  const liveCount = useMemo(
    () => allItems.filter((i) => i.status === 'published').length,
    [allItems]
  );

  const topbarMeta =
    view.kind === 'library'
      ? `${filteredItems.length} 篇`
      : view.kind === 'lab'
        ? labSummary
          ? labSummary.hiddenCount > 0
            ? `${labSummary.visibleCount} 展示 · ${labSummary.hiddenCount} 隐藏`
            : `${labSummary.visibleCount} 项展示`
          : ''
        : view.kind === 'intake'
          ? activeJobs > 0
            ? `转换中 ${activeJobs} 项`
            : pendingTranslate > 0
              ? `${pendingTranslate} 项待转换`
              : ''
          : view.kind === 'deploy'
            ? `${deployCount} 篇`
            : view.kind === 'live'
              ? `${liveCount} 篇`
              : pendingEvolution > 0
                ? `${pendingEvolution} 项待决策`
                : '';

  const renderTopbarTitle = () => {
    if (view.kind === 'library') {
      if (view.category === null) {
        return <span className="topbar-title">文章库</span>;
      }
      const sub =
        view.category === UNCATEGORIZED_KEY ? '未分类' : view.category;
      return (
        <span className="topbar-title topbar-breadcrumb">
          <span className="topbar-crumb-root">文章库</span>
          <span className="topbar-crumb-sep" aria-hidden="true">
            /
          </span>
          <span>{sub}</span>
        </span>
      );
    }
    if (view.kind === 'lab') {
      return <span className="topbar-title">Lab 页面</span>;
    }
    if (view.kind === 'intake') {
      return <span className="topbar-title">新建 / 导入</span>;
    }
    if (view.kind === 'deploy') {
      return <span className="topbar-title">待部署</span>;
    }
    if (view.kind === 'live') {
      return <span className="topbar-title">已上线</span>;
    }
    return <span className="topbar-title">Skill 进化</span>;
  };

  return (
    <div className="studio-shell">
      <Sidebar
        view={view}
        onChangeView={handleChangeView}
        health={health}
        categories={categories}
        totalArticlesCount={allItems.length}
        categoryCounts={categoryCounts}
        uncategorizedCount={uncategorizedCount}
        labVisibleCount={labSummary?.visibleCount}
        labChanged={Boolean(labSummary?.labChanged)}
        deployCount={deployCount}
        liveCount={liveCount}
        liveDrift={liveDriftDot}
        hasReadyBatch={hasReadyBatch}
        isDraggingItem={isDraggingItem}
        onCreateCategory={handleCreateCategory}
        onRenameCategory={handleRenameCategory}
        onReorderCategories={handleReorderCategories}
        onDeleteCategory={handleDeleteCategory}
        onMoveItemToCategory={handleMoveItemToCategory}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      <main className="studio-main">
        <header className="topbar">
          <div className="topbar-left">
            {renderTopbarTitle()}
            {topbarMeta && (
              <span className="topbar-meta tabular">{topbarMeta}</span>
            )}
          </div>

          <div
            className="topbar-toast-slot"
            aria-live="polite"
            aria-atomic="true"
          >
            {toast && (
              <div key={toast.id} className="toast-bar" role="status">
                <span className={`dot ${toastTone}`} aria-hidden="true" />
                <span className="toast-text">{toast.msg}</span>
              </div>
            )}
          </div>

          {(view.kind === 'library' || view.kind === 'intake') && (
            <div className="topbar-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={openQuickCreateModal}
              >
                <Plus size={14} strokeWidth={1.8} />
                <span>{view.kind === 'intake' ? '空白新建' : '新建'}</span>
              </button>
            </div>
          )}

          {view.kind === 'lab' && (
            <div className="topbar-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => labActionsRef.current?.openPreview()}
              >
                <Globe size={14} strokeWidth={1.7} />
                <span>预览 /lab/</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => labActionsRef.current?.openCreate()}
              >
                <Plus size={14} strokeWidth={1.8} />
                <span>新增项目</span>
              </button>
            </div>
          )}
        </header>

        {view.kind === 'library' && (
          <div className="workbench-split">
            <ContentList
              activeCategory={activeCategory ?? null}
              items={filteredItems}
              selectedKey={selectedKey}
              onSelect={handleSelectKey}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              statusCounts={statusCounts}
              onlyFeatured={onlyFeatured}
              onToggleOnlyFeatured={() => setOnlyFeatured((v) => !v)}
              onDragItemStart={() => setIsDraggingItem(true)}
              onDragItemEnd={() => setIsDraggingItem(false)}
              onQuickCreate={openQuickCreateModal}
              onClearFilters={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setOnlyFeatured(false);
              }}
            />

            <InspectorPane
              collection={selectedParsed?.collection ?? null}
              slug={selectedParsed?.slug ?? null}
              theme={theme}
              health={health}
              syncVersion={syncVersion}
              onItemChanged={refreshData}
              onJumpToItem={handleJumpToItem}
              onDirtyChange={handleInspectorDirtyChange}
              onToast={showToast}
            />
          </div>
        )}

        {view.kind === 'lab' && (
          <LabManagerView
            theme={theme}
            actionsRef={labActionsRef}
            onSummaryChange={setLabSummary}
            onDirtyChange={handleInspectorDirtyChange}
            onChanged={refreshData}
            onOpenDeploy={() => handleChangeView({ kind: 'deploy' })}
            onToast={showToast}
          />
        )}

        {view.kind === 'intake' && (
          <IntakeView
            health={health}
            allItems={allItems}
            onJumpToItem={handleJumpToItem}
            onJobCompleted={refreshData}
            onToast={showToast}
          />
        )}

        {view.kind === 'deploy' && (
          <DeployView
            items={allItems}
            categories={categories}
            onChanged={refreshData}
            onJumpToItem={handleJumpToItem}
            onOpenLive={() => handleChangeView({ kind: 'live' })}
            onToast={showToast}
          />
        )}

        {view.kind === 'live' && (
          <LiveView
            items={allItems}
            onChanged={refreshData}
            onJumpToItem={handleJumpToItem}
            onOpenDeploy={() => handleChangeView({ kind: 'deploy' })}
            onToast={showToast}
          />
        )}

        {view.kind === 'evolution' && (
          <EvolutionView
            health={health}
            onChanged={refreshData}
            onToast={showToast}
          />
        )}
      </main>

      {/* Quick Create Modal (Category-first, Advanced options collapsed) */}
      <Modal
        open={showCreateModal}
        title="新建文章"
        busy={creatingItem}
        maxWidth={500}
        onClose={() => setShowCreateModal(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={creatingItem}
              onClick={() => setShowCreateModal(false)}
            >
              取消
            </button>
            <button
              type="submit"
              form="quick-create-form"
              className="btn btn-primary"
              style={{ minWidth: 96 }}
              disabled={creatingItem}
            >
              {creatingItem ? '创建中…' : '创建'}
            </button>
          </>
        }
      >
        <form
          id="quick-create-form"
          onSubmit={handleManualCreate}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <label className="field">
            <span className="field-label">分类</span>
            <select
              className="select"
              value={createForm.taxonomy}
              disabled={creatingItem}
              onChange={(e) =>
                setCreateForm({ ...createForm, taxonomy: e.target.value })
              }
            >
              <option value="">未分类</option>
              {categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">标题</span>
            <input
              className="input"
              required
              autoFocus
              disabled={creatingItem}
              value={createForm.title}
              onChange={(e) =>
                setCreateForm({ ...createForm, title: e.target.value })
              }
              placeholder="输入文章或作品标题"
            />
          </label>

          <label className="field">
            <span className="field-label">简介</span>
            <textarea
              className="textarea"
              required
              disabled={creatingItem}
              value={createForm.summary}
              onChange={(e) =>
                setCreateForm({ ...createForm, summary: e.target.value })
              }
              placeholder="一两句话概括核心内容或亮点"
            />
          </label>

          <label className="field">
            <span className="field-label">标签（选填）</span>
            <input
              className="input"
              disabled={creatingItem}
              value={createForm.tags}
              onChange={(e) =>
                setCreateForm({ ...createForm, tags: e.target.value })
              }
              placeholder="用逗号分隔，如 交互实验, 动效"
            />
          </label>

          <details className="log-details" style={{ marginTop: 4 }}>
            <summary>
              <ChevronRight
                size={14}
                strokeWidth={1.8}
                className="log-details-chevron"
              />
              <span>高级选项</span>
            </summary>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 12,
              }}
            >
              <label className="field">
                <span className="field-label">形态</span>
                <select
                  className="select"
                  value={createForm.collection}
                  disabled={creatingItem}
                  onChange={(e) =>
                    setCreateForm({
                      ...createForm,
                      collection: e.target.value as CollectionType,
                    })
                  }
                >
                  {CREATE_FORM_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">网址路径（选填）</span>
                <input
                  className="input mono"
                  disabled={creatingItem}
                  value={createForm.slug}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, slug: e.target.value })
                  }
                  placeholder="留空自动生成"
                />
              </label>
            </div>
          </details>
        </form>
      </Modal>
    </div>
  );
}
