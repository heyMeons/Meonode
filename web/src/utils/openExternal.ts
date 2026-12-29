let openReqSeq = 0;

function resolveAbsoluteUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, window.location.origin);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.href;
  } catch {
    return null;
  }
}

function isInsideIframe(): boolean {
  try {
    return window.parent !== window;
  } catch {
    return true;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below for sandboxed iframe environments
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function requestParentOpenLink(absUrl: string, timeoutMs = 180): Promise<boolean> {
  return new Promise((resolve) => {
    const reqId = `open_${Date.now()}_${++openReqSeq}`;
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ok);
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (
        data &&
        typeof data === 'object' &&
        (data as { type?: unknown }).type === 'meon-studio-open-link-ack' &&
        (data as { reqId?: unknown }).reqId === reqId
      ) {
        finish((data as { ok?: unknown }).ok !== false);
      }
    };

    const timer = window.setTimeout(() => {
      finish(false);
    }, timeoutMs);

    window.addEventListener('message', onMessage);
    try {
      window.parent.postMessage(
        { type: 'meon-studio-open-link', url: absUrl, reqId },
        '*'
      );
    } catch {
      finish(false);
    }
  });
}

export async function openExternalUrl(
  rawUrl: string,
  onToast?: (msg: string) => void
): Promise<boolean> {
  const absUrl = resolveAbsoluteUrl(rawUrl);
  if (!absUrl) {
    onToast?.('链接地址无效');
    return false;
  }

  // Outside iframe: call window.open synchronously before any await so browser won't block popups
  if (!isInsideIframe()) {
    let opened: Window | null = null;
    try {
      opened = window.open(absUrl, '_blank', 'noopener,noreferrer');
    } catch {
      opened = null;
    }
    if (opened) return true;

    const copied = await copyTextToClipboard(absUrl);
    onToast?.(
      copied
        ? '浏览器拦截了新窗口，已复制预览链接'
        : '无法打开新窗口，请检查浏览器弹窗设置'
    );
    return false;
  }

  // Inside iframe (e.g. Antigravity plugin panel): ask host bridge first
  const hostAcked = await requestParentOpenLink(absUrl, 180);
  if (hostAcked) return true;

  // Fallback when host bridge is unavailable or outdated
  let opened: Window | null = null;
  try {
    opened = window.open(absUrl, '_blank', 'noopener,noreferrer');
  } catch {
    opened = null;
  }
  if (opened) return true;

  const copied = await copyTextToClipboard(absUrl);
  onToast?.(
    copied
      ? '当前面板无法直接弹新窗，已复制预览链接'
      : '当前面板无法直接打开外部链接'
  );
  return false;
}
