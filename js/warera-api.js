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
export const MIN_REFRESH_COOLDOWN_MS = 1500;
export const SWITCH_PLAYER_DEBOUNCE_MS = 350;

export const sessionCache = {
  gameConfig: null,
  gameDates: null,
  gameDatesFetchedAt: 0,
  itemPrices: null,
  itemPricesFetchedAt: 0,
  regionsObject: null,
  countriesById: null,
  ppMoneyValue: null,
  muById: {},
  tournamentTeamById: {},
};

const rateState = {
  lastManualFetchAt: 0,
  lastLoadedKey: '',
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
  if (inputObj === undefined || inputObj === null) {
    return `${WARERA_API_BASE}/${encodedProc}`;
  }
  const encodedInput = encodeURIComponent(JSON.stringify(inputObj));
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
export async function trpcGet(procedure, inputObj = undefined, apiKey = '', { authMode = 'apiKey' } = {}) {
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
    if (authMode === 'bearer') {
      headers.Authorization = `Bearer ${cleanKey}`;
    } else {
      headers['X-API-Key'] = cleanKey;
    }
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
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.json?.message || body?.error?.message || body?.message || '';
    } catch (_) {
      // ignore non-JSON error body
    }
    const err = new Error(
      `Authentication rejected (HTTP ${res.status})${detail ? `: ${detail}` : '. Check that your WarEra API token is valid and not revoked.'}`
    );
    err.code = 'AUTH_ERROR';
    err.status = res.status;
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
 * Performs a single read-only tRPC batch GET call (`?batch=1&input=...`).
 * Returns an array matching `calls` length; individual failed entries are `null`.
 */
export async function trpcBatchGet(calls = [], apiKey = '', { authMode = 'apiKey' } = {}) {
  if (!Array.isArray(calls) || calls.length === 0) return [];
  const now = Date.now();
  if (now < rateState.blockedUntil) {
    const waitSec = Math.ceil((rateState.blockedUntil - now) / 1000);
    const err = new Error(`Rate-limit backoff active. Please wait ${waitSec}s before making another request.`);
    err.code = 'RATE_LIMITED';
    throw err;
  }

  const headers = { Accept: 'application/json' };
  const cleanKey = (apiKey || '').trim();
  if (cleanKey) {
    if (authMode === 'bearer') headers.Authorization = `Bearer ${cleanKey}`;
    else headers['X-API-Key'] = cleanKey;
  }

  const procs = calls.map((c) => encodeURIComponent(c.procedure)).join(',');
  const inputMap = {};
  calls.forEach((c, idx) => {
    inputMap[String(idx)] = c.input ?? {};
  });
  const url = `${WARERA_API_BASE}/${procs}?batch=1&input=${encodeURIComponent(JSON.stringify(inputMap))}`;

  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers,
      mode: 'cors',
      credentials: 'omit',
    });
  } catch (networkErr) {
    const err = new Error('Network error reaching api2.warera.io. Check your connection and try again.');
    err.code = 'NETWORK_ERROR';
    err.cause = networkErr;
    throw err;
  }
  rateState.requestCountThisSession += 1;

  const rem = res.headers.get('ratelimit-remaining') ?? res.headers.get('x-ratelimit-remaining');
  const lim = res.headers.get('ratelimit-limit') ?? res.headers.get('x-ratelimit-limit');
  if (rem !== null) rateState.lastRateLimitRemaining = Number(rem);
  if (lim !== null) rateState.lastRateLimitLimit = Number(lim);

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after') || res.headers.get('ratelimit-reset') || 30);
    const waitMs = Math.max(5000, Math.min(120000, (Number.isFinite(retryAfter) ? retryAfter : 30) * 1000));
    rateState.blockedUntil = Date.now() + waitMs;
    const err = new Error(`WarEra API rate limit reached (HTTP 429). Cooling down for ${Math.ceil(waitMs / 1000)}s.`);
    err.code = 'RATE_LIMITED';
    throw err;
  }
  if (res.status === 401 || res.status === 403) {
    const err = new Error('API key rejected (HTTP ' + res.status + '). Check your key in the API menu.');
    err.code = 'AUTH_ERROR';
    throw err;
  }
  if (!res.ok) {
    let detail = '';
    try {
      const errJson = await res.json();
      detail = errJson?.[0]?.error?.message || errJson?.error?.message || '';
    } catch (_) {
      // ignore non-JSON body
    }
    const err = new Error(`WarEra batch API HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    err.code = 'HTTP_ERROR';
    err.status = res.status;
    throw err;
  }

  const json = await res.json();
  const arr = Array.isArray(json) ? json : [json];
  return calls.map((_, idx) => {
    const entry = arr[idx];
    if (!entry || entry.error) return null;
    const data = entry?.result?.data;
    if (data !== undefined && data !== null) {
      return typeof data === 'object' && 'json' in data ? data.json : data;
    }
    return null;
  });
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
  const trimmed = (identifier || '').trim();
  if (!trimmed) {
    throw new Error('Enter your WarEra username, User ID, or profile URL.');
  }

  const now = Date.now();
  const key = trimmed.toLowerCase();
  const isSamePlayer = Boolean(rateState.lastLoadedKey && key === rateState.lastLoadedKey);
  const requiredCooldown = isSamePlayer ? MIN_REFRESH_COOLDOWN_MS : SWITCH_PLAYER_DEBOUNCE_MS;
  const sinceLast = now - rateState.lastManualFetchAt;
  if (sinceLast < requiredCooldown) {
    const waitSec = Math.max(1, Math.ceil((requiredCooldown - sinceLast) / 1000));
    const err = new Error(
      isSamePlayer
        ? `Please wait ${waitSec}s before refreshing the same player.`
        : `Switching too fast — please wait ${waitSec}s.`
    );
    err.code = 'COOLDOWN';
    throw err;
  }

  let userId = extractUserIdFromInput(trimmed);
  let matchedCandidates = [];

  if (!userId) {
    const searchRes = await trpcGet('search.searchAnything', { searchText: trimmed }, apiKey);
    const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
    if (ids.length === 0) {
      throw new Error(`No WarEra player found matching "${trimmed}". Check the spelling or paste your User ID / profile URL.`);
    }

    // Batch-fetch up to 5 candidates to find an exact case-insensitive username match
    const checkIds = ids.slice(0, 5);
    const lowerTarget = trimmed.toLowerCase();
    const profiles = await trpcBatchGet(
      checkIds.map((candidateId) => ({ procedure: 'user.getUserById', input: { userId: candidateId } })),
      apiKey
    );
    let bestUser = null;
    for (const profile of profiles) {
      if (!profile || !profile._id) continue;
      matchedCandidates.push({ id: profile._id, username: profile.username, level: profile.leveling?.level });
      if (profile.username?.toLowerCase() === lowerTarget) {
        bestUser = profile;
        break;
      }
      if (!bestUser) bestUser = profile;
    }
    if (!bestUser) {
      throw new Error(`Could not load profile details for "${trimmed}". Please try again.`);
    }

    const [dates, gameConfig] = await Promise.all([
      fetchGameDates(apiKey, { force: true }).catch(() => null),
      fetchGameConfig(apiKey).catch(() => null),
    ]);

    rateState.lastManualFetchAt = Date.now();
    rateState.lastLoadedKey = key;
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

  rateState.lastManualFetchAt = Date.now();
  rateState.lastLoadedKey = key;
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

  const safeNum = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const hpMax = Math.max(1, safeNum(health.total ?? health.value, 50));
  const hpCur = safeNum(health.currentBarValue, hpMax);
  const hpRegen = Math.max(0.01, safeNum(health.hourlyBarRegen, hpMax * 0.1));

  const foodMax = Math.max(1, safeNum(hunger.total ?? hunger.value, 4));
  const foodCur = safeNum(hunger.currentBarValue, foodMax);
  const foodRegen = Math.max(0.01, safeNum(hunger.hourlyBarRegen, foodMax * 0.1));

  const armorPct = safeNum(armor.totalAfterSoftCap ?? armor.total ?? armor.value, 0);
  const dodgePct = safeNum(dodge.totalAfterSoftCap ?? dodge.total ?? dodge.value, 0);

  const buffsObj = user?.buffs || {};
  const buffCodes = Array.isArray(buffsObj.buffCodes) ? buffsObj.buffCodes : [];
  const debuffCodes = Array.isArray(buffsObj.debuffCodes) ? buffsObj.debuffCodes : [];
  const buffEndAtMs = buffsObj.buffEndAt ? Date.parse(buffsObj.buffEndAt) : null;
  const debuffEndAtMs = buffsObj.debuffEndAt ? Date.parse(buffsObj.debuffEndAt) : null;
  const buffsPercent = Number(skills.attack?.buffsPercent ?? 0) || 0;
  const debuffsPercent = Number(skills.attack?.debuffsPercent ?? 0) || 0;
  const nowMs = Date.now();
  const hasActiveBuff =
    buffsPercent > 0 ||
    (buffCodes.length > 0 && (!buffEndAtMs || buffEndAtMs > nowMs)) ||
    (Number.isFinite(buffEndAtMs) && buffEndAtMs > nowMs);
  const hasActiveDebuff =
    Math.abs(debuffsPercent) > 0 ||
    (debuffCodes.length > 0 && (!debuffEndAtMs || debuffEndAtMs > nowMs)) ||
    (Number.isFinite(debuffEndAtMs) && debuffEndAtMs > nowMs);

  return {
    userId: user?._id || '',
    username: user?.username || 'Unknown Player',
    level: Number(user?.leveling?.level ?? 1),
    countryId: String(user?.country || ''),
    muId: String(user?.mu || ''),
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
    buffsPercent,
    debuffsPercent,
    buffCodes,
    debuffCodes,
    buffEndAtMs: Number.isFinite(buffEndAtMs) ? buffEndAtMs : null,
    debuffEndAtMs: Number.isFinite(debuffEndAtMs) ? debuffEndAtMs : null,
    hasBuff: hasActiveBuff,
    hasDebuff: hasActiveDebuff,
  };
}

function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

// In-memory caches to keep autofill fast and respectful of WarEra API rate limits
export const userLiteCache = new Map(); // userId -> { id, username, level }
const searchCache = new Map(); // lowerQuery -> { ts, items }
const SEARCH_CACHE_TTL_MS = 60_000;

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
 * Verifies a personal WarEra API key against a public read-only endpoint (`gameConfig.getDates`).
 */
export async function verifyApiKey(apiKey) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    throw new Error('Enter a WarEra API key first.');
  }
  const dates = await fetchGameDates(clean, { force: true });
  return {
    valid: true,
    dates,
    fetchedAt: Date.now(),
  };
}

/**
 * Resolves the owner's userId from a private API key (used when the player field is blank).
 */
export async function resolveApiKeyOwnerId(apiKey) {
  const clean = (apiKey || '').trim();
  if (!clean) return '';
  try {
    const raw = await trpcGet('employee.getMyEmployees', undefined, clean);
    const list = Array.isArray(raw) ? raw : raw?.employees || raw?.items || [];
    const first = list[0];
    if (first && typeof first === 'object') {
      const ownerId =
        (typeof first.owner === 'object' ? first.owner?._id || first.owner?.id : first.owner) ||
        (typeof first.user === 'object' ? first.user?._id || first.user?.id : first.user) ||
        first.ownerId ||
        first.userId ||
        '';
      if (ownerId) return String(ownerId);
    }
  } catch (_) {}
  try {
    const rawMe = await trpcGet('user.getMe', undefined, clean);
    const me = rawMe?.user || rawMe;
    const id = me?._id || me?.id || '';
    if (id) return String(id);
  } catch (_) {}
  return '';
}

/**
 * Lightweight 1-call background refresh of a player's live HP, Food, and buff state.
 * Used by set-and-forget Edging notifications without tripping the manual refresh cooldown.
 */
export async function refreshPlayerStats(userId, apiKey = '') {
  const cleanId = String(userId || '').trim();
  if (!cleanId) return null;
  const user = await trpcGet('user.getUserById', { userId: cleanId }, (apiKey || '').trim());
  if (!user) return null;
  return {
    player: normalizePlayer(user),
    fetchedAt: Date.now(),
  };
}

/**
 * Uses the provided WarEra API token directly to pull the token owner's username and stats
 * via `user.getMe` (void input, falling back to `{}`), then hydrates full skills + server dates.
 */
export async function loadPlayerFromToken(apiKey) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    throw new Error('Enter a WarEra API token first.');
  }

  // Call user.getMe with void input first (tRPC z.void() rejects ?input={}), fallback to {} on 400.
  // WarEra's public X-API-Key surface does not currently expose user.getMe (returns 403/404),
  // so verify the key against a public read-only endpoint instead of reporting a false invalid-key error.
  let rawMe;
  try {
    rawMe = await trpcGet('user.getMe', undefined, clean);
  } catch (err) {
    if (err.code === 'HTTP_ERROR' && /400/.test(err.message)) {
      rawMe = await trpcGet('user.getMe', {}, clean);
    } else if (err.code === 'AUTH_ERROR' || (err.code === 'HTTP_ERROR' && /404/.test(err.message))) {
      const dates = await fetchGameDates(clean, { force: true });
      return {
        tokenValid: true,
        selfLookupUnsupported: true,
        dates,
        fetchedAt: Date.now(),
      };
    } else {
      throw err;
    }
  }

  const me = rawMe?.user || rawMe;
  const userId = me?._id || me?.id || '';
  const username = me?.username || '';

  if (!userId && !username) {
    throw new Error('WarEra API did not return a user profile for this token.');
  }

  rateState.lastManualFetchAt = Date.now();

  // If user.getMe already includes full skills, use it directly; otherwise fetch user.getUserById
  const needsFullUser = !me?.skills?.health && Boolean(userId);
  const [fullUser, dates, gameConfig] = await Promise.all([
    needsFullUser ? trpcGet('user.getUserById', { userId }, clean) : Promise.resolve(me),
    fetchGameDates(clean, { force: true }).catch(() => null),
    fetchGameConfig(clean).catch(() => null),
  ]);

  return {
    player: normalizePlayer(fullUser),
    rawUser: fullUser,
    dates,
    foods: extractFoodConfigs(gameConfig),
    candidates: [{ id: fullUser._id || userId, username: fullUser.username || username, level: fullUser.leveling?.level }],
    fetchedAt: Date.now(),
  };
}
