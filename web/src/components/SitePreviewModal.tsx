import type React from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Globe,
  Monitor,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';
import type { CollectionType } from '../types';
import { copyTextToClipboard, openExternalUrl } from '../utils/openExternal';

export interface SitePreviewItem {
  collection: CollectionType;
  slug: string;
  localSiteUrl: string;
  localStaticUrl: string;
  remoteSiteUrl: string | null;
  remoteStaticUrl: string | null;
  remoteReachable: boolean;
}

export interface SitePreviewModalProps {
  open: boolean;
  title: string;
  item?: SitePreviewItem | null;
  initialMode?: 'home' | 'lab';
  homeUrl?: string;
  labUrl?: string;
  distReady: boolean;
  distStale: boolean;
  rebuilding: boolean;
  onRebuild: () => void | Promise<void>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type PreviewMode = 'site_item' | 'static_item' | 'home' | 'lab';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function SitePreviewModal({
  open,
  title,
  item = null,
  initialMode,
  homeUrl = '/site-live',
  labUrl = '/lab/',
  distReady,
  distStale,
  rebuilding,
  onRebuild,
  onClose,
  onToast,
}: SitePreviewModalProps): React.JSX.Element | null {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const mouseDownOnBackdropRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const rebuildingRef = useRef(rebuilding);
  const prevRebuildingRef = useRef(rebuilding);

  onCloseRef.current = onClose;
  rebuildingRef.current = rebuilding;

  const [mode, setMode] = useState<PreviewMode>(
    item ? 'site_item' : (initialMode ?? 'home')
  );
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [showLoadingHint, setShowLoadingHint] = useState(false);

  const itemIdentity = item ? `${item.collection}/${item.slug}` : '__site__';

  // Reset mode when opening or switching preview target
  useEffect(() => {
    if (!open) return;
    setMode(item ? 'site_item' : (initialMode ?? 'home'));
    setReloadSeq((n) => n + 1);
  }, [open, itemIdentity, initialMode]);

  // Automatically reload iframe after a rebuild finishes
  useEffect(() => {
    const wasRebuilding = prevRebuildingRef.current;
    prevRebuildingRef.current = rebuilding;
    if (open && wasRebuilding && !rebuilding && distReady) {
      setReloadSeq((n) => n + 1);
    }
  }, [open, rebuilding, distReady]);

  const activeLocalUrl = useMemo(() => {
    if (item) {
      if (mode === 'site_item') return item.localSiteUrl;
      if (mode === 'static_item') return item.localStaticUrl;
      return homeUrl;
    }
    return mode === 'lab' ? labUrl : homeUrl;
  }, [item, mode, homeUrl, labUrl]);

  const activeRemoteUrl = useMemo(() => {
    if (!item || !item.remoteReachable) return null;
    if (mode === 'static_item' && item.remoteStaticUrl) {
      return item.remoteStaticUrl;
    }
    return item.remoteSiteUrl;
  }, [item, mode]);

  // Anti-flash loading hint (delay 300ms before showing)
  useEffect(() => {
    if (!open || !distReady) {
      setIframeLoaded(false);
      setShowLoadingHint(false);
      return;
    }
    setIframeLoaded(false);
    setShowLoadingHint(false);
    const timer = window.setTimeout(() => {
      setShowLoadingHint(true);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, distReady, activeLocalUrl, reloadSeq]);

  // Capture trigger before commit
  if (open && !wasOpenRef.current && typeof document !== 'undefined') {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !dialogRef.current?.contains(active)) {
      lastTriggerRef.current = active;
    }
  }

  // Lock body scroll & focus management
  useEffect(() => {
    wasOpenRef.current = open;
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      const preferred = Array.from(focusables).find((el) => !el.dataset.modalClose);
      (preferred || focusables[0] || dialog).focus();
    }

    return () => {
      wasOpenRef.current = false;
      document.body.style.overflow = prevOverflow;
      const trigger = lastTriggerRef.current;
      if (trigger && trigger.isConnected) {
        trigger.focus();
      }
      lastTriggerRef.current = null;
    };
  }, [open]);

  // Escape dismissal + Tab focus trap
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!rebuildingRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  if (!open) return null;

  const handleCopyLink = async () => {
    let absUrl = activeLocalUrl;
    try {
      absUrl = new URL(activeLocalUrl, window.location.origin).href;
    } catch {
      // Keep original path
    }
    const ok = await copyTextToClipboard(absUrl);
    onToast(ok ? '已复制本地预览链接' : '复制链接失败');
  };

  const handleOpenExternal = () => {
    void openExternalUrl(activeLocalUrl, onToast);
  };

  const handleOpenRemote = () => {
    if (!activeRemoteUrl) return;
    void openExternalUrl(activeRemoteUrl, onToast);
  };

  return (
    <div
      className="site-preview-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        mouseDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          mouseDownOnBackdropRef.current &&
          !rebuilding
        ) {
          onClose();
        }
        mouseDownOnBackdropRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        className="site-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {/* Single-Row Quiet Chrome Top Bar (48px) */}
        <div className="site-preview-bar">
          <div className="site-preview-bar-left">
            <h2 id={titleId} className="site-preview-title" title={title}>
              {title}
            </h2>

            <div className="segmented" role="tablist" aria-label="预览模式">
              {item ? (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'site_item'}
                    className={`seg-btn ${mode === 'site_item' ? 'active' : ''}`}
                    onClick={() => setMode('site_item')}
                  >
                    官网中查看
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'static_item'}
                    className={`seg-btn ${mode === 'static_item' ? 'active' : ''}`}
                    onClick={() => setMode('static_item')}
                  >
                    文章独立页
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'home'}
                    className={`seg-btn ${mode === 'home' ? 'active' : ''}`}
                    onClick={() => setMode('home')}
                  >
                    官网首页
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'home'}
                    className={`seg-btn ${mode === 'home' ? 'active' : ''}`}
                    onClick={() => setMode('home')}
                  >
                    官网首页
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'lab'}
                    className={`seg-btn ${mode === 'lab' ? 'active' : ''}`}
                    onClick={() => setMode('lab')}
                  >
                    Lab 实验室
                  </button>
                </>
              )}
            </div>

            {distReady && distStale && (
              <button
                type="button"
                className="btn btn-ghost site-preview-stale-btn"
                disabled={rebuilding}
                onClick={() => void onRebuild()}
                title="检测到站点清单更新，重建后同步最新产物"
              >
                <RefreshCw
                  size={13}
                  strokeWidth={1.8}
                  className={rebuilding ? 'icon-spin' : ''}
                />
                <span>{rebuilding ? '构建中…' : '刷新构建'}</span>
              </button>
            )}
          </div>

          <div className="site-preview-bar-right">
            <div className="segmented" role="group" aria-label="切换预览视口">
              <button
                type="button"
                className={`seg-btn ${viewport === 'desktop' ? 'active' : ''}`}
                onClick={() => setViewport('desktop')}
                title="桌面视口"
                aria-label="桌面视口"
                aria-pressed={viewport === 'desktop'}
              >
                <Monitor size={13} strokeWidth={1.7} />
              </button>
              <button
                type="button"
                className={`seg-btn ${viewport === 'mobile' ? 'active' : ''}`}
                onClick={() => setViewport('mobile')}
                title="移动视口"
                aria-label="移动视口"
                aria-pressed={viewport === 'mobile'}
              >
                <Smartphone size={13} strokeWidth={1.7} />
              </button>
            </div>

            <button
              type="button"
              className="tool-icon-btn"
              disabled={!distReady}
              onClick={() => setReloadSeq((n) => n + 1)}
              title="刷新预览"
              aria-label="刷新预览"
            >
              <RefreshCw size={14} strokeWidth={1.8} />
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              disabled={!distReady}
              onClick={() => void handleCopyLink()}
              title="复制本地预览链接"
            >
              <Copy size={13} strokeWidth={1.8} />
              <span className="site-preview-btn-label">复制链接</span>
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              disabled={!distReady}
              onClick={handleOpenExternal}
              title="在外部浏览器打开本地正式站"
            >
              <span className="site-preview-btn-label">外部浏览器</span>
              <ExternalLink size={13} strokeWidth={1.8} />
            </button>

            {activeRemoteUrl && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleOpenRemote}
                title="在外部浏览器打开线上版本"
              >
                <span>线上版</span>
                <ExternalLink size={13} strokeWidth={1.8} />
              </button>
            )}

            <button
              type="button"
              className="btn-icon"
              data-modal-close="true"
              disabled={rebuilding}
              onClick={() => {
                if (!rebuilding) onClose();
              }}
              aria-label="关闭预览"
              title="关闭 (Esc)"
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Main Preview Stage */}
        <div
          className={`site-preview-stage ${
            distReady && viewport === 'mobile' ? 'mobile-mode' : ''
          }`}
        >
          {!distReady ? (
            <div className="site-preview-empty">
              <Globe size={24} strokeWidth={1.5} aria-hidden="true" />
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                尚未构建本地正式站
              </div>
              <div style={{ fontSize: 13, maxWidth: 380 }}>
                在本地编译目标站点静态产物后，即可直接在此预览整站与单篇效果。
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ minWidth: 168 }}
                disabled={rebuilding}
                onClick={() => void onRebuild()}
              >
                <RefreshCw
                  size={13}
                  strokeWidth={1.8}
                  className={rebuilding ? 'icon-spin' : ''}
                />
                <span>{rebuilding ? '正在构建…' : '构建本地正式站预览'}</span>
              </button>
            </div>
          ) : (
            <>
              {!iframeLoaded && showLoadingHint && (
                <div className="preview-loading-hint">
                  <span className="thinking-dot" aria-hidden="true" />
                  <span>正在加载本地正式站…</span>
                </div>
              )}
              <iframe
                key={`${activeLocalUrl}#${reloadSeq}`}
                src={activeLocalUrl}
                title={title}
                className="site-preview-frame"
                style={{ opacity: iframeLoaded ? 1 : 0 }}
                onLoad={() => setIframeLoaded(true)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
