import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Clock,
  GitCommit,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  EvolutionCluster,
  EvolutionDigestResponse,
  EvolutionProposal,
  HealthResponse,
  PromotionPhase,
  PromotionTask,
  SkillOverview,
} from '../types';
import { Modal } from './Modal';

interface EvolutionViewProps {
  health: HealthResponse | null;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

const PHASE_STEPS: Array<{ key: PromotionPhase; label: string }> = [
  { key: 'queued', label: '排队中' },
  { key: 'backing_up', label: '备份快照' },
  { key: 'running', label: '合并规则' },
  { key: 'diffing', label: '核对变更' },
  { key: 'completed', label: '已生效' },
];

const PROPOSAL_STATUS_LABELS: Record<EvolutionProposal['status'], string> = {
  pending: '待决策',
  promoting: '更新中',
  promoted: '已生效',
  dismissed: '已忽略',
  rolled_back: '已回滚',
};

function phaseIndex(p: PromotionPhase): number {
  const idx = PHASE_STEPS.findIndex((s) => s.key === p);
  return idx >= 0 ? idx : 0;
}

function formatElapsed(startedAt: string, finishedAt: string | null, nowMs: number): string {
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : nowMs;
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} 分 ${s} 秒`;
}

function defaultTargetFileForSkill(skillId: string, skills: SkillOverview[]): string {
  if (skillId === 'meon-portfolio-case') return 'references/branch-experience.md';
  if (skillId === 'meon-ui-ux') return 'references/visual-and-typography.md';
  const found = skills.find((s) => s.id === skillId);
  const refFile = found?.files.find((f) => f.relPath.startsWith('references/'))?.relPath;
  return refFile || 'SKILL.md';
}

export function EvolutionView({ health, onChanged, onToast }: EvolutionViewProps) {
  const [mode, setMode] = useState<'digest' | 'raw'>('digest');
  const [skills, setSkills] = useState<SkillOverview[]>([]);
  const [digest, setDigest] = useState<EvolutionDigestResponse | null>(null);
  const [proposals, setProposals] = useState<EvolutionProposal[]>([]);
  const [tasks, setTasks] = useState<PromotionTask[]>([]);
  const [submittingIds, setSubmittingIds] = useState<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCreate, setShowCreate] = useState(false);

  // Rollback modal confirmation state
  const [rollbackTarget, setRollbackTarget] = useState<{
    id: string;
    title: string;
    skillId: string;
  } | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const [form, setForm] = useState({
    skillId: 'meon-portfolio-case',
    sourceSlug: '',
    title: '',
    blindSpot: '',
    evidence: '',
    targetLayer: 'branch-reference',
    targetFile: 'references/branch-experience.md',
    proposedChange: '',
    antiBloatNote: '',
  });

  const load = useCallback(async () => {
    const [sRes, dRes, pRes] = await Promise.all([
      api.listSkills(),
      api.evolutionDigest(),
      api.listEvolution(),
    ]);
    setSkills(sRes.skills);
    setDigest(dRes);
    setProposals(pRes.proposals);
    if (dRes.activeTasks) {
      setTasks(dRes.activeTasks);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  // Subscribe to real-time SSE stream for live Skill promotion progress
  useEffect(() => {
    const es = new EventSource('/api/evolution/tasks/stream');

    const upsertTask = (t: PromotionTask) => {
      setTasks((prev) => {
        const idx = prev.findIndex((x) => x.taskId === t.taskId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = t;
          return next;
        }
        return [t, ...prev].slice(0, 12);
      });
    };

    es.addEventListener('snapshot', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as { tasks: PromotionTask[] };
        const incoming = data.tasks || [];
        setTasks(incoming);
        if (incoming.some((t) => t.phase === 'completed' || t.phase === 'failed')) {
          load().catch(() => {});
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('task_created', (e) => {
      try {
        const t = JSON.parse((e as MessageEvent).data) as PromotionTask;
        upsertTask(t);
        load().catch(() => {});
      } catch {
        // ignore
      }
    });

    es.addEventListener('task_update', (e) => {
      try {
        const t = JSON.parse((e as MessageEvent).data) as PromotionTask;
        upsertTask(t);
        if (t.phase === 'completed' || t.phase === 'failed') {
          load().catch(() => {});
          onChanged();
          if (t.phase === 'completed') {
            onToast(`规则「${t.title}」已生效`);
          } else if (t.error) {
            onToast(t.error);
          }
        }
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [load, onChanged, onToast]);

  const hasActiveTask = tasks.some(
    (t) => t.phase !== 'completed' && t.phase !== 'failed'
  );
  useEffect(() => {
    if (!hasActiveTask) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasActiveTask]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createEvolution(form);
      setShowCreate(false);
      setForm({
        ...form,
        title: '',
        blindSpot: '',
        evidence: '',
        proposedChange: '',
        antiBloatNote: '',
      });
      await load();
      onChanged();
      onToast('已添加规则建议');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '添加失败');
    }
  };

  const pickFastSkillModel = () => {
    const models = health?.registry.models || [];
    return (
      models.find((m) => m.recommended)?.id ||
      models[0]?.id ||
      'default'
    );
  };

  const handlePromoteCluster = async (c: EvolutionCluster) => {
    setSubmittingIds((prev) => new Set(prev).add(c.clusterId));
    try {
      const res = await api.promoteEvolutionCluster(c.clusterId, pickFastSkillModel());
      setTasks((prev) => [res.task, ...prev.filter((x) => x.taskId !== res.task.taskId)]);
      await load();
      onChanged();
      onToast(`开始更新规则「${c.plainTitle}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动更新失败');
    } finally {
      setSubmittingIds((prev) => {
        const next = new Set(prev);
        next.delete(c.clusterId);
        return next;
      });
    }
  };

  const handleDismissCluster = async (c: EvolutionCluster) => {
    try {
      const res = await api.dismissEvolutionCluster({ ids: c.memberIds });
      await load();
      onChanged();
      onToast(`已忽略「${c.plainTitle}」（${res.dismissedCount} 条）`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDismissAllSkip = async () => {
    try {
      const res = await api.dismissEvolutionCluster({ dismissAllSkip: true });
      await load();
      onChanged();
      onToast(`已忽略 ${res.dismissedCount} 条建议忽略项`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清理失败');
    }
  };

  const handlePromoteRaw = async (p: EvolutionProposal) => {
    setSubmittingIds((prev) => new Set(prev).add(p.id));
    try {
      const res = await api.promoteEvolution(p.id, pickFastSkillModel());
      setTasks((prev) => [res.task, ...prev.filter((x) => x.taskId !== res.task.taskId)]);
      await load();
      onChanged();
      onToast(`开始更新规则「${p.title}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动更新失败');
    } finally {
      setSubmittingIds((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
    }
  };

  const handleDismissRaw = async (id: string) => {
    try {
      await api.dismissEvolution(id);
      await load();
      onChanged();
      onToast('已忽略');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '忽略失败');
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setRollingBack(true);
    try {
      await api.rollbackEvolution(rollbackTarget.id);
      setRollbackTarget(null);
      await load();
      onChanged();
      onToast('已回滚至该规则生效前的快照');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '回滚失败');
    } finally {
      setRollingBack(false);
    }
  };

  const mustClusters = (digest?.clusters || []).filter((c) => c.tier === 'must');
  const optionalClusters = (digest?.clusters || []).filter((c) => c.tier === 'optional');
  const skipClusters = (digest?.clusters || []).filter((c) => c.tier === 'skip');
  const skipTotalCount = skipClusters.reduce((acc, c) => acc + c.hitCount, 0);

  const renderTaskCard = (t: PromotionTask) => {
    const isActive = t.phase !== 'completed' && t.phase !== 'failed';
    const curStep = phaseIndex(t.phase);
    const blockClass =
      t.phase === 'completed'
        ? 'surface-block ok-block'
        : t.phase === 'failed'
          ? 'surface-block danger-block'
          : 'surface-block';

    return (
      <div
        key={t.taskId}
        className={blockClass}
        style={{
          background: isActive ? 'var(--surface)' : undefined,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isActive && <span className="thinking-dot" />}
            {t.phase === 'completed' && <Check size={14} style={{ color: 'var(--ok)' }} />}
            {t.phase === 'failed' && <ShieldAlert size={14} style={{ color: 'var(--danger)' }} />}
            <span style={{ fontWeight: 700, fontSize: 14 }}>{t.title}</span>
            <span className="tag-chip mono">{t.skillId}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-muted)' }}>
            <span
              className="tabular"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}
            >
              <Clock size={12} aria-hidden="true" />
              <span>{formatElapsed(t.startedAt, t.finishedAt, nowMs)}</span>
            </span>
            {t.phase === 'completed' && t.proposalIds[0] && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 28, fontSize: 12 }}
                onClick={() =>
                  setRollbackTarget({
                    id: t.proposalIds[0],
                    title: t.title,
                    skillId: t.skillId,
                  })
                }
              >
                <RotateCcw size={12} />
                <span>回滚</span>
              </button>
            )}
            {!isActive && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 28, fontSize: 12 }}
                onClick={() => setTasks((prev) => prev.filter((x) => x.taskId !== t.taskId))}
              >
                收起
              </button>
            )}
          </div>
        </div>

        {/* 5-Stage Progress */}
        {t.phase !== 'failed' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
            {PHASE_STEPS.map((st, idx) => {
              const done = idx < curStep || t.phase === 'completed';
              const active = idx === curStep && isActive;
              return (
                <span
                  key={st.key}
                  style={{
                    padding: '2px 8px',
                    borderRadius: 6,
                    fontWeight: active || done ? 600 : 400,
                    background: done
                      ? 'var(--ok-soft)'
                      : active
                        ? 'var(--accent-soft)'
                        : 'var(--surface-subtle)',
                    color: done
                      ? 'var(--ok)'
                      : active
                        ? 'var(--accent-ink)'
                        : 'var(--ink-subtle)',
                  }}
                >
                  {st.label}
                </span>
              );
            })}
          </div>
        )}

        <div
          className="stream-chunk"
          style={{ fontSize: 13, color: t.phase === 'failed' ? 'var(--danger)' : 'var(--ink)' }}
        >
          {t.statusMessage}
        </div>

        {t.logs.length > 1 && (
          <details className="log-details">
            <summary>
              <Terminal size={13} strokeWidth={1.7} aria-hidden="true" />
              <span>查看执行日志（{t.logs.length} 步）</span>
            </summary>
            <div className="log-terminal" style={{ maxHeight: 160 }}>
              {t.logs.map((l, i) => (
                <div key={i}>
                  [{new Date(l.at).toLocaleTimeString('zh-CN')}] {l.text}
                </div>
              ))}
            </div>
          </details>
        )}

        {t.diffText && (
          <details open={t.phase === 'completed'}>
            <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}>
              查看规则变更
            </summary>
            <pre className="diff-box" style={{ marginTop: 8 }}>
              {t.diffText}
            </pre>
          </details>
        )}
      </div>
    );
  };

  const renderClusterCard = (c: EvolutionCluster) => {
    const busy = submittingIds.has(c.clusterId);
    return (
      <div
        key={c.clusterId}
        className="surface-block"
        style={{
          background: 'var(--surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                className={`status-pill ${
                  c.tier === 'must' ? 'approved' : c.tier === 'optional' ? 'in_review' : 'draft'
                }`}
              >
                {c.tierLabel}
              </span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>{c.plainTitle}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-subtle)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="tabular">
                出现于 {c.sourceSlugs.length || c.hitCount} 个项目
              </span>
              <span aria-hidden="true">·</span>
              <span className="mono">{c.skillId}</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => handleDismissCluster(c)}
            >
              <X size={13} />
              <span>忽略</span>
            </button>
            {c.tier !== 'skip' && (
              <button
                type="button"
                className={`btn ${c.tier === 'must' ? 'btn-primary' : 'btn-secondary'}`}
                disabled={busy}
                onClick={() => handlePromoteCluster(c)}
                style={{ minWidth: 76 }}
              >
                <Check size={13} strokeWidth={2} />
                <span>{busy ? '处理中…' : '采纳'}</span>
              </button>
            )}
          </div>
        </div>

        <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.6 }}>
          {c.problemPlain}
        </div>

        {/* Frameless 2-Column Comparison (No nested cards) */}
        <div className="evolution-compare">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-subtle)' }}>
              不改会怎样
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.6 }}>
              {c.withoutIt}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: c.tier === 'skip' ? 'var(--ink-subtle)' : 'var(--ok)',
              }}
            >
              {c.tier === 'skip' ? '建议忽略原因' : '改完会怎样'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.6 }}>
              {c.withIt}
            </div>
          </div>
        </div>

        <details>
          <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--ink-subtle)' }}>
            涉及 {c.members.length} 条记录（目标文件：{c.targetFile}）
          </summary>
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              fontSize: 12,
              color: 'var(--ink-muted)',
            }}
          >
            {c.members.map((m) => (
              <div key={m.id}>
                · <span className="mono">{m.sourceSlug || '-'}</span>：{m.title}
              </div>
            ))}
          </div>
        </details>
      </div>
    );
  };

  return (
    <div className="page-scroll">
      <div style={{ maxWidth: 1120, display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Header Mode Switcher */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div className="segmented">
            <button
              type="button"
              className={`seg-btn ${mode === 'digest' ? 'active' : ''}`}
              onClick={() => setMode('digest')}
            >
              待决策 ({digest?.clusters.length ?? 0})
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === 'raw' ? 'active' : ''}`}
              onClick={() => setMode('raw')}
            >
              历史与回滚 ({proposals.length})
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {skipTotalCount > 0 && mode === 'digest' && (
              <button type="button" className="btn btn-secondary" onClick={handleDismissAllSkip}>
                <Trash2 size={13} />
                <span>清理建议忽略 ({skipTotalCount})</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus size={13} strokeWidth={1.8} />
              <span>手动登记</span>
            </button>
          </div>
        </div>

        {/* Active Promotion Tasks */}
        {tasks.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="section-heading" style={{ marginBottom: 0 }}>
              <span>正在更新规则</span>
            </div>
            {tasks.map(renderTaskCard)}
          </div>
        )}

        {/* Manual Create Form */}
        {showCreate && (
          <form
            onSubmit={handleCreate}
            className="surface-block"
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div className="section-heading" style={{ marginBottom: 0 }}>
              手动登记规则建议
            </div>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">目标 Skill</span>
                <select
                  className="select"
                  value={form.skillId}
                  onChange={(e) => {
                    const nextSkillId = e.target.value;
                    setForm({
                      ...form,
                      skillId: nextSkillId,
                      targetFile: defaultTargetFileForSkill(nextSkillId, skills),
                    });
                  }}
                >
                  {skills.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">目标文件</span>
                <input
                  className="input mono"
                  value={form.targetFile}
                  onChange={(e) => setForm({ ...form, targetFile: e.target.value })}
                />
              </label>
              <label className="field full">
                <span className="field-label">标题</span>
                <input
                  className="input"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="一句话说清要补充的规则"
                />
              </label>
              <label className="field full">
                <span className="field-label">遇到的问题</span>
                <textarea
                  className="textarea"
                  required
                  value={form.blindSpot}
                  onChange={(e) => setForm({ ...form, blindSpot: e.target.value })}
                />
              </label>
              <label className="field full">
                <span className="field-label">建议补充的做法</span>
                <textarea
                  className="textarea"
                  required
                  value={form.proposedChange}
                  onChange={(e) => setForm({ ...form, proposedChange: e.target.value })}
                />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowCreate(false)}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary">
                保存建议
              </button>
            </div>
          </form>
        )}

        {/* DIGEST MODE */}
        {mode === 'digest' && (
          <>
            {!digest || digest.clusters.length === 0 ? (
              <div className="empty-state" style={{ padding: '48px 24px' }}>
                <GitCommit size={20} strokeWidth={1.5} />
                <div style={{ fontSize: 14, color: 'var(--ink-muted)' }}>暂无待处理建议</div>
                {proposals.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setMode('raw')}
                  >
                    查看历史与回滚 ({proposals.length})
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                {mustClusters.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="section-heading" style={{ marginBottom: 0 }}>
                      <span>建议采纳 ({mustClusters.length})</span>
                    </div>
                    {mustClusters.map(renderClusterCard)}
                  </div>
                )}

                {optionalClusters.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="section-heading" style={{ marginBottom: 0 }}>
                      <span>可选 ({optionalClusters.length})</span>
                    </div>
                    {optionalClusters.map(renderClusterCard)}
                  </div>
                )}

                {skipClusters.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="section-heading" style={{ marginBottom: 0 }}>
                      <span>建议忽略 ({skipTotalCount})</span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleDismissAllSkip}
                      >
                        <Trash2 size={13} />
                        <span>全部忽略</span>
                      </button>
                    </div>
                    {skipClusters.map(renderClusterCard)}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* HISTORY & ROLLBACK MODE */}
        {mode === 'raw' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {skills.length > 0 && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                  gap: 12,
                }}
              >
                {skills.map((s) => (
                  <div
                    key={s.id}
                    className="surface-block"
                    style={{
                      padding: '12px 16px',
                      background: 'var(--surface)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Sliders size={13} strokeWidth={1.7} />
                        <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                          {s.id}
                        </span>
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 12,
                          color: 'var(--ink-subtle)',
                          marginTop: 4,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={s.path}
                      >
                        {s.path}
                      </div>
                    </div>
                    <span
                      className="tabular"
                      style={{ fontSize: 12, color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}
                    >
                      {s.files.length} 文件 · {s.totalLines} 行
                    </span>
                  </div>
                ))}
              </div>
            )}

            {proposals.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontSize: 13 }}>暂无历史记录</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {proposals.map((p) => (
                  <div
                    key={p.id}
                    className="surface-block"
                    style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          className={`status-pill ${
                            p.status === 'pending'
                              ? 'in_review'
                              : p.status === 'promoted'
                                ? 'approved'
                                : p.status === 'promoting'
                                  ? 'generating'
                                  : 'draft'
                          }`}
                        >
                          {PROPOSAL_STATUS_LABELS[p.status] || p.status}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: 14 }}>{p.title}</span>
                      </div>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--ink-subtle)' }}>
                        {p.source_slug || '-'} · {p.skill_id}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--ink-muted)', lineHeight: 1.6 }}>
                      {p.proposed_change}
                    </div>
                    {p.diff_text && (
                      <details>
                        <summary
                          style={{
                            cursor: 'pointer',
                            fontSize: 12,
                            color: 'var(--accent-ink)',
                            fontWeight: 600,
                          }}
                        >
                          查看规则变更
                        </summary>
                        <pre className="diff-box" style={{ marginTop: 8 }}>
                          {p.diff_text}
                        </pre>
                      </details>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      {p.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => handleDismissRaw(p.id)}
                          >
                            忽略
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={submittingIds.has(p.id)}
                            onClick={() => handlePromoteRaw(p)}
                            style={{ minWidth: 76 }}
                          >
                            {submittingIds.has(p.id) ? '处理中…' : '采纳'}
                          </button>
                        </>
                      )}
                      {p.status === 'promoted' && p.backup_path && (
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() =>
                            setRollbackTarget({
                              id: p.id,
                              title: p.title,
                              skillId: p.skill_id,
                            })
                          }
                        >
                          <RotateCcw size={13} />
                          <span>回滚快照</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Rollback Secondary Confirmation Modal */}
      <Modal
        open={Boolean(rollbackTarget)}
        title="确认回滚规则快照？"
        titleDanger
        busy={rollingBack}
        maxWidth={460}
        onClose={() => setRollbackTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              autoFocus
              disabled={rollingBack}
              onClick={() => setRollbackTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={rollingBack}
              onClick={handleConfirmRollback}
              style={{ minWidth: 96 }}
            >
              <RotateCcw size={13} strokeWidth={1.8} />
              <span>{rollingBack ? '回滚中…' : '确认回滚'}</span>
            </button>
          </>
        }
      >
        {rollbackTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.6 }}>
            <div>
              即将把 <span className="mono">{rollbackTarget.skillId}</span> 恢复到「
              <strong>{rollbackTarget.title}</strong>」生效前的备份快照。
            </div>
            <div style={{ color: 'var(--danger)', fontWeight: 500 }}>
              将同时回滚该规则快照及之后在同一 Skill 上生效的全部变更。
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
