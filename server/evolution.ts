import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AGY_BIN,
  BACKUPS_DIR,
  SKILLS_ROOT,
  assertInside,
  buildAugmentedPath,
  readSkillsRegistry,
  resolveAgyBin,
} from './config';
import { getDb, nowIso, type EvolutionProposalRow } from './db';

function copyDir(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

export type PromotionPhase =
  | 'queued'
  | 'backing_up'
  | 'running'
  | 'diffing'
  | 'completed'
  | 'failed';

export interface PromotionTask {
  taskId: string;
  clusterId: string | null;
  proposalIds: string[];
  skillId: string;
  title: string;
  modelId: string;
  phase: PromotionPhase;
  statusMessage: string;
  logs: Array<{ at: string; text: string }>;
  startedAt: string;
  finishedAt: string | null;
  diffText: string | null;
  backupPath: string | null;
  error: string | null;
  promotedCount: number;
}

const promotionTasks = new Map<string, PromotionTask>();
const promotionListeners = new Set<(event: { type: string; task: PromotionTask }) => void>();
const skillQueues = new Map<string, Promise<void>>();

function notifyTask(type: string, task: PromotionTask) {
  const snapshot: PromotionTask = { ...task, logs: [...task.logs] };
  for (const fn of promotionListeners) {
    try {
      fn({ type, task: snapshot });
    } catch {
      // ignore closed SSE listener
    }
  }
}

function appendTaskLog(task: PromotionTask, text: string, phase?: PromotionPhase) {
  if (phase) task.phase = phase;
  task.statusMessage = text;
  task.logs.push({ at: nowIso(), text });
  if (task.logs.length > 80) task.logs.shift();
  notifyTask('task_update', task);
}

export function subscribePromotionTasks(
  fn: (event: { type: string; task: PromotionTask }) => void
): () => void {
  promotionListeners.add(fn);
  return () => {
    promotionListeners.delete(fn);
  };
}

export function listPromotionTasks(): PromotionTask[] {
  return Array.from(promotionTasks.values())
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 12);
}

/**
 * On startup, any proposal stuck in 'promoting' from a previous server crash/restart
 * has no live worker left — recover it safely back to 'pending'.
 */
export function recoverOrphanedPromotingProposals(): number {
  const db = getDb();
  const res = db
    .query("UPDATE evolution_proposals SET status = 'pending' WHERE status = 'promoting'")
    .run();
  return res.changes;
}

export function getSkillOverview() {
  const registry = readSkillsRegistry();
  return registry.skills.map((skill) => {
    const files: Array<{ relPath: string; lines: number; bytes: number }> = [];
    if (fs.existsSync(skill.path)) {
      const walk = (dir: string, prefix = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue;
          const full = path.join(dir, entry.name);
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (entry.isFile()) {
            const content = fs.readFileSync(full, 'utf8');
            files.push({
              relPath: rel,
              lines: content.split('\n').length,
              bytes: Buffer.byteLength(content, 'utf8'),
            });
          }
        }
      };
      walk(skill.path);
    }
    const totalLines = files.reduce((acc, f) => acc + f.lines, 0);
    return {
      ...skill,
      exists: fs.existsSync(skill.path),
      files,
      totalLines,
    };
  });
}

export function listEvolutionProposals(status?: string): EvolutionProposalRow[] {
  const db = getDb();
  if (status && status !== 'all') {
    return db
      .query<EvolutionProposalRow, [string]>(
        'SELECT * FROM evolution_proposals WHERE status = ? ORDER BY created_at DESC'
      )
      .all(status);
  }
  return db
    .query<EvolutionProposalRow, []>(
      'SELECT * FROM evolution_proposals ORDER BY CASE status WHEN "promoting" THEN 0 WHEN "pending" THEN 1 ELSE 2 END, created_at DESC'
    )
    .all();
}

export function pickFastSkillModel(requestedModelId?: string): string {
  const models = readSkillsRegistry().models || [];
  if (requestedModelId && requestedModelId.trim()) {
    return requestedModelId.trim();
  }
  return models.find((m) => m.recommended)?.id || models[0]?.id || 'default';
}

