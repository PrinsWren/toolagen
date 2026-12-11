/**
 * WarEra Official Public API Client (Read-Only, Rules-Compliant)
 *
 * Compliance guarantees:
 * - Official public tRPC API only: https://api2.warera.io/trpc
 * - Read-only GET queries only (no game actions, no automation, no scraping)
 * - Personal API key sent ONLY in the `X-API-Key` request header to api2.warera.io
 * - Built-in rate-limit cooldown + 429 Retry-After backoff guard
 * - Zero background polling (requests only fire on explicit user action)
 */

export const WARERA_API_BASE = 'https://api2.warera.io/trpc';
export const MIN_REFRESH_COOLDOWN_MS = 5000;

const sessionCache = {
  gameConfig: null,
  gameDates: null,
  gameDatesFetchedAt: 0,
};

const rateState = {
  lastManualFetchAt: 0,
  blockedUntil: 0,
  requestCountThisSession: 0,
  lastRateLimitRemaining: null,
  lastRateLimitLimit: null,
};

export function getRateState() {
  return {
    ...rateState,
    cooldownRemainingMs: Math.max(0, MIN_REFRESH_COOLDOWN_MS - (Date.now() - rateState.lastManualFetchAt)),
    blockedRemainingMs: Math.max(0, rateState.blockedUntil - Date.now()),
  };
}

/**
 * Extracts a 24-hex WarEra userId if the user pasted a raw ID or profile URL,
 * otherwise returns null so the caller searches by username.
 */
export function extractUserIdFromInput(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;
  // Direct 24-char MongoDB ObjectId
  if (/^[a-f0-9]{24}$/i.test(trimmed)) return trimmed;
  // Profile URL like https://app.warera.io/user/66f... or warera.io/en/user/...
  const urlMatch = trimmed.match(/\/user\/([a-f0-9]{24})\b/i);
  if (urlMatch) return urlMatch[1];
  return null;
}

function buildTrpcUrl(procedure, inputObj) {
  const encodedProc = encodeURIComponent(procedure);
  const encodedInput = encodeURIComponent(JSON.stringify(inputObj === undefined ? {} : inputObj));
  return `${WARERA_API_BASE}/${encodedProc}?input=${encodedInput}`;
}

function unwrapTrpcResponse(json) {
  const entry = Array.isArray(json) ? json[0] : json;
  if (entry?.error) {
    const msg = entry.error.json?.message || entry.error.message || 'WarEra API returned an error';
    const err = new Error(msg);
    err.code = entry.error.json?.data?.code || entry.error.data?.code || 'TRPC_ERROR';
    throw err;
  }
  const data = entry?.result?.data;
  if (data !== undefined && data !== null) {
    return (typeof data === 'object' && 'json' in data) ? data.json : data;
  }
  if (entry?.result !== undefined && entry?.result !== null) {
    return entry.result;
  }
  return json;
}

/**
 * Performs a single read-only GET call against WarEra's official tRPC API.
 */
