import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  FolderInput,
  Lock,
  Play,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, COLLECTION_LABELS } from '../api';
import type {
  AgentJob,
  CollectionType,
  HealthResponse,
  ReservedQueueItem,
  ReservedQueueResponse,
  StudioItem,
} from '../types';
import { JobStreamPanel } from './JobStreamPanel';

interface IntakeViewProps {
  health: HealthResponse | null;
  allItems: StudioItem[];
  onJumpToItem: (collection: CollectionType, slug: string) => void;
  onJobCompleted: () => void;
  onToast: (msg: string) => void;
}

const ZONE_LABELS: Record<string, string> = {
  all: '全部',
  scan: '新扫描发现',
  local: '本机素材',
  archive: '只读归档',
  commercial: '商业项目',
  design: '设计源文件',
};

const JOB_STATUS_LABELS: Record<AgentJob['status'], string> = {
  queued: '排队中',
  running: '转换中',
  completed: '已完成',
  qa_failed: '质检未过',
  failed: '失败',
  cancelled: '已取消',
};

function getDefaultSkillId(
  col: CollectionType,
  skills?: HealthResponse['registry']['skills']
): string {
  const matched = skills?.find((s) => s.collections.includes(col))?.id;
  if (matched) return matched;
  if (col === 'works') return 'meon-portfolio-case';
  if (col === 'vibe') return 'meon-ui-ux';
  return '';
}

