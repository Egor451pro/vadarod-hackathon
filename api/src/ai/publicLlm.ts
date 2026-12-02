/**
 * Host gate for public LLM endpoints (parity with vadarod_hack allow_public).
 */

export class ModelBlockedError extends Error {
  constructor(message = 'Публичная модель не разрешена оператором (allow_public=false)') {
    super(message);
    this.name = 'ModelBlockedError';
  }
}

let operatorAllowPublic = false;

export function setAllowPublicLlm(value: boolean) {
  operatorAllowPublic = value;
}

export function isAllowPublicLlm() {
  return operatorAllowPublic;
}

export function isLocalLlmHost(url: string | undefined | null): boolean {
  if (!url) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local');
  } catch {
    return false;
  }
}

/** DeepSeek and other public hosts require allow_public (env or operator). */
export function assertPublicLlmAllowed(params: {
  baseUrl?: string | null;
  allowPublic: boolean;
}): void {
  const { baseUrl, allowPublic } = params;
  if (isLocalLlmHost(baseUrl)) return;
  if (allowPublic || operatorAllowPublic) return;
  throw new ModelBlockedError();
}
