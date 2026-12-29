import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  FilePlus2,
  FlaskConical,
  Globe,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Send,
  Sliders,
  Sun,
  Trash2,
} from 'lucide-react';
import type { CategoryInfo, CollectionType, HealthResponse } from '../types';
import { Modal } from './Modal';

export const UNCATEGORIZED_KEY = '__uncategorized__';
export const ITEM_DRAG_MIME = 'application/x-meon-item';

const TREE_OPEN_STORAGE_KEY = 'meon-studio:tree-open';
const RESERVED_CATEGORY_NAMES = new Set(['全部', '未分类', UNCATEGORIZED_KEY]);

export type MainView =
  | { kind: 'library'; category: string | null }
  | { kind: 'lab' }
  | { kind: 'intake' }
  | { kind: 'deploy' }
  | { kind: 'live' }
  | { kind: 'evolution' };

interface SidebarProps {
  view: MainView;
  onChangeView: (v: MainView) => void;
  health: HealthResponse | null;
  categories: CategoryInfo[];
  totalArticlesCount: number;
  categoryCounts: Record<string, number>;
  uncategorizedCount: number;
  labVisibleCount?: number;
  labChanged?: boolean;
  deployCount?: number;
  liveCount?: number;
  liveDrift?: boolean;
  hasReadyBatch?: boolean;
  isDraggingItem?: boolean;
  onCreateCategory: (name: string) => Promise<void>;
  onRenameCategory: (oldName: string, newName: string) => Promise<void>;
  onReorderCategories: (names: string[]) => Promise<void>;
  onDeleteCategory: (name: string) => Promise<void>;
  onMoveItemToCategory: (
    collection: CollectionType,
    slug: string,
    targetCategory: string | null
  ) => Promise<void>;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

interface FloatingMenuState {
  categoryName: string;
  top: number;
  left: number;
}

function validateCategoryName(
  raw: string,
  existingNames: string[],
  excludeName?: string
): string | null {
  const name = raw.trim();
  if (!name) return '请输入分类名称';
  if (name.length > 24) return '分类名称不超过 24 个字符';
  if (RESERVED_CATEGORY_NAMES.has(name)) {
    return '该名称为系统保留词，请换一个名称';
  }
  const duplicate = existingNames.some(
    (n) => n !== excludeName && n.trim() === name
  );
  if (duplicate) return '该分类名称已存在';
  return null;
}

export function Sidebar({
  view,
  onChangeView,
  health,
  categories,
  totalArticlesCount,
  categoryCounts,
  uncategorizedCount,
  labVisibleCount,
  labChanged = false,
  deployCount: deployCountProp,
  liveCount: liveCountProp,
  liveDrift = false,
  hasReadyBatch = false,
  isDraggingItem = false,
  onCreateCategory,
  onRenameCategory,
  onReorderCategories,
  onDeleteCategory,
  onMoveItemToCategory,
  theme,
  onToggleTheme,
}: SidebarProps) {
  const [treeOpen, setTreeOpen] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem(TREE_OPEN_STORAGE_KEY);
      return stored === null ? true : stored !== 'false';
    } catch {
      return true;
    }
  });

  // Category context menu (position: fixed so sidebar scroll never clips it)
  const [menuState, setMenuState] = useState<FloatingMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Drag & drop hover target
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const autoExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Create category modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const createErrorId = useId();

  // Rename category modal
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renamingCategory, setRenamingCategory] = useState(false);
  const renameErrorId = useId();

  // Delete category modal
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deletingCategory, setDeletingCategory] = useState(false);

  // Reorder busy flag
  const [reordering, setReordering] = useState(false);

  const toggleTreeOpen = () => {
    setTreeOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TREE_OPEN_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (!isDraggingItem) {
      setDragOverTarget(null);
      if (autoExpandTimerRef.current) {
        clearTimeout(autoExpandTimerRef.current);
        autoExpandTimerRef.current = null;
      }
    }
  }, [isDraggingItem]);

  useEffect(() => {
    return () => {
      if (autoExpandTimerRef.current) {
        clearTimeout(autoExpandTimerRef.current);
      }
    };
  }, []);

  // Dismiss category menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!menuState) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current?.contains(target) ||
        menuTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setMenuState(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuState(null);
        menuTriggerRef.current?.focus();
      }
    };
    const onScrollOrResize = () => setMenuState(null);

    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [menuState]);

  const deployCount =
    deployCountProp ??
    (health?.counts || [])
      .filter((c) => c.status === 'approved' || c.status === 'synced')
      .reduce((acc, c) => acc + c.cnt, 0);

  const liveCount =
    liveCountProp ??
    (health?.counts || [])
      .filter((c) => c.status === 'published')
      .reduce((acc, c) => acc + c.cnt, 0);

  const activeJobs = health?.activeJobsCount ?? 0;
  const pendingTranslate =
    health?.pendingTranslateCount ?? health?.reservedQueueCount ?? 0;
  const pendingEvolution = health?.pendingEvolutionCount ?? 0;

  const existingCategoryNames = categories.map((c) => c.name);

  const statusTitle = !health
    ? '正在连接本地服务'
    : health.agyAvailable
      ? `agy v${health.agyVersion || '1.6'} · ${health.bind || '127.0.0.1:4390'}`
      : `未检测到 agy CLI · ${health.bind || '127.0.0.1:4390'}`;

  const isAllLibraryActive = view.kind === 'library' && view.category === null;
  const isUncategorizedActive =
    view.kind === 'library' && view.category === UNCATEGORIZED_KEY;
  const showUncategorizedNode =
    uncategorizedCount > 0 || isUncategorizedActive || isDraggingItem;

  const openCategoryMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    categoryName: string
  ) => {
    e.stopPropagation();
    if (menuState?.categoryName === categoryName) {
      setMenuState(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    menuTriggerRef.current = e.currentTarget;
    const menuWidth = 148;
    const estimatedMenuHeight = 160;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const top =
      rect.bottom + 4 + estimatedMenuHeight > viewportH - 12
        ? Math.max(12, rect.top - estimatedMenuHeight - 4)
        : rect.bottom + 4;
    const left = Math.min(
      Math.max(12, rect.right - menuWidth),
      viewportW - menuWidth - 12
    );
    setMenuState({ categoryName, top, left });
  };

  const handleOpenCreateModal = () => {
    setCreateName('');
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingCategory) return;
    const err = validateCategoryName(createName, existingCategoryNames);
    if (err) {
      setCreateError(err);
      return;
    }
    const trimmed = createName.trim();
    setCreatingCategory(true);
    try {
      await onCreateCategory(trimmed);
      setShowCreateModal(false);
      setCreateName('');
      setCreateError(null);
      if (!treeOpen) {
        setTreeOpen(true);
        try {
          window.localStorage.setItem(TREE_OPEN_STORAGE_KEY, 'true');
        } catch {}
      }
    } catch {
      // Keep modal open and input intact so user can retry or adjust
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || renamingCategory) return;
    const trimmed = renameValue.trim();
    if (trimmed === renameTarget) {
      setRenameTarget(null);
      setRenameError(null);
      return;
    }
    const err = validateCategoryName(trimmed, existingCategoryNames, renameTarget);
    if (err) {
      setRenameError(err);
      return;
    }
    setRenamingCategory(true);
    try {
      await onRenameCategory(renameTarget, trimmed);
      setRenameTarget(null);
      setRenameValue('');
      setRenameError(null);
    } catch {
      // Keep input intact on failure
    } finally {
      setRenamingCategory(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deletingCategory) return;
    setDeletingCategory(true);
    try {
      await onDeleteCategory(deleteTarget);
      setDeleteTarget(null);
    } catch {
      // Keep modal open on failure
    } finally {
      setDeletingCategory(false);
    }
  };

  const handleMoveCategoryOrder = async (categoryName: string, delta: -1 | 1) => {
    if (reordering) return;
    const names = categories.map((c) => c.name);
    const idx = names.indexOf(categoryName);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= names.length) return;

    const nextNames = [...names];
    const [moved] = nextNames.splice(idx, 1);
    nextNames.splice(nextIdx, 0, moved);

    setMenuState(null);
    setReordering(true);
    try {
      await onReorderCategories(nextNames);
    } finally {
      setReordering(false);
    }
  };

  // Drag & Drop handlers for category nodes
  const acceptsItemDrag = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types || []);
    return types.includes(ITEM_DRAG_MIME) || isDraggingItem;
  };

  const handleNodeDragOver = (e: React.DragEvent, targetKey: string) => {
    if (!acceptsItemDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverTarget !== targetKey) {
      setDragOverTarget(targetKey);
    }
  };

  const handleNodeDragLeave = (e: React.DragEvent, targetKey: string) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragOverTarget((prev) => (prev === targetKey ? null : prev));
    }
  };

  const handleNodeDrop = (
    e: React.DragEvent,
    targetCategory: string | null
  ) => {
    if (!acceptsItemDrag(e)) return;
    e.preventDefault();
    setDragOverTarget(null);
    const raw = e.dataTransfer.getData(ITEM_DRAG_MIME);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        collection?: CollectionType;
        slug?: string;
      };
      if (parsed.collection && parsed.slug) {
        void onMoveItemToCategory(parsed.collection, parsed.slug, targetCategory);
      }
    } catch {
      // Ignore malformed drag payload
    }
  };

  const handleRootDragOver = (e: React.DragEvent) => {
    if (treeOpen || !acceptsItemDrag(e)) return;
    e.preventDefault();
    if (!autoExpandTimerRef.current) {
      autoExpandTimerRef.current = setTimeout(() => {
        setTreeOpen(true);
        autoExpandTimerRef.current = null;
      }, 280);
    }
  };

  const handleRootDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      if (autoExpandTimerRef.current) {
        clearTimeout(autoExpandTimerRef.current);
        autoExpandTimerRef.current = null;
      }
    }
  };

  const activeMenuIndex = menuState
    ? categories.findIndex((c) => c.name === menuState.categoryName)
    : -1;

  const deleteTargetCount = deleteTarget
    ? (categoryCounts[deleteTarget] ?? 0)
    : 0;

  return (
    <aside className="studio-sidebar" aria-label="主导航">
      <div className="brand-bar">
        <div className="brand-title">
          <span className="brand-mark">M</span>
          <span>Meon Studio</span>
        </div>
        <button
          type="button"
          className="btn-icon"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换浅色外观' : '切换深色外观'}
          aria-label={theme === 'dark' ? '切换浅色外观' : '切换深色外观'}
        >
          {theme === 'dark' ? (
            <Sun size={16} strokeWidth={1.6} />
          ) : (
            <Moon size={16} strokeWidth={1.6} />
          )}
        </button>
      </div>

      {/* Unified Publishing Pipeline Navigation (no group headers) */}
      <nav className="sidebar-nav" aria-label="发布流水线">
        {/* 1. 新建 / 导入 */}
        <button
          type="button"
          className={`nav-item ${view.kind === 'intake' ? 'active' : ''}`}
          onClick={() => onChangeView({ kind: 'intake' })}
        >
          <span className="nav-item-left">
            <span className="nav-icon-slot">
              <FilePlus2 size={15} strokeWidth={1.6} />
            </span>
            <span>新建 / 导入</span>
          </span>
          {activeJobs > 0 ? (
            <span className="nav-item-right">
              <span className="thinking-dot" aria-hidden="true" />
              <span className="nav-count accent">{activeJobs}</span>
            </span>
          ) : pendingTranslate > 0 ? (
            <span className="nav-count">{pendingTranslate}</span>
          ) : null}
        </button>

        {/* 2. 文章库 (Expandable Category Tree) */}
        <div className="tree-section">
          <div
            className={`tree-root-row ${isAllLibraryActive ? 'active' : ''}`}
            onDragOver={handleRootDragOver}
            onDragLeave={handleRootDragLeave}
          >
            <button
              type="button"
              className="tree-chevron-btn"
              onClick={toggleTreeOpen}
              aria-expanded={treeOpen}
              aria-label={treeOpen ? '收起分类目录' : '展开分类目录'}
              title={treeOpen ? '收起分类' : '展开分类'}
            >
              <ChevronRight
                size={14}
                strokeWidth={1.9}
                className={`tree-chevron-icon ${treeOpen ? 'open' : ''}`}
              />
            </button>

            <button
              type="button"
              className="tree-root-label-btn"
              onClick={() => onChangeView({ kind: 'library', category: null })}
            >
              <span className="tree-label-text">文章库</span>
            </button>

            <div className="tree-right-slot">
              <span className="nav-count tree-count-val">
                {totalArticlesCount}
              </span>
              <button
                type="button"
                className="tree-hover-btn"
                title="新建分类"
                aria-label="新建分类"
                onClick={handleOpenCreateModal}
              >
                <Plus size={14} strokeWidth={1.9} />
              </button>
            </div>
          </div>

          <div
            className={`tree-children-wrap ${treeOpen ? 'open' : ''}`}
            aria-hidden={!treeOpen}
          >
            <div className="tree-children-inner">
              {(categories.length > 0 || showUncategorizedNode) && (
              <div className="tree-children-list" role="group" aria-label="文章分类">
                {categories.map((cat) => {
                  const isActive =
                    view.kind === 'library' && view.category === cat.name;
                  const isMenuOpen = menuState?.categoryName === cat.name;
                  const isDropTarget = dragOverTarget === cat.name;
                  const count = categoryCounts[cat.name] ?? 0;

                  return (
                    <div
                      key={cat.name}
                      className={`tree-node ${isActive ? 'active' : ''} ${
                        isMenuOpen ? 'menu-open' : ''
                      } ${isDropTarget ? 'drop-target' : ''}`}
                      onDragOver={(e) => handleNodeDragOver(e, cat.name)}
                      onDragLeave={(e) => handleNodeDragLeave(e, cat.name)}
                      onDrop={(e) => handleNodeDrop(e, cat.name)}
                    >
                      <button
                        type="button"
                        className="tree-node-main"
                        tabIndex={treeOpen ? 0 : -1}
                        title={cat.name}
                        onClick={() =>
                          onChangeView({ kind: 'library', category: cat.name })
                        }
                      >
                        <span className="tree-label-text">{cat.name}</span>
                      </button>

                      <div className="tree-right-slot">
                        <span className="nav-count tree-count-val">{count}</span>
                        <button
                          type="button"
                          className="tree-hover-btn"
                          tabIndex={treeOpen ? 0 : -1}
                          title="分类操作"
                          aria-label={`${cat.name} 分类操作`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          onClick={(e) => openCategoryMenu(e, cat.name)}
                        >
                          <MoreHorizontal size={14} strokeWidth={1.9} />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {showUncategorizedNode && (
                  <div
                    className={`tree-node tree-node-uncategorized ${
                      isUncategorizedActive ? 'active' : ''
                    } ${dragOverTarget === UNCATEGORIZED_KEY ? 'drop-target' : ''}`}
                    onDragOver={(e) => handleNodeDragOver(e, UNCATEGORIZED_KEY)}
                    onDragLeave={(e) => handleNodeDragLeave(e, UNCATEGORIZED_KEY)}
                    onDrop={(e) => handleNodeDrop(e, null)}
                  >
                    <button
                      type="button"
                      className="tree-node-main"
                      tabIndex={treeOpen ? 0 : -1}
                      onClick={() =>
                        onChangeView({
                          kind: 'library',
                          category: UNCATEGORIZED_KEY,
                        })
                      }
                    >
                      <span className="tree-label-text">未分类</span>
                    </button>
                    <span className="nav-count tree-static-count">
                      {uncategorizedCount}
                    </span>
                  </div>
                )}
              </div>
              )}
            </div>
          </div>
        </div>

        {/* 3. Lab 页面 */}
        <button
          type="button"
          className={`nav-item ${view.kind === 'lab' ? 'active' : ''}`}
          onClick={() => onChangeView({ kind: 'lab' })}
        >
          <span className="nav-item-left">
            <span className="nav-icon-slot">
              <FlaskConical size={15} strokeWidth={1.6} />
            </span>
            <span>Lab 页面</span>
          </span>
          <span className="nav-item-right">
            {labChanged && (
              <span
                className="dot warn"
                title="Lab 页面配置有未同步修改"
                aria-label="Lab 页面有未同步修改"
              />
            )}
            {typeof labVisibleCount === 'number' && (
              <span className="nav-count">{labVisibleCount}</span>
            )}
          </span>
        </button>

        {/* 4. 待部署 */}
        <button
          type="button"
          className={`nav-item ${view.kind === 'deploy' ? 'active' : ''}`}
          onClick={() => onChangeView({ kind: 'deploy' })}
        >
          <span className="nav-item-left">
            <span className="nav-icon-slot">
              <Send size={15} strokeWidth={1.6} />
            </span>
            <span>待部署</span>
          </span>
          <span className="nav-item-right">
            {hasReadyBatch && (
              <span
                className="dot ok"
                title="已有就绪版本包等待发版"
                aria-label="已有就绪版本包"
              />
            )}
            <span className={`nav-count ${deployCount > 0 ? 'accent' : ''}`}>
              {deployCount}
            </span>
          </span>
        </button>

        {/* 4. 已上线 */}
        <button
          type="button"
          className={`nav-item ${view.kind === 'live' ? 'active' : ''}`}
          onClick={() => onChangeView({ kind: 'live' })}
        >
          <span className="nav-item-left">
            <span className="nav-icon-slot">
              <Globe size={15} strokeWidth={1.6} />
            </span>
            <span>已上线</span>
          </span>
          <span className="nav-item-right">
            {liveDrift && (
              <span
                className="dot warn"
                title="存在待同步的线上变更"
                aria-label="存在待同步的线上变更"
              />
            )}
            <span className="nav-count">{liveCount}</span>
          </span>
        </button>
      </nav>

      {/* 5. Bottom Footer: Skill 进化 + Local Status */}
      <div className="sidebar-footer">
        <button
          type="button"
          className={`nav-item ${view.kind === 'evolution' ? 'active' : ''}`}
          onClick={() => onChangeView({ kind: 'evolution' })}
        >
          <span className="nav-item-left">
            <span className="nav-icon-slot">
              <Sliders size={15} strokeWidth={1.6} />
            </span>
            <span>Skill 进化</span>
          </span>
          {pendingEvolution > 0 ? (
            <span className="nav-count warn">{pendingEvolution}</span>
          ) : null}
        </button>

        <div className="local-badge" title={statusTitle}>
          <span
            className={`dot ${
              !health ? 'muted' : health.agyAvailable ? 'ok' : 'danger'
            }`}
          />
          <span>
            {!health
              ? '连接本地服务…'
              : health.agyAvailable
                ? '本地服务就绪'
                : '未检测到 agy'}
          </span>
        </div>
      </div>

      {/* Category Compact Floating Action Menu */}
      {menuState && (
        <div
          ref={menuRef}
          className="tree-context-menu"
          role="menu"
          aria-label={`${menuState.categoryName} 分类操作`}
          style={{ top: menuState.top, left: menuState.left }}
        >
          <button
            type="button"
            role="menuitem"
            className="tree-menu-item"
            onClick={() => {
              const target = menuState.categoryName;
              setMenuState(null);
              setRenameTarget(target);
              setRenameValue(target);
              setRenameError(null);
            }}
          >
            <Pencil size={13} strokeWidth={1.8} />
            <span>重命名</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item"
            disabled={reordering || activeMenuIndex <= 0}
            onClick={() =>
              void handleMoveCategoryOrder(menuState.categoryName, -1)
            }
          >
            <ArrowUp size={13} strokeWidth={1.8} />
            <span>上移</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item"
            disabled={
              reordering ||
              activeMenuIndex < 0 ||
              activeMenuIndex >= categories.length - 1
            }
            onClick={() =>
              void handleMoveCategoryOrder(menuState.categoryName, 1)
            }
          >
            <ArrowDown size={13} strokeWidth={1.8} />
            <span>下移</span>
          </button>

          <div className="tree-menu-divider" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="tree-menu-item danger"
            onClick={() => {
              const target = menuState.categoryName;
              setMenuState(null);
              setDeleteTarget(target);
            }}
          >
            <Trash2 size={13} strokeWidth={1.8} />
            <span>删除分类</span>
          </button>
        </div>
      )}

      {/* Create Category Modal */}
      <Modal
        open={showCreateModal}
        title="新建分类"
        busy={creatingCategory}
        maxWidth={420}
        onClose={() => {
          setShowCreateModal(false);
          setCreateError(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={creatingCategory}
              onClick={() => {
                setShowCreateModal(false);
                setCreateError(null);
              }}
            >
              取消
            </button>
            <button
              type="submit"
              form="create-category-form"
              className="btn btn-primary"
              style={{ minWidth: 92 }}
              disabled={creatingCategory}
            >
              {creatingCategory ? '创建中…' : '创建分类'}
            </button>
          </>
        }
      >
        <form id="create-category-form" onSubmit={handleCreateSubmit}>
          <label className="field">
            <span className="field-label">分类名称</span>
            <input
              className="input"
              autoFocus
              maxLength={24}
              disabled={creatingCategory}
              value={createName}
              aria-invalid={Boolean(createError)}
              aria-describedby={createError ? createErrorId : undefined}
              placeholder="输入分类名称，如 交互实验"
              onChange={(e) => {
                const next = e.target.value;
                setCreateName(next);
                if (
                  createError &&
                  !validateCategoryName(next, existingCategoryNames)
                ) {
                  setCreateError(null);
                }
              }}
            />
            {createError && (
              <span id={createErrorId} className="field-error" role="alert">
                {createError}
              </span>
            )}
          </label>
        </form>
      </Modal>

      {/* Rename Category Modal */}
      <Modal
        open={Boolean(renameTarget)}
        title="重命名分类"
        busy={renamingCategory}
        maxWidth={420}
        onClose={() => {
          setRenameTarget(null);
          setRenameError(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={renamingCategory}
              onClick={() => {
                setRenameTarget(null);
                setRenameError(null);
              }}
            >
              取消
            </button>
            <button
              type="submit"
              form="rename-category-form"
              className="btn btn-primary"
              style={{ minWidth: 92 }}
              disabled={renamingCategory}
            >
              {renamingCategory ? '保存中…' : '保存名称'}
            </button>
          </>
        }
      >
        <form id="rename-category-form" onSubmit={handleRenameSubmit}>
          <label className="field">
            <span className="field-label">新分类名称</span>
            <input
              className="input"
              autoFocus
              maxLength={24}
              disabled={renamingCategory}
              value={renameValue}
              aria-invalid={Boolean(renameError)}
              aria-describedby={renameError ? renameErrorId : undefined}
              placeholder="输入新的分类名称"
              onChange={(e) => {
                const next = e.target.value;
                setRenameValue(next);
                if (
                  renameError &&
                  renameTarget &&
                  !validateCategoryName(next, existingCategoryNames, renameTarget)
                ) {
                  setRenameError(null);
                }
              }}
            />
            {renameError && (
              <span id={renameErrorId} className="field-error" role="alert">
                {renameError}
              </span>
            )}
          </label>
        </form>
      </Modal>

      {/* Delete Category Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="删除分类"
        titleDanger
        busy={deletingCategory}
        maxWidth={440}
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={deletingCategory}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              style={{ minWidth: 96 }}
              disabled={deletingCategory}
              onClick={() => void handleDeleteConfirm()}
            >
              <Trash2 size={13} strokeWidth={1.8} />
              <span>{deletingCategory ? '删除中…' : '删除分类'}</span>
            </button>
          </>
        }
      >
        {deleteTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--ink)' }}>
            <div>
              确定删除分类 <strong>「{deleteTarget}」</strong>？不会删除任何文章，仅将其移入「未分类」。
            </div>
            {deleteTargetCount > 0 && (
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="tabular">
                当前有 {deleteTargetCount} 篇文章将移入「未分类」。
              </div>
            )}
          </div>
        )}
      </Modal>
    </aside>
  );
}
