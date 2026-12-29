import type React from 'react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  LabEmblemType,
  LabGlyphPalette,
  LabMetric,
  LabPrinciple,
  LabSlideConfig,
  LabSlideGroup,
  LabSlidesResponse,
  SiteVerificationReport,
} from '../types';
import { Modal } from './Modal';
import { SitePreviewModal } from './SitePreviewModal';

export interface LabManagerActions {
  openPreview: () => void;
  openCreate: () => void;
}

export interface LabSummarySnapshot {
  visibleCount: number;
  hiddenCount: number;
  labChanged: boolean;
}

interface LabManagerViewProps {
  theme: 'light' | 'dark';
  actionsRef?: React.MutableRefObject<LabManagerActions | null>;
  onSummaryChange?: (summary: LabSummarySnapshot) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onChanged?: () => void | Promise<void>;
  onOpenDeploy: () => void;
  onToast: (msg: string) => void;
}

interface LabSlideDraft {
  group: LabSlideGroup;
  name: string;
  indexTag: string;
  detailTag: string;
  headline: string;
  summary: string;
  statusText: string;
  statusLive: boolean;
  iconSrc: string;
  emblem: LabEmblemType;
  fieldWord: string;
  fieldSeed: string;
  linkLabel: string;
  linkHref: string;
  metrics: LabMetric[];
  principles: LabPrinciple[];
  palette: {
    light: LabGlyphPalette;
    dark: LabGlyphPalette;
  };
}

interface DraftErrors {
  name?: string;
  summary?: string;
  fieldSeed?: string;
  linkHref?: string;
  palette?: string;
}

const LAB_GROUPS: Array<{ id: LabSlideGroup; label: string }> = [
  { id: 'studio', label: '主视觉' },
  { id: 'products', label: '产品项目' },
  { id: 'about', label: '关于' },
];

const EMBLEM_OPTIONS: Array<{ value: LabEmblemType; label: string }> = [
  { value: 'meon-mark', label: 'Meon 标志 (meon-mark)' },
  { value: 'aperture', label: '光圈 (aperture)' },
  { value: 'grid-cube', label: '网格立方 (grid-cube)' },
  { value: 'about-mark', label: '关于标志 (about-mark)' },
];

const PALETTE_KEYS: Array<{ key: keyof LabGlyphPalette; label: string }> = [
  { key: 'bg', label: '背景 bg' },
  { key: 'ink', label: '主墨 ink' },
  { key: 'mid', label: '中调 mid' },
  { key: 'accent', label: '点缀 accent' },
  { key: 'dim', label: '淡阶 dim' },
];

interface PalettePreset {
  id: string;
  name: string;
  swatchLight: string;
  swatchDark: string;
  palette: {
    light: LabGlyphPalette;
    dark: LabGlyphPalette;
  };
}

const PALETTE_PRESETS: PalettePreset[] = [
  {
    id: 'deep-blue',
    name: '深海蓝',
    swatchLight: '#2252D8',
    swatchDark: '#063BD4',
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
    id: 'tech-violet',
    name: '科技紫',
    swatchLight: '#3A4EE0',
    swatchDark: '#9D8BFF',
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
    id: 'celadon-teal',
    name: '青瓷绿',
    swatchLight: '#0F6A80',
    swatchDark: '#49B0CA',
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
    id: 'warm-terracotta',
    name: '暖橙陶',
    swatchLight: '#B34D18',
    swatchDark: '#E87B3A',
    palette: {
      light: {
        bg: '#FAF1EB',
        ink: '#B34D18',
        mid: '#D9753E',
        accent: '#E89B6E',
        dim: '#F2C7AD',
      },
      dark: {
        bg: '#211008',
        ink: '#FFF3E8',
        mid: '#FFB178',
        accent: '#E87B3A',
        dim: '#7A3D1C',
      },
    },
  },
  {
    id: 'warm-sand',
    name: '暖沙金',
    swatchLight: '#6B5538',
    swatchDark: '#D68D47',
    palette: {
      light: {
        bg: '#F4F2EE',
        ink: '#6B5538',
        mid: '#9C825D',
        accent: '#C2AA86',
        dim: '#DFD2BD',
      },
      dark: {
        bg: '#111216',
        ink: '#FFF5E6',
        mid: '#F2C185',
        accent: '#D68D47',
        dim: '#574636',
      },
    },
  },
  {
    id: 'minimal-ink',
    name: '极简墨',
    swatchLight: '#18181B',
    swatchDark: '#71717A',
    palette: {
      light: {
        bg: '#F4F4F5',
        ink: '#18181B',
        mid: '#52525B',
        accent: '#71717A',
        dim: '#D4D4D8',
      },
      dark: {
        bg: '#111113',
        ink: '#F4F4F5',
        mid: '#A1A1AA',
        accent: '#71717A',
        dim: '#3F3F46',
      },
    },
  },
];

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const ALLOWED_ICON_EXT = /\.(webp|png|jpe?g|svg)$/i;
const MAX_ICON_BYTES = 5 * 1024 * 1024;

function defaultEmblemForGroup(group: LabSlideGroup): LabEmblemType {
  if (group === 'studio') return 'meon-mark';
  if (group === 'about') return 'about-mark';
  return 'grid-cube';
}

function clonePalette(p: { light: LabGlyphPalette; dark: LabGlyphPalette }) {
  return {
    light: { ...p.light },
    dark: { ...p.dark },
  };
}

function slideToDraft(slide: LabSlideConfig): LabSlideDraft {
  return {
    group: slide.group,
    name: slide.name || '',
    indexTag: slide.indexTag || '',
    detailTag: slide.detailTag || '',
    headline: slide.headline || '',
    summary: slide.summary || '',
    statusText: slide.statusText || '',
    statusLive: Boolean(slide.statusLive),
    iconSrc: slide.iconSrc || '',
    emblem: slide.emblem || defaultEmblemForGroup(slide.group),
    fieldWord: slide.fieldWord || '',
    fieldSeed: String(slide.fieldSeed ?? 31),
    linkLabel: slide.link?.label || '',
    linkHref: slide.link?.href || '',
    metrics: (slide.metrics || []).map((m) => ({
      value: m.value || '',
      label: m.label || '',
    })),
    principles: (slide.principles || []).map((p) => ({
      title: p.title || '',
      desc: p.desc || '',
    })),
    palette: clonePalette(slide.palette || PALETTE_PRESETS[0].palette),
  };
}

