import { CapacitorHttp, HttpResponse } from '@capacitor/core';

export interface SimpleResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: <T = any>() => Promise<T>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  headers: { get: (name: string) => string | null };
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Native HTTP wrapper using CapacitorHttp on Android so all 7 lyrics platforms,
 * iTunes artwork lookup, Internet Archive, USDB, and GitHub Releases bypass WebView CORS.
 */
export async function nativeFetch(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    responseType?: 'text' | 'arraybuffer';
    timeoutMs?: number;
  } = {}
): Promise<SimpleResponse> {
  const res: HttpResponse = await CapacitorHttp.request({
    url,
    method: init.method || 'GET',
    headers: init.headers || {},
    data: init.body,
    connectTimeout: init.timeoutMs ?? 9000,
    readTimeout: init.timeoutMs ?? 9000,
    responseType: init.responseType === 'arraybuffer' ? 'arraybuffer' : 'text',
  });

  const lowerHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers || {})) {
    lowerHeaders[k.toLowerCase()] = String(v);
  }

  const rawData = res.data;
  const ok = res.status >= 200 && res.status < 300;

  return {
    ok,
    status: res.status,
    headers: {
      get: (name: string) => lowerHeaders[name.toLowerCase()] ?? null,
    },
    text: async () => (typeof rawData === 'string' ? rawData : JSON.stringify(rawData ?? '')),
    json: async <T = any>() =>
      (typeof rawData === 'string' ? JSON.parse(rawData) : rawData) as T,
    arrayBuffer: async () => {
      if (rawData instanceof ArrayBuffer) return rawData;
      if (typeof rawData === 'string') return base64ToArrayBuffer(rawData);
      return new ArrayBuffer(0);
    },
  };
}
