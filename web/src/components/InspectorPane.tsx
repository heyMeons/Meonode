import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  ExternalLink,
  Link2,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Smartphone,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { api, STATUS_LABELS } from '../api';
import type {
  CollectionType,
  EvolutionProposal,
  HealthResponse,
  ItemDetailResponse,
  ItemStatus,
} from '../types';
import { JobStreamPanel } from './JobStreamPanel';
import { Modal } from './Modal';
import { openExternalUrl } from '../utils/openExternal';

interface InspectorPaneProps {
  collection: CollectionType | null;
  slug: string | null;
  theme: 'light' | 'dark';
  health: HealthResponse | null;
  syncVersion?: number;
  onItemChanged: () => void;
  onJumpToItem: (collection: CollectionType, slug: string) => void;
  onToast: (msg: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type InspectorTab = 'preview' | 'meta' | 'mdx' | 'vibe_code' | 'assets';

interface SavedSnapshot {
  meta: string;
  mdxBody: string;
  vibeCode: string;
}

const PROPOSAL_STATUS_LABELS: Record<EvolutionProposal['status'], string> = {
  pending: '待决策',
  promoting: '更新中',
  promoted: '已生效',
  dismissed: '已忽略',
  rolled_back: '已回滚',
};

function serializeMetaDraft(
  fm: Record<string, any>,
  tagsText: string,
  legacyText: string,
  reviewNote: string
): string {
  return JSON.stringify({
    title: String(fm.title ?? ''),
    subtitle: String(fm.subtitle ?? ''),
    taxonomy: String(fm.taxonomy ?? ''),
    affiliate: String(fm.affiliate ?? ''),
    date: String(fm.date ?? ''),
    summary: String(fm.summary ?? ''),
    disclosure: String(fm.disclosure ?? ''),
    repoUrl: String(fm.opensource?.repoUrl ?? ''),
    releaseStatus: String(fm.opensource?.releaseStatus ?? 'planned'),
    tagsText,
    legacyText,
    reviewNote,
  });
}

export function InspectorPane({
  collection,
  slug,
  theme,
  health,
  syncVersion = 0,
  onItemChanged,
  onJumpToItem,
  onToast,
  onDirtyChange,
}: InspectorPaneProps) {
  const [detail, setDetail] = useState<ItemDetailResponse | null>(null);
  const [showLoadingHint, setShowLoadingHint] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [previewTheme, setPreviewTheme] = useState<'light' | 'dark'>(theme);
  const [previewReloadSeq, setPreviewReloadSeq] = useState(0);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setPreviewLoaded(false);
  }, [collection, slug, previewReloadSeq]);

