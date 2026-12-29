import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AGY_BIN,
  JOBS_DIR,
  SCHEMA_DIR,
  SKILLS_ROOT,
  assertInside,
  buildAugmentedPath,
  ensureRuntimeDirs,
  isInsideNas,
  readSkillsRegistry,
  resolveAgyBin,
} from './config';
import { getDb, getItemBySlug, nowIso, updateIntakeQueueStatus, upsertItem, type JobRow } from './db';
import {
  FrontmatterSchema,
  getItemDir,
  normalizeTaxonomy,
  parseMdx,
  scanItemAssets,
  serializeMdx,
  slugify,
  type CollectionType,
  type ItemStatus,
} from './schema';
import { runItemQa } from './qa';

type JobListener = (event: { type: string; data: unknown }) => void;

const jobListeners = new Map<string, Set<JobListener>>();
const runningProcs = new Map<string, ReturnType<typeof Bun.spawn>>();
const revisePrevStatus = new Map<
  string,
  { collection: CollectionType; slug: string; prevStatus: ItemStatus }
>();
const jobQueueIds = new Map<string, string>();

const MAX_SANDBOX_BYTES = 250 * 1024 * 1024; // 250MB safety cap per job sandbox

export function recoverOrphanedJobs(): { recoveredJobs: number; recoveredItems: number } {
  const db = getDb();
  const now = nowIso();
  const jobRes = db
    .query(
      `UPDATE jobs
       SET status = 'failed',
           error_text = COALESCE(error_text, '服务重启中断，任务已自动标记失败'),
           finished_at = ?
       WHERE status IN ('queued', 'running')`
    )
    .run(now);
  const itemRes = db
    .query(
      `UPDATE items
       SET status = 'in_review', updated_at = ?
       WHERE status IN ('generating', 'revising')`
    )
    .run(now);
  return { recoveredJobs: jobRes.changes, recoveredItems: itemRes.changes };
}

function restoreReviseItemStatus(jobId: string) {
  const info = revisePrevStatus.get(jobId);
  if (!info) return;
  revisePrevStatus.delete(jobId);
  const db = getDb();
  db.query(
    "UPDATE items SET status = ?, updated_at = ? WHERE collection = ? AND slug = ? AND status = 'revising'"
  ).run(info.prevStatus, nowIso(), info.collection, info.slug);
}

export function subscribeJob(jobId: string, fn: JobListener): () => void {
  let set = jobListeners.get(jobId);
  if (!set) {
    set = new Set();
    jobListeners.set(jobId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) jobListeners.delete(jobId);
  };
}

