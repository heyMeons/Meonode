import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface StudioState {
  status: 'starting' | 'running' | 'stopping' | 'stopped' | 'error';
  url: string;
  port: number;
  pid: number | null;
  totalItems?: number;
  pendingEvolutionCount?: number;
  message?: string;
}

const DEFAULT_URL = 'http://127.0.0.1:4390';

let state: StudioState = {
  status: 'starting',
  url: DEFAULT_URL,
  port: 4390,
  pid: null,
  message: '正在连接 Meon Studio 本地工作台…',
};

let receivedToolPayload = false;
let iframeMountedUrl: string | null = null;
let teardownNotified = false;

const app = new App({ name: 'Meon Studio', version: '0.1.0' }, {});

const $dot = document.getElementById('status-dot')!;
const $meta = document.getElementById('status-meta')!;
const $actions = document.getElementById('host-actions')!;
const $viewport = document.getElementById('viewport')!;

function render() {
  $dot.className = `dot dot-${state.status}`;

  if (state.status === 'running') {
    const parts = [`127.0.0.1:${state.port}`];
    if (state.pid) parts.push(`PID ${state.pid}`);
    if (typeof state.totalItems === 'number' && state.totalItems > 0) {
      parts.push(`${state.totalItems} 篇`);
    }
    $meta.textContent = parts.join(' · ');
  } else if (state.status === 'starting') {
    $meta.textContent = '按需启动中…';
  } else if (state.status === 'stopping') {
    $meta.textContent = '正在释放后台进程…';
  } else if (state.status === 'stopped') {
    $meta.textContent = '后台服务已关闭 · 0 内存占用';
  } else {
    $meta.textContent = '连接异常';
  }

  // Render right-side compact host bar actions
  $actions.innerHTML = '';

  if (state.status === 'running') {
    const reloadBtn = makeBtn('刷新', 'btn-ghost', () => {
      const frame = document.getElementById('studio-frame') as HTMLIFrameElement | null;
      if (frame) frame.src = `${state.url}/?t=${Date.now()}`;
    });
    const openBtn = makeBtn('外部浏览器', 'btn-ghost', () => {
      void app.openLink({ url: `${state.url}/` }).catch(() => {
        window.open(`${state.url}/`, '_blank', 'noopener,noreferrer');
      });
    });
    const stopBtn = makeBtn('关闭后台服务', 'btn-danger', () => {
      void handleStop();
    });
    $actions.append(reloadBtn, openBtn, stopBtn);
  } else if (state.status === 'stopped' || state.status === 'error') {
    const startBtn = makeBtn('启动工作台', 'btn-primary', () => {
      void handleStart();
    });
    $actions.append(startBtn);
  }

  // Render main viewport without unnecessarily tearing down a live iframe
  if (state.status === 'running') {
    if (iframeMountedUrl !== state.url || !document.getElementById('studio-frame')) {
      iframeMountedUrl = state.url;
      $viewport.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.id = 'studio-frame';
      iframe.className = 'studio-frame';
      iframe.src = `${state.url}/`;
      iframe.title = 'Meon Studio';
      iframe.setAttribute('allow', 'clipboard-read; clipboard-write');
      $viewport.appendChild(iframe);
    }
    return;
  }

  iframeMountedUrl = null;
  if (state.status === 'starting' || state.status === 'stopping') {
    $viewport.innerHTML = `
      <div class="empty-state">
        <div class="spinner"></div>
        <div class="empty-title">${
          state.status === 'starting' ? '正在按需启动 Meon Studio' : '正在关闭 Meon Studio 后台服务'
        }</div>
        <div class="empty-desc">${escapeHtml(
          state.message || (state.status === 'starting' ? '首次启动约需 1 秒，请稍候…' : '正在释放本地 4390 端口…')
        )}</div>
      </div>
    `;
    return;
  }

  if (state.status === 'stopped') {
    $viewport.innerHTML = `
      <div class="empty-state">
        <div class="badge-stopped">已休眠 · 端口 ${state.port} 已释放</div>
        <div class="empty-title">Meon Studio 后台服务已关闭</div>
        <div class="empty-desc">本地 Bun 服务进程已安全退出，不再常驻占用内存或端口。需要继续编排内容、审阅文章或管理 Skill 进化时，点击下方按钮即可瞬间拉起。</div>
        <div class="empty-actions">
          <button id="center-start-btn" class="btn btn-primary btn-lg" type="button">启动 Meon Studio</button>
        </div>
      </div>
    `;
    document.getElementById('center-start-btn')?.addEventListener('click', () => {
      void handleStart();
    });
    return;
  }

  $viewport.innerHTML = `
    <div class="empty-state">
      <div class="badge-error">启动失败</div>
      <div class="empty-title">无法连接到本地 Meon Studio</div>
      <div class="empty-desc">${escapeHtml(state.message || '请确认 MEON_STUDIO_DIR 指向的 Meon Studio 目录可访问后重试。')}</div>
      <div class="empty-actions">
        <button id="center-retry-btn" class="btn btn-primary btn-lg" type="button">重新启动</button>
      </div>
    </div>
  `;
  document.getElementById('center-retry-btn')?.addEventListener('click', () => {
    void handleStart();
  });
}