  // Async race & anti-flash refs
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  // Editable states & dirty snapshot
  const [fmDraft, setFmDraft] = useState<Record<string, any>>({});
  const [tagsText, setTagsText] = useState('');
  const [legacyText, setLegacyText] = useState('');
  const [mdxDraft, setMdxDraft] = useState('');
  const [vibeCodeDraft, setVibeCodeDraft] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [savedSnapshot, setSavedSnapshot] = useState<SavedSnapshot | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningQa, setRunningQa] = useState(false);

  // Quick revise popover & destructive confirmations
  const [showRevisePopover, setShowRevisePopover] = useState(false);
  const [revisePrompt, setRevisePrompt] = useState('');
  const [reviseModel, setReviseModel] = useState('default');
  const [resumeConv, setResumeConv] = useState(true);
  const [activeReviseJobId, setActiveReviseJobId] = useState<string | null>(null);
  const [submittingRevise, setSubmittingRevise] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const revisePopoverRef = useRef<HTMLDivElement | null>(null);
  const reviseTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setPreviewTheme(theme);
  }, [theme]);

  useEffect(() => {
    const rec = health?.registry.models.find((m) => m.recommended)?.id;
    if (rec) setReviseModel(rec);
  }, [health]);

  const loadDetail = useCallback(
    async (col: CollectionType, s: string, options?: { isNewItem?: boolean }) => {
      const seq = ++reqSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      setShowLoadingHint(false);
      loadingTimerRef.current = setTimeout(() => {
        if (reqSeqRef.current === seq) {
          setShowLoadingHint(true);
        }
      }, 300);

      try {
        const res = await fetch(`/api/items/${col}/${encodeURIComponent(s)}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `请求失败 (${res.status})`);
        }
        if (reqSeqRef.current !== seq) return;

        const payload = data as ItemDetailResponse;
        const nextFm = payload.frontmatter || {};
        const nextTags = (payload.item.tags || []).join(', ');
        const nextLegacy = (payload.item.legacySlugs || []).join(', ');
        const nextMdx = payload.mdxBody || '';
        const nextVibe = payload.vibeCode || '';
        const nextNote = payload.item.reviewNote || '';

        setDetail(payload);
        setFmDraft(nextFm);
        setTagsText(nextTags);
        setLegacyText(nextLegacy);
        setMdxDraft(nextMdx);
        setVibeCodeDraft(nextVibe);
        setReviewNote(nextNote);
        setSavedSnapshot({
          meta: serializeMetaDraft(nextFm, nextTags, nextLegacy, nextNote),
          mdxBody: nextMdx,
          vibeCode: nextVibe,
        });

        setTab((prevTab) => {
          if (options?.isNewItem) {
            if (payload.item.hasPreview) return 'preview';
            if (prevTab === 'preview' || (col !== 'vibe' && prevTab === 'vibe_code')) {
              return 'meta';
            }
            return prevTab;
          }
          if (col !== 'vibe' && prevTab === 'vibe_code') {
            return payload.item.hasPreview ? 'preview' : 'meta';
          }
          if (!payload.item.hasPreview && prevTab === 'preview') {
            return 'meta';
          }
          return prevTab;
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (reqSeqRef.current !== seq) return;
        if (options?.isNewItem) {
          setDetail(null);
          setSavedSnapshot(null);
        }
        onToastRef.current(err instanceof Error ? err.message : '加载内容详情失败');
      } finally {
        if (reqSeqRef.current === seq) {
          if (loadingTimerRef.current) {
            clearTimeout(loadingTimerRef.current);
            loadingTimerRef.current = null;
          }
          setShowLoadingHint(false);
        }
      }
    },
    []
  );

  // Guard invalid vibe_code tab immediately when leaving vibe collection
  useEffect(() => {
    if (collection !== 'vibe' && tab === 'vibe_code') {
      setTab(detail?.item.hasPreview ? 'preview' : 'meta');
    }
  }, [collection, tab, detail?.item.hasPreview]);

  useEffect(() => {
    if (!slug || !collection) {
      reqSeqRef.current += 1;
      abortRef.current?.abort();
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      setDetail(null);
      setSavedSnapshot(null);
      setShowLoadingHint(false);
      setActiveReviseJobId(null);
      setShowRevisePopover(false);
      setConfirmDelete(false);
      setConfirmArchive(false);
      return;
    }

    setActiveReviseJobId(null);
    setShowRevisePopover(false);
    setConfirmDelete(false);
    setConfirmArchive(false);
    loadDetail(collection, slug, { isNewItem: true });

    return () => {
      abortRef.current?.abort();
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
    };
  }, [collection, slug, loadDetail]);

  // Sync theme into preview iframe
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.postMessage({ type: 'meon-studio-theme', theme: previewTheme }, '*');
    }
  }, [previewTheme]);

  // Close revise popover on outside click or Escape
  useEffect(() => {
    if (!showRevisePopover) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        revisePopoverRef.current?.contains(target) ||
        reviseTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setShowRevisePopover(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowRevisePopover(false);
        reviseTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showRevisePopover]);

  const isSwitching = Boolean(
    slug &&
      collection &&
      (!detail || detail.item.collection !== collection || detail.item.slug !== slug)
  );

  const { metaDirty, mdxDirty, vibeDirty, isDirty } = useMemo(() => {
    if (!savedSnapshot || isSwitching || !slug || !collection) {
      return { metaDirty: false, mdxDirty: false, vibeDirty: false, isDirty: false };
    }
    const nextMeta = serializeMetaDraft(fmDraft, tagsText, legacyText, reviewNote);
    const mDirty = nextMeta !== savedSnapshot.meta;
    const xDirty = mdxDraft !== savedSnapshot.mdxBody;
    const vDirty = collection === 'vibe' && vibeCodeDraft !== savedSnapshot.vibeCode;
    return {
      metaDirty: mDirty,
      mdxDirty: xDirty,
      vibeDirty: vDirty,
      isDirty: mDirty || xDirty || vDirty,
    };
  }, [
    savedSnapshot,
    isSwitching,
    slug,
    fmDraft,
    tagsText,
    legacyText,
    reviewNote,
    mdxDraft,
    collection,
    vibeCodeDraft,
  ]);

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  // Refresh open inspector when sidebar drag-and-drop or category rename/delete mutates taxonomy
  const lastSyncVersionRef = useRef(syncVersion);
  useEffect(() => {
    if (syncVersion === lastSyncVersionRef.current) return;
    lastSyncVersionRef.current = syncVersion;
    if (collection && slug && !isDirtyRef.current) {
      void loadDetail(collection, slug, { isNewItem: false });
    }
  }, [syncVersion, collection, slug, loadDetail]);

  const categoryOptions = useMemo(() => {
    const base =
      health?.categories && health.categories.length > 0
        ? [...health.categories]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((c) => c.name)
        : health?.taxonomies || [];
    const current =
      typeof fmDraft.taxonomy === 'string' ? fmDraft.taxonomy.trim() : '';
    if (current && !base.includes(current)) {
      return [...base, current];
    }
    return base;
  }, [health?.categories, health?.taxonomies, fmDraft.taxonomy]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  if (!slug || !collection) {
    return (
      <section className="stage-pane">
        <div className="empty-state" style={{ margin: 'auto' }}>
          <div style={{ fontSize: 14, color: 'var(--ink-muted)' }}>
            选择左侧文章开始查看
          </div>
        </div>
      </section>
    );
  }

  if (isSwitching && showLoadingHint) {
    return (
      <section className="stage-pane">
        <div className="empty-state" style={{ margin: 'auto', fontSize: 13 }}>
          正在载入内容…
        </div>
      </section>
    );
  }

  if (!detail) {
    return <section className="stage-pane" />;
  }

  const { item, assets, backlinks, relatedProposals } = detail;
  const isFeatured = Boolean(item.extra?.featured);
  const effectiveTab: InspectorTab =
    collection !== 'vibe' && tab === 'vibe_code'
      ? item.hasPreview
        ? 'preview'
        : 'meta'
      : tab === 'preview' && !item.hasPreview
        ? 'meta'
        : tab;

  const handleToggleFeatured = async () => {
    if (isSwitching) return;
    try {
      const next = !isFeatured;
      const res = await api.toggleFeatured(collection, item.slug, next);
      setDetail((prev) => (prev ? { ...prev, item: res.item } : prev));
      setFmDraft((prev) => ({ ...prev, featured: next }));
      onItemChanged();
      if (item.status === 'published') {
        onToast(next ? '已标记精选（将随下次发版同步）' : '已取消精选（将随下次发版同步）');
      } else {
        onToast(next ? '已标记精选' : '已取消精选');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新精选状态失败');
    }
  };

  const handleStatusChange = async (nextStatus: ItemStatus) => {
    if (isSwitching) return;
    const wasPublished = item.status === 'published';
    try {
      const res = await api.updateStatus(collection, item.slug, nextStatus, reviewNote);
      setDetail((prev) => (prev ? { ...prev, item: res.item } : prev));
      onItemChanged();
      if (nextStatus === 'archived') {
        onToast(
          wasPublished
            ? `已归档「${item.title}」（外网仍在线，需到已上线页同步下架）`
            : `已归档「${item.title}」`
        );
      } else {
        onToast(`已更新状态为：${STATUS_LABELS[nextStatus]}`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleConfirmArchive = async () => {
    setArchiving(true);
    try {
      await handleStatusChange('archived');
      setConfirmArchive(false);
    } finally {
      setArchiving(false);
    }
  };

  const handleSave = async () => {
    if (isSwitching) return;
    const shouldReloadPreview = collection === 'vibe' && vibeDirty;
    setSaving(true);
    try {
      const tags = tagsText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const legacySlugs = legacyText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const nextTaxonomy =
        typeof fmDraft.taxonomy === 'string' ? fmDraft.taxonomy.trim() : '';

      const res = await api.updateItem(collection, item.slug, {
        frontmatter: {
          ...fmDraft,
          taxonomy: nextTaxonomy || null,
          tags,
          legacySlugs,
        },
        mdxBody: mdxDraft,
        vibeCode: collection === 'vibe' ? vibeCodeDraft : undefined,
        reviewNote,
      });
      const normalizedFm = { ...fmDraft, taxonomy: nextTaxonomy };
      setDetail((prev) => (prev ? { ...prev, item: res.item } : prev));
      setFmDraft(normalizedFm);
      setSavedSnapshot({
        meta: serializeMetaDraft(normalizedFm, tagsText, legacyText, reviewNote),
        mdxBody: mdxDraft,
        vibeCode: vibeCodeDraft,
      });
      if (shouldReloadPreview) {
        setPreviewReloadSeq((n) => n + 1);
      }
      onItemChanged();
      onToast(res.qa.passed ? '已保存' : '已保存，质检发现待处理项');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRunQa = async () => {
    if (isSwitching) return;
    setRunningQa(true);
    try {
      const res = await api.runQa(collection, item.slug);
      setDetail((prev) => (prev ? { ...prev, item: res.item } : prev));
      onItemChanged();
      onToast(res.qa.passed ? '质检通过' : '质检未过，请查看「素材与质检」');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '质检运行失败');
    } finally {
      setRunningQa(false);
    }
  };

  const handleQuickRevise = async () => {
    if (isSwitching) return;
    if (!revisePrompt.trim()) {
      onToast('请先输入修改要求');
      return;
    }
    setSubmittingRevise(true);
    try {
      const res = await api.startJobJson({
        kind: 'revise',
        collection,
        targetSlug: item.slug,
        modelId: reviseModel,
        prompt: revisePrompt.trim(),
        resumeConversation: resumeConv && Boolean(item.lastConversationId),
      });
      setActiveReviseJobId(res.job.id);
      setRevisePrompt('');
      setShowRevisePopover(false);
      onItemChanged();
      onToast('已开始修订');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动修订失败');
    } finally {
      setSubmittingRevise(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isSwitching) return;
    const wasPublished = item.status === 'published';
    setDeleting(true);
    try {
      await api.deleteItem(collection, item.slug);
      setConfirmDelete(false);
      onItemChanged();
      onToast(
        wasPublished
          ? `已删除「${item.title}」（外网仍在线，需到已上线页同步下架）`
          : `已删除「${item.title}」`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="stage-pane" aria-label="内容审阅与编辑舞台">
      {/* Compact 2-Row Header */}
      <div className="stage-header">
        <div className="stage-header-row1">
          <h1 className="stage-title" title={item.title}>
            {item.title}
          </h1>
          <div className="stage-header-badges">
            <span className={`status-pill ${item.status}`}>
              {STATUS_LABELS[item.status]}
            </span>
            {item.qaPassed === false && (
              <span className="status-pill qa_failed" title="请查看「素材与质检」">
                <ShieldAlert size={12} strokeWidth={2} />
                <span>质检未过</span>
              </span>
            )}
          </div>
        </div>

        <div className="stage-header-row2">
          <div className="stage-meta-line">
            <span style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>
              {item.taxonomy?.trim() || '未分类'}
            </span>
            {item.affiliate && (
              <>
                <span aria-hidden="true">·</span>
                <span>{item.affiliate}</span>
              </>
            )}
            {item.date && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular">{item.date}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="mono">{item.slug}</span>
          </div>

          {item.tags.length > 0 && (
            <div className="stage-tags-inline">
              {item.tags.slice(0, 4).map((t) => (
                <span key={t} className="stage-tag-mini">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mode Switcher Toolbar */}
      <div className="stage-toolbar">
        <div className="segmented" role="tablist">
          {item.hasPreview && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'preview'}
              className={`seg-btn ${effectiveTab === 'preview' ? 'active' : ''}`}
              onClick={() => setTab('preview')}
            >
              预览
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'meta'}
            className={`seg-btn ${effectiveTab === 'meta' ? 'active' : ''}`}
            onClick={() => setTab('meta')}
            style={{ gap: 6 }}
          >
            <span>信息</span>
            {metaDirty && <span className="dot warn" aria-label="信息有未保存修改" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'mdx'}
            className={`seg-btn ${effectiveTab === 'mdx' ? 'active' : ''}`}
            onClick={() => setTab('mdx')}
            style={{ gap: 6 }}
          >
            <span>正文</span>
            {mdxDirty && <span className="dot warn" aria-label="正文有未保存修改" />}
          </button>
          {collection === 'vibe' && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'vibe_code'}
              className={`seg-btn ${effectiveTab === 'vibe_code' ? 'active' : ''}`}
              onClick={() => setTab('vibe_code')}
              style={{ gap: 6 }}
            >
              <span>代码</span>
              {vibeDirty && <span className="dot warn" aria-label="代码有未保存修改" />}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === 'assets'}
            className={`seg-btn ${effectiveTab === 'assets' ? 'active' : ''}`}
            onClick={() => setTab('assets')}
            style={{ gap: 6 }}
          >
            <span>素材与质检</span>
            {item.qaPassed === false && <span className="dot danger" aria-hidden="true" />}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {effectiveTab === 'preview' && item.previewUrl && (
            <>
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${viewport === 'desktop' ? 'active' : ''}`}
                  onClick={() => setViewport('desktop')}
                  title="桌面视口"
                  aria-label="桌面视口"
                >
                  <Monitor size={13} strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  className={`seg-btn ${viewport === 'mobile' ? 'active' : ''}`}
                  onClick={() => setViewport('mobile')}
                  title="移动视口"
                  aria-label="移动视口"
                >
                  <Smartphone size={13} strokeWidth={1.7} />
                </button>
              </div>
              <button
                type="button"
                className="tool-icon-btn"
                onClick={() => setPreviewTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                title={previewTheme === 'dark' ? '切换浅色预览' : '切换暗色预览'}
                aria-label="切换预览明暗主题"
              >
                {previewTheme === 'dark' ? (
                  <Sun size={14} strokeWidth={1.8} />
                ) : (
                  <Moon size={14} strokeWidth={1.8} />
                )}
              </button>
              <button
                type="button"
                className="tool-icon-btn"
                onClick={() => setPreviewReloadSeq((n) => n + 1)}
                title="刷新预览"
                aria-label="刷新预览"
              >
                <RefreshCw size={14} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="tool-icon-btn"
                title="在新窗口打开预览"
                aria-label="在新窗口打开预览"
                onClick={() =>
                  void openExternalUrl(
                    `${item.previewUrl}?theme=${previewTheme}`,
                    onToast
                  )
                }
              >
                <ExternalLink size={14} strokeWidth={1.8} />
              </button>
            </>
          )}

          {(effectiveTab === 'meta' || effectiveTab === 'mdx' || effectiveTab === 'vibe_code') && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || isSwitching}
              onClick={handleSave}
              style={{ minWidth: 84 }}
            >
              <Save size={13} strokeWidth={1.8} />
              <span>{saving ? '保存中…' : '保存'}</span>
              {isDirty && !saving && (
                <span
                  className="dot"
                  style={{ background: 'currentColor' }}
                  aria-label="有未保存修改"
                />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Optional Live Revise Job Drawer */}
      {activeReviseJobId && (
        <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
          <JobStreamPanel
            jobId={activeReviseJobId}
            onJobDone={() => {
              setPreviewReloadSeq((n) => n + 1);
              loadDetail(collection, item.slug, { isNewItem: false });
              onItemChanged();
            }}
          />
        </div>
      )}

      {/* Stage Main Content */}
      <div className="stage-body">
        {effectiveTab === 'preview' && item.previewUrl && (
          <div className={`preview-stage ${viewport === 'mobile' ? 'mobile-mode' : ''}`}>
            {!previewLoaded && (
              <div className="preview-loading-hint">
                <span className="thinking-dot" aria-hidden="true" />
                <span>正在加载预览…</span>
              </div>
            )}
            <iframe
              ref={iframeRef}
              key={`${collection}/${item.slug}-${previewReloadSeq}`}
              src={`${item.previewUrl}?theme=${previewTheme}`}
              title={item.title}
              className="preview-iframe"
              style={{
                background: previewTheme === 'dark' ? '#0F0F10' : '#FFFFFF',
                opacity: previewLoaded ? 1 : 0,
                transition: 'opacity 160ms var(--ease-out)',
              }}
              sandbox={
                collection === 'vibe'
                  ? 'allow-scripts'
                  : 'allow-scripts allow-same-origin allow-popups'
              }
              onLoad={() => {
                setPreviewLoaded(true);
                iframeRef.current?.contentWindow?.postMessage(
                  { type: 'meon-studio-theme', theme: previewTheme },
                  '*'
                );
              }}
            />
          </div>
        )}

        {effectiveTab === 'meta' && (
          <div className="panel-content">
            <div className="form-grid">
              <label className="field full">
                <span className="field-label">标题</span>
                <input
                  className="input"
                  value={fmDraft.title || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, title: e.target.value })}
                />
              </label>

              <label className="field full">
                <span className="field-label">副标题</span>
                <input
                  className="input"
                  value={fmDraft.subtitle || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, subtitle: e.target.value })}
                />
              </label>

              <label className="field">
                <span className="field-label">分类</span>
                <select
                  className="select"
                  value={fmDraft.taxonomy || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, taxonomy: e.target.value })}
                >
                  <option value="">未分类</option>
                  {categoryOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">关联方</span>
                <input
                  className="input"
                  value={fmDraft.affiliate || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, affiliate: e.target.value })}
                />
              </label>

              <label className="field">
                <span className="field-label">日期</span>
                <input
                  className="input mono"
                  value={fmDraft.date || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, date: e.target.value })}
                />
              </label>

              <label className="field">
                <span className="field-label">
                  <span>标签</span>
                  <span className="field-hint">逗号分隔</span>
                </span>
                <input
                  className="input"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                />
              </label>

              {collection === 'opensource' && (
                <>
                  <label className="field">
                    <span className="field-label">仓库地址</span>
                    <input
                      className="input mono"
                      value={fmDraft.opensource?.repoUrl || ''}
                      onChange={(e) =>
                        setFmDraft({
                          ...fmDraft,
                          opensource: { ...(fmDraft.opensource || {}), repoUrl: e.target.value },
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">开源阶段</span>
                    <select
                      className="select"
                      value={fmDraft.opensource?.releaseStatus || 'planned'}
                      onChange={(e) =>
                        setFmDraft({
                          ...fmDraft,
                          opensource: { ...(fmDraft.opensource || {}), releaseStatus: e.target.value },
                        })
                      }
                    >
                      <option value="planned">规划中</option>
                      <option value="local_ready">本地就绪</option>
                      <option value="released">已公开</option>
                    </select>
                  </label>
                </>
              )}

              <label className="field full">
                <span className="field-label">摘要</span>
                <textarea
                  className="textarea"
                  value={fmDraft.summary || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, summary: e.target.value })}
                />
              </label>

              <label className="field full">
                <span className="field-label">节选说明</span>
                <input
                  className="input"
                  value={fmDraft.disclosure || ''}
                  onChange={(e) => setFmDraft({ ...fmDraft, disclosure: e.target.value })}
                  placeholder="选填，如有脱敏或节选说明可写在此处"
                />
              </label>

              <label className="field full">
                <span className="field-label">
                  <span>审阅备注</span>
                  <span className="field-hint">仅本地可见</span>
                </span>
                <input
                  className="input"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="记录待改项或脱敏提醒"
                />
              </label>

              <details className="field full">
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-subtle)',
                  }}
                >
                  高级属性
                </summary>
                <div style={{ marginTop: 12 }}>
                  <label className="field">
                    <span className="field-label">
                      <span>历史旧路径</span>
                      <span className="field-hint">用于旧链接跳转，逗号分隔</span>
                    </span>
                    <input
                      className="input mono"
                      value={legacyText}
                      onChange={(e) => setLegacyText(e.target.value)}
                    />
                  </label>
                </div>
              </details>
            </div>

            {/* Related Content */}
            <div className="surface-block">
              <div className="section-heading">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Link2 size={14} strokeWidth={1.7} />
                  <span>关联内容</span>
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--ink-subtle)', marginBottom: 8 }}>
                    引用了（{item.relations.length}）
                  </div>
                  {item.relations.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>暂无</div>
                  ) : (
                    <div className="tag-row">
                      {item.relations.map((r, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="btn btn-secondary"
                          style={{ height: 32, fontSize: 12 }}
                          title={r.type}
                          onClick={() =>
                            onJumpToItem(r.targetCollection || 'works', r.targetSlug)
                          }
                        >
                          <span>→ {r.label || r.targetSlug}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: 12, color: 'var(--ink-subtle)', marginBottom: 8 }}>
                    被引用（{backlinks.length}）
                  </div>
                  {backlinks.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>暂无</div>
                  ) : (
                    <div className="tag-row">
                      {backlinks.map((b, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="btn btn-secondary"
                          style={{ height: 32, fontSize: 12 }}
                          onClick={() => onJumpToItem(b.fromCollection, b.fromSlug)}
                        >
                          <span>← {b.fromTitle}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {relatedProposals.length > 0 && (
              <div className="surface-block warn-block">
                <div className="section-heading">关联的规则建议（{relatedProposals.length}）</div>
                <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {relatedProposals.map((p) => (
                    <div key={p.id}>
                      · {p.title}（{PROPOSAL_STATUS_LABELS[p.status] || p.status}）
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {effectiveTab === 'mdx' && (
          <div className="panel-content wide">
            <textarea
              className="code-editor"
              aria-label="正文源码"
              value={mdxDraft}
              onChange={(e) => setMdxDraft(e.target.value)}
              spellCheck={false}
            />
          </div>
        )}

        {effectiveTab === 'vibe_code' && collection === 'vibe' && (
          <div className="panel-content wide">
            <textarea
              className="code-editor"
              aria-label="代码源码"
              value={vibeCodeDraft}
              onChange={(e) => setVibeCodeDraft(e.target.value)}
              spellCheck={false}
            />
          </div>
        )}

        {effectiveTab === 'assets' && (
          <div className="panel-content wide">
            <div
              className={`surface-block ${
                item.qaPassed === true
                  ? 'ok-block'
                  : item.qaPassed === false
                    ? 'danger-block'
                    : ''
              }`}
            >
              <div className="section-heading">
                <span>内容质检</span>
                <span className="mono tabular" style={{ fontSize: 12, fontWeight: 400 }}>
                  {item.qaReport?.checkedAt
                    ? new Date(item.qaReport.checkedAt).toLocaleString('zh-CN')
                    : '未检查'}
                </span>
              </div>
              {item.qaReport ? (
                <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    {item.qaReport.passed ? '质检通过' : '发现阻断项，发布前需修复'}
                  </div>
                  {item.qaReport.schemaErrors.map((e, i) => (
                    <div key={`se-${i}`} style={{ color: 'var(--danger)' }}>
                      · 结构校验：{e}
                    </div>
                  ))}
                  {item.qaReport.scriptIssues.map((e, i) => (
                    <div key={`si-${i}`} style={{ color: 'var(--danger)' }}>
                      · 内容检查：{e}
                    </div>
                  ))}
                  {item.qaReport.warnings.map((w, i) => (
                    <div key={`w-${i}`} style={{ color: 'var(--warn)' }}>
                      · 提示：{w}
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 13 }}>点击底部「重新质检」开始检查</div>
              )}
            </div>

            <div>
              <div className="section-heading">素材文件（{assets.length}）</div>
              {assets.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>无图片素材</div>
              ) : (
                <div className="asset-grid">
                  {assets.map((a) => {
                    const isImg = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(a.ext);
                    const url = `/preview/${collection}/${item.slug}/assets/${encodeURIComponent(a.name)}`;
                    return (
                      <a
                        key={a.name}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="asset-tile"
                        style={{ textDecoration: 'none', color: 'inherit' }}
                      >
                        <div className="asset-thumb">
                          {isImg ? (
                            <img src={url} alt={a.name} loading="lazy" />
                          ) : (
                            <span className="mono" style={{ fontSize: 12, color: 'var(--ink-subtle)' }}>
                              {a.ext.toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="asset-meta">
                          <span className="asset-name" title={a.name}>
                            {a.name}
                          </span>
                          <span className="tabular" style={{ color: 'var(--ink-subtle)', fontSize: 12 }}>
                            {(a.sizeBytes / 1024).toFixed(1)} KB
                          </span>
                        </div>
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Unified Bottom Action Dock */}
      <div className="stage-footer-dock">
        {showRevisePopover && (
          <div
            ref={revisePopoverRef}
            className="revise-popover"
            role="dialog"
            aria-label="AI 修订"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>AI 修订</span>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowRevisePopover(false)}
                aria-label="关闭修订面板"
              >
                <X size={14} />
              </button>
            </div>
            <textarea
              className="revise-popover-textarea"
              autoFocus
              value={revisePrompt}
              onChange={(e) => setRevisePrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  handleQuickRevise();
                }
              }}
              placeholder="告诉 AI 怎么修改（⌘+Enter 发送）"
            />
            <div className="revise-popover-footer">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <select
                  className="select-compact"
                  style={{ maxWidth: 192, flex: 'none', height: 32 }}
                  value={reviseModel}
                  onChange={(e) => setReviseModel(e.target.value)}
                  aria-label="选择修订模型"
                >
                  {(health?.registry.models && health.registry.models.length > 0
                    ? health.registry.models
                    : [{ id: 'default', label: '默认可用模型（本机 agy CLI）' }]
                  ).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {item.lastConversationId && (
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      color: 'var(--ink-muted)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={resumeConv}
                      onChange={(e) => setResumeConv(e.target.checked)}
                    />
                    <span>续接上下文</span>
                  </label>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowRevisePopover(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={submittingRevise || isSwitching}
                  onClick={handleQuickRevise}
                  style={{ minWidth: 80 }}
                >
                  <Send size={13} strokeWidth={1.8} />
                  <span>{submittingRevise ? '发送中…' : '发送'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="stage-action-bar">
          <div className="stage-action-group">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={runningQa || isSwitching}
              onClick={handleRunQa}
              style={{ minWidth: 92 }}
            >
              <RefreshCw size={13} strokeWidth={1.7} />
              <span>{runningQa ? '质检中…' : '重新质检'}</span>
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost"
              disabled={isSwitching}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={13} strokeWidth={1.7} />
              <span>删除</span>
            </button>
          </div>

          <div className="stage-action-group">
            {item.status !== 'archived' && (
              <button
                type="button"
                className={`btn-star bordered ${isFeatured ? 'active' : ''}`}
                disabled={isSwitching}
                onClick={handleToggleFeatured}
              >
                <Star size={13} fill={isFeatured ? 'currentColor' : 'none'} strokeWidth={1.9} />
                <span>{isFeatured ? '已精选' : '精选'}</span>
              </button>
            )}
            <button
              ref={reviseTriggerRef}
              type="button"
              className={`btn ${showRevisePopover ? 'btn-primary' : 'btn-secondary'}`}
              disabled={isSwitching}
              onClick={() => setShowRevisePopover((v) => !v)}
            >
              <Send size={13} strokeWidth={1.8} />
              <span>修订</span>
            </button>

            {item.status === 'archived' ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={isSwitching}
                onClick={() => handleStatusChange('in_review')}
              >
                <ArchiveRestore size={14} strokeWidth={1.9} />
                <span>移回待审</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isSwitching}
                  onClick={() => {
                    if (item.status === 'published') {
                      setConfirmArchive(true);
                    } else {
                      handleStatusChange('archived');
                    }
                  }}
                >
                  <Archive size={13} strokeWidth={1.7} />
                  <span>归档</span>
                </button>

                {item.status === 'needs_decision' ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isSwitching}
                    onClick={() => handleStatusChange('in_review')}
                  >
                    <Check size={14} strokeWidth={2.2} />
                    <span>确认入审</span>
                  </button>
                ) : item.status === 'approved' ||
                item.status === 'synced' ||
                item.status === 'published' ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={isSwitching}
                    onClick={() => handleStatusChange('in_review')}
                  >
                    <RotateCcw size={13} strokeWidth={1.7} />
                    <span>退回</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isSwitching}
                    onClick={() => handleStatusChange('approved')}
                  >
                    <Check size={14} strokeWidth={2.2} />
                    <span>通过</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        open={confirmDelete}
        title="确认删除内容？"
        titleDanger
        busy={deleting}
        maxWidth={440}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={deleting}
              onClick={handleConfirmDelete}
              style={{ minWidth: 92 }}
            >
              <Trash2 size={13} strokeWidth={1.8} />
              <span>{deleting ? '删除中…' : '删除内容'}</span>
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.6 }}>
          <div>
            即将从内容库移除 <strong>「{item.title}」</strong>，本地仍会保留回收备份，不会改动原始素材文件。
          </div>
          {item.status === 'published' && (
            <div style={{ color: 'var(--danger)', fontWeight: 500 }}>
              该内容当前外网仍在线，删除后需到「已上线」页同步下架。
            </div>
          )}
        </div>
      </Modal>

      {/* Archive Published Confirmation Modal */}
      <Modal
        open={confirmArchive}
        title="确认归档已上线内容？"
        busy={archiving}
        maxWidth={440}
        onClose={() => setConfirmArchive(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={archiving}
              onClick={() => setConfirmArchive(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={archiving}
              onClick={handleConfirmArchive}
              style={{ minWidth: 92 }}
            >
              <Archive size={13} strokeWidth={1.8} />
              <span>{archiving ? '归档中…' : '确认归档'}</span>
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.6 }}>
          <div>
            归档 <strong>「{item.title}」</strong> 后，外网仍在线，需到「已上线」页同步下架。
          </div>
        </div>
      </Modal>
    </section>
  );
}
