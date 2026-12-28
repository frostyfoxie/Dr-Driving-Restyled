/**
 * Shared resilient asset loader with bounded concurrency, retries with
 * cache-busting, timeouts, and Blob fallback for flaky proxies/MIME quirks.
 */

const MAX_CONCURRENT_REQUESTS = 12;
let activeRequests = 0;
const requestQueue: Array<() => void> = [];

function withConcurrencyLimit<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeRequests++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeRequests--;
          const next = requestQueue.shift();
          if (next) next();
        });
    };
    if (activeRequests < MAX_CONCURRENT_REQUESTS) {
      run();
    } else {
      requestQueue.push(run);
    }
  });
}

function appendRetryParam(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}retry=${attempt}`;
}

function decodeImageElement(src: string, useCrossOrigin: boolean, timeoutMs = 15000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      reject(new Error(`Timed out loading image: ${src}`));
    }, timeoutMs);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      if (err) {
        reject(err);
      } else if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img)
        );
      } else {
        resolve(img);
      }
    };

    if (useCrossOrigin) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => finish();
    img.onerror = () => finish(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

async function fetchImageViaBlob(url: string): Promise<HTMLImageElement> {
  const res = await fetch(url, { cache: 'reload' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching image: ${url}`);
  }
  const blob = await res.blob();
  if (!blob.size) {
    throw new Error(`Empty image blob: ${url}`);
  }
  const objectUrl = URL.createObjectURL(blob);
  // Keep objectUrl alive if used directly by Three.js Texture, or decode cleanly
  return await decodeImageElement(objectUrl, false, 20000);
}

export async function loadImage(url: string, retries = 4): Promise<HTMLImageElement> {
  return withConcurrencyLimit(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt < retries; attempt++) {
      const attemptUrl = appendRetryParam(url, attempt);
      try {
        if (attempt < retries - 1) {
          return await decodeImageElement(attemptUrl, true);
        }
        // Final attempt: bypass browser <img> cache / MIME-header quirks via fetch -> Blob
        return await fetchImageViaBlob(attemptUrl);
      } catch (err) {
        lastErr = err;
        if (attempt < retries - 1) {
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
    }
    // Preserve clean user-facing URL in error message
    throw new Error(`Failed to load image: ${url}`, { cause: lastErr });
  });
}

export async function loadText(url: string, retries = 4): Promise<string> {
  return withConcurrencyLimit(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt < retries; attempt++) {
      const attemptUrl = appendRetryParam(url, attempt);
      try {
        const res = await fetch(attemptUrl, attempt > 0 ? { cache: 'reload' } : undefined);
        if (res.ok) return await res.text();
        lastErr = new Error(`Failed to load ${url}: ${res.status}`);
        if (res.status < 500) break;
      } catch (e) {
        lastErr = e;
      }
      if (attempt < retries - 1) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(`Failed to load ${url}`);
  });
}

export async function loadOptionalText(url: string, retries = 3): Promise<string | null> {
  return withConcurrencyLimit(async () => {
    for (let attempt = 0; attempt < retries; attempt++) {
      const attemptUrl = appendRetryParam(url, attempt);
      try {
        const res = await fetch(attemptUrl, attempt > 0 ? { cache: 'reload' } : undefined);
        if (res.status === 404) return null;
        if (!res.ok) {
          if (res.status < 500) return null;
          throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        // Guard against Vite SPA fallback returning index.html with 200 OK for missing .obj files
        const head = text.slice(0, 128).trimStart().toLowerCase();
        if (!text || head.startsWith('<!doctype') || head.startsWith('<html')) {
          return null;
        }
        return text;
      } catch {
        if (attempt < retries - 1) {
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
    }
    return null;
  });
}

export async function loadOptionalArrayBuffer(url: string, retries = 3): Promise<ArrayBuffer | null> {
  return withConcurrencyLimit(async () => {
    for (let attempt = 0; attempt < retries; attempt++) {
      const attemptUrl = appendRetryParam(url, attempt);
      try {
        const res = await fetch(attemptUrl, attempt > 0 ? { cache: 'reload' } : undefined);
        if (res.status === 404) return null;
        if (!res.ok) {
          if (res.status < 500) return null;
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 12) return null;
        // Guard against Vite SPA fallback returning HTML instead of a binary GLB ('glTF' magic = 0x46546c67)
        const magic = new DataView(buf).getUint32(0, true);
        if (magic !== 0x46546c67) return null;
        return buf;
      } catch {
        if (attempt < retries - 1) {
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
    }
    return null;
  });
}