export function createManualProposal(input: {
  skillId: string;
  sourceSlug?: string;
  title: string;
  blindSpot: string;
  evidence?: string;
  targetLayer: string;
  targetFile: string;
  proposedChange: string;
  antiBloatNote?: string;
}): EvolutionProposalRow {
  const registry = readSkillsRegistry();
  const allowedSkillIds = new Set(registry.skills.map((s) => s.id));
  if (!input.skillId || !allowedSkillIds.has(input.skillId)) {
    throw new Error(
      `无效的 Skill ID「${input.skillId || '空'}」，允许范围：${Array.from(allowedSkillIds).join(', ')}`
    );
  }
  const cleanTargetFile = (input.targetFile || 'SKILL.md').trim();
  if (!cleanTargetFile || cleanTargetFile.includes('..') || path.isAbsolute(cleanTargetFile)) {
    throw new Error('无效的目标文件路径');
  }

  const db = getDb();
  const id = `evo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  db.query(
    `INSERT INTO evolution_proposals (
      id, skill_id, source_slug, title, blind_spot, evidence,
      target_layer, target_file, proposed_change, anti_bloat_note, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    id,
    input.skillId,
    input.sourceSlug ?? null,
    input.title,
    input.blindSpot,
    input.evidence ?? null,
    input.targetLayer,
    cleanTargetFile,
    input.proposedChange,
    input.antiBloatNote ?? null,
    nowIso()
  );
  return db
    .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
    .get(id)!;
}

export function dismissProposal(id: string): EvolutionProposalRow {
  const db = getDb();
  db.query(
    'UPDATE evolution_proposals SET status = ?, resolved_at = ? WHERE id = ?'
  ).run('dismissed', nowIso(), id);
  return db
    .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
    .get(id)!;
}

function enqueueSkillWork<T>(skillId: string, runner: () => Promise<T>): Promise<T> {
  const prev = skillQueues.get(skillId) || Promise.resolve();
  const resultPromise = prev.catch(() => {}).then(runner);
  const tail = resultPromise
    .then(
      () => {},
      () => {}
    )
    .finally(() => {
      if (skillQueues.get(skillId) === tail) {
        skillQueues.delete(skillId);
      }
    });
  skillQueues.set(skillId, tail);
  return resultPromise;
}