function makeBtn(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn ${cls}`;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function applyStructuredResult(sc: Record<string, unknown> | undefined) {
  if (!sc) return;
  const st = sc.status;
  if (st === 'running') {
    teardownNotified = false;
    state = {
      status: 'running',
      url: typeof sc.url === 'string' ? sc.url : DEFAULT_URL,
      port: typeof sc.port === 'number' ? sc.port : 4390,
      pid: typeof sc.pid === 'number' ? sc.pid : null,
      totalItems: typeof sc.totalItems === 'number' ? sc.totalItems : undefined,
      pendingEvolutionCount:
        typeof sc.pendingEvolutionCount === 'number' ? sc.pendingEvolutionCount : undefined,
    };
    render();
  } else if (st === 'stopped') {
    state = {
      status: 'stopped',
      url: typeof sc.url === 'string' ? sc.url : DEFAULT_URL,
      port: typeof sc.port === 'number' ? sc.port : 4390,
      pid: null,
    };
    render();
  }
}

async function handleStart() {
  state = { ...state, status: 'starting', message: '正在按需拉起本地 4390 服务…' };
  render();
  try {
    const res = await app.callServerTool({ name: 'start_meon_studio', arguments: {} });
    if (res.isError) {
      throw new Error(extractText(res) || '启动失败');
    }
    applyStructuredResult(res.structuredContent as Record<string, unknown> | undefined);
  } catch (err) {
    state = {
      ...state,
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    render();
  }
}

async function handleStop() {
  state = { ...state, status: 'stopping', message: '正在向 Meon Studio 发送停止信号…' };
  render();
  try {
    const res = await app.callServerTool({ name: 'stop_meon_studio', arguments: {} });
    if (res.isError) {
      throw new Error(extractText(res) || '关闭失败');
    }
    applyStructuredResult(res.structuredContent as Record<string, unknown> | undefined);
  } catch (err) {
    state = {
      ...state,
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    render();
  }
}

function extractText(res: { content?: Array<{ type?: string; text?: string }> }): string {
  return (res.content || [])
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}

function notifyHostTeardown(source: string): Promise<void> {
  if (teardownNotified || state.status !== 'running') return Promise.resolve();
  teardownNotified = true;
  return app
    .callServerTool({ name: 'notify_meon_studio_teardown', arguments: { source } })
    .then(() => undefined)
    .catch(() => undefined);
}

// Register handlers BEFORE connect()
app.onteardown = async () => {
  await Promise.race([
    notifyHostTeardown('onteardown'),
    new Promise((resolve) => setTimeout(resolve, 400)),
  ]);
  return {};
};

window.addEventListener('pagehide', () => {
  void notifyHostTeardown('pagehide');
});

window.addEventListener('message', (event: MessageEvent) => {
  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(state.url || DEFAULT_URL).origin;
  } catch {
    allowedOrigin = new URL(DEFAULT_URL).origin;
  }
  if (event.origin !== allowedOrigin) return;

  const data = event.data as { type?: unknown; url?: unknown; reqId?: unknown } | null;
  if (
    !data ||
    data.type !== 'meon-studio-open-link' ||
    typeof data.url !== 'string' ||
    !/^https?:\/\//i.test(data.url)
  ) {
    return;
  }

  try {
    (event.source as Window | null)?.postMessage(
      { type: 'meon-studio-open-link-ack', reqId: data.reqId },
      event.origin
    );
  } catch {
    // ignore postMessage errors
  }

  const targetUrl = data.url;
  void app.openLink({ url: targetUrl }).catch(() => {
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  });
});

app.ontoolinput = () => {
  receivedToolPayload = true;
  if (state.status !== 'running') {
    state = { ...state, status: 'starting', message: '正在检查并启动 Meon Studio 本地服务…' };
    render();
  }
};

app.ontoolresult = (result) => {
  receivedToolPayload = true;
  if (result.isError) {
    state = {
      ...state,
      status: 'error',
      message: extractText(result) || '打开 Meon Studio 失败',
    };
    render();
    return;
  }
  applyStructuredResult(result.structuredContent as Record<string, unknown> | undefined);
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

render();

await app.connect();
const ctx = app.getHostContext();
if (ctx?.theme) applyDocumentTheme(ctx.theme);
if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

// Fallback if host rendered resource without immediate tool payload
setTimeout(() => {
  if (!receivedToolPayload && state.status === 'starting') {
    void app
      .callServerTool({ name: 'meon_studio_status', arguments: {} })
      .then((res) => {
        const sc = res.structuredContent as Record<string, unknown> | undefined;
        if (sc?.status === 'running') {
          applyStructuredResult(sc);
        } else {
          void handleStart();
        }
      })
      .catch(() => {
        void handleStart();
      });
  }
}, 1200);
