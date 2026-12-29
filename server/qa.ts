import fs from 'node:fs';
import path from 'node:path';
import { CURATOR_QA_SCRIPT, buildAugmentedPath } from './config';
import {
  FrontmatterSchema,
  getItemDir,
  parseMdx,
  type CollectionType,
} from './schema';
import { getDb, nowIso } from './db';

export interface QaReport {
  passed: boolean;
  checkedAt: string;
  schemaErrors: string[];
  scriptIssues: string[];
  warnings: string[];
}

export async function runItemQa(
  collection: CollectionType,
  slug: string,
  overrideDir?: string
): Promise<QaReport> {
  const itemDir = overrideDir ?? getItemDir(collection, slug);
  const schemaErrors: string[] = [];
  const scriptIssues: string[] = [];
  const warnings: string[] = [];

  const mdxPath = path.join(itemDir, 'index.mdx');
  if (!fs.existsSync(mdxPath)) {
    schemaErrors.push('缺少 index.mdx 内容文件');
  } else {
    const raw = fs.readFileSync(mdxPath, 'utf8');
    const { data, body, parseError } = parseMdx(raw);
    if (parseError) {
      schemaErrors.push(parseError);
    }
    const parsed = FrontmatterSchema.safeParse({
      ...data,
      collection: data.collection ?? collection,
      slug: data.slug ?? slug,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        schemaErrors.push(`${issue.path.join('.') || 'frontmatter'}: ${issue.message}`);
      }
    } else {
      if (collection === 'works') {
        if (!parsed.data.taxonomy) warnings.push('尚未归类，可在内容树拖拽归入分类');
        if (!parsed.data.affiliate) warnings.push('建议补充 affiliate（项目关联方）');
      }
      if (collection === 'vibe') {
        const entry = parsed.data.vibe?.entry ?? 'index.html';
        if (!fs.existsSync(path.join(itemDir, entry))) {
          schemaErrors.push(`vibe 入口文件不存在: ${entry}`);
        }
      }
      if (collection === 'opensource' && !parsed.data.opensource?.releaseStatus) {
        warnings.push('建议设置 opensource.releaseStatus');
      }
    }
    if (body.trim().length < 20) {
      warnings.push('正文内容较短（< 20 字）');
    }
    // Verify local ./assets/ references inside MDX
    const assetMatches = Array.from(new Set(raw.match(/\.\/assets\/[A-Za-z0-9._-]+/g) || []));
    for (const rel of assetMatches) {
      if (!fs.existsSync(path.join(itemDir, rel))) {
        schemaErrors.push(`MDX 引用了缺失资产: ${rel}`);
      }
    }
  }

  // Run meon-portfolio-case preflight-qa.py when index.html exists on works
  const htmlPath = path.join(itemDir, 'index.html');
  if (collection === 'works' && fs.existsSync(htmlPath) && fs.existsSync(CURATOR_QA_SCRIPT)) {
    const QA_SCRIPT_TIMEOUT_MS = 30_000;
    const proc = Bun.spawn(['python3', CURATOR_QA_SCRIPT, itemDir], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, PATH: buildAugmentedPath() },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, QA_SCRIPT_TIMEOUT_MS);

    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]).finally(() => clearTimeout(timer));

    if (timedOut) {
      scriptIssues.push('preflight-qa.py 执行超时（超过 30 秒），已自动中止');
    } else if (code !== 0) {
      const lines = `${stdout}\n${stderr}`
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('FAIL:'));
      for (const line of lines) {
        scriptIssues.push(line.replace(/^\s*-\s*/, ''));
      }
      if (scriptIssues.length === 0) {
        scriptIssues.push(`preflight-qa.py 退出码 ${code}`);
      }
    }
  } else if (collection === 'works' && !fs.existsSync(htmlPath)) {
    warnings.push('尚未生成独立交互预览页 index.html（不影响 MDX 正文编辑）');
  }

  // Static secret check for vibe code bundles
  if (collection === 'vibe' && fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    if (/(AIza[0-9A-Za-z\-_]{35}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})/.test(html)) {
      scriptIssues.push('检测到疑似硬编码 API Key / Token，禁止入库');
    }
  }

  const report: QaReport = {
    passed: schemaErrors.length === 0 && scriptIssues.length === 0,
    checkedAt: nowIso(),
    schemaErrors,
    scriptIssues,
    warnings,
  };

  if (!overrideDir) {
    const db = getDb();
    db.query(
      'UPDATE items SET qa_passed = ?, qa_report_json = ?, updated_at = ? WHERE collection = ? AND slug = ?'
    ).run(report.passed ? 1 : 0, JSON.stringify(report), nowIso(), collection, slug);
  }

  return report;
}
