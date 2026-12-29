import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Clock, RotateCcw, Square, Terminal } from 'lucide-react';
import { api } from '../api';
import type { AgentJob, CollectionType, JobEventItem } from '../types';

interface JobStreamPanelProps {
  jobId: string | null;
  onJobDone?: (job: AgentJob) => void;
  onJumpToItem?: (collection: CollectionType, slug: string) => void;
  onRetry?: (job: AgentJob) => void;
}

const TERMINAL_STATUSES = new Set<AgentJob['status']>([
  'completed',
  'qa_failed',
  'failed',
  'cancelled',
]);

const JOB_STATUS_LABELS: Record<AgentJob['status'], string> = {
  queued: '排队中',
  running: '转换中',
  completed: '已完成',
  qa_failed: '质检未过',
  failed: '失败',
  cancelled: '已取消',
};

function eventDedupKey(ev: JobEventItem): string {
  if (ev.id !== undefined && ev.id !== null) {
    return `id:${ev.id}`;
  }
  return `${ev.createdAt}|${ev.eventType}|${JSON.stringify(ev.payload)}`;
}

function formatDuration(startedAt: string | null, finishedAt: string | null, nowMs: number): string {
  if (!startedAt) return '0 秒';
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : nowMs;
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} 分 ${s} 秒`;
}

function describeStage(job: AgentJob | null, events: JobEventItem[]): string {
  if (!job) return '准备中…';
  if (job.status === 'queued') return '排队等待开始…';
  if (job.status === 'completed') return '转换完成，已进入待审阅';
  if (job.status === 'qa_failed') return '内容已生成，但质检未通过';
  if (job.status === 'failed') return '转换未完成，可查看日志或重试';
  if (job.status === 'cancelled') return '已停止转换';

  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.eventType === 'system' && typeof ev.payload.message === 'string') {
      if (ev.payload.message.includes('门禁') || ev.payload.message.includes('QA')) {
        return '正在执行内容质检…';
      }
      if (ev.payload.message.includes('拷贝') || ev.payload.message.includes('上传')) {
        return '正在整理素材…';
      }
    }
    if (ev.eventType === 'step_update') {
      if (ev.payload.toolName) return '正在读取素材并生成页面…';
      if (ev.payload.textDelta) return '正在撰写内容与整理结构…';
    }
    if (ev.eventType === 'init') {
      return '正在分析素材…';
    }
  }
  return '正在转换中…';
}

export function JobStreamPanel({
  jobId,
  onJobDone,
  onJumpToItem,
  onRetry,
}: JobStreamPanelProps) {
  const [job, setJob] = useState<AgentJob | null>(null);
  const [events, setEvents] = useState<JobEventItem[]>([]);
  const [cancelling, setCancelling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const doneCalledRef = useRef<string | null>(null);
  const onJobDoneRef = useRef(onJobDone);
  onJobDoneRef.current = onJobDone;

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      setEvents([]);
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;
    let isTerminal = false;
    const seenKeys = new Set<string>();
    doneCalledRef.current = null;
    setEvents([]);

    const pushUniqueEvents = (incoming: JobEventItem[]) => {
      const fresh: JobEventItem[] = [];
      for (const item of incoming) {
        const key = eventDedupKey(item);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          fresh.push(item);
        }
      }
      if (fresh.length > 0) {
        setEvents((prev) => [...prev, ...fresh]);
      }
    };

    const connectStream = () => {
      if (cancelled) return;
      es = new EventSource(`/api/jobs/${jobId}/stream`);

      es.addEventListener('job_event', (e) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((e as MessageEvent).data) as JobEventItem;
          pushUniqueEvents([data]);
          if (data.eventType === 'status') {
            const nextStatus = data.payload.status as AgentJob['status'] | undefined;
            setJob((prev) =>
              prev
                ? {
                    ...prev,
                    status: nextStatus || prev.status,
                    target_slug: (data.payload.slug as string) || prev.target_slug,
                    collection: (data.payload.collection as CollectionType) || prev.collection,
                    error_text: (data.payload.error as string) || prev.error_text,
                  }
                : prev
            );
            if (nextStatus && TERMINAL_STATUSES.has(nextStatus)) {
              isTerminal = true;
            }
          }
        } catch {
          // ignore parse error
        }
      });

      es.addEventListener('done', () => {
        isTerminal = true;
        es?.close();
        api
          .getJob(jobId)
          .then((res) => {
            if (cancelled) return;
            setJob(res.job);
            if (doneCalledRef.current !== jobId) {
              doneCalledRef.current = jobId;
              onJobDoneRef.current?.(res.job);
            }
          })
          .catch(() => {});
      });

      es.onerror = () => {
        // Keep EventSource auto-reconnect alive unless the job is already terminal
        if (isTerminal || cancelled) {
          es?.close();
        }
      };
    };

    // Inspect job state first: historical terminal jobs are read-only (no SSE / no onJobDone re-fire);
    // live jobs receive all events (history replay + live frames) strictly via SSE with dedupe.
    api
      .getJob(jobId)
      .then((res) => {
        if (cancelled) return;
        setJob(res.job);
        if (TERMINAL_STATUSES.has(res.job.status)) {
          isTerminal = true;
          pushUniqueEvents(res.events || []);
        } else {
          connectStream();
        }
      })
      .catch(() => {
        if (!cancelled) {
          connectStream();
        }
      });

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [jobId]);

  const isRunning = job?.status === 'running' || job?.status === 'queued';

  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [events.length]);

  if (!jobId) {
    return (
      <div className="surface-block">
        <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>
          提交素材后，这里实时显示转换进度
        </div>
      </div>
    );
  }

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await api.cancelJob(jobId);
    } finally {
      setCancelling(false);
    }
  };

  const streamText = events
    .filter((e) => e.eventType === 'step_update' && e.payload.textDelta)
    .map((e) => String(e.payload.textDelta))
    .join('');

  const systemLines = events.filter(
    (e) =>
      e.eventType === 'system' ||
      e.eventType === 'init' ||
      e.eventType === 'status' ||
      e.eventType === 'result' ||
      e.eventType === 'stderr' ||
      (e.eventType === 'step_update' && e.payload.toolName)
  );

  const canJump = Boolean(
    job &&
      (job.status === 'completed' || job.status === 'qa_failed') &&
      job.collection &&
      job.target_slug &&
      onJumpToItem
  );
  const canRetry = Boolean(
    job && (job.status === 'failed' || job.status === 'cancelled') && onRetry
  );

  const statusPillClass =
    job?.status === 'completed'
      ? 'approved'
      : job?.status === 'failed' || job?.status === 'qa_failed'
        ? 'qa_failed'
        : job?.status === 'cancelled'
          ? 'draft'
          : 'generating';

  return (
    <div className="surface-block" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {isRunning && <span className="thinking-dot" />}
          {job && (
            <span className={`status-pill ${statusPillClass}`}>
              {JOB_STATUS_LABELS[job.status] || job.status}
            </span>
          )}
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
            {describeStage(job, events)}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {job && (
            <span
              className="tabular"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 12,
                color: 'var(--ink-subtle)',
                whiteSpace: 'nowrap',
              }}
            >
              <Clock size={12} aria-hidden="true" />
              <span>{formatDuration(job.started_at || job.created_at, job.finished_at, nowMs)}</span>
            </span>
          )}

          {isRunning && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={cancelling}
              onClick={handleCancel}
              style={{ minWidth: 76 }}
            >
              <Square size={12} strokeWidth={2} />
              <span>{cancelling ? '中止中…' : '停止'}</span>
            </button>
          )}

          {canRetry && job && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onRetry?.(job)}
            >
              <RotateCcw size={13} strokeWidth={1.8} />
              <span>重试</span>
            </button>
          )}

          {canJump && job?.collection && job.target_slug && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onJumpToItem?.(job.collection!, job.target_slug!)}
            >
              <span>查看内容</span>
              <ArrowUpRight size={13} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>

      {job?.error_text && (
        <div style={{ fontSize: 13, color: 'var(--danger)', lineHeight: 1.55 }}>
          {job.error_text}
        </div>
      )}

      <details className="log-details">
        <summary>
          <Terminal size={13} strokeWidth={1.7} aria-hidden="true" />
          <span>查看执行日志</span>
        </summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {job && (
            <div
              style={{
                fontSize: 12,
                color: 'var(--ink-subtle)',
                display: 'flex',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span className="mono">{job.id}</span>
              <span>模型：{job.model_id}</span>
              {job.skill_id && <span>模板：{job.skill_id}</span>}
              {job.conversation_id && (
                <span className="mono">会话：{job.conversation_id.slice(0, 12)}</span>
              )}
            </div>
          )}

          <div className="log-terminal">
            {systemLines.map((ev, i) => {
              let msg = '';
              if (ev.eventType === 'system') msg = `[系统] ${ev.payload.message}`;
              else if (ev.eventType === 'init') {
                msg = `[初始化] model=${ev.payload.model} conv=${String(ev.payload.conversationId || '').slice(0, 8)}`;
              } else if (ev.eventType === 'step_update') {
                msg = `[工具] ${ev.payload.toolName || ev.payload.stepType} (${ev.payload.state})`;
              } else if (ev.eventType === 'result') {
                const u = ev.payload.usage;
                msg = `[完成] status=${ev.payload.status} duration=${Number(ev.payload.durationSeconds || 0).toFixed(1)}s${u ? ` tokens=${u.total_tokens}` : ''}`;
              } else if (ev.eventType === 'status') {
                msg = `[状态] ${JOB_STATUS_LABELS[ev.payload.status as AgentJob['status']] || ev.payload.status}${ev.payload.error ? ` — ${ev.payload.error}` : ''}`;
              } else if (ev.eventType === 'stderr') {
                msg = `[stderr] ${ev.payload.text}`;
              }
              return (
                <div
                  key={eventDedupKey(ev) + '-' + i}
                  className="stream-chunk"
                  style={{ color: ev.eventType === 'stderr' ? 'var(--danger)' : undefined }}
                >
                  {msg}
                </div>
              );
            })}

            {streamText && (
              <div
                className="stream-chunk"
                style={{
                  marginTop: 8,
                  paddingTop: 8,
                  borderTop: '1px solid var(--border)',
                  color: 'var(--ink)',
                }}
              >
                {streamText}
              </div>
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      </details>
    </div>
  );
}
