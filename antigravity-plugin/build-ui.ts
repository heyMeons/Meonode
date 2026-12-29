import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'dist');
fs.mkdirSync(outDir, { recursive: true });

const built = await Bun.build({
  entrypoints: [path.join(__dirname, 'app.ts')],
  target: 'browser',
  format: 'esm',
  minify: true,
});

if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}

const jsBundle = await built.outputs[0].text();

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Meon Studio</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--color-background-primary, #f7f7f8);
      color: var(--color-text-primary, #18181b);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif);
      font-size: 13px;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    .host-bar {
      height: 36px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 12px;
      background: var(--color-background-secondary, #ffffff);
      border-bottom: 1px solid var(--color-border-primary, rgba(0, 0, 0, 0.08));
    }
    .host-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .host-title {
      font-weight: 600;
      font-size: 12.5px;
      letter-spacing: -0.01em;
    }
    .host-meta {
      font-size: 11.5px;
      color: var(--color-text-secondary, #6b7280);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .dot-running { background: #16a34a; }
    .dot-starting, .dot-stopping {
      background: #d97706;
      animation: pulse 1.2s ease-in-out infinite;
    }
    .dot-stopped { background: #9ca3af; }
    .dot-error { background: #dc2626; }
    @keyframes pulse {
      0%, 100% { opacity: 0.35; }
      50% { opacity: 1; }
    }
    .host-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .btn {
      appearance: none;
      border: 1px solid transparent;
      border-radius: 6px;
      height: 24px;
      padding: 0 9px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
    }
    .btn-lg {
      height: 34px;
      padding: 0 16px;
      font-size: 13px;
      border-radius: 8px;
    }
    .btn-ghost {
      background: transparent;
      color: var(--color-text-secondary, #52525b);
      border-color: var(--color-border-primary, rgba(0, 0, 0, 0.1));
    }
    .btn-ghost:hover {
      background: var(--color-background-tertiary, rgba(0, 0, 0, 0.05));
      color: var(--color-text-primary, #18181b);
    }
    .btn-danger {
      background: transparent;
      color: var(--color-text-danger, #dc2626);
      border-color: rgba(220, 38, 38, 0.28);
    }
    .btn-danger:hover {
      background: rgba(220, 38, 38, 0.08);
    }
    .btn-primary {
      background: #2563eb;
      color: #ffffff;
      border-color: #2563eb;
    }
    .btn-primary:hover {
      background: #1d4ed8;
    }
    .viewport {
      flex: 1;
      min-height: 0;
      width: 100%;
      position: relative;
      background: var(--color-background-primary, #f7f7f8);
    }
    .studio-frame {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: var(--color-background-primary, #f7f7f8);
    }
    .empty-state {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 32px;
      gap: 10px;
    }
    .empty-title {
      font-size: 16px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .empty-desc {
      max-width: 420px;
      font-size: 13px;
      line-height: 1.6;
      color: var(--color-text-secondary, #6b7280);
      white-space: pre-wrap;
    }
    .empty-actions {
      margin-top: 8px;
    }
    .badge-stopped, .badge-error {
      font-size: 11.5px;
      font-weight: 500;
      padding: 3px 10px;
      border-radius: 999px;
    }
    .badge-stopped {
      background: var(--color-background-tertiary, rgba(0, 0, 0, 0.06));
      color: var(--color-text-secondary, #52525b);
    }
    .badge-error {
      background: rgba(220, 38, 38, 0.1);
      color: #dc2626;
    }
    .spinner {
      width: 22px;
      height: 22px;
      border: 2px solid var(--color-border-primary, rgba(0, 0, 0, 0.14));
      border-top-color: #2563eb;
      border-radius: 50%;
      animation: spin 0.75s linear infinite;
      margin-bottom: 4px;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <div class="shell">
    <div class="host-bar">
      <div class="host-left">
        <span id="status-dot" class="dot dot-starting"></span>
        <span class="host-title">Meon Studio</span>
        <span id="status-meta" class="host-meta">按需启动中…</span>
      </div>
      <div id="host-actions" class="host-actions"></div>
    </div>
    <div id="viewport" class="viewport"></div>
  </div>
  <script type="module">${jsBundle.replace(/<\/script>/gi, '<\\/script>')}</script>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, 'app.html'), html, 'utf8');
console.log(`Built dist/app.html (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`);
