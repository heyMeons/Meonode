import { useEffect, useState } from 'react';
import { Image, Plus, Search, ShieldAlert, Star } from 'lucide-react';
import {
  STATUS_FILTER_OPTIONS,
  STATUS_LABELS,
  type StatusFilterGroup,
} from '../api';
import type { ItemStatus, StudioItem } from '../types';
import { ITEM_DRAG_MIME } from './Sidebar';

interface ContentListProps {
  activeCategory: string | null;
  items: StudioItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  searchQuery: string;
  onSearchChange: (v: string) => void;
  statusFilter: StatusFilterGroup;
  onStatusFilterChange: (v: StatusFilterGroup) => void;
  statusCounts: Record<StatusFilterGroup, number>;
  onlyFeatured: boolean;
  onToggleOnlyFeatured: () => void;
  onDragItemStart?: () => void;
  onDragItemEnd?: () => void;
  onQuickCreate: () => void;
  onClearFilters: () => void;
}

function makeItemKey(item: Pick<StudioItem, 'collection' | 'slug'>): string {
  return `${item.collection}/${item.slug}`;
}

function CoverThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <span className="cover-thumb-md" aria-hidden="true">
      {failed ? (
        <Image size={16} strokeWidth={1.6} />
      ) : (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      )}
    </span>
  );
}

export function ContentList({
  activeCategory,
  items,
  selectedKey,
  onSelect,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  statusCounts,
  onlyFeatured,
  onToggleOnlyFeatured,
  onDragItemStart,
  onDragItemEnd,
  onQuickCreate,
  onClearFilters,
}: ContentListProps) {
  const [draggingKey, setDraggingKey] = useState<string | null>(null);

  const hasFilters = Boolean(
    searchQuery.trim() || statusFilter !== 'all' || onlyFeatured
  );

  const filterSummaryParts: string[] = [];
  if (searchQuery.trim()) {
    filterSummaryParts.push(`“${searchQuery.trim()}”`);
  }
  if (statusFilter !== 'all') {
    const label = STATUS_FILTER_OPTIONS.find(
      (opt) => opt.id === statusFilter
    )?.label;
    if (label) filterSummaryParts.push(label);
  }
  if (onlyFeatured) {
    filterSummaryParts.push('仅精选');
  }

  const isViewingAll = activeCategory === null;

  return (
    <section className="list-pane" aria-label="文章列表">
      <div className="list-controls">
        <div className="search-box">
          <Search size={14} strokeWidth={1.6} aria-hidden="true" />
          <input
            type="search"
            className="search-input"
            aria-label="搜索文章"
            placeholder="搜索文章"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <div className="filter-row">
          <select
            className="select-compact"
            aria-label="按状态筛选"
            value={statusFilter}
            onChange={(e) =>
              onStatusFilterChange(e.target.value as StatusFilterGroup)
            }
          >
            {STATUS_FILTER_OPTIONS.filter(
              (opt) =>
                opt.id !== 'decision' ||
                (statusCounts.decision ?? 0) > 0 ||
                statusFilter === 'decision'
            ).map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label} ({statusCounts[opt.id] ?? 0})
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`btn-star bordered ${onlyFeatured ? 'active' : ''}`}
            aria-pressed={onlyFeatured}
            onClick={onToggleOnlyFeatured}
          >
            <Star
              size={13}
              fill={onlyFeatured ? 'currentColor' : 'none'}
              strokeWidth={1.8}
            />
            <span>仅精选</span>
          </button>
        </div>
      </div>

      <div className="item-list-scroll">
        {items.length === 0 ? (
          <div className="empty-state">
            {hasFilters ? (
              <>
                <div style={{ fontSize: 13 }}>
                  未找到符合 {filterSummaryParts.join(' · ')} 的文章
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={onClearFilters}
                >
                  清空筛选
                </button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13 }}>当前分类暂无文章</div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onQuickCreate}
                >
                  <Plus size={14} strokeWidth={1.8} />
                  <span>新建</span>
                </button>
              </>
            )}
          </div>
        ) : (
          items.map((item) => {
            const key = makeItemKey(item);
            const selected = key === selectedKey;
            const isFeatured = Boolean(item.extra?.featured);
            const isDragging = draggingKey === key;
            const subLabel = isViewingAll
              ? item.taxonomy?.trim() || '未分类'
              : item.affiliate || item.date || item.slug;

            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                draggable
                aria-pressed={selected}
                className={`item-row ${selected ? 'selected' : ''} ${
                  isDragging ? 'is-dragging' : ''
                }`}
                onClick={() => onSelect(key)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(key);
                  }
                }}
                onDragStart={(e) => {
                  setDraggingKey(key);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData(
                    ITEM_DRAG_MIME,
                    JSON.stringify({
                      collection: item.collection,
                      slug: item.slug,
                      title: item.title,
                    })
                  );
                  e.dataTransfer.setData('text/plain', item.title);
                  onDragItemStart?.();
                }}
                onDragEnd={() => {
                  setDraggingKey(null);
                  onDragItemEnd?.();
                }}
              >
                <div className="item-row-top">
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <span className={`status-pill ${item.status}`}>
                      <span
                        className="dot"
                        style={{ background: 'currentColor' }}
                        aria-hidden="true"
                      />
                      <span>
                        {STATUS_LABELS[item.status as ItemStatus] || item.status}
                      </span>
                    </span>
                    {isFeatured && (
                      <span
                        title="已标记精选"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 12,
                          fontWeight: 500,
                          color: 'var(--star)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <Star
                          size={12}
                          fill="currentColor"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                        <span>精选</span>
                      </span>
                    )}
                  </span>
                  <span
                    className="mono tabular"
                    style={{
                      color: 'var(--ink-subtle)',
                      fontSize: 12,
                      flexShrink: 0,
                    }}
                  >
                    {item.date || '—'}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {item.coverUrl && <CoverThumb src={item.coverUrl} />}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="item-row-title">{item.title}</div>

                    <div className="item-row-sub">
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {subLabel}
                      </span>
                      <span
                        className="tabular"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          flexShrink: 0,
                        }}
                      >
                        {item.assetCount > 0 && <span>{item.assetCount} 图</span>}
                        {item.qaPassed === false && (
                          <span
                            title="质检未过"
                            style={{
                              color: 'var(--danger)',
                              display: 'inline-flex',
                            }}
                          >
                            <ShieldAlert size={13} strokeWidth={2} />
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