export function IntakeView({
  health,
  allItems,
  onJumpToItem,
  onJobCompleted,
  onToast,
}: IntakeViewProps) {
  const [subTab, setSubTab] = useState<'form' | 'reserved' | 'jobs'>('form');
  const [collection, setCollection] = useState<CollectionType>('works');
  const [skillId, setSkillId] = useState('meon-portfolio-case');
  const [modelId, setModelId] = useState('default');
  const [sourcePath, setSourcePath] = useState('');
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingQueueItem, setPendingQueueItem] = useState<{ id: string; name: string } | null>(
    null
  );
  const [launchingQueueId, setLaunchingQueueId] = useState<string | null>(null);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<AgentJob[]>([]);
  const [queue, setQueue] = useState<ReservedQueueResponse | null>(null);
  const [zoneFilter, setZoneFilter] = useState('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [showConvertedArchive, setShowConvertedArchive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAux = useCallback(async () => {
    const [jobsRes, queueRes] = await Promise.all([api.listJobs(), api.intakeQueue()]);
    setJobs(jobsRes.jobs);
    setQueue(queueRes);
    setActiveJobId((prev) => prev || jobsRes.jobs[0]?.id || null);
  }, []);

  useEffect(() => {
    loadAux().catch(() => {});
  }, [loadAux]);

  useEffect(() => {
    const rec = health?.registry.models.find((m) => m.recommended)?.id;
    if (rec) setModelId(rec);
  }, [health]);

  const mapQueueTrack = (track: string): CollectionType => {
    if (track === 'vibe-coding') return 'vibe';
    if (track === 'open-source') return 'opensource';
    if (track === 'articles') return 'articles';
    return 'works';
  };

  const buildTranslatePrompt = (item: ReservedQueueItem) =>
    [
      `项目名称：${item.name}（来源编号 ${item.id}，时间 ${item.date || '待核对'}）`,
      `推荐分类：${item.taxonomy || '待自动归类'}｜输入源模式：${item.inputMode}`,
      item.ndaCaution
        ? '【NDA 保密提醒】该项目涉及商业合作，请先审慎核验脱敏边界，隐藏敏感客户数字并保留克制节选说明。'
        : '',
      item.summary ? `项目概况：${item.summary}` : '',
      '请按对应 Skill 规范完成转译编排，输出标准化 MDX、精裁资产与独立预览页。如遇当前 Skill 未覆盖的新盲区，请就地试炼并在 evolutionProposals 中提议晋升。',
    ]
      .filter(Boolean)
      .join('\n');

  const handleCollectionChange = (next: CollectionType) => {
    setCollection(next);
    setSkillId(getDefaultSkillId(next, health?.registry.skills));
  };

  const prefillFromQueue = (item: ReservedQueueItem) => {
    const col = mapQueueTrack(item.track);
    setCollection(col);
    setSkillId(getDefaultSkillId(col, health?.registry.skills));
    setSourcePath(item.paths.join('\n'));
    setPrompt(buildTranslatePrompt(item));
    setPendingQueueItem(item.status === 'converted' ? null : { id: item.id, name: item.name });
    setSubTab('form');
    onToast(`已载入「${item.name}」`);
  };

  const confirmTranslateItem = async (item: ReservedQueueItem) => {
    setLaunchingQueueId(item.id);
    try {
      const col = mapQueueTrack(item.track);
      const targetSkill = getDefaultSkillId(col, health?.registry.skills);
      const res = await api.startJobJson({
        kind: 'create',
        collection: col,
        queueItemId: item.id,
        skillId: targetSkill || undefined,
        modelId,
        sourcePath: item.paths.join('\n'),
        prompt: buildTranslatePrompt(item),
      });
      setActiveJobId(res.job.id);
      setSubTab('form');
      await loadAux();
      onJobCompleted();
      onToast(`已开始转换「${item.name}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动转换失败');
    } finally {
      setLaunchingQueueId(null);
    }
  };

  const dismissQueueItem = async (item: ReservedQueueItem) => {
    try {
      await api.dismissIntakeQueueItem(item.id);
      await loadAux();
      onJobCompleted();
      onToast(`已移除「${item.name}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '移除失败');
    }
  };

  const appendFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    setFiles((prev) => {
      const next = [...prev];
      for (const f of incoming) {
        if (!next.some((ex) => ex.name === f.name && ex.size === f.size)) {
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      onToast('请先输入转换需求');
      return;
    }
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('kind', 'create');
      form.append('collection', collection);
      if (pendingQueueItem) form.append('queueItemId', pendingQueueItem.id);
      if (skillId) form.append('skillId', skillId);
      form.append('modelId', modelId);
      form.append('prompt', prompt.trim());
      if (sourcePath.trim()) form.append('sourcePath', sourcePath.trim());
      for (const f of files) {
        form.append('files', f);
      }

      const res = await api.startJobForm(form);
      setActiveJobId(res.job.id);
      setFiles([]);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setPendingQueueItem(null);
      await loadAux();
      onJobCompleted();
      onToast('已开始转换');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动转换失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryJob = async (failedJob: AgentJob) => {
    try {
      const res = await api.startJobJson({
        kind: failedJob.kind === 'revise' ? 'revise' : 'create',
        collection: failedJob.collection || 'works',
        targetSlug: failedJob.target_slug || undefined,
        skillId: failedJob.skill_id || undefined,
        modelId: failedJob.model_id || modelId,
        sourcePath: failedJob.source_path || undefined,
        prompt: failedJob.prompt,
      });
      setActiveJobId(res.job.id);
      await loadAux();
      onJobCompleted();
      onToast('已重新发起转换');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重试失败');
    }
  };

  const handleJobDone = useCallback(() => {
    loadAux().catch(() => {});
    onJobCompleted();
  }, [loadAux, onJobCompleted]);

  const convertedByQueueId = new Map<string, StudioItem>();
  for (const it of allItems) {
    const qid =
      (it.extra?.queueId as string | undefined) ||
      (it.sourceOrigin?.startsWith('queue:') ? it.sourceOrigin.slice(6) : undefined);
    if (qid) convertedByQueueId.set(qid, it);
  }

  const allQueueItems = queue?.items || [];
  const pendingQueueItems = allQueueItems.filter(
    (it) => it.status !== 'converted' && !convertedByQueueId.has(it.id)
  );
  const convertedQueueItems = allQueueItems.filter(
    (it) => it.status === 'converted' || convertedByQueueId.has(it.id)
  );
  const visibleBaseItems = showConvertedArchive ? convertedQueueItems : pendingQueueItems;

  const filteredQueue = visibleBaseItems.filter((it) => {
    if (zoneFilter !== 'all' && it.zone !== zoneFilter) return false;
    if (queueSearch.trim()) {
      const q = queueSearch.trim().toLowerCase();
      return (
        it.id.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.summary.toLowerCase().includes(q) ||
        it.taxonomy.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const hasQueueFilter = zoneFilter !== 'all' || Boolean(queueSearch.trim());

  return (
    <div className="page-scroll">
      <div style={{ width: '100%', maxWidth: 1240, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div className="segmented">
            <button
              type="button"
              className={`seg-btn ${subTab === 'form' ? 'active' : ''}`}
              onClick={() => setSubTab('form')}
            >
              上传素材
            </button>
            <button
              type="button"
              className={`seg-btn ${subTab === 'reserved' ? 'active' : ''}`}
              onClick={() => setSubTab('reserved')}
            >
              待转换 ({pendingQueueItems.length})
            </button>
            <button
              type="button"
              className={`seg-btn ${subTab === 'jobs' ? 'active' : ''}`}
              onClick={() => setSubTab('jobs')}
            >
              转换记录 ({jobs.length})
            </button>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--ink-subtle)',
            }}
          >
            <Lock size={13} strokeWidth={1.7} aria-hidden="true" />
            <span>原盘只读保护</span>
          </div>
        </div>

        {subTab === 'form' && (
          <div className="page-grid-2">
            <form
              onSubmit={handleSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              {pendingQueueItem && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    alignSelf: 'flex-start',
                    padding: '4px 8px 4px 12px',
                    borderRadius: 6,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent-ink)',
                    fontSize: 12,
                    fontWeight: 500,
                  }}
                >
                  <span>来自待转换队列：{pendingQueueItem.name}</span>
                  <button
                    type="button"
                    aria-label="解除队列关联"
                    onClick={() => setPendingQueueItem(null)}
                    style={{
                      display: 'inline-grid',
                      placeItems: 'center',
                      width: 20,
                      height: 20,
                      borderRadius: 4,
                      color: 'inherit',
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              <label className="field">
                <span className="field-label">归属栏目</span>
                <select
                  className="select"
                  value={collection}
                  onChange={(e) => handleCollectionChange(e.target.value as CollectionType)}
                >
                  {(Object.keys(COLLECTION_LABELS) as CollectionType[]).map((c) => (
                    <option key={c} value={c}>
                      {COLLECTION_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>

              <div className="field">
                <span className="field-label">素材文件</span>
                <div
                  className={`intake-dropzone ${isDragging ? 'dragging' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setIsDragging(false);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    appendFiles(Array.from(e.dataTransfer.files || []));
                  }}
                >
                  <Upload size={18} strokeWidth={1.6} aria-hidden="true" />
                  <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>
                    {isDragging ? '松开即可添加文件' : '拖入素材文件，或点击选择'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-subtle)' }}>
                    支持 PDF、Keynote、设计稿或图片
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    tabIndex={-1}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      appendFiles(Array.from(e.target.files || []));
                      e.target.value = '';
                    }}
                  />
                </div>

                {files.length > 0 && (
                  <div className="tag-row" style={{ marginTop: 8 }}>
                    {files.map((f, idx) => (
                      <span key={`${f.name}-${f.size}-${idx}`} className="tag-chip">
                        <span>{f.name}</span>
                        <button
                          type="button"
                          aria-label={`移除 ${f.name}`}
                          onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                          style={{
                            display: 'inline-grid',
                            placeItems: 'center',
                            color: 'var(--ink-subtle)',
                            padding: 0,
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <textarea
                  className="textarea mono"
                  aria-label="本地或网盘素材路径"
                  style={{ minHeight: 60, fontSize: 12, marginTop: 8 }}
                  value={sourcePath}
                  onChange={(e) => setSourcePath(e.target.value)}
                  placeholder="也可粘贴本地或网盘文件夹路径（选填，每行一个）"
                />
              </div>

              <label className="field">
                <span className="field-label">一句话需求</span>
                <textarea
                  className="textarea"
                  style={{ minHeight: 112 }}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="说明项目背景、重点想呈现的内容，或需要脱敏的部分…"
                />
              </label>

              <details>
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-subtle)',
                  }}
                >
                  高级选项（模型与模板）
                </summary>
                <div className="form-grid" style={{ marginTop: 12 }}>
                  <label className="field">
                    <span className="field-label">转换模板</span>
                    <select
                      className="select"
                      value={skillId}
                      onChange={(e) => setSkillId(e.target.value)}
                    >
                      {(health?.registry.skills || []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                      <option value="">通用模式（不指定模板）</option>
                    </select>
                  </label>

                  <label className="field">
                    <span className="field-label">模型</span>
                    <select
                      className="select"
                      value={modelId}
                      onChange={(e) => setModelId(e.target.value)}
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
                  </label>
                </div>
              </details>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                  style={{ minWidth: 112 }}
                >
                  <Play size={13} strokeWidth={2} />
                  <span>{submitting ? '启动中…' : '开始转换'}</span>
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <JobStreamPanel
                jobId={activeJobId}
                onJobDone={handleJobDone}
                onJumpToItem={onJumpToItem}
                onRetry={handleRetryJob}
              />
            </div>
          </div>
        )}

        {subTab === 'reserved' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            {!showConvertedArchive && pendingQueueItems.length === 0 ? (
              <div className="empty-state" style={{ padding: '48px 24px' }}>
                <div style={{ fontSize: 14, color: 'var(--ink-muted)' }}>暂无待转换素材</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setSubTab('form')}
                  >
                    <span>上传素材</span>
                  </button>
                  {convertedQueueItems.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setZoneFilter('all');
                        setQueueSearch('');
                        setShowConvertedArchive(true);
                      }}
                    >
                      <span>已转换 ({convertedQueueItems.length})</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div className="tag-row">
                    {Object.entries(ZONE_LABELS)
                      .filter(([k]) => k === 'all' || visibleBaseItems.some((it) => it.zone === k))
                      .map(([k, label]) => {
                        const cnt =
                          k === 'all'
                            ? visibleBaseItems.length
                            : visibleBaseItems.filter((it) => it.zone === k).length;
                        return (
                          <button
                            key={k}
                            type="button"
                            className={`btn ${zoneFilter === k ? 'btn-primary' : 'btn-secondary'}`}
                            style={{ height: 32, fontSize: 12 }}
                            onClick={() => setZoneFilter(k)}
                          >
                            {label} ({cnt})
                          </button>
                        );
                      })}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      type="search"
                      className="input"
                      aria-label="搜索待转换项"
                      style={{ width: 220, height: 32, fontSize: 13 }}
                      placeholder="搜索待转换项"
                      value={queueSearch}
                      onChange={(e) => setQueueSearch(e.target.value)}
                    />
                    {convertedQueueItems.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ height: 32, fontSize: 12 }}
                        onClick={() => {
                          setZoneFilter('all');
                          setQueueSearch('');
                          setShowConvertedArchive((v) => !v);
                        }}
                      >
                        {showConvertedArchive
                          ? `待转换 (${pendingQueueItems.length})`
                          : `已转换 (${convertedQueueItems.length})`}
                      </button>
                    )}
                  </div>
                </div>

                {filteredQueue.length === 0 ? (
                  <div className="empty-state">
                    <div style={{ fontSize: 13 }}>未找到符合当前条件的素材</div>
                    {hasQueueFilter && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          setZoneFilter('all');
                          setQueueSearch('');
                        }}
                      >
                        清空筛选
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flat-list">
                    {filteredQueue.map((it) => {
                      const converted =
                        convertedByQueueId.get(it.id) ||
                        (it.convertedCollection && it.convertedSlug
                          ? {
                              collection: it.convertedCollection as CollectionType,
                              slug: it.convertedSlug,
                              status: 'in_review',
                            }
                          : undefined);
                      const isTranslating = it.status === 'translating' || launchingQueueId === it.id;
                      return (
                        <div
                          key={it.id}
                          className="flat-list-row"
                          style={{ cursor: 'default', padding: '12px 8px', flexWrap: 'wrap' }}
                        >
                          <div
                            style={{
                              minWidth: 0,
                              flex: '1 1 320px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                            }}
                            title={it.paths.join('\n')}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600, fontSize: 14 }}>{it.name}</span>
                              {isTranslating && (
                                <span className="status-pill generating">转换中</span>
                              )}
                              {converted && (
                                <span className={`status-pill ${converted.status}`}>已转换</span>
                              )}
                              {it.ndaCaution && (
                                <span className="status-pill qa_failed" title="涉及商业保密或脱敏要求">
                                  <ShieldAlert size={12} />
                                  <span>需脱敏</span>
                                </span>
                              )}
                              {it.date && (
                                <span className="mono tabular" style={{ fontSize: 12, color: 'var(--ink-subtle)' }}>
                                  {it.date}
                                </span>
                              )}
                            </div>
                            {it.summary && (
                              <div
                                style={{
                                  fontSize: 13,
                                  color: 'var(--ink-muted)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.summary}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            {converted ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  onClick={() => onJumpToItem(converted.collection, converted.slug)}
                                >
                                  <span>查看内容</span>
                                  <ArrowUpRight size={13} strokeWidth={1.8} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  onClick={() => prefillFromQueue(it)}
                                >
                                  <FolderInput size={13} strokeWidth={1.7} />
                                  <span>重新转换</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  disabled={isTranslating}
                                  onClick={() => confirmTranslateItem(it)}
                                  style={{ minWidth: 92 }}
                                >
                                  <Play size={13} strokeWidth={2} />
                                  <span>{isTranslating ? '转换中…' : '直接转换'}</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  disabled={isTranslating}
                                  onClick={() => prefillFromQueue(it)}
                                >
                                  <FolderInput size={13} strokeWidth={1.7} />
                                  <span>编辑后转换</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon"
                                  disabled={isTranslating}
                                  title="移除"
                                  aria-label={`移除 ${it.name}`}
                                  onClick={() => dismissQueueItem(it)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {subTab === 'jobs' && (
          <div className="page-grid-2">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {jobs.length === 0 ? (
                <div className="empty-state">
                  <div style={{ fontSize: 13 }}>暂无转换记录</div>
                </div>
              ) : (
                jobs.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    className={`item-row ${activeJobId === j.id ? 'selected' : ''}`}
                    style={{ border: '1px solid var(--border)', background: 'var(--surface)' }}
                    onClick={() => setActiveJobId(j.id)}
                  >
                    <div className="item-row-top">
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                        {j.kind === 'revise' ? '修订' : '新建'} ·{' '}
                        {j.target_slug || (j.collection ? COLLECTION_LABELS[j.collection] : '未命名')}
                      </span>
                      <span
                        className={`status-pill ${
                          j.status === 'completed'
                            ? 'approved'
                            : j.status === 'failed' || j.status === 'qa_failed'
                              ? 'qa_failed'
                              : j.status === 'cancelled'
                                ? 'draft'
                                : 'generating'
                        }`}
                      >
                        {JOB_STATUS_LABELS[j.status] || j.status}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--ink-subtle)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <span className="mono">{j.model_id}</span>
                      <span className="tabular">
                        {new Date(j.created_at).toLocaleString('zh-CN')}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
            <JobStreamPanel
              jobId={activeJobId}
              onJobDone={handleJobDone}
              onJumpToItem={onJumpToItem}
              onRetry={handleRetryJob}
            />
          </div>
        )}
      </div>
    </div>
  );
}