export async function trpcGet(procedure, inputObj = {}, apiKey = '') {
  const now = Date.now();
  if (now < rateState.blockedUntil) {
    const waitSec = Math.ceil((rateState.blockedUntil - now) / 1000);
    const err = new Error(`Rate-limit backoff active. Please wait ${waitSec}s before making another request.`);
    err.code = 'RATE_LIMITED';
    throw err;
  }

  const headers = {
    Accept: 'application/json',
  };
  const cleanKey = (apiKey || '').trim();
  if (cleanKey) {
    headers['X-API-Key'] = cleanKey;
  }

  const url = buildTrpcUrl(procedure, inputObj);
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers,
      mode: 'cors',
      credentials: 'omit', // Strictly session-less: never send cookies
    });
  } catch (networkErr) {
    const isFileProtocol = typeof window !== 'undefined' && window.location?.protocol === 'file:';
    const hint = isFileProtocol
      ? 'Opening via file:// can trigger browser CORS restrictions. Serve this folder locally (e.g., `python3 -m http.server 8000`) or use Manual Mode below.'
      : 'Network or CORS error contacting api2.warera.io. Check your connection or use Manual Mode below.';
    const err = new Error(`Could not reach WarEra API (${networkErr.message}). ${hint}`);
    err.code = 'NETWORK_ERROR';
    throw err;
  }

  rateState.requestCountThisSession += 1;

  // Read standard rate-limit headers if exposed by CORS
  const rlRemaining = res.headers.get('ratelimit-remaining') || res.headers.get('x-ratelimit-remaining');
  const rlLimit = res.headers.get('ratelimit-limit') || res.headers.get('x-ratelimit-limit');
  if (rlRemaining !== null) rateState.lastRateLimitRemaining = Number(rlRemaining);
  if (rlLimit !== null) rateState.lastRateLimitLimit = Number(rlLimit);

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after') || res.headers.get('ratelimit-reset') || 30);
    const waitMs = Math.max(5000, Math.min(120000, (Number.isFinite(retryAfter) ? retryAfter : 30) * 1000));
    rateState.blockedUntil = Date.now() + waitMs;
    const err = new Error(`WarEra API rate limit reached (HTTP 429). Cooling down for ${Math.ceil(waitMs / 1000)}s.`);
    err.code = 'RATE_LIMITED';
    throw err;
  }

  if (res.status === 401 || res.status === 403) {
    const err = new Error(`Authentication rejected (HTTP ${res.status}). Check that your WarEra API token is valid and not revoked.`);
    err.code = 'AUTH_ERROR';
    throw err;
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.json?.message || body?.error?.message || '';
    } catch (_) {
      // ignore non-JSON error body
    }
    const err = new Error(`WarEra API HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    err.code = 'HTTP_ERROR';
    throw err;
  }

  const json = await res.json();
  return unwrapTrpcResponse(json);
}

/**
 * Fetches server dates (including `nextRegenAt`) with a 60s in-memory cache.
 */
export async function fetchGameDates(apiKey = '', { force = false } = {}) {
  const now = Date.now();
  if (!force && sessionCache.gameDates && now - sessionCache.gameDatesFetchedAt < 60_000) {
    return sessionCache.gameDates;
  }
  const dates = await trpcGet('gameConfig.getDates', {}, apiKey);
  sessionCache.gameDates = dates;
  sessionCache.gameDatesFetchedAt = now;
  return dates;
}

/**
 * Fetches static game configuration (food healing stats, etc.) once per session.
 */
export async function fetchGameConfig(apiKey = '') {
  if (sessionCache.gameConfig) return sessionCache.gameConfig;
  const cfg = await trpcGet('gameConfig.getGameConfig', {}, apiKey);
  sessionCache.gameConfig = cfg;
  return cfg;
}

/**
 * Extracts food healing definitions from gameConfig, with verified wiki fallbacks.
 */
export function extractFoodConfigs(gameConfig) {
  const defaults = [
    { key: 'bread', label: 'Bread', healPercent: 10, healFlat: 10 },
    { key: 'steak', label: 'Steak', healPercent: 15, healFlat: 20 },
    { key: 'cookedFish', label: 'Cooked Fish', healPercent: 20, healFlat: 30 },
  ];

  const items = gameConfig?.items;
  if (!items || typeof items !== 'object') return defaults;

  return defaults.map((def) => {
    const item = items[def.key];
    const fs = item?.flatStats;
    if (!fs) return def;
    const pct = typeof fs.healthRegenPercent === 'number' ? fs.healthRegenPercent : null;
    const flat = typeof fs.healthRegen === 'number' ? fs.healthRegen : null;
    return {
      ...def,
      healPercent: pct !== null ? (pct <= 1 ? pct * 100 : pct) : def.healPercent,
      healFlat: flat !== null ? flat : def.healFlat,
      source: 'api',
    };
  });
}

/**
 * Resolves a player by User ID, profile URL, or Username, then fetches full stats + server dates.
 */
export async function loadPlayerProfile(identifier, apiKey = '') {
  const now = Date.now();
  const sinceLast = now - rateState.lastManualFetchAt;
  if (sinceLast < MIN_REFRESH_COOLDOWN_MS) {
    const waitSec = Math.ceil((MIN_REFRESH_COOLDOWN_MS - sinceLast) / 1000);
    const err = new Error(`Please wait ${waitSec}s between refreshes to stay respectful of WarEra API rate limits.`);
    err.code = 'COOLDOWN';
    throw err;
  }

  const trimmed = (identifier || '').trim();
  if (!trimmed) {
    throw new Error('Enter your WarEra username, User ID, or profile URL.');
  }

  rateState.lastManualFetchAt = now;

  let userId = extractUserIdFromInput(trimmed);
  let matchedCandidates = [];

  if (!userId) {
    const searchRes = await trpcGet('search.searchAnything', { searchText: trimmed }, apiKey);
    const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
    if (ids.length === 0) {
      throw new Error(`No WarEra player found matching "${trimmed}". Check the spelling or paste your User ID / profile URL.`);
    }

    // Check up to 5 candidates to find an exact case-insensitive username match
    const checkIds = ids.slice(0, 5);
    const lowerTarget = trimmed.toLowerCase();
    let bestUser = null;

    for (const candidateId of checkIds) {
      const profile = await trpcGet('user.getUserById', { userId: candidateId }, apiKey);
      matchedCandidates.push({ id: profile._id, username: profile.username, level: profile.leveling?.level });
      if (profile.username?.toLowerCase() === lowerTarget) {
        bestUser = profile;
        break;
      }
      if (!bestUser) bestUser = profile;
    }

    const [dates, gameConfig] = await Promise.all([
      fetchGameDates(apiKey, { force: true }).catch(() => null),
      fetchGameConfig(apiKey).catch(() => null),
    ]);

    return {
      player: normalizePlayer(bestUser),
      rawUser: bestUser,
      dates,
      foods: extractFoodConfigs(gameConfig),
      candidates: matchedCandidates,
      fetchedAt: Date.now(),
    };
  }

  // Direct ID lookup: fetch user + dates + cached config in parallel (only 2-3 GET calls)
  const [user, dates, gameConfig] = await Promise.all([
    trpcGet('user.getUserById', { userId }, apiKey),
    fetchGameDates(apiKey, { force: true }).catch(() => null),
    fetchGameConfig(apiKey).catch(() => null),
  ]);

  return {
    player: normalizePlayer(user),
    rawUser: user,
    dates,
    foods: extractFoodConfigs(gameConfig),
    candidates: [{ id: user._id, username: user.username, level: user.leveling?.level }],
    fetchedAt: Date.now(),
  };
}

/**
 * Normalizes WarEra `user.getUserById` payload into clean edging calculator inputs.
 */
export function normalizePlayer(user) {
  const skills = user?.skills || {};
  const health = skills.health || {};
  const hunger = skills.hunger || {};
  const armor = skills.armor || {};
  const dodge = skills.dodge || {};

  const hpMax = Number(health.total ?? health.value ?? 50);
  const hpCur = Number(health.currentBarValue ?? hpMax);
  const hpRegen = Number(health.hourlyBarRegen ?? hpMax * 0.1);

  const foodMax = Number(hunger.total ?? hunger.value ?? 4);
  const foodCur = Number(hunger.currentBarValue ?? foodMax);
  const foodRegen = Number(hunger.hourlyBarRegen ?? foodMax * 0.1);

  const armorPct = Number(armor.totalAfterSoftCap ?? armor.total ?? armor.value ?? 0);
  const dodgePct = Number(dodge.totalAfterSoftCap ?? dodge.total ?? dodge.value ?? 0);

  return {
    userId: user?._id || '',
    username: user?.username || 'Unknown Player',
    level: Number(user?.leveling?.level ?? 1),
    hpCur: clamp(hpCur, 0, hpMax),
    hpMax: Math.max(1, hpMax),
    hpRegen: Math.max(0.01, hpRegen),
    hpLevel: Number(health.level ?? 0),
    foodCur: clamp(foodCur, 0, foodMax),
    foodMax: Math.max(1, foodMax),
    foodRegen: Math.max(0.01, foodRegen),
    foodLevel: Number(hunger.level ?? 0),
    armorPct: clamp(armorPct, 0, 90),
    dodgePct: clamp(dodgePct, 0, 90),
    hasBuff: Number(skills.attack?.buffsPercent ?? 0) > 0,
    hasDebuff: Number(skills.attack?.debuffsPercent ?? 0) > 0,
  };
}

function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

// In-memory caches to keep autofill fast and respectful of WarEra API rate limits
const userLiteCache = new Map(); // userId -> { id, username, level }
const searchCache = new Map(); // lowerQuery -> { ts, items }
const SEARCH_CACHE_TTL_MS = 60_000;
const selfProbeCache = new Map(); // keyHash -> user | null

/**
 * Ranks candidate players by closeness to `query` and returns the top `limit` (default 5).
 * Order: exact match > prefix match (shorter first) > substring match (earlier index, shorter first) > alpha.
 */
export function rankPlayerSuggestions(candidates, query, limit = 5) {
  const q = (query || '').trim().toLowerCase();
  if (!q || !Array.isArray(candidates)) return [];

  const dedup = new Map();
  for (const item of candidates) {
    if (!item || !item.username) continue;
    const key = item.id || item.username.toLowerCase();
    if (!dedup.has(key)) dedup.set(key, item);
  }

  const scored = Array.from(dedup.values()).map((item) => {
    const name = item.username.toLowerCase();
    let tier = 4;
    let pos = 999;

    if (name === q) {
      tier = 0;
      pos = 0;
    } else if (name.startsWith(q)) {
      tier = 1;
      pos = 0;
    } else {
      const idx = name.indexOf(q);
      if (idx !== -1) {
        tier = 2;
        pos = idx;
      } else {
        // Fuzzy subsequence check (e.g. "cmd" matching "Commander")
        let qi = 0;
        for (let i = 0; i < name.length && qi < q.length; i++) {
          if (name[i] === q[qi]) qi++;
        }
        if (qi === q.length) {
          tier = 3;
          pos = name.indexOf(q[0]);
        }
      }
    }

    return { item, tier, pos, len: name.length, name };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.pos !== b.pos) return a.pos - b.pos;
    if (a.len !== b.len) return a.len - b.len;
    return a.name.localeCompare(b.name);
  });

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Searches WarEra players via `search.searchUsers` (falling back to `search.searchAnything`),
 * resolves lightweight profiles via `user.getUserLite` (with caching), and returns top 5 closest matches.
 */
export async function searchPlayerSuggestions(query, apiKey = '', { limit = 5 } = {}) {
  const trimmed = (query || '').trim();
  if (trimmed.length < 2) return [];
  if (extractUserIdFromInput(trimmed)) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
    return cached.items.slice(0, limit);
  }

  let ids = [];
  try {
    const res = await trpcGet('search.searchUsers', { searchText: trimmed }, apiKey);
    if (Array.isArray(res)) {
      ids = res;
    } else if (Array.isArray(res?.userIds)) {
      ids = res.userIds;
    }
  } catch (err) {
    if (err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED' || err.code === 'AUTH_ERROR') {
      throw err;
    }
    // Fallback to official search.searchAnything
    const fallback = await trpcGet('search.searchAnything', { searchText: trimmed }, apiKey);
    ids = Array.isArray(fallback?.userIds) ? fallback.userIds : [];
  }

  const uniqueIds = Array.from(new Set(ids)).slice(0, 8);
  if (uniqueIds.length === 0) {
    searchCache.set(cacheKey, { ts: Date.now(), items: [] });
    return [];
  }

  // Fetch lightweight profiles only for IDs not yet cached (in small parallel batches)
  const resolved = await Promise.all(
    uniqueIds.map(async (id) => {
      if (userLiteCache.has(id)) return userLiteCache.get(id);
      try {
        const u = await trpcGet('user.getUserLite', { userId: id }, apiKey);
        if (u && u.username) {
          const summary = {
            id: u._id || id,
            username: u.username,
            level: Number(u.leveling?.level ?? 1),
          };
          userLiteCache.set(id, summary);
          return summary;
        }
      } catch (_) {
        // Skip individual failed lookups
      }
      return null;
    })
  );

  const ranked = rankPlayerSuggestions(resolved.filter(Boolean), trimmed, limit);
  searchCache.set(cacheKey, { ts: Date.now(), items: ranked });
  return ranked;
}

/**
 * Produces a non-reversible fingerprint for a WarEra API key so we can locally remember
 * which player belongs to that key without ever storing the raw key unless opted in.
 */
export async function hashApiKey(apiKey) {
  const clean = (apiKey || '').trim();
  if (!clean) return '';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(`warera-key:${clean}`);
      const buf = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf))
        .slice(0, 12)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch (_) {
    // Fallback hash for non-secure contexts (e.g. file://)
  }
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}_${clean.length}`;
}

/**
 * Attempts to resolve the API key owner directly from WarEra's API if a self endpoint exists.
 * Returns normalized player payload if supported, or `null` when the public API does not expose one.
 */
export async function tryResolveApiKeyOwner(apiKey) {
  const clean = (apiKey || '').trim();
  if (!clean) return null;

  const keyHash = await hashApiKey(clean);
  if (selfProbeCache.has(keyHash)) {
    return selfProbeCache.get(keyHash);
  }

  try {
    const me = await trpcGet('user.getMe', {}, clean);
    if (me && (me._id || me.username)) {
      const result = {
        userId: me._id || '',
        username: me.username || '',
        hasSkills: Boolean(me.skills?.health),
        rawUser: me,
      };
      selfProbeCache.set(keyHash, result);
      return result;
    }
  } catch (err) {
    // Expected on current WarEra public API (no user.getMe endpoint); rethrow only auth/rate errors
    if (err.code === 'AUTH_ERROR' || err.code === 'RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
      throw err;
    }
  }

  selfProbeCache.set(keyHash, null);
  return null;
}