function emitJobEvent(jobId: string, eventType: string, payload: unknown) {
  const db = getDb();
  const createdAt = nowIso();
  const res = db
    .query(
      'INSERT INTO job_events (job_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(jobId, eventType, JSON.stringify(payload), createdAt);
  const id = Number(res.lastInsertRowid);

  const listeners = jobListeners.get(jobId);
  if (listeners) {
    for (const fn of listeners) {
      try {
        fn({ type: eventType, data: { id, eventType, payload, createdAt } });
      } catch {
        // ignore closed listener
      }
    }
  }
}

async function copySourceReadonly(
  srcPath: string,
  destDir: string,
  destName?: string
): Promise<{ filesCopied: number; totalBytes: number }> {
  const resolved = path.resolve(srcPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`素材路径不存在: ${resolved}`);
  }
  await fs.promises.mkdir(destDir, { recursive: true });

  let filesCopied = 0;
  let totalBytes = 0;
  const visitedDirs = new Set<string>();

  async function walk(curSrc: string, curDest: string, isRoot: boolean) {
    const lstat = await fs.promises.lstat(curSrc);
    if (lstat.isSymbolicLink()) {
      if (!isRoot) return; // Skip nested symlinks to prevent loops and sandbox escapes
      const real = await fs.promises.realpath(curSrc);
      const targetStat = await fs.promises.stat(real);
      if (targetStat.isDirectory()) {
        if (visitedDirs.has(real)) return;
        visitedDirs.add(real);
        await fs.promises.mkdir(curDest, { recursive: true });
        for (const entry of await fs.promises.readdir(real)) {
          await walk(path.join(real, entry), path.join(curDest, entry), false);
        }
        return;
      }
      if (targetStat.isFile()) {
        if (totalBytes + targetStat.size > MAX_SANDBOX_BYTES) {
          throw new Error('单个任务拷入素材超过 250MB 上限，请精简目录或选择子文件夹');
        }
        await fs.promises.mkdir(path.dirname(curDest), { recursive: true });
        await fs.promises.copyFile(real, curDest);
        filesCopied += 1;
        totalBytes += targetStat.size;
      }
      return;
    }

    if (lstat.isFile()) {
      const base = path.basename(curSrc);
      if (base.startsWith('.') || base === 'Thumbs.db') return;
      if (totalBytes + lstat.size > MAX_SANDBOX_BYTES) {
        throw new Error('单个任务拷入素材超过 250MB 上限，请精简目录或选择子文件夹');
      }
      await fs.promises.mkdir(path.dirname(curDest), { recursive: true });
      await fs.promises.copyFile(curSrc, curDest);
      filesCopied += 1;
      totalBytes += lstat.size;
      return;
    }

    if (lstat.isDirectory()) {
      const base = path.basename(curSrc);
      if (!isRoot && (base === '.git' || base === 'node_modules' || base === '__MACOSX')) return;
      const real = await fs.promises.realpath(curSrc);
      if (visitedDirs.has(real)) return;
      visitedDirs.add(real);
      await fs.promises.mkdir(curDest, { recursive: true });
      for (const entry of await fs.promises.readdir(curSrc)) {
        await walk(path.join(curSrc, entry), path.join(curDest, entry), false);
      }
    }
  }

  const targetLeaf = destName || path.basename(resolved);
  const safeDest = assertInside(destDir, path.join(destDir, targetLeaf));
  await walk(resolved, safeDest, true);

  return { filesCopied, totalBytes };
}