function toSixDigitHex(raw: string): string {
  const s = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return (
      '#' +
      s[1] +
      s[1] +
      s[2] +
      s[2] +
      s[3] +
      s[3]
    ).toLowerCase();
  }
  return '#2252d8';
}

function palettesEqual(
  a: { light: LabGlyphPalette; dark: LabGlyphPalette },
  b: { light: LabGlyphPalette; dark: LabGlyphPalette }
): boolean {
  for (const mode of ['light', 'dark'] as const) {
    for (const { key } of PALETTE_KEYS) {
      if (
        (a[mode][key] || '').trim().toLowerCase() !==
        (b[mode][key] || '').trim().toLowerCase()
      ) {
        return false;
      }
    }
  }
  return true;
}

function withIconRev(src: string, rev: number): string {
  if (!src) return '';
  if (rev <= 0) return src;
  return src.includes('?') ? `${src}&v=${rev}` : `${src}?v=${rev}`;
}

function validateDraft(draft: LabSlideDraft): DraftErrors {
  const errs: DraftErrors = {};
  const name = draft.name.trim();
  if (!name) {
    errs.name = '请输入条目标题';
  } else if (name.length > 64) {
    errs.name = '名称不超过 64 个字符';
  }

  const summary = draft.summary.trim();
  if (!summary) {
    errs.summary = '请输入简介内容';
  } else if (summary.length > 400) {
    errs.summary = '简介不超过 400 个字符';
  }

  const seedNum = Number(draft.fieldSeed);
  if (
    !draft.fieldSeed.trim() ||
    !Number.isInteger(seedNum) ||
    seedNum < 1
  ) {
    errs.fieldSeed = '请输入大于等于 1 的正整数';
  }

  const href = draft.linkHref.trim();
  if (href) {
    try {
      const u = new URL(href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errs.linkHref = '外链地址须以 http:// 或 https:// 开头';
      }
    } catch {
      errs.linkHref = '请输入完整的 http(s):// 链接';
    }
  } else if (draft.linkLabel.trim()) {
    errs.linkHref = '填写外链文案时须同时填写目标链接';
  }

  for (const mode of ['light', 'dark'] as const) {
    for (const { key } of PALETTE_KEYS) {
      if (!HEX_RE.test((draft.palette[mode][key] || '').trim())) {
        errs.palette = '色板存在无效的十六进制色值，请使用 #RRGGBB 或 #RGB 格式';
        break;
      }
    }
    if (errs.palette) break;
  }

  return errs;
}

function LabIconThumb({
  src,
  rev,
  name,
  palette,
  theme,
  size,
}: {
  src?: string;
  rev: number;
  name: string;
  palette: { light: LabGlyphPalette; dark: LabGlyphPalette };
  theme: 'light' | 'dark';
  size: 24 | 48;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, rev]);

  const activePalette = theme === 'dark' ? palette.dark : palette.light;
  const monogram = (name.trim().charAt(0) || 'L').toUpperCase();
  const displaySrc = src ? withIconRev(src, rev) : '';

  return (
    <span
      className={size === 48 ? 'lab-icon-preview' : 'lab-row-icon'}
      style={
        !displaySrc || failed
          ? {
              background: activePalette.bg,
              color: activePalette.ink,
            }
          : undefined
      }
      aria-hidden="true"
    >
      {displaySrc && !failed ? (
        <img
          src={displaySrc}
          alt=""
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="lab-icon-monogram">{monogram}</span>
      )}
    </span>
  );
}