async function runAgySkillMerge(
  task: PromotionTask,
  skillDir: string,
  backupLabel: string,
  prompt: string
) {
  const db = getDb();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = assertInside(
    BACKUPS_DIR,
    path.join(BACKUPS_DIR, `${task.skillId}-${backupLabel}-${stamp}`)
  );

  appendTaskLog(task, '① 正在创建全局 Skill 完整备份快照…', 'backing_up');
  copyDir(skillDir, backupPath);
  task.backupPath = backupPath;

  for (const pid of task.proposalIds) {
    db.query("UPDATE evolution_proposals SET status = 'promoting', backup_path = ? WHERE id = ?").run(
      backupPath,
      pid
    );
  }
  const modelDisplay =
    !task.modelId || task.modelId === 'default' ? '默认可用模型' : task.modelId;
  appendTaskLog(task, `② 已备份至 ${path.basename(backupPath)}，启动 agy (${modelDisplay}) 读取规则…`, 'running');

  try {
    const agyArgs = ['--no-server'];
    if (task.modelId && task.modelId !== 'default') {
      agyArgs.push('--model', task.modelId);
    }
    agyArgs.push(
      '--dangerously-skip-permissions',
      '--output-format',
      'stream-json',
      '--print-timeout',
      '8m',
      '-p',
      prompt
    );
    const proc = Bun.spawn([resolveAgyBin() || AGY_BIN, ...agyArgs], {
        cwd: skillDir,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, PATH: buildAugmentedPath() },
      }
    );

    const stderrChunks: string[] = [];
    const stderrTask = (async () => {
      const reader = proc.stderr.getReader();
      const dec = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const txt = dec.decode(value, { stream: true });
        if (txt.trim()) stderrChunks.push(txt.trim());
      }
    })();

    let finalStatus = 'UNKNOWN';
    let finalError = '';
    let seenTools = 0;
    const loggedSteps = new Set<string>();

    const stdoutTask = (async () => {
      const reader = proc.stdout.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.event === 'init') {
              appendTaskLog(task, `③ agy 会话已建立（${ev.init?.model || task.modelId}），正在读取 Skill 文档…`, 'running');
            } else if (ev.event === 'step_update') {
              const su = ev.step_update || {};
              const stepKey = String(su.step_index ?? '');
              const toolName = su.tool_name || su.tool_call?.name;
              if (toolName && (su.state === 'ACTIVE' || su.state === 'DONE')) {
                const dedupeKey = `tool:${stepKey}:${toolName}`;
                if (!loggedSteps.has(dedupeKey)) {
                  loggedSteps.add(dedupeKey);
                  seenTools += 1;
                  const label =
                    /edit|replace|write/i.test(toolName)
                      ? `正在防膨胀精修写入 Skill 文档（${toolName}）…`
                      : /read|view|list|grep|find/i.test(toolName)
                        ? `正在阅读并比对现有手册条文（${toolName}）…`
                        : `正在执行步骤：${toolName}…`;
                  appendTaskLog(task, label, 'running');
                }
              } else if (
                (su.step_type === 'thinking' || su.step_type === 'planner_thought') &&
                su.state === 'ACTIVE'
              ) {
                const dedupeKey = `think:${stepKey}`;
                if (!loggedSteps.has(dedupeKey)) {
                  loggedSteps.add(dedupeKey);
                  appendTaskLog(
                    task,
                    seenTools === 0
                      ? '正在分析提案共性与防膨胀落点…'
                      : '正在校验新旧条文冲突与去重…',
                    'running'
                  );
                }
              } else if (su.step_type === 'agent_response' && su.state === 'ACTIVE' && seenTools > 0) {
                const dedupeKey = `resp:${stepKey}`;
                if (!loggedSteps.has(dedupeKey)) {
                  loggedSteps.add(dedupeKey);
                  appendTaskLog(task, '正在整理精炼变更摘要…', 'running');
                }
              }
            } else if (ev.event === 'result') {
              const res = ev.result || {};
              finalStatus = res.status || 'UNKNOWN';
              finalError = res.error || '';
              if (res.duration_seconds) {
                appendTaskLog(
                  task,
                  `agy 执行结束（耗时 ${Number(res.duration_seconds).toFixed(1)}s），正在生成真实文件 Diff…`,
                  'diffing'
                );
              }
            }
          } catch {
            // ignore non-JSON progress lines
          }
        }
      }
    })();

    await Promise.all([stdoutTask, stderrTask]);
    const exitCode = await proc.exited;

    if (exitCode !== 0 || finalStatus === 'ERROR') {
      fs.rmSync(skillDir, { recursive: true, force: true });
      copyDir(backupPath, skillDir);
      for (const pid of task.proposalIds) {
        db.query("UPDATE evolution_proposals SET status = 'pending' WHERE id = ?").run(pid);
      }
      const errMsg = finalError || stderrChunks.join('\n') || `agy 退出码 ${exitCode}`;
      task.error = `执行失败（已自动还原备份）：${errMsg}`;
      task.finishedAt = nowIso();
      appendTaskLog(task, task.error, 'failed');
      return;
    }

    appendTaskLog(task, '④ 正在比对备份快照并生成 unified diff…', 'diffing');
    const diffProc = Bun.spawn(['diff', '-ruN', backupPath, skillDir], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const diffText = (await new Response(diffProc.stdout).text()) || '（无文件差异）';
    await diffProc.exited;

    const now = nowIso();
    for (const pid of task.proposalIds) {
      db.query(
        "UPDATE evolution_proposals SET status = 'promoted', diff_text = ?, backup_path = ?, resolved_at = ? WHERE id = ?"
      ).run(diffText, backupPath, now, pid);
    }

    const added = diffText.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
    const removed = diffText.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
    task.diffText = diffText;
    task.promotedCount = task.proposalIds.length;
    task.finishedAt = now;
    appendTaskLog(
      task,
      `已完成防膨胀收录（+${added} / -${removed} 行，合并 ${task.proposalIds.length} 条提案，已同步生效于全局 Skill）`,
      'completed'
    );
  } catch (err) {
    fs.rmSync(skillDir, { recursive: true, force: true });
    copyDir(backupPath, skillDir);
    for (const pid of task.proposalIds) {
      db.query("UPDATE evolution_proposals SET status = 'pending' WHERE id = ?").run(pid);
    }
    task.error = `异常中止（已自动还原备份）：${err instanceof Error ? err.message : String(err)}`;
    task.finishedAt = nowIso();
    appendTaskLog(task, task.error, 'failed');
  }
}

