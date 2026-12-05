// Shared fetch helper for data builds: identifies itself, retries transient
// failures (429/5xx/network) with backoff, and never returns a failed response.

// Wikimedia's User-Agent policy asks for a way to contact the operator: set
// DATA_BUILD_USER_AGENT (e.g. in CI) to include the project repo URL.
const DEFAULT_UA = 'HerAtlasDataBuild/0.2 (non-commercial open-data build)';

export const USER_AGENT = process.env.DATA_BUILD_USER_AGENT || DEFAULT_UA;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number, retries?: number }} [opts]
 * @returns {Promise<Response>}
 */
export async function fetchOk(url, opts = {}) {
  const { timeoutMs = 120_000, retries = 3, backoffMs = 2000, headers, ...init } = opts;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res;
      const transient = res.status === 429 || res.status >= 500;
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
      if (!transient) break;
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs * 2 ** attempt);
    } catch (e) {
      lastErr = e;
      await sleep(backoffMs * 2 ** attempt);
    }
  }
  throw lastErr;
}

export async function fetchJson(url, opts) {
  return (await fetchOk(url, opts)).json();
}

export async function fetchText(url, opts) {
  return (await fetchOk(url, opts)).text();
}

export { sleep };