export function LabManagerView({
  theme,
  actionsRef,
  onSummaryChange,
  onDirtyChange,
  onChanged,
  onOpenDeploy,
  onToast,
}: LabManagerViewProps) {
  const [slides, setSlides] = useState<LabSlideConfig[]>([]);
  const [labChanged, setLabChanged] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showLoadingHint, setShowLoadingHint] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LabSlideDraft | null>(null);
  const [baselineDraft, setBaselineDraft] = useState<LabSlideDraft | null>(null);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [iconRev, setIconRev] = useState(0);

  // Action busy flags
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [resetting, setResetting] = useState(false);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<{
    name: string;
    group: LabSlideGroup;
    summary: string;
  }>({ name: '', group: 'products', summary: '' });
  const [createErrors, setCreateErrors] = useState<{
    name?: string;
    summary?: string;
  }>({});

  const [deleteTarget, setDeleteTarget] = useState<LabSlideConfig | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);

  // Preview modal state
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [siteReport, setSiteReport] = useState<SiteVerificationReport | null>(
    null
  );
  const [rebuildingPreview, setRebuildingPreview] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nameErrId = useId();
  const summaryErrId = useId();
  const seedErrId = useId();
  const hrefErrId = useId();
  const paletteErrId = useId();
  const createNameErrId = useId();
  const createSummaryErrId = useId();

  const applyResponse = useCallback(
    (res: LabSlidesResponse, options?: { selectId?: string; resetDraftForId?: string }) => {
      setSlides(res.slides);
      setLabChanged(res.labChanged);
      onSummaryChange?.({
        visibleCount: res.visibleCount,
        hiddenCount: res.hiddenCount,
        labChanged: res.labChanged,
      });

      if (options?.selectId) {
        const target = res.slides.find((s) => s.id === options.selectId);
        if (target) {
          const next = slideToDraft(target);
          setSelectedId(target.id);
          setDraft(next);
          setBaselineDraft(next);
          setErrors({});
          return;
        }
      }

      if (options?.resetDraftForId) {
        const target = res.slides.find((s) => s.id === options.resetDraftForId);
        if (target) {
          const next = slideToDraft(target);
          setDraft(next);
          setBaselineDraft(next);
          setErrors({});
        }
      }
    },
    [onSummaryChange]
  );

  const loadSlides = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listLabSlides();
      applyResponse(res);
      setSelectedId((prev) => {
        if (prev && res.slides.some((s) => s.id === prev)) {
          return prev;
        }
        return res.slides[0]?.id ?? null;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '读取 Lab 页面配置失败');
    } finally {
      setLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => {
    void loadSlides();
  }, [loadSlides]);

  // Anti-flash 300ms loading hint
  useEffect(() => {
    if (!loading) {
      setShowLoadingHint(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoadingHint(true), 300);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const selectedSlide = useMemo(
    () => slides.find((s) => s.id === selectedId) ?? null,
    [slides, selectedId]
  );

  // Initialize draft when selectedId changes
  const prevSelectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedSlide) {
      prevSelectedIdRef.current = null;
      setDraft(null);
      setBaselineDraft(null);
      setErrors({});
      return;
    }
    if (prevSelectedIdRef.current !== selectedSlide.id) {
      prevSelectedIdRef.current = selectedSlide.id;
      const next = slideToDraft(selectedSlide);
      setDraft(next);
      setBaselineDraft(next);
      setErrors({});
    }
  }, [selectedSlide]);

  const isDirty = useMemo(() => {
    if (!draft || !baselineDraft) return false;
    return JSON.stringify(draft) !== JSON.stringify(baselineDraft);
  }, [draft, baselineDraft]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  // Group slides in fixed visual order
  const groupedSlides = useMemo(() => {
    const map: Record<LabSlideGroup, LabSlideConfig[]> = {
      studio: [],
      products: [],
      about: [],
    };
    for (const s of slides) {
      map[s.group]?.push(s);
    }
    return map;
  }, [slides]);

  const studioCount = groupedSlides.studio.length;

  const openPreview = useCallback(() => {
    setShowPreviewModal(true);
    api
      .siteVerify(false)
      .then((r) => setSiteReport(r))
      .catch(() => {
        // Keep preview usable even if siteVerify fails transiently
      });
  }, []);

  const openCreate = useCallback(() => {
    setCreateForm({ name: '', group: 'products', summary: '' });
    setCreateErrors({});
    setShowCreateModal(true);
  }, []);

  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = { openPreview, openCreate };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, openPreview, openCreate]);

  const handleSelectSlide = (nextId: string) => {
    if (nextId === selectedId) return;
    if (isDirty) {
      const ok = window.confirm('当前条目有未保存的修改，确定切换吗？');
      if (!ok) return;
    }
    setSelectedId(nextId);
  };

  const handleSave = useCallback(async () => {
    if (!selectedSlide || !draft || saving) return;
    const nextErrors = validateDraft(draft);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      onToast('请先修正表单中的必填或格式错误');
      return;
    }

    setSaving(true);
    try {
      const trimmedHref = draft.linkHref.trim();
      const trimmedLabel = draft.linkLabel.trim();
      const payload: Partial<LabSlideConfig> = {
        group: draft.group,
        name: draft.name.trim(),
        indexTag: draft.indexTag.trim(),
        detailTag: draft.detailTag.trim(),
        headline:
          draft.group === 'studio' || draft.group === 'about'
            ? draft.headline.trim()
            : '',
        summary: draft.summary.trim(),
        statusText:
          draft.group === 'studio' || draft.group === 'about'
            ? draft.statusText.trim()
            : '',
        statusLive:
          draft.group === 'studio' || draft.group === 'about'
            ? draft.statusLive
            : false,
        iconSrc: draft.iconSrc.trim(),
        emblem: draft.iconSrc.trim() ? undefined : draft.emblem,
        fieldWord: draft.fieldWord.trim().toUpperCase(),
        fieldSeed: Number(draft.fieldSeed),
        link:
          trimmedHref || trimmedLabel
            ? { label: trimmedLabel || trimmedHref, href: trimmedHref }
            : { label: '', href: '' },
        metrics:
          draft.group === 'products'
            ? draft.metrics
                .map((m) => ({
                  value: m.value.trim(),
                  label: m.label.trim(),
                }))
                .filter((m) => m.value || m.label)
            : [],
        principles:
          draft.group === 'about'
            ? draft.principles
                .map((p) => ({
                  title: p.title.trim(),
                  desc: p.desc.trim(),
                }))
                .filter((p) => p.title || p.desc)
            : [],
        palette: clonePalette(draft.palette),
      };

      const res = await api.updateLabSlide(selectedSlide.id, payload);
      applyResponse(res, { resetDraftForId: selectedSlide.id });
      void onChanged?.();
      onToast(`已保存「${payload.name}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }, [selectedSlide, draft, saving, applyResponse, onChanged, onToast]);

  // ⌘S / Ctrl+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty && !saving) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDirty, saving, handleSave]);

  const handleToggleVisibility = async (slide: LabSlideConfig) => {
    if (togglingId) return;
    const nextVisible = !slide.visible;
    setTogglingId(slide.id);
    try {
      const res = await api.toggleLabSlideVisibility(slide.id, nextVisible);
      applyResponse(res);
      void onChanged?.();
      onToast(
        nextVisible
          ? `已恢复「${slide.name}」在 /lab/ 展示`
          : `已临时隐藏「${slide.name}」`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换展示状态失败');
    } finally {
      setTogglingId(null);
    }
  };

  const handleMoveInGroup = async (slide: LabSlideConfig, delta: -1 | 1) => {
    if (reordering) return;
    const list = [...groupedSlides[slide.group]];
    const idx = list.findIndex((s) => s.id === slide.id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;

    const [moved] = list.splice(idx, 1);
    list.splice(nextIdx, 0, moved);

    const nextIds: string[] = [];
    for (const g of LAB_GROUPS) {
      const groupList = g.id === slide.group ? list : groupedSlides[g.id];
      for (const item of groupList) {
        nextIds.push(item.id);
      }
    }

    setReordering(true);
    try {
      const res = await api.reorderLabSlides(nextIds);
      applyResponse(res);
      void onChanged?.();
      onToast(`已调整「${slide.name}」顺序`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '调整顺序失败');
    } finally {
      setReordering(false);
    }
  };

  const handleIconFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSlide) return;

    if (!ALLOWED_ICON_EXT.test(file.name)) {
      onToast('仅支持 WebP、PNG、JPG 或 SVG 格式图标');
      return;
    }
    if (file.size > MAX_ICON_BYTES) {
      onToast('图标文件不能超过 5 MB');
      return;
    }

    setUploadingIcon(true);
    try {
      const res = await api.uploadLabIcon(selectedSlide.id, file);
      setIconRev((n) => n + 1);
      applyResponse(res.response);
      // Keep any other unsaved edits intact while syncing the newly uploaded iconSrc
      setDraft((prev) => (prev ? { ...prev, iconSrc: res.iconSrc } : prev));
      setBaselineDraft((prev) =>
        prev ? { ...prev, iconSrc: res.iconSrc } : prev
      );
      void onChanged?.();
      onToast(`已上传「${selectedSlide.name}」图标`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '上传图标失败');
    } finally {
      setUploadingIcon(false);
    }
  };

  const handleClearIcon = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      iconSrc: '',
      emblem: draft.emblem || defaultEmblemForGroup(draft.group),
    });
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const nextErrs: { name?: string; summary?: string } = {};
    if (!createForm.name.trim()) nextErrs.name = '请输入项目名称';
    if (!createForm.summary.trim()) nextErrs.summary = '请输入简短描述';
    if (Object.keys(nextErrs).length > 0) {
      setCreateErrors(nextErrs);
      return;
    }

    const prevIds = new Set(slides.map((s) => s.id));
    setCreating(true);
    try {
      const res = await api.createLabSlide({
        name: createForm.name.trim(),
        group: createForm.group,
        summary: createForm.summary.trim(),
      });
      const created = res.slides.find((s) => !prevIds.has(s.id));
      prevSelectedIdRef.current = created?.id ?? null;
      applyResponse(res, created ? { selectId: created.id } : undefined);
      setShowCreateModal(false);
      void onChanged?.();
      onToast(`已新增「${createForm.name.trim()}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '新增项目失败');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    const prevList = slides;
    const idx = prevList.findIndex((s) => s.id === target.id);
    setDeleting(true);
    try {
      const res = await api.deleteLabSlide(target.id);
      const fallback =
        res.slides[Math.min(idx, res.slides.length - 1)]?.id ??
        res.slides[0]?.id ??
        null;
      prevSelectedIdRef.current = fallback;
      applyResponse(res, fallback ? { selectId: fallback } : undefined);
      if (!fallback) {
        setSelectedId(null);
        setDraft(null);
        setBaselineDraft(null);
      }
      setDeleteTarget(null);
      void onChanged?.();
      onToast(`已删除「${target.name}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      const res = await api.resetLabSlidesFromSite();
      setIconRev((n) => n + 1);
      const keepId =
        selectedId && res.slides.some((s) => s.id === selectedId)
          ? selectedId
          : res.slides[0]?.id ?? null;
      prevSelectedIdRef.current = keepId;
      applyResponse(res, keepId ? { selectId: keepId } : undefined);
      setShowResetModal(false);
      void onChanged?.();
      onToast('已还原至官网当前 Lab 配置');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setResetting(false);
    }
  };

  const handlePackageAndDeploy = async () => {
    if (syncing) return;
    if (isDirty) {
      onToast('当前条目还有未保存的修改，请先点击右上角保存');
      return;
    }
    setSyncing(true);
    try {
      await api.syncBatch([], 'lab', true);
      await Promise.allSettled([loadSlides(), Promise.resolve(onChanged?.())]);
      onToast('已打包 Lab 页面配置，前往待部署确认发版');
      onOpenDeploy();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打包失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleRebuildPreview = async () => {
    setRebuildingPreview(true);
    try {
      const res = await api.rebuildSitePreview();
      setSiteReport(res);
      onToast('已重建本地正式站预览');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重建本地正式站失败');
    } finally {
      setRebuildingPreview(false);
    }
  };

  const updatePaletteColor = (
    mode: 'light' | 'dark',
    key: keyof LabGlyphPalette,
    value: string
  ) => {
    if (!draft) return;
    const nextPalette = clonePalette(draft.palette);
    nextPalette[mode][key] = value;
    setDraft({ ...draft, palette: nextPalette });
    if (errors.palette) {
      const stillInvalid = (['light', 'dark'] as const).some((m) =>
        PALETTE_KEYS.some(
          ({ key: k }) => !HEX_RE.test((nextPalette[m][k] || '').trim())
        )
      );
      if (!stillInvalid) {
        setErrors((prev) => ({ ...prev, palette: undefined }));
      }
    }
  };

  const showFloatingDock = labChanged || syncing || resetting;
  const isGroupLocked = selectedSlide?.group === 'studio' && studioCount <= 1;

  return (
    <div className={`page-with-dock ${showFloatingDock ? 'has-dock' : ''}`}>
      {loading && slides.length === 0 ? (
        <div className="empty-state" style={{ flex: 1, justifyContent: 'center' }}>
          {showLoadingHint && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="thinking-dot" aria-hidden="true" />
              <span>正在读取 Lab 页面配置…</span>
            </div>
          )}
        </div>
      ) : loadError && slides.length === 0 ? (
        <div className="page-scroll">
          <div className="inline-alert danger" role="alert" style={{ maxWidth: 680 }}>
            <span>{loadError}</span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadSlides()}
            >
              重试
            </button>
          </div>
        </div>
      ) : slides.length === 0 ? (
        <div className="empty-state" style={{ flex: 1, justifyContent: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
            尚未配置 Lab 展示条目
          </div>
          <div style={{ fontSize: 13 }}>
            新增首个产品项目后即可编排官网 /lab/ 展示内容。
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={openCreate}
          >
            <Plus size={14} strokeWidth={1.8} />
            <span>新增项目</span>
          </button>
        </div>
      ) : (
        <div className="lab-manager-shell">
          {/* Left Pane: 284px Grouped Directory */}
          <aside className="lab-list-pane" aria-label="Lab 条目清单">
            <div className="lab-list-scroll">
              {LAB_GROUPS.map((group, groupIdx) => {
                const items = groupedSlides[group.id];
                if (items.length === 0 && group.id !== 'products') return null;

                return (
                  <div
                    key={group.id}
                    className={`lab-group ${groupIdx > 0 ? 'has-top-gap' : ''}`}
                    role="group"
                    aria-label={group.label}
                  >
                    <div className="lab-group-label">{group.label}</div>

                    {items.length === 0 ? (
                      <div className="lab-group-empty">暂无产品项目</div>
                    ) : (
                      <div className="lab-group-rows">
                        {items.map((slide, idx) => {
                          const isSelected = slide.id === selectedId;
                          const isToggling = togglingId === slide.id;
                          const canReorder = items.length > 1;

                          return (
                            <div
                              key={slide.id}
                              className={`lab-row ${isSelected ? 'selected' : ''} ${
                                !slide.visible ? 'is-hidden' : ''
                              }`}
                            >
                              <button
                                type="button"
                                className="lab-row-select"
                                aria-current={isSelected ? 'true' : undefined}
                                onClick={() => handleSelectSlide(slide.id)}
                              >
                                <LabIconThumb
                                  size={24}
                                  src={slide.iconSrc}
                                  rev={iconRev}
                                  name={slide.name}
                                  palette={slide.palette}
                                  theme={theme}
                                />
                                <span className="lab-row-name" title={slide.name}>
                                  {slide.name}
                                </span>
                              </button>

                              <div className="lab-row-right">
                                {!slide.visible && (
                                  <span className="lab-hidden-pill">已隐藏</span>
                                )}

                                <div className="lab-row-actions">
                                  <button
                                    type="button"
                                    className="lab-row-act-btn"
                                    disabled={isToggling}
                                    title={
                                      slide.visible ? '临时隐藏' : '恢复官网展示'
                                    }
                                    aria-label={
                                      slide.visible
                                        ? `临时隐藏 ${slide.name}`
                                        : `恢复展示 ${slide.name}`
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleToggleVisibility(slide);
                                    }}
                                  >
                                    {slide.visible ? (
                                      <EyeOff size={13} strokeWidth={1.8} />
                                    ) : (
                                      <Eye size={13} strokeWidth={1.8} />
                                    )}
                                  </button>

                                  {canReorder && (
                                    <>
                                      <button
                                        type="button"
                                        className="lab-row-act-btn"
                                        disabled={reordering || idx === 0}
                                        title="上移"
                                        aria-label={`上移 ${slide.name}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleMoveInGroup(slide, -1);
                                        }}
                                      >
                                        <ArrowUp size={13} strokeWidth={1.8} />
                                      </button>
                                      <button
                                        type="button"
                                        className="lab-row-act-btn"
                                        disabled={
                                          reordering || idx === items.length - 1
                                        }
                                        title="下移"
                                        aria-label={`下移 ${slide.name}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleMoveInGroup(slide, 1);
                                        }}
                                      >
                                        <ArrowDown size={13} strokeWidth={1.8} />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Right Pane: Selected Slide Config Form */}
          <section className="lab-editor-pane" aria-label="条目配置">
            {selectedSlide && draft ? (
              <>
                {/* Single-Row Editor Header */}
                <div className="lab-editor-header">
                  <div className="lab-editor-header-left">
                    <h2
                      className="lab-editor-title"
                      title={draft.name.trim() || selectedSlide.name}
                    >
                      {draft.name.trim() || selectedSlide.name}
                    </h2>
                    <span className="inline-code mono">{selectedSlide.id}</span>
                    <button
                      type="button"
                      className={`lab-vis-toggle ${
                        selectedSlide.visible ? 'is-visible' : 'is-hidden'
                      }`}
                      disabled={togglingId === selectedSlide.id}
                      aria-pressed={selectedSlide.visible}
                      title={
                        selectedSlide.visible
                          ? '点击临时隐藏（不删除配置）'
                          : '点击恢复在官网 /lab/ 展示'
                      }
                      onClick={() => void handleToggleVisibility(selectedSlide)}
                    >
                      {selectedSlide.visible ? (
                        <Eye size={13} strokeWidth={1.8} />
                      ) : (
                        <EyeOff size={13} strokeWidth={1.8} />
                      )}
                      <span>
                        {togglingId === selectedSlide.id
                          ? '切换中…'
                          : selectedSlide.visible
                            ? '官网展示'
                            : '临时隐藏'}
                      </span>
                    </button>
                  </div>

                  <div className="lab-editor-header-right">
                    {selectedSlide.group === 'products' && (
                      <button
                        type="button"
                        className="btn btn-danger-ghost"
                        disabled={saving || deleting}
                        onClick={() => setDeleteTarget(selectedSlide)}
                      >
                        <Trash2 size={13} strokeWidth={1.8} />
                        <span>删除</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ minWidth: 84 }}
                      disabled={!isDirty || saving}
                      onClick={() => void handleSave()}
                      title="保存修改 (⌘S)"
                    >
                      {saving ? '保存中…' : '保存'}
                    </button>
                  </div>
                </div>

                {/* Scrollable Flat Form Sections */}
                <div className="lab-editor-scroll">
                  <div className="lab-editor-body">
                    {/* Section 1 · 基础内容 */}
                    <div className="lab-section">
                      <h3 className="lab-section-title">基础内容</h3>
                      <div className="form-grid">
                        <label className="field">
                          <span className="field-label">名称</span>
                          <input
                            type="text"
                            className="input"
                            maxLength={64}
                            value={draft.name}
                            aria-invalid={Boolean(errors.name)}
                            aria-describedby={errors.name ? nameErrId : undefined}
                            onChange={(e) => {
                              const next = e.target.value;
                              setDraft({ ...draft, name: next });
                              if (errors.name && next.trim()) {
                                setErrors((prev) => ({ ...prev, name: undefined }));
                              }
                            }}
                            placeholder="如 Atlas Grid"
                          />
                          {errors.name && (
                            <span id={nameErrId} className="field-error" role="alert">
                              {errors.name}
                            </span>
                          )}
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>分组</span>
                            {isGroupLocked && (
                              <span className="field-hint">唯一主视觉不可切换</span>
                            )}
                          </span>
                          <select
                            className="select"
                            value={draft.group}
                            disabled={isGroupLocked}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                group: e.target.value as LabSlideGroup,
                              })
                            }
                          >
                            {LAB_GROUPS.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>目录副标</span>
                            <span className="field-hint mono">indexTag</span>
                          </span>
                          <input
                            type="text"
                            className="input"
                            value={draft.indexTag}
                            onChange={(e) =>
                              setDraft({ ...draft, indexTag: e.target.value })
                            }
                            placeholder="如 macOS & Windows"
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>详情副标 / 版本</span>
                            <span className="field-hint mono">detailTag</span>
                          </span>
                          <input
                            type="text"
                            className="input"
                            value={draft.detailTag}
                            onChange={(e) =>
                              setDraft({ ...draft, detailTag: e.target.value })
                            }
                            placeholder="如 v1.19.2 · macOS & Windows"
                          />
                        </label>

                        {(draft.group === 'studio' ||
                          draft.group === 'about') && (
                          <>
                            <label className="field full">
                              <span className="field-label">
                                <span>主标题</span>
                                <span className="field-hint mono">headline</span>
                              </span>
                              <input
                                type="text"
                                className="input"
                                value={draft.headline}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    headline: e.target.value,
                                  })
                                }
                                placeholder="如 Quiet, local-first software."
                              />
                            </label>

                            <div className="field full">
                              <span className="field-label">
                                <span>顶部状态胶囊</span>
                                <span className="field-hint mono">
                                  statusText
                                </span>
                              </span>
                              <div className="lab-status-row">
                                <input
                                  type="text"
                                  className="input"
                                  value={draft.statusText}
                                  onChange={(e) => {
                                    const next = e.target.value;
                                    setDraft({
                                      ...draft,
                                      statusText: next,
                                      statusLive: next.trim()
                                        ? draft.statusLive
                                        : false,
                                    });
                                  }}
                                  placeholder="选填，如 Building Local-First Software"
                                />
                                <label
                                  className={`lab-check-toggle ${
                                    !draft.statusText.trim() ? 'is-disabled' : ''
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={!draft.statusText.trim()}
                                    checked={
                                      Boolean(draft.statusText.trim()) &&
                                      draft.statusLive
                                    }
                                    onChange={(e) =>
                                      setDraft({
                                        ...draft,
                                        statusLive: e.target.checked,
                                      })
                                    }
                                  />
                                  <span
                                    className={`dot ${
                                      draft.statusText.trim() && draft.statusLive
                                        ? 'ok'
                                        : 'muted'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>实时绿点</span>
                                </label>
                              </div>
                            </div>
                          </>
                        )}

                        <label className="field full">
                          <span className="field-label">
                            <span>简介</span>
                            <span className="field-hint tabular">
                              {draft.summary.length} / 400
                            </span>
                          </span>
                          <textarea
                            className="textarea"
                            rows={3}
                            maxLength={400}
                            value={draft.summary}
                            aria-invalid={Boolean(errors.summary)}
                            aria-describedby={
                              errors.summary ? summaryErrId : undefined
                            }
                            onChange={(e) => {
                              const next = e.target.value;
                              setDraft({ ...draft, summary: next });
                              if (errors.summary && next.trim()) {
                                setErrors((prev) => ({
                                  ...prev,
                                  summary: undefined,
                                }));
                              }
                            }}
                            placeholder="两三句话介绍项目定位与核心特性"
                          />
                          {errors.summary && (
                            <span
                              id={summaryErrId}
                              className="field-error"
                              role="alert"
                            >
                              {errors.summary}
                            </span>
                          )}
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>底部外链文案</span>
                            <span className="field-hint">留空即隐藏</span>
                          </span>
                          <input
                            type="text"
                            className="input"
                            value={draft.linkLabel}
                            onChange={(e) => {
                              const next = e.target.value;
                              setDraft({ ...draft, linkLabel: next });
                              if (
                                errors.linkHref &&
                                !next.trim() &&
                                !draft.linkHref.trim()
                              ) {
                                setErrors((prev) => ({
                                  ...prev,
                                  linkHref: undefined,
                                }));
                              }
                            }}
                            placeholder="如 github.com/heyMeons/meon-canvas"
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>目标链接</span>
                            <span className="field-hint mono">href</span>
                          </span>
                          <input
                            type="text"
                            inputMode="url"
                            className="input mono"
                            spellCheck={false}
                            value={draft.linkHref}
                            aria-invalid={Boolean(errors.linkHref)}
                            aria-describedby={
                              errors.linkHref ? hrefErrId : undefined
                            }
                            onChange={(e) => {
                              const next = e.target.value;
                              setDraft({ ...draft, linkHref: next });
                              if (errors.linkHref) {
                                setErrors((prev) => ({
                                  ...prev,
                                  linkHref: undefined,
                                }));
                              }
                            }}
                            placeholder="https://github.com/..."
                          />
                          {errors.linkHref && (
                            <span
                              id={hrefErrId}
                              className="field-error"
                              role="alert"
                            >
                              {errors.linkHref}
                            </span>
                          )}
                        </label>
                      </div>
                    </div>

                    {/* Section 2 · 视觉与点阵 */}
                    <div className="lab-section">
                      <h3 className="lab-section-title">视觉与点阵</h3>

                      <div className="lab-icon-row">
                        <LabIconThumb
                          size={48}
                          src={draft.iconSrc}
                          rev={iconRev}
                          name={draft.name || selectedSlide.name}
                          palette={draft.palette}
                          theme={theme}
                        />

                        <div className="lab-icon-controls">
                          <div className="lab-icon-btn-row">
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept=".webp,.png,.jpg,.jpeg,.svg"
                              style={{ display: 'none' }}
                              onChange={(e) => void handleIconFileChange(e)}
                            />
                            <button
                              type="button"
                              className="btn btn-secondary"
                              disabled={uploadingIcon}
                              onClick={() => fileInputRef.current?.click()}
                            >
                              <Upload size={13} strokeWidth={1.8} />
                              <span>
                                {uploadingIcon
                                  ? '上传中…'
                                  : draft.iconSrc
                                    ? '更换图标'
                                    : '上传图标'}
                              </span>
                            </button>

                            {draft.iconSrc ? (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                disabled={uploadingIcon}
                                onClick={handleClearIcon}
                              >
                                <X size={13} strokeWidth={1.8} />
                                <span>清除图标</span>
                              </button>
                            ) : (
                              <select
                                className="select lab-emblem-select"
                                aria-label="内置点阵徽标"
                                value={draft.emblem}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    emblem: e.target.value as LabEmblemType,
                                  })
                                }
                              >
                                {EMBLEM_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>

                          <div className="lab-icon-meta">
                            {draft.iconSrc ? (
                              <span className="mono">{draft.iconSrc}</span>
                            ) : (
                              <span>
                                支持 WebP / PNG / JPG / SVG（≤ 5 MB），未上传时使用内置点阵徽标
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="form-grid">
                        <label className="field">
                          <span className="field-label">
                            <span>背景字母词</span>
                            <span className="field-hint mono">fieldWord</span>
                          </span>
                          <input
                            type="text"
                            className="input mono"
                            spellCheck={false}
                            value={draft.fieldWord}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                fieldWord: e.target.value.toUpperCase(),
                              })
                            }
                            placeholder="如 ATLASGRID"
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">
                            <span>形态种子</span>
                            <span className="field-hint mono">fieldSeed</span>
                          </span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            className="input mono tabular"
                            value={draft.fieldSeed}
                            aria-invalid={Boolean(errors.fieldSeed)}
                            aria-describedby={
                              errors.fieldSeed ? seedErrId : undefined
                            }
                            onChange={(e) => {
                              const next = e.target.value;
                              setDraft({ ...draft, fieldSeed: next });
                              if (
                                errors.fieldSeed &&
                                Number.isInteger(Number(next)) &&
                                Number(next) >= 1
                              ) {
                                setErrors((prev) => ({
                                  ...prev,
                                  fieldSeed: undefined,
                                }));
                              }
                            }}
                          />
                          {errors.fieldSeed && (
                            <span
                              id={seedErrId}
                              className="field-error"
                              role="alert"
                            >
                              {errors.fieldSeed}
                            </span>
                          )}
                        </label>
                      </div>

                      <div className="field">
                        <span className="field-label">主题色板</span>
                        <div
                          className="lab-palette-presets"
                          role="radiogroup"
                          aria-label="精选主题色板"
                        >
                          {PALETTE_PRESETS.map((preset) => {
                            const active = palettesEqual(
                              draft.palette,
                              preset.palette
                            );
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={`lab-preset-btn ${
                                  active ? 'active' : ''
                                }`}
                                onClick={() => {
                                  setDraft({
                                    ...draft,
                                    palette: clonePalette(preset.palette),
                                  });
                                  if (errors.palette) {
                                    setErrors((prev) => ({
                                      ...prev,
                                      palette: undefined,
                                    }));
                                  }
                                }}
                              >
                                <span
                                  className="lab-preset-swatch"
                                  aria-hidden="true"
                                >
                                  <span
                                    style={{ background: preset.swatchLight }}
                                  />
                                  <span
                                    style={{ background: preset.swatchDark }}
                                  />
                                </span>
                                <span>{preset.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <details className="log-details lab-palette-details">
                        <summary>
                          <ChevronRight
                            size={14}
                            strokeWidth={1.8}
                            className="log-details-chevron"
                          />
                          <span>自定义暗 / 浅 5 色微调</span>
                        </summary>

                        <div className="lab-palette-custom">
                          {(
                            [
                              { mode: 'light', label: '浅色模式 (Light)' },
                              { mode: 'dark', label: '深色模式 (Dark)' },
                            ] as const
                          ).map(({ mode, label }) => (
                            <div key={mode} className="lab-palette-mode-block">
                              <div className="lab-palette-mode-title">
                                {label}
                              </div>
                              <div className="lab-palette-grid">
                                {PALETTE_KEYS.map(({ key, label: keyLabel }) => {
                                  const val = draft.palette[mode][key];
                                  return (
                                    <label
                                      key={key}
                                      className="lab-color-field"
                                    >
                                      <span className="lab-color-label">
                                        {keyLabel}
                                      </span>
                                      <div className="lab-color-input-wrap">
                                        <input
                                          type="color"
                                          className="lab-color-picker"
                                          aria-label={`${label} ${keyLabel}`}
                                          value={toSixDigitHex(val)}
                                          onChange={(e) =>
                                            updatePaletteColor(
                                              mode,
                                              key,
                                              e.target.value.toUpperCase()
                                            )
                                          }
                                        />
                                        <input
                                          type="text"
                                          className="lab-color-hex mono"
                                          maxLength={7}
                                          spellCheck={false}
                                          value={val}
                                          onChange={(e) =>
                                            updatePaletteColor(
                                              mode,
                                              key,
                                              e.target.value
                                            )
                                          }
                                        />
                                      </div>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </details>

                      {errors.palette && (
                        <span
                          id={paletteErrId}
                          className="field-error"
                          role="alert"
                        >
                          {errors.palette}
                        </span>
                      )}
                    </div>

                    {/* Section 3 · 专属附加信息 */}
                    {draft.group === 'products' && (
                      <div className="lab-section">
                        <div className="lab-section-head">
                          <h3 className="lab-section-title">关键指标</h3>
                          <span className="field-hint tabular">
                            {draft.metrics.length} / 3
                          </span>
                        </div>

                        {draft.metrics.length > 0 && (
                          <div className="lab-kv-list">
                            {draft.metrics.map((metric, idx) => (
                              <div key={idx} className="lab-kv-row">
                                <input
                                  type="text"
                                  className="input lab-kv-key"
                                  value={metric.value}
                                  placeholder="数值，如 5 CLIs"
                                  aria-label={`指标 ${idx + 1} 数值`}
                                  onChange={(e) => {
                                    const next = draft.metrics.map((m, i) =>
                                      i === idx
                                        ? { ...m, value: e.target.value }
                                        : m
                                    );
                                    setDraft({ ...draft, metrics: next });
                                  }}
                                />
                                <input
                                  type="text"
                                  className="input lab-kv-val"
                                  value={metric.label}
                                  placeholder="说明，如 本地会员免 Key 直连"
                                  aria-label={`指标 ${idx + 1} 说明`}
                                  onChange={(e) => {
                                    const next = draft.metrics.map((m, i) =>
                                      i === idx
                                        ? { ...m, label: e.target.value }
                                        : m
                                    );
                                    setDraft({ ...draft, metrics: next });
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn-icon"
                                  title="删除该指标"
                                  aria-label={`删除指标 ${idx + 1}`}
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      metrics: draft.metrics.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                >
                                  <Trash2 size={14} strokeWidth={1.7} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {draft.metrics.length < 3 && (
                          <div>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  metrics: [
                                    ...draft.metrics,
                                    { value: '', label: '' },
                                  ],
                                })
                              }
                            >
                              <Plus size={13} strokeWidth={1.8} />
                              <span>添加指标</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {draft.group === 'about' && (
                      <div className="lab-section">
                        <div className="lab-section-head">
                          <h3 className="lab-section-title">核心理念</h3>
                          <span className="field-hint tabular">
                            {draft.principles.length} / 4
                          </span>
                        </div>

                        {draft.principles.length > 0 && (
                          <div className="lab-kv-list">
                            {draft.principles.map((p, idx) => (
                              <div key={idx} className="lab-kv-row">
                                <input
                                  type="text"
                                  className="input lab-kv-key"
                                  value={p.title}
                                  placeholder="标题，如 Local-First"
                                  aria-label={`理念 ${idx + 1} 标题`}
                                  onChange={(e) => {
                                    const next = draft.principles.map(
                                      (item, i) =>
                                        i === idx
                                          ? { ...item, title: e.target.value }
                                          : item
                                    );
                                    setDraft({ ...draft, principles: next });
                                  }}
                                />
                                <input
                                  type="text"
                                  className="input lab-kv-val"
                                  value={p.desc}
                                  placeholder="简短阐释理念"
                                  aria-label={`理念 ${idx + 1} 说明`}
                                  onChange={(e) => {
                                    const next = draft.principles.map(
                                      (item, i) =>
                                        i === idx
                                          ? { ...item, desc: e.target.value }
                                          : item
                                    );
                                    setDraft({ ...draft, principles: next });
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn-icon"
                                  title="删除该理念"
                                  aria-label={`删除理念 ${idx + 1}`}
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      principles: draft.principles.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                >
                                  <Trash2 size={14} strokeWidth={1.7} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {draft.principles.length < 4 && (
                          <div>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  principles: [
                                    ...draft.principles,
                                    { title: '', desc: '' },
                                  ],
                                })
                              }
                            >
                              <Plus size={13} strokeWidth={1.8} />
                              <span>添加理念</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div
                className="empty-state"
                style={{ flex: 1, justifyContent: 'center' }}
              >
                <div style={{ fontSize: 13 }}>在左侧选择任意条目进行配置</div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Floating Sync Dock (visible only when labChanged is true) */}
      {showFloatingDock && (
        <div className="floating-dock" role="region" aria-label="Lab 配置同步栏">
          <div className="dock-left">
            {syncing ? (
              <>
                <span className="thinking-dot" aria-hidden="true" />
                <span className="dock-status-strong">
                  正在打包 Lab 页面配置并校验…
                </span>
              </>
            ) : resetting ? (
              <>
                <span className="thinking-dot" aria-hidden="true" />
                <span className="dock-status-strong">
                  正在还原至官网当前配置…
                </span>
              </>
            ) : (
              <>
                <span className="dot warn" aria-hidden="true" />
                <span className="dock-status-strong">Lab 页面配置已修改</span>
                <span className="dock-status-text">
                  发版后同步至官网 /lab/
                </span>
              </>
            )}
          </div>
          <div className="dock-right">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={syncing || resetting}
              onClick={() => setShowResetModal(true)}
            >
              <RotateCcw size={13} strokeWidth={1.8} />
              <span>撤销未同步修改</span>
            </button>
            <button
              type="button"
              className="btn btn-primary dock-primary-btn"
              disabled={syncing || resetting}
              onClick={() => void handlePackageAndDeploy()}
            >
              {syncing ? '打包中…' : '打包并去发版'}
            </button>
          </div>
        </div>
      )}

      {/* Create Lab Slide Modal */}
      <Modal
        open={showCreateModal}
        title="新增 Lab 项目"
        busy={creating}
        maxWidth={480}
        onClose={() => setShowCreateModal(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={creating}
              onClick={() => setShowCreateModal(false)}
            >
              取消
            </button>
            <button
              type="submit"
              form="lab-create-form"
              className="btn btn-primary"
              style={{ minWidth: 96 }}
              disabled={creating}
            >
              {creating ? '创建中…' : '创建项目'}
            </button>
          </>
        }
      >
        <form
          id="lab-create-form"
          noValidate
          onSubmit={(e) => void handleCreateSubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <label className="field">
            <span className="field-label">名称</span>
            <input
              type="text"
              className="input"
              autoFocus
              maxLength={64}
              disabled={creating}
              value={createForm.name}
              aria-invalid={Boolean(createErrors.name)}
              aria-describedby={createErrors.name ? createNameErrId : undefined}
              onChange={(e) => {
                const next = e.target.value;
                setCreateForm({ ...createForm, name: next });
                if (createErrors.name && next.trim()) {
                  setCreateErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              placeholder="如 Atlas Grid"
            />
            {createErrors.name && (
              <span id={createNameErrId} className="field-error" role="alert">
                {createErrors.name}
              </span>
            )}
          </label>

          <label className="field">
            <span className="field-label">分组</span>
            <select
              className="select"
              disabled={creating}
              value={createForm.group}
              onChange={(e) =>
                setCreateForm({
                  ...createForm,
                  group: e.target.value as LabSlideGroup,
                })
              }
            >
              {LAB_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">简短描述</span>
            <textarea
              className="textarea"
              rows={3}
              maxLength={400}
              disabled={creating}
              value={createForm.summary}
              aria-invalid={Boolean(createErrors.summary)}
              aria-describedby={
                createErrors.summary ? createSummaryErrId : undefined
              }
              onChange={(e) => {
                const next = e.target.value;
                setCreateForm({ ...createForm, summary: next });
                if (createErrors.summary && next.trim()) {
                  setCreateErrors((prev) => ({ ...prev, summary: undefined }));
                }
              }}
              placeholder="两三句话介绍项目定位与核心特性"
            />
            {createErrors.summary && (
              <span
                id={createSummaryErrId}
                className="field-error"
                role="alert"
              >
                {createErrors.summary}
              </span>
            )}
          </label>
        </form>
      </Modal>

      {/* Delete Product Slide Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="删除 Lab 项目"
        titleDanger
        busy={deleting}
        maxWidth={440}
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              style={{ minWidth: 96 }}
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2 size={13} strokeWidth={1.8} />
              <span>{deleting ? '删除中…' : '删除项目'}</span>
            </button>
          </>
        }
      >
        {deleteTarget && (
          <div style={{ color: 'var(--ink)' }}>
            确定删除 Lab 项目「<strong>{deleteTarget.name}</strong>」？删除后发版将从官网 /lab/ 移除，若仅需暂不下架，可直接切换为「临时隐藏」。
          </div>
        )}
      </Modal>

      {/* Reset Unsynced Lab Changes Confirmation Modal */}
      <Modal
        open={showResetModal}
        title="撤销未同步修改"
        titleDanger
        busy={resetting}
        maxWidth={440}
        onClose={() => setShowResetModal(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={resetting}
              onClick={() => setShowResetModal(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              style={{ minWidth: 96 }}
              disabled={resetting}
              onClick={() => void handleConfirmReset()}
            >
              {resetting ? '还原中…' : '确认撤销'}
            </button>
          </>
        }
      >
        <div style={{ color: 'var(--ink)' }}>
          将按官网当前已同步的 Lab 配置还原全部条目，本地尚未发版的编辑、排序与显隐改动将被覆盖。
        </div>
      </Modal>

      {/* Local /lab/ Live Site Preview Modal */}
      <SitePreviewModal
        open={showPreviewModal}
        title="目标站点 /lab/ 预览"
        initialMode="lab"
        homeUrl={siteReport?.localSite.homeUrl || '/site-live'}
        labUrl={siteReport?.localSite.labUrl || '/lab/'}
        distReady={siteReport ? siteReport.localSite.distReady : true}
        distStale={Boolean(siteReport?.localSite.distStale)}
        rebuilding={rebuildingPreview}
        onRebuild={handleRebuildPreview}
        onClose={() => setShowPreviewModal(false)}
        onToast={onToast}
      />
    </div>
  );
}