export function startPromoteProposal(
  id: string,
  modelId?: string
): PromotionTask {
  const db = getDb();
  const proposal = db
    .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
    .get(id);
  if (!proposal) throw new Error('进化提案不存在');
  if (proposal.status !== 'pending') {
    throw new Error(`当前状态为 ${proposal.status}，无法重复晋升`);
  }

  const skillDir = assertInside(SKILLS_ROOT, path.join(SKILLS_ROOT, proposal.skill_id));
  if (!fs.existsSync(skillDir)) {
    throw new Error(`目标 Skill 目录不存在: ${skillDir}`);
  }

  const resolvedModelId = pickFastSkillModel(modelId);
  const isBusy = skillQueues.has(proposal.skill_id);
  const taskId = `evotask_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const task: PromotionTask = {
    taskId,
    clusterId: null,
    proposalIds: [proposal.id],
    skillId: proposal.skill_id,
    title: proposal.title,
    modelId: resolvedModelId,
    phase: 'queued',
    statusMessage: isBusy
      ? `排队中：等待上一个 ${proposal.skill_id} 合并任务完成（防并发覆写）…`
      : '已入队，准备创建备份快照…',
    logs: [
      {
        at: nowIso(),
        text: isBusy
          ? `进入 ${proposal.skill_id} 串行安全队列等待执行`
          : '任务已创建，即将开始备份与合并',
      },
    ],
    startedAt: nowIso(),
    finishedAt: null,
    diffText: null,
    backupPath: null,
    error: null,
    promotedCount: 0,
  };

  db.query("UPDATE evolution_proposals SET status = 'promoting' WHERE id = ?").run(id);
  promotionTasks.set(taskId, task);
  notifyTask('task_created', task);

  const protocolPath = path.join(skillDir, 'references', 'evolution-protocol.md');
  const protocolNote = fs.existsSync(protocolPath)
    ? `请严格遵循 ${protocolPath} 的第 4 步「防膨胀自洁（Anti-Bloat Check）」。`
    : '请严格执行去重与冲突消解，禁止只增不减造成规范臃肿。';

  const prompt = [
    `你正在执行 Meon Studio 批准的 Skill 自我进化晋升任务（目标 Skill：${proposal.skill_id}，目录：${skillDir}）。`,
    protocolNote,
    `【已批准进化提案】`,
    `- 标题：${proposal.title}`,
    `- 探测到的盲区：${proposal.blind_spot}`,
    proposal.evidence ? `- 实测作品证据：${proposal.evidence}` : '',
    `- 归属层级：${proposal.target_layer}`,
    `- 建议目标文件：${proposal.target_file}`,
    `- 提炼出的规则/改动：${proposal.proposed_change}`,
    proposal.anti_bloat_note ? `- 防膨胀合并提示：${proposal.anti_bloat_note}` : '',
    `要求：只修改 ${skillDir} 内的相关文档或脚本；优先合并、精炼或覆写过时条文而非机械堆砌；完成后用中文简述改了哪些文件以及去重/合并了什么。`,
  ]
    .filter(Boolean)
    .join('\n');

  enqueueSkillWork(proposal.skill_id, () =>
    runAgySkillMerge(task, skillDir, `single-${proposal.id.slice(-6)}`, prompt)
  );

  return task;
}

export async function rollbackProposal(id: string): Promise<EvolutionProposalRow> {
  const db = getDb();
  const initial = db
    .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
    .get(id);
  if (!initial) throw new Error('进化提案不存在');
  if (!initial.backup_path || !fs.existsSync(initial.backup_path)) {
    throw new Error('找不到对应的备份快照，无法回滚');
  }

  const skillDir = assertInside(SKILLS_ROOT, path.join(SKILLS_ROOT, initial.skill_id));

  return enqueueSkillWork(initial.skill_id, async () => {
    const proposal = db
      .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
      .get(id);
    if (!proposal) throw new Error('进化提案不存在');
    if (!proposal.backup_path || !fs.existsSync(proposal.backup_path)) {
      throw new Error('找不到对应的备份快照，无法回滚');
    }

    fs.rmSync(skillDir, { recursive: true, force: true });
    copyDir(proposal.backup_path, skillDir);

    const now = nowIso();
    if (proposal.resolved_at) {
      db.query(
        `UPDATE evolution_proposals
         SET status = 'rolled_back', resolved_at = ?
         WHERE skill_id = ? AND (
           backup_path = ?
           OR (status = 'promoted' AND resolved_at IS NOT NULL AND resolved_at >= ?)
         )`
      ).run(now, proposal.skill_id, proposal.backup_path, proposal.resolved_at);
    } else {
      db.query(
        "UPDATE evolution_proposals SET status = 'rolled_back', resolved_at = ? WHERE skill_id = ? AND backup_path = ?"
      ).run(now, proposal.skill_id, proposal.backup_path);
    }

    return db
      .query<EvolutionProposalRow, [string]>('SELECT * FROM evolution_proposals WHERE id = ?')
      .get(id)!;
  });
}

export interface EvolutionCluster {
  clusterId: string;
  tier: 'must' | 'optional' | 'skip';
  tierLabel: string;
  skillId: string;
  targetFile: string;
  plainTitle: string;
  problemPlain: string;
  withoutIt: string;
  withIt: string;
  hitCount: number;
  sourceSlugs: string[];
  memberIds: string[];
  members: Array<{ id: string; sourceSlug: string | null; title: string; targetFile: string }>;
  mergedDirective: string;
}

interface ClusterRule {
  id: string;
  skillId: string;
  targetFile: string;
  plainTitle: string;
  problemPlain: string;
  withoutIt: string;
  withIt: string;
  mergedDirective: string;
  minMustHits: number;
  match: (p: EvolutionProposalRow) => boolean;
}

const CLUSTER_RULES: ClusterRule[] = [
  {
    id: 'mastergo-mg-unpack',
    skillId: 'meon-portfolio-case',
    targetFile: 'references/input-mode-design-only.md',
    plainTitle: '直接拆解 MasterGo (.mg) 源文件',
    problemPlain: '以前 Skill 只认识 Figma (.fig) 和 Sketch，遇到 MasterGo 导出的 .mg 文件时只能让你手动去软件里导图。',
    withoutIt: '下次再丢 .mg 文件进来，Agent 还会卡住或漏掉原图和画板文案。',
    withIt: '直接把 .mg 当 ZIP 只读解包，自动取出高清 UI 图和中文策略文案，不用手动导出。',
    mergedDirective:
      '在 input-mode-design-only.md 的源文件无损拆包通道中新增第 5 条「MasterGo (.mg) 只读拆包」：说明 .mg 本质为 ZIP 容器，可直接提取 meta.json 封面、images/* 原图及 document 内 UTF-8 中文文本，无需依赖客户端导出。',
    minMustHits: 2,
    match: (p) => /\.mg|mastergo/i.test(`${p.title} ${p.blind_spot} ${p.proposed_change}`),
  },
  {
    id: 'code-product-input-mode',
    skillId: 'meon-portfolio-case',
    targetFile: 'references/input-mode-code-product.md',
    plainTitle: '支持「自研代码 / 开源工具」作为第三类输入源',
    problemPlain: '以前 Skill 默认素材只有“设计稿”和“提案 PPT”，但你 2026 年自研了很多 Swift/Web/Chrome 插件代码项目，套旧模板容易写偏或编造仓库链接。',
    withoutIt: '整理自研工具或开源项目时，容易漏掉真实版本号/开源协议，或者把代码项目写成干巴巴的纯截图。',
    withIt: '自动从 README、版本文件和源码提炼产品架构与真实协议，还能把核心算法直接搬成可交互体验装置。',
    mergedDirective:
      '在 SKILL.md Step 0 增加第 3 类输入通道「代码产品 / 开源工具（code-product）」，并新增精简手册 references/input-mode-code-product.md：规范如何如实读取版本号/许可证（无公开仓库不编造 URL）、避免泄露本地设备序列号/邮箱、并用零依赖核心逻辑沙盒替代纯截图堆砌。',
    minMustHits: 2,
    match: (p) =>
      p.skill_id === 'meon-portfolio-case' &&
      /(code-product|开源代码|开源轨道|monorepo|前端原型仓库|浏览器扩展|开源.*许可证|代码产品)/i.test(
        `${p.title} ${p.target_file} ${p.blind_spot}`
      ),
  },
  {
    id: 'competitor-watermark-nda-filter',
    skillId: 'meon-portfolio-case',
    targetFile: 'references/input-mode-design-only.md',
    plainTitle: '自动拦截竞品参考图、水印样张与敏感信息',
    problemPlain: '历史设计稿和商业提案里经常夹着竞品截图、Shutterstock 水印图、测试账号或保密页眉。',
    withoutIt: '批量转化时容易把别人家产品截图或带水印/敏感数字的图混进你的作品集页面。',
    withIt: '选图阶段强制剔除竞品参考、水印图、情绪板废图与测试账号，商业联名项自动加节选披露并检查脱敏边界。',
    mergedDirective:
      '在 input-mode-design-only.md 与 input-mode-deck-and-docs.md 的选图去噪规则中合并增补一条「污染与隐私强拦截」：显式剔除设计稿内嵌的第三方竞品截图、版权水印样张、过程情绪板与测试账号/门店编码 PII，商业合作/NDA 提案强制核验脱敏边界与节选声明。',
    minMustHits: 2,
    match: (p) =>
      /(竞品|水印|pii|测试账号|nda|保密|情绪板|污染|防火墙|版权)/i.test(
        `${p.title} ${p.blind_spot} ${p.proposed_change}`
      ),
  },
  {
    id: 'keynote-pdf-deep-extract',
    skillId: 'meon-portfolio-case',
    targetFile: 'references/input-mode-deck-and-docs.md',
    plainTitle: '升级 Keynote (.key) 与无字矢量 PDF 的防漏提炼',
    problemPlain: '老项目只有 .key 没转 PDF，或者 PDF 里有纯图形无文字定稿页/异常黑边，普通抽样很容易漏掉最精华的那几页。',
    withoutIt: '整理老提案时可能漏采核心 Logo 成稿页或 Keynote 里的隐藏原图与文字。',
    withIt: '明确 .key 联合读取幻灯片缩略图 + 内嵌原图 + IWA 文本，PDF 遇纯图形页自动补采并裁掉异常黑边。',
    mergedDirective:
      '精炼更新 references/input-mode-deck-and-docs.md 的解包条款：1）.key 联合提取 Data/st-*.jpg 缩略图、高分内嵌媒体与 IWA 文本；2）PDF 若遇纯图形无文本定稿页须目检补采，并自动检测裁除页边异常黑条/透明通道异常。',
    minMustHits: 2,
    match: (p) =>
      /(keynote|iwork|\.key|iwa|无文本|纯图形|smask|子集字体|转曲|黑边)/i.test(
        `${p.title} ${p.blind_spot} ${p.proposed_change}`
      ),
  },
  {
    id: 'concept-poc-no-metrics-mode',
    skillId: 'meon-portfolio-case',
    targetFile: 'references/branch-experience.md',
    plainTitle: '明确「早期概念 / POC / 零截图提案」的诚实展示范式',
    problemPlain: '不少项目只是前期竞标、概念比稿、体验诊断或纯 V0.1 战略定义，本身就没有上线截图和业务数据。',
    withoutIt: 'AI 容易强行套“上线改版前后”模板，或因为没界面截图显得内容发空。',
    withIt: '按项目真实阶段诚实定位：概念/诊断稿用问题切片、交互状态机和架构对比自证，不虚构上线指标。',
    mergedDirective:
      '在 references/branch-experience.md 合并增补一小节「概念比稿 / POC / 体验诊断子模式」：无终稿界面或业务数据时，诚实标注项目阶段，改以现状问题切片、交互状态机推演与多方案对比装置呈现设计判断，绝不强套上线增长话术。',
    minMustHits: 3,
    match: (p) =>
      /(poc|概念|零截图|无终稿|体验诊断|无业务数据|待甄别|needs-triage|视觉实态)/i.test(
        `${p.title} ${p.blind_spot} ${p.proposed_change}`
      ),
  },
  {
    id: 'vibe-hybrid-sandbox-ui',
    skillId: 'meon-ui-ux',
    targetFile: 'references/canvas-ai-and-mobile.md',
    plainTitle: '为 Vibe 互动实验页补充「上画布 + 下长文」混合骨架',
    problemPlain: '现有 meon-ui-ux 工作台规范假设画布锁死全屏，但作品集里的 Vibe 互动实验既要首屏直接能玩，又要往下滑能看原理。',
    withoutIt: '下次做可把玩的微交互案例时，页面要么滚不动、要么画布被挤变形。',
    withIt: '定好首屏定高 520–620px 可操作画布 + 下方 H2 原理叙事的混合布局与滑块防卡顿规则。',
    mergedDirective:
      '在 meon-ui-ux 的 references/canvas-ai-and-mobile.md 中精简补充一节「混合互动展示页（Operate 沙盒 + Read 叙事）」：首屏可把玩画布定高 520–620px、顶栏锚定下方 H2 章节，并限定前端像素运算的尺寸上限与 rAF 节流。',
    minMustHits: 2,
    match: (p) =>
      p.skill_id === 'meon-ui-ux' &&
      !/(intake-extract|抽帧|预解包)/i.test(`${p.title} ${p.target_file}`),
  },
  {
    id: 'studio-tooling-not-skill',
    skillId: 'meon-portfolio-case',
    targetFile: 'scripts/preflight-qa.py',
    plainTitle: '工作台自身脚本优化项（不属于 Skill 规则）',
    problemPlain: '这些提案聊的是 Meon Studio 批量提取脚本的抽图细节（如多目录抽样比例、排除抽帧目录等），不是写文章的 Skill 规则。',
    withoutIt: '不放进 Skill 完全没影响，反而能防止把工程脚本细节塞进 AI 提示词里造成臃肿。',
    withIt: '建议直接忽略出 Skill 收件箱，后续真需要时改工作台脚本即可。',
    mergedDirective: '仅作参考，不建议并入全局 Skill 文档。',
    minMustHits: 999,
    match: (p) =>
      /(intake-extract|预解包.*漏|抽样均衡|抽帧目录|preflight-qa\.py)/i.test(
        `${p.title} ${p.target_file} ${p.blind_spot}`
      ),
  },
];

export function buildEvolutionDigest(): {
  totalPending: number;
  clusters: EvolutionCluster[];
  counts: { must: number; optional: number; skip: number };
  activeTasks: PromotionTask[];
} {
  const pending = listEvolutionProposals('pending');
  const buckets = new Map<string, { rule: ClusterRule; rows: EvolutionProposalRow[] }>();
  const unmatched: EvolutionProposalRow[] = [];

  for (const row of pending) {
    const rule = CLUSTER_RULES.find((r) => r.skillId === row.skill_id && r.match(row));
    if (rule) {
      let b = buckets.get(rule.id);
      if (!b) {
        b = { rule, rows: [] };
        buckets.set(rule.id, b);
      }
      b.rows.push(row);
    } else {
      unmatched.push(row);
    }
  }

  const clusters: EvolutionCluster[] = [];

  for (const { rule, rows } of buckets.values()) {
    const slugs = Array.from(new Set(rows.map((r) => r.source_slug).filter(Boolean) as string[]));
    const tier: 'must' | 'optional' | 'skip' =
      rule.id === 'studio-tooling-not-skill'
        ? 'skip'
        : slugs.length >= rule.minMustHits
          ? 'must'
          : 'optional';

    clusters.push({
      clusterId: rule.id,
      tier,
      tierLabel:
        tier === 'must' ? '强烈建议收录' : tier === 'optional' ? '可选增强' : '建议忽略 · 防膨胀',
      skillId: rule.skillId,
      targetFile: rule.targetFile,
      plainTitle: rule.plainTitle,
      problemPlain: rule.problemPlain,
      withoutIt: rule.withoutIt,
      withIt: rule.withIt,
      hitCount: rows.length,
      sourceSlugs: slugs,
      memberIds: rows.map((r) => r.id),
      members: rows.map((r) => ({
        id: r.id,
        sourceSlug: r.source_slug,
        title: r.title,
        targetFile: r.target_file,
      })),
      mergedDirective: rule.mergedDirective,
    });
  }

  if (unmatched.length > 0) {
    const dynamicGroups = new Map<string, EvolutionProposalRow[]>();
    for (const row of unmatched) {
      const targetFile = (row.target_file || 'SKILL.md').trim() || 'SKILL.md';
      const groupKey = `${row.skill_id}::${targetFile}`;
      let list = dynamicGroups.get(groupKey);
      if (!list) {
        list = [];
        dynamicGroups.set(groupKey, list);
      }
      list.push(row);
    }

    for (const [groupKey, rows] of dynamicGroups.entries()) {
      const first = rows[0];
      const targetFile = (first.target_file || 'SKILL.md').trim() || 'SKILL.md';
      const slugs = Array.from(
        new Set(rows.map((r) => r.source_slug).filter(Boolean) as string[])
      );
      const hash = crypto.createHash('sha1').update(groupKey).digest('hex').slice(0, 8);
      const clusterId = `dyn-${first.skill_id}-${hash}`;
      const plainTitle =
        rows.length === 1 ? first.title : `${targetFile} 规则优化（${rows.length} 条）`;
      const problemPlain =
        rows.length === 1
          ? first.blind_spot
          : rows
              .map((r) => r.blind_spot)
              .filter(Boolean)
              .slice(0, 3)
              .join('；');
      const mergedDirective =
        rows.length === 1
          ? first.proposed_change
          : rows.map((r, idx) => `${idx + 1}. ${r.title}：${r.proposed_change}`).join('\n');

      clusters.push({
        clusterId,
        tier: 'optional',
        tierLabel: '可选增强',
        skillId: first.skill_id,
        targetFile,
        plainTitle,
        problemPlain: problemPlain || '来自项目实测提炼的新增规则建议。',
        withoutIt: '下次遇到同类场景时，AI 可能重复踩坑或需要人工二次修订。',
        withIt: `将这 ${rows.length} 条实测经验精炼收录至 ${targetFile}，后续生成自动生效。`,
        hitCount: rows.length,
        sourceSlugs: slugs,
        memberIds: rows.map((r) => r.id),
        members: rows.map((r) => ({
          id: r.id,
          sourceSlug: r.source_slug,
          title: r.title,
          targetFile: r.target_file,
        })),
        mergedDirective,
      });
    }
  }

  const tierOrder = { must: 0, optional: 1, skip: 2 };
  clusters.sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier] || b.hitCount - a.hitCount);

  return {
    totalPending: pending.length,
    clusters,
    counts: {
      must: clusters.filter((c) => c.tier === 'must').length,
      optional: clusters.filter((c) => c.tier === 'optional').length,
      skip: clusters.filter((c) => c.tier === 'skip').length,
    },
    activeTasks: listPromotionTasks(),
  };
}

export function dismissProposalIds(ids: string[]): number {
  const db = getDb();
  const now = nowIso();
  let count = 0;
  for (const id of ids) {
    const res = db
      .query(
        "UPDATE evolution_proposals SET status = 'dismissed', resolved_at = ? WHERE id = ? AND status = 'pending'"
      )
      .run(now, id);
    count += res.changes;
  }
  return count;
}

export function startPromoteCluster(
  clusterId: string,
  modelId?: string
): PromotionTask {
  const digest = buildEvolutionDigest();
  const cluster = digest.clusters.find((c) => c.clusterId === clusterId);
  if (!cluster || cluster.memberIds.length === 0) {
    throw new Error('该进化决策主题下已无待处理提案');
  }

  const skillDir = assertInside(SKILLS_ROOT, path.join(SKILLS_ROOT, cluster.skillId));
  if (!fs.existsSync(skillDir)) {
    throw new Error(`目标 Skill 目录不存在: ${skillDir}`);
  }

  const db = getDb();
  const resolvedModelId = pickFastSkillModel(modelId);
  const isBusy = skillQueues.has(cluster.skillId);
  const taskId = `evotask_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const task: PromotionTask = {
    taskId,
    clusterId: cluster.clusterId,
    proposalIds: [...cluster.memberIds],
    skillId: cluster.skillId,
    title: cluster.plainTitle,
    modelId: resolvedModelId,
    phase: 'queued',
    statusMessage: isBusy
      ? `排队中：等待上一个 ${cluster.skillId} 合并任务完成（防并发冲突）…`
      : '已入队，准备创建备份快照…',
    logs: [
      {
        at: nowIso(),
        text: isBusy
          ? `进入 ${cluster.skillId} 串行安全队列（聚合 ${cluster.memberIds.length} 条提案）`
          : `任务已创建（聚合 ${cluster.memberIds.length} 条提案），即将备份并合并`,
      },
    ],
    startedAt: nowIso(),
    finishedAt: null,
    diffText: null,
    backupPath: null,
    error: null,
    promotedCount: 0,
  };

  for (const mid of cluster.memberIds) {
    db.query("UPDATE evolution_proposals SET status = 'promoting' WHERE id = ?").run(mid);
  }
  promotionTasks.set(taskId, task);
  notifyTask('task_created', task);

  const protocolPath = path.join(skillDir, 'references', 'evolution-protocol.md');
  const protocolNote = fs.existsSync(protocolPath)
    ? `请严格遵循 ${protocolPath} 的第 4 步「防膨胀自洁（Anti-Bloat Check）」。`
    : '请严格执行去重与冲突消解，禁止只增不减造成规范臃肿。';

  const memberSummary = cluster.members
    .slice(0, 8)
    .map((m, i) => `${i + 1}. [${m.sourceSlug || '-'}] ${m.title}`)
    .join('\n');

  const prompt = [
    `你正在执行 Meon Studio 批准的批量聚合 Skill 进化任务（目标 Skill：${cluster.skillId}，目录：${skillDir}）。`,
    protocolNote,
    `【已批准聚合主题】${cluster.plainTitle}（由 ${cluster.hitCount} 条真实项目实测共性聚合）`,
    `【合并落地指引】${cluster.mergedDirective}`,
    `【建议目标文件】${cluster.targetFile}`,
    `【覆盖的实测案例提案】\n${memberSummary}`,
    `要求：只修改 ${skillDir} 内的对应文档，将上述共性提炼为精炼、无重复、可执行的短条文（绝对避免冗长堆砌）；完成后简述改动与去重结果。`,
  ].join('\n\n');

  enqueueSkillWork(cluster.skillId, () =>
    runAgySkillMerge(task, skillDir, `cluster-${cluster.clusterId}`, prompt)
  );

  return task;
}