function copyDirRecursive(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

export interface StartJobInput {
  kind: 'create' | 'revise';
  collection: CollectionType;
  targetSlug?: string;
  queueItemId?: string;
  skillId?: string;
  modelId?: string;
  prompt: string;
  sourcePath?: string;
  uploadedFiles?: Array<{ name: string; data: Uint8Array }>;
  resumeConversation?: boolean;
}

export function startAgentJob(input: StartJobInput): JobRow {
  ensureRuntimeDirs();
  const db = getDb();
  const registry = readSkillsRegistry();
  const jobId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const jobDir = assertInside(JOBS_DIR, path.join(JOBS_DIR, jobId));
  const inputDir = path.join(jobDir, 'input');
  const workspaceDir = path.join(jobDir, 'workspace');
  fs.mkdirSync(inputDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  const defaultSkill =
    registry.skills.find((s) => s.collections.includes(input.collection))?.id ?? null;
  const skillId = input.skillId || defaultSkill;
  const modelId = input.modelId || registry.models.find((m) => m.recommended)?.id || 'default';

  let existingConversationId: string | null = null;
  if (input.kind === 'revise' && input.targetSlug) {
    const item = getItemBySlug(input.collection, input.targetSlug);
    if (!item) {
      throw new Error(`未找到待修订内容: ${input.collection}/${input.targetSlug}`);
    }
    const itemDir = getItemDir(input.collection, input.targetSlug);
    copyDirRecursive(itemDir, path.join(workspaceDir, input.targetSlug));
    if (input.resumeConversation && item.last_conversation_id) {
      existingConversationId = item.last_conversation_id;
    }
    const prevStatus: ItemStatus =
      item.status === 'revising' || item.status === 'generating' ? 'in_review' : item.status;
    revisePrevStatus.set(jobId, {
      collection: input.collection,
      slug: input.targetSlug,
      prevStatus,
    });
    db.query('UPDATE items SET status = ?, updated_at = ? WHERE id = ?').run(
      'revising',
      nowIso(),
      item.id
    );
  }

  let uploadInfo = '';
  if (input.uploadedFiles && input.uploadedFiles.length > 0) {
    let uploadedBytes = 0;
    const usedNames = new Set<string>();
    for (let i = 0; i < input.uploadedFiles.length; i++) {
      const f = input.uploadedFiles[i];
      uploadedBytes += f.data.byteLength;
      if (uploadedBytes > MAX_SANDBOX_BYTES) {
        if (revisePrevStatus.has(jobId)) restoreReviseItemStatus(jobId);
        throw new Error('上传文件总大小超过 250MB 上限，请精简后再提交');
      }
      let safeName =
        path.basename(f.name).replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, '_') || `file-${i + 1}`;
      if (safeName.startsWith('.')) safeName = `file_${safeName}`;
      if (usedNames.has(safeName)) {
        safeName = `${String(i + 1).padStart(2, '0')}-${safeName}`;
      }
      usedNames.add(safeName);
      const destFile = assertInside(inputDir, path.join(inputDir, safeName));
      fs.writeFileSync(destFile, f.data);
    }
    uploadInfo = `已接收 ${input.uploadedFiles.length} 个上传文件至 ${inputDir}`;
  }

  const now = nowIso();
  db.query(
    `INSERT INTO jobs (
      id, kind, collection, target_slug, skill_id, model_id, prompt, source_path,
      status, conversation_id, workspace_dir, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`
  ).run(
    jobId,
    input.kind,
    input.collection,
    input.targetSlug ?? null,
    skillId,
    modelId,
    input.prompt,
    input.sourcePath ?? null,
    existingConversationId,
    workspaceDir,
    now
  );

  if (uploadInfo) {
    emitJobEvent(jobId, 'system', { message: uploadInfo });
  }

  if (input.queueItemId) {
    jobQueueIds.set(jobId, input.queueItemId);
    updateIntakeQueueStatus(input.queueItemId, 'translating');
  }

  const job = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(jobId)!;
  void executeJobAsync(job, inputDir, existingConversationId, input.queueItemId);
  return job;
}

function buildAgentPrompt(job: JobRow, inputDir: string): string {
  const registry = readSkillsRegistry();
  const skill = registry.skills.find((s) => s.id === job.skill_id);
  const skillHint = skill
    ? `请先读取并严格遵循技能手册：${path.join(skill.path, 'SKILL.md')}（如需自进化判定，参考 ${skill.evolutionProtocol ?? '对应手册'}）。`
    : '';

  const outputTarget =
    job.kind === 'revise' && job.target_slug
      ? `请在当前工作目录的 ./${job.target_slug}/ 目录内完成定点修订（保留未要求改动的资产与结构）。`
      : `请在当前工作目录内以语义化英文 kebab-case 命名创建一个子目录 ./<slug>/，在其中输出完整产物：index.mdx（符合统一 Frontmatter 规范，包含 collection: "${job.collection}"、slug、title、summary、tags 等）${job.collection === 'works' ? '、独立交互预览页 index.html 与精裁 ./assets/*' : job.collection === 'vibe' ? ' 与独立可运行的 index.html 代码作品' : ''}。`;

  const evolutionInstruction = `
【Skill 自我进化协议（严格只提议、不直接改全局 Skill）】
- 本次任务禁止直接修改 ${SKILLS_ROOT} 下的任何文件。
- 如果本次素材或需求暴露出当前 Skill 未覆盖的新盲区（如新硬件形态、新交互范式、新源文件解析法或防雷规则），请先在本次产物中“就地试炼”出最优实现，再把提炼出的进化建议填入最终 JSON 输出的 evolutionProposals 数组中（无盲区则返回空数组 []）。`;

  return [
    `你正在由 Meon Studio 本地 Agent-CMS 工作台调度执行 [${job.kind === 'revise' ? '二次修订' : '新建编排'}] 任务（轨道：${job.collection}）。`,
    skillHint,
    `只读输入素材目录（如非空）：${inputDir}。严禁访问或写入原始 NAS 目录。`,
    outputTarget,
    `用户需求与指令：\n${job.prompt}`,
    evolutionInstruction,
    `最终回复必须严格遵守 --json-schema 指定的 JSON 结构，不要输出多余包裹说明。`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function executeJobAsync(
  job: JobRow,
  inputDir: string,
  resumeConvId: string | null,
  queueItemId?: string
) {
  const db = getDb();
  const workspaceDir = job.workspace_dir!;
  const resultSchemaPath = path.join(SCHEMA_DIR, 'agy-result.schema.json');

  db.query('UPDATE jobs SET status = ?, started_at = ? WHERE id = ?').run(
    'running',
    nowIso(),
    job.id
  );
  emitJobEvent(job.id, 'status', { status: 'running', model: job.model_id, skillId: job.skill_id });

  let finalConversationId = resumeConvId || '';
  let finalResponseText = '';
  let finalUsage: unknown = null;
  let finalStatus = 'UNKNOWN';
  let finalError = '';

  try {
    // Perform readonly source copy asynchronously inside job runner so POST /api/jobs never blocks
    if (job.source_path && job.source_path.trim()) {
      const rawPaths = job.source_path
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const baseCounts = new Map<string, number>();
      for (const p of rawPaths) {
        const b = path.basename(path.resolve(p));
        baseCounts.set(b, (baseCounts.get(b) || 0) + 1);
      }
      const existingNames = new Set(fs.readdirSync(inputDir));
      const msgs: string[] = [];
      for (let i = 0; i < rawPaths.length; i++) {
        const p = rawPaths[i];
        const base = path.basename(path.resolve(p));
        const needsPrefix = (baseCounts.get(base) || 0) > 1 || existingNames.has(base);
        const targetName = needsPrefix ? `${String(i + 1).padStart(2, '0')}-${base}` : base;
        existingNames.add(targetName);
        const nasTag = isInsideNas(p) ? '（NAS 只读源单向拷贝）' : '';
        const stats = await copySourceReadonly(p, inputDir, targetName);
        msgs.push(
          `已从 ${p} 只读拷贝 ${stats.filesCopied} 个文件（${(stats.totalBytes / 1024 / 1024).toFixed(2)} MB）${nasTag}`
        );
      }
      if (msgs.length > 0) {
        emitJobEvent(job.id, 'system', { message: msgs.join('；') });
      }
    }

    // Check if cancelled while copying source files
    const preSpawnJob = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(job.id);
    if (preSpawnJob?.status === 'cancelled') {
      restoreReviseItemStatus(job.id);
      jobQueueIds.delete(job.id);
      if (queueItemId) updateIntakeQueueStatus(queueItemId, 'pending');
      return;
    }

    const fullPrompt = buildAgentPrompt(job, inputDir);

    const args: string[] = ['--no-server'];
    if (job.model_id && job.model_id !== 'default') {
      args.push('--model', job.model_id);
    }
    args.push(
      '--dangerously-skip-permissions',
      '--sandbox',
      '--output-format',
      'stream-json',
      '--json-schema',
      resultSchemaPath,
      '--add-dir',
      inputDir,
      '--print-timeout',
      '15m'
    );

    if (resumeConvId) {
      args.push('--conversation', resumeConvId);
    }
    args.push('-p', fullPrompt);

    const modelDisplay =
      !job.model_id || job.model_id === 'default' ? '默认可用模型' : job.model_id;
    emitJobEvent(job.id, 'system', {
      message: `启动 agy CLI（模型：${modelDisplay}${resumeConvId ? `，续接会话 ${resumeConvId.slice(0, 8)}` : ''}）`,
    });

    const proc = Bun.spawn([resolveAgyBin() || AGY_BIN, ...args], {
      cwd: workspaceDir,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, PATH: buildAugmentedPath() },
    });
    runningProcs.set(job.id, proc);

    const stderrChunks: string[] = [];
    const stderrTask = (async () => {
      const reader = proc.stderr.getReader();
      const dec = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = dec.decode(value, { stream: true });
        stderrChunks.push(text);
        if (text.trim()) {
          emitJobEvent(job.id, 'stderr', { text: text.trim() });
        }
      }
    })();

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
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const ev = JSON.parse(trimmed);
            if (ev.conversation_id) finalConversationId = ev.conversation_id;
            if (ev.event === 'init') {
              emitJobEvent(job.id, 'init', {
                conversationId: ev.conversation_id,
                model: ev.init?.model,
                permissionMode: ev.init?.permission_mode,
              });
            } else if (ev.event === 'step_update') {
              const su = ev.step_update || {};
              if (su.conversation_id) finalConversationId = su.conversation_id;
              emitJobEvent(job.id, 'step_update', {
                stepIndex: su.step_index,
                state: su.state,
                stepType: su.step_type,
                textDelta: su.text_delta || '',
                toolName: su.tool_name || su.tool_call?.name,
                durationSeconds: su.duration_seconds,
              });
            } else if (ev.event === 'result') {
              const res = ev.result || {};
              if (res.conversation_id) finalConversationId = res.conversation_id;
              finalStatus = res.status || 'UNKNOWN';
              finalResponseText = res.response || '';
              finalError = res.error || '';
              finalUsage = res.usage || null;
              emitJobEvent(job.id, 'result', {
                status: finalStatus,
                conversationId: finalConversationId,
                durationSeconds: res.duration_seconds,
                numTurns: res.num_turns,
                usage: finalUsage,
                error: finalError,
              });
            } else {
              emitJobEvent(job.id, 'raw', ev);
            }
          } catch {
            emitJobEvent(job.id, 'stdout', { text: trimmed });
          }
        }
      }
    })();

    await Promise.all([stdoutTask, stderrTask]);
    const exitCode = await proc.exited;
    runningProcs.delete(job.id);

    // Check if cancelled externally
    const curJob = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(job.id);
    if (curJob?.status === 'cancelled') {
      restoreReviseItemStatus(job.id);
      jobQueueIds.delete(job.id);
      if (queueItemId) updateIntakeQueueStatus(queueItemId, 'pending');
      return;
    }

    if (exitCode !== 0 || finalStatus === 'ERROR') {
      restoreReviseItemStatus(job.id);
      jobQueueIds.delete(job.id);
      if (queueItemId) updateIntakeQueueStatus(queueItemId, 'pending');
      const errMsg = finalError || stderrChunks.join('\n').trim() || `agy 退出码 ${exitCode}`;
      db.query(
        'UPDATE jobs SET status = ?, conversation_id = ?, error_text = ?, usage_json = ?, finished_at = ? WHERE id = ?'
      ).run('failed', finalConversationId || null, errMsg, JSON.stringify(finalUsage), nowIso(), job.id);
      emitJobEvent(job.id, 'status', { status: 'failed', error: errMsg });
      return;
    }

    // Parse structured JSON response
    let parsedResult: {
      slug?: string;
      collection?: CollectionType;
      title?: string;
      summary?: string;
      filesChanged?: string[];
      qaNotes?: string[];
      evolutionProposals?: Array<{
        title: string;
        blindSpot: string;
        evidenceFromWork?: string;
        targetLayer: string;
        targetFile: string;
        proposedChange: string;
        antiBloatNote?: string;
      }>;
    } = {};

    try {
      const cleaned = finalResponseText
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/```\s*$/, '');
      parsedResult = JSON.parse(cleaned);
    } catch {
      emitJobEvent(job.id, 'system', {
        message: 'Agent 返回非严格 JSON，将自动扫描工作区产物目录',
      });
    }

    // Locate produced item directory in workspace
    const collection = (parsedResult.collection || job.collection || 'works') as CollectionType;
    let detectedSlug = job.target_slug || parsedResult.slug || '';
    const subdirs = fs
      .readdirSync(workspaceDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);

    let sourceItemDir =
      detectedSlug && fs.existsSync(path.join(workspaceDir, detectedSlug))
        ? path.join(workspaceDir, detectedSlug)
        : subdirs.length === 1
          ? path.join(workspaceDir, subdirs[0])
          : fs.existsSync(path.join(workspaceDir, 'index.mdx'))
            ? workspaceDir
            : '';

    if (!sourceItemDir || !fs.existsSync(path.join(sourceItemDir, 'index.mdx'))) {
      restoreReviseItemStatus(job.id);
      jobQueueIds.delete(job.id);
      const errMsg = '任务已完成但未在工作区检测到 index.mdx 产物，请查看日志排查。';
      db.query(
        'UPDATE jobs SET status = ?, conversation_id = ?, result_json = ?, error_text = ?, usage_json = ?, finished_at = ? WHERE id = ?'
      ).run(
        'failed',
        finalConversationId || null,
        JSON.stringify(parsedResult),
        errMsg,
        JSON.stringify(finalUsage),
        nowIso(),
        job.id
      );
      if (queueItemId) updateIntakeQueueStatus(queueItemId, 'pending');
      emitJobEvent(job.id, 'status', { status: 'failed', error: errMsg });
      return;
    }

    const rawMdx = fs.readFileSync(path.join(sourceItemDir, 'index.mdx'), 'utf8');
    const { data, body } = parseMdx(rawMdx);
    let slug = slugify(String(data.slug || detectedSlug || path.basename(sourceItemDir))) || `item-${Date.now()}`;

    // Prevent `create` jobs from silently overwriting an existing article with the same slug
    if (job.kind === 'create') {
      const baseSlug = slug;
      let suffix = 2;
      while (
        getItemBySlug(collection, slug) ||
        fs.existsSync(getItemDir(collection, slug))
      ) {
        slug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }
      if (slug !== baseSlug) {
        emitJobEvent(job.id, 'system', {
          message: `Slug「${baseSlug}」已存在，自动调整为「${slug}」以避免覆盖已有条目`,
        });
      }
    }

    // Normalize and validate frontmatter
    const normalizedFm = FrontmatterSchema.safeParse({
      ...data,
      collection,
      slug,
      taxonomy: normalizeTaxonomy(typeof data.taxonomy === 'string' ? data.taxonomy : undefined),
      affiliate:
        (typeof data.affiliate === 'string' ? data.affiliate : undefined) ||
        (typeof data.client === 'string' ? data.client : undefined),
      date:
        (typeof data.date === 'string' ? data.date : undefined) ||
        (typeof data.dateRange === 'string' ? data.dateRange : undefined),
    });

    if (normalizedFm.success) {
      fs.writeFileSync(
        path.join(sourceItemDir, 'index.mdx'),
        serializeMdx(normalizedFm.data, body),
        'utf8'
      );
    }

    // Run QA gate on workspace directory BEFORE installing
    emitJobEvent(job.id, 'system', { message: '正在执行 Schema 与 preflight-qa.py 门禁检验…' });
    const qaReport = await runItemQa(collection, slug, sourceItemDir);

    // Install into SSOT content directory (backup previous version if revising)
    const destDir = getItemDir(collection, slug);
    if (fs.existsSync(destDir)) {
      const backupDir = path.join(JOBS_DIR, job.id, 'prev-backup');
      copyDirRecursive(destDir, backupDir);
      fs.rmSync(destDir, { recursive: true, force: true });
    }
    copyDirRecursive(sourceItemDir, destDir);

    const assets = scanItemAssets(destDir);
    const hasHtml = fs.existsSync(path.join(destDir, 'index.html'));
    const finalStatusItem = qaReport.passed ? 'in_review' : 'qa_failed';

    const fm = normalizedFm.success ? normalizedFm.data : null;
    revisePrevStatus.delete(job.id);
    jobQueueIds.delete(job.id);
    upsertItem({
      id: getItemBySlug(collection, slug)?.id || crypto.randomUUID(),
      collection,
      slug,
      title: fm?.title || String(data.title || parsedResult.title || slug),
      subtitle: fm?.subtitle || null,
      taxonomy: fm?.taxonomy || null,
      affiliate: fm?.affiliate || null,
      date_label: fm?.date || null,
      summary: fm?.summary || String(data.summary || parsedResult.summary || '待补充摘要'),
      tags: fm?.tags || [],
      legacySlugs: fm?.legacySlugs || [],
      relations: fm?.relations || [],
      extra: {
        queueId: queueItemId || undefined,
        disclosure: fm?.disclosure,
        featured: fm?.featured,
        subMode: fm?.subMode,
        role: fm?.role,
        outcome: fm?.outcome,
        stage: fm?.stage,
        series: fm?.series,
        brandTokens: fm?.brandTokens,
        vibe: fm?.vibe,
        opensource: fm?.opensource,
        article: fm?.article,
      },
      status: finalStatusItem,
      hasPreview: hasHtml,
      previewEntry: hasHtml ? 'index.html' : null,
      assetCount: assets.length,
      qaPassed: qaReport.passed,
      qaReport,
      lastConversationId: finalConversationId || null,
      sourceOrigin: queueItemId ? `queue:${queueItemId}` : job.source_path || 'agent-intake',
    });

    if (queueItemId) {
      updateIntakeQueueStatus(queueItemId, 'converted', { collection, slug });
    }

    // Record Skill Evolution Proposals if any!
    const proposals = parsedResult.evolutionProposals || [];
    if (proposals.length > 0 && job.skill_id) {
      for (const p of proposals) {
        const pid = `evo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        db.query(
          `INSERT INTO evolution_proposals (
            id, skill_id, job_id, source_slug, title, blind_spot, evidence,
            target_layer, target_file, proposed_change, anti_bloat_note, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
        ).run(
          pid,
          job.skill_id,
          job.id,
          slug,
          p.title,
          p.blindSpot,
          p.evidenceFromWork || null,
          p.targetLayer,
          p.targetFile,
          p.proposedChange,
          p.antiBloatNote || null,
          nowIso()
        );
      }
      emitJobEvent(job.id, 'system', {
        message: `捕获 ${proposals.length} 条 Skill 自我进化提案，已送入「Skill 进化」审阅收件箱`,
      });
    }

    const jobFinalStatus = qaReport.passed ? 'completed' : 'qa_failed';
    db.query(
      `UPDATE jobs SET
        target_slug = ?, status = ?, conversation_id = ?, result_json = ?,
        usage_json = ?, finished_at = ?
       WHERE id = ?`
    ).run(
      slug,
      jobFinalStatus,
      finalConversationId || null,
      JSON.stringify({ ...parsedResult, slug, collection, qaReport }),
      JSON.stringify(finalUsage),
      nowIso(),
      job.id
    );
    emitJobEvent(job.id, 'status', {
      status: jobFinalStatus,
      slug,
      collection,
      qaPassed: qaReport.passed,
      evolutionProposalsCount: proposals.length,
    });
  } catch (err) {
    runningProcs.delete(job.id);
    restoreReviseItemStatus(job.id);
    jobQueueIds.delete(job.id);
    if (queueItemId) updateIntakeQueueStatus(queueItemId, 'pending');
    const errMsg = err instanceof Error ? err.message : String(err);
    db.query('UPDATE jobs SET status = ?, error_text = ?, finished_at = ? WHERE id = ?').run(
      'failed',
      errMsg,
      nowIso(),
      job.id
    );
    emitJobEvent(job.id, 'status', { status: 'failed', error: errMsg });
  }
}

export function cancelJob(jobId: string): boolean {
  const db = getDb();
  const job = db.query<JobRow, [string]>('SELECT * FROM jobs WHERE id = ?').get(jobId);
  const proc = runningProcs.get(jobId);
  db.query('UPDATE jobs SET status = ?, finished_at = ? WHERE id = ?').run(
    'cancelled',
    nowIso(),
    jobId
  );

  if (revisePrevStatus.has(jobId)) {
    restoreReviseItemStatus(jobId);
  } else if (job?.kind === 'revise' && job.collection && job.target_slug) {
    db.query(
      "UPDATE items SET status = 'in_review', updated_at = ? WHERE collection = ? AND slug = ? AND status = 'revising'"
    ).run(nowIso(), job.collection, job.target_slug);
  }

  const queueId = jobQueueIds.get(jobId);
  if (queueId) {
    jobQueueIds.delete(jobId);
    updateIntakeQueueStatus(queueId, 'pending');
  }

  if (proc) {
    try {
      proc.kill();
    } catch {
      // ignore
    }
    runningProcs.delete(jobId);
    emitJobEvent(jobId, 'status', { status: 'cancelled' });
    return true;
  }

  emitJobEvent(jobId, 'status', { status: 'cancelled' });
  return false;
}
