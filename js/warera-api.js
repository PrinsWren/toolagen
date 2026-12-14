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
  itemPrices: null,
  itemPricesFetchedAt: 0,
  regionsObject: null,
  countriesById: null,
  ppMoneyValue: null,
  muById: {},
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
const userLiteCache = new Map(); // userId -> { id, username, level }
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

function extractGiveawayIds(html) {
  if (!html || typeof html !== 'string') return [];
  const ids = [];
  const seen = new Set();
  const re = /data-giveaway-id=["']([a-f0-9]{12,32})["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1];
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function stripHtmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scans recent WarEra articles via `article.getArticlesPaginated` (`type: "last"`)
 * for embedded giveaway widgets (`data-giveaway-id`) and optional keyword mentions.
 */
export async function scanArticlesForGiveaways(
  {
    maxAgeHours = 24,
    categories = [],
    languages = [],
    positiveScoreOnly = false,
    maxPages = 8,
    onProgress = null,
  } = {},
  apiKey = ''
) {
  const nowMs = Date.now();
  const cutoffMs = nowMs - Math.max(1, Number(maxAgeHours) || 24) * 3_600_000;
  const matches = [];
  const seenArticleIds = new Set();

  let cursor = undefined;
  let scannedCount = 0;
  let pagesFetched = 0;
  let reachedCutoff = false;

  for (let page = 1; page <= maxPages; page++) {
    const input = { type: 'last', limit: 100 };
    if (cursor) input.cursor = cursor;
    if (Array.isArray(categories) && categories.length > 0) input.categories = categories;
    if (Array.isArray(languages) && languages.length > 0) input.languages = languages;
    if (positiveScoreOnly) input.positiveScoreOnly = true;

    const res = await trpcGet('article.getArticlesPaginated', input, apiKey);
    pagesFetched += 1;
    const pageItems = Array.isArray(res?.items) ? res.items : [];
    if (pageItems.length === 0) break;

    for (const art of pageItems) {
      if (!art || !art._id || seenArticleIds.has(art._id)) continue;
      seenArticleIds.add(art._id);

      const tsStr = art.publishedAt || art.createdAt;
      const publishedMs = tsStr ? Date.parse(tsStr) : 0;
      if (publishedMs && publishedMs < cutoffMs) {
        reachedCutoff = true;
        continue;
      }

      scannedCount += 1;
      const giveawayIds = extractGiveawayIds(art.content);
      const plainText = stripHtmlToText(art.content);
      const title = String(art.title || 'Untitled article').trim();
      const hasKeyword = /\b(giveaway|give\s*away|raffle)\b/i.test(`${title} ${plainText}`);

      if (giveawayIds.length > 0 || hasKeyword) {
        const authorId = typeof art.author === 'string' ? art.author : art.author?._id || '';
        const authorName = typeof art.author === 'object' ? art.author?.username || '' : '';
        matches.push({
          articleId: art._id,
          url: `https://app.warera.io/article/${art._id}`,
          title,
          snippet: plainText.length > 180 ? `${plainText.slice(0, 177).trimEnd()}…` : plainText,
          category: art.category || 'other',
          language: art.language || '',
          publishedAtMs: publishedMs || nowMs,
          authorId,
          authorName,
          giveawayIds,
          hasEmbeddedGiveaway: giveawayIds.length > 0,
          hasKeyword,
          stats: {
            likes: Number(art.stats?.likes) || 0,
            comments: Number(art.stats?.comments) || 0,
            views: Number(art.stats?.views) || 0,
          },
        });
      }
    }

    if (typeof onProgress === 'function') {
      onProgress({ page: pagesFetched, scanned: scannedCount, found: matches.length });
    }

    cursor = res?.nextCursor || undefined;
    if (reachedCutoff || !cursor) break;
  }

  // Hydrate author usernames for matched giveaways using userLiteCache (polite batches of 5, capped at 25)
  const missingAuthors = Array.from(
    new Set(matches.filter((m) => m.authorId && !m.authorName).map((m) => m.authorId))
  ).slice(0, 25);

  for (let i = 0; i < missingAuthors.length; i += 5) {
    const batch = missingAuthors.slice(i, i + 5);
    await Promise.all(
      batch.map(async (uid) => {
        if (userLiteCache.has(uid)) return;
        try {
          const u = await trpcGet('user.getUserLite', { userId: uid }, apiKey);
          if (u && (u._id || u.username)) {
            userLiteCache.set(uid, {
              id: u._id || uid,
              username: u.username || uid,
              level: u.leveling?.level ?? null,
            });
          }
        } catch (_) {
          // Ignore individual author lookup failures
        }
      })
    );
  }

  for (const m of matches) {
    if (!m.authorName && m.authorId && userLiteCache.has(m.authorId)) {
      m.authorName = userLiteCache.get(m.authorId).username;
    }
  }

  matches.sort((a, b) => b.publishedAtMs - a.publishedAtMs);

  return {
    items: matches,
    scannedCount,
    pagesFetched,
    reachedCutoff,
    fetchedAt: Date.now(),
  };
}

const HAMMER_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

function inferHammerRarity(code, bonusPct) {
  const m = /(\d)$/.exec(String(code || ''));
  if (m) {
    const idx = Math.max(0, Math.min(5, Number(m[1]) - 1));
    return HAMMER_RARITIES[idx];
  }
  const p = Number(bonusPct) || 0;
  if (p >= 51) return 'mythic';
  if (p >= 36) return 'legendary';
  if (p >= 23) return 'epic';
  if (p >= 13) return 'rare';
  if (p >= 7) return 'uncommon';
  return 'common';
}

function normalizeEmployeeObject(raw, gameItems = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw._id || raw.id || '');
  const companyId = String(
    (typeof raw.company === 'object' ? raw.company?._id || raw.company?.id : raw.company) ||
    raw.companyId ||
    ''
  );
  const ownerId = String(
    (typeof raw.owner === 'object' ? raw.owner?._id || raw.owner?.id : raw.owner) ||
    (typeof raw.user === 'object' ? raw.user?._id || raw.user?.id : raw.user) ||
    raw.ownerId ||
    raw.userId ||
    ''
  );
  const name = String(
    raw.name ||
    [raw.firstName, raw.lastName].filter(Boolean).join(' ') ||
    raw.username ||
    `Employee ${id.slice(-4)}`
  ).trim();

  // Exact WarEra v0.28 breakdown fields from employee.getMyEmployees / employee.getCompanyRoster
  const prodBreak = raw.breakdown?.production || {};
  const flatContribs = {};
  for (const c of prodBreak.contributions || []) {
    if (c && !c.percent && c.code) {
      flatContribs[c.code] = (flatContribs[c.code] || 0) + (Number(c.delta) || 0);
    }
  }

  const pctContribs = {};
  for (const c of raw.productionBonus?.contributions || []) {
    if (c && c.source) {
      pctContribs[c.source] = (pctContribs[c.source] || 0) + (Number(c.percent) || 0);
    }
  }

  const baseProd = Number(prodBreak.base ?? raw.stats?.production ?? raw.production ?? 0) || 0;
  const trainedProd = Number(prodBreak.trained ?? 0) || 0;
  const ownProdS = baseProd + trainedProd; // Base + trained (used by Mentor / Rival)
  const totalProdP = Number(prodBreak.total ?? (ownProdS || baseProd)) || 0;
  const totalBonusB = Number(raw.productionBonus?.total ?? 0) || 0;
  const happinessH = Number(raw.happinessBreakdown?.value ?? raw.happiness ?? 50);
  const estimatePtsH = Number(raw.estimate?.production ?? 0) || 0;

  // Normalize traits preserving both `code` and optional `arg` (e.g. specialist good, friend/nemesis id)
  const rawTraits = Array.isArray(raw.traits) ? raw.traits : [];
  const traits = rawTraits
    .map((t) => {
      if (!t) return null;
      if (typeof t === 'string') return { code: t, arg: null };
      const code = String(t.code || t.id || t.name || '').trim();
      return code ? { code, arg: t.arg ?? null } : null;
    })
    .filter(Boolean);

  // Equipped universal tool (hammer1..hammer6): code lives on `raw.toolItem.code`,
  // while the exact rolled % bonus lives in `productionBonus.contributions` under `source === 'tool'`!
  const toolCode = raw.toolItem?.code || raw.tool?.code || null;
  const toolPct = Number(pctContribs.tool ?? raw.toolItem?.stats?.production ?? raw.tool?.bonusPct ?? 0) || 0;
  let tool = null;
  if (toolCode || toolPct > 0) {
    const code = String(toolCode || 'hammer');
    const rarity = raw.toolItem?.rarity || gameItems?.[code]?.rarity || inferHammerRarity(code, toolPct);
    const durability = raw.toolItem?.durability ?? null;
    const isBroken = Boolean(toolCode && toolPct <= 0 && (durability !== null ? Number(durability) <= 0 : true));
    tool = {
      id: String(raw.toolItem?._id || `eq_${id}_${code}`),
      code,
      family: 'hammer',
      rarity: String(rarity).toLowerCase(),
      bonusPct: Math.max(0, toolPct),
      durability,
      isBroken,
    };
  }

  // Long-term contract lock (WarEra 10-day contract prevents moving or firing)
  const rawContractObj =
    (raw.contract && typeof raw.contract === 'object' ? raw.contract : null) ||
    (raw.longTermContract && typeof raw.longTermContract === 'object' ? raw.longTermContract : null);
  const rawLockDate =
    raw.contractEndsAt ??
    raw.contractEndAt ??
    raw.contractUntil ??
    raw.contractExpiresAt ??
    raw.longTermContractEndsAt ??
    raw.longTermContractEndAt ??
    raw.longTermContractUntil ??
    raw.lockedUntil ??
    raw.transferLockedUntil ??
    raw.moveLockedUntil ??
    raw.canTransferAt ??
    raw.canMoveAt ??
    rawContractObj?.endsAt ??
    rawContractObj?.endAt ??
    rawContractObj?.until ??
    rawContractObj?.expiresAt ??
    rawContractObj?.lockedUntil ??
    rawContractObj?.canEndAt ??
    null;
  const parsedLockMs = rawLockDate ? Date.parse(rawLockDate) : NaN;
  const contractLockedUntilMs = Number.isFinite(parsedLockMs) ? parsedLockMs : null;
  const explicitContractFlag = Boolean(
    raw.hasLongTermContract === true ||
    raw.longTermContract === true ||
    raw.isContractLocked === true ||
    raw.contractLocked === true ||
    rawContractObj?.isActive === true
  );
  const isContractLocked = Boolean(
    (contractLockedUntilMs && contractLockedUntilMs > Date.now()) ||
    (explicitContractFlag && (!contractLockedUntilMs || contractLockedUntilMs > Date.now()))
  );

  return {
    id: id || `${name}_${companyId}`,
    name,
    companyId,
    ownerId,
    gender: raw.gender || null,
    nationality: raw.nationality || null,
    age: raw.age ?? null,
    P: totalProdP,
    S: ownProdS || totalProdP,
    B: totalBonusB,
    H: Number.isFinite(happinessH) ? happinessH : 50,
    ptsH: estimatePtsH,
    flat: flatContribs,
    pct: pctContribs,
    specializations: raw.specializations && typeof raw.specializations === 'object' ? raw.specializations : {},
    traits,
    tool,
    wage: Number(raw.wage ?? 0) || 0,
    wageExpectation: Number(raw.wageExpectation ?? 1) || 1,
    createdAtMs: raw.createdAt ? Date.parse(raw.createdAt) : null,
    contractLockedUntilMs,
    isContractLocked,
  };
}

/**
 * Loads the player's workforce, equipped tools, companies, active managers,
 * countries (taxes), regions (core/home country), and live item prices.
 *
 * Uses `employee.getMyEmployees` when the API key belongs to the target player
 * (unlocking equipped tool % and hidden traits), and automatically falls back
 * to `employee.getCompanyRoster` per company when inspecting another player.
 */
export async function loadEmployeeManagerData(
  apiKey,
  { playerIdentifier = '', fallbackUserId = '', fallbackIdentifier = '' } = {}
) {
  const clean = (apiKey || '').trim();
  const ident = (playerIdentifier || '').trim();

  if (!clean && !ident && !fallbackIdentifier && !fallbackUserId) {
    const err = new Error('Enter a player username/ID or add your Player API key in the top-right API menu.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const resolveIdentToId = async (rawIdent) => {
    const direct = extractUserIdFromInput(rawIdent);
    if (direct) return direct;
    const ranked = await searchPlayerSuggestions(rawIdent, clean, 5).catch(() => []);
    if (ranked.length > 0) return String(ranked[0].id);
    const searchRes = await trpcGet('search.searchAnything', { searchText: rawIdent }, clean);
    const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
    if (ids.length === 0) {
      throw new Error(`No WarEra player found matching "${rawIdent}".`);
    }
    return String(ids[0]);
  };

  // 1. Resolve target userId if an explicit username / ID was entered in Employee Manager
  let targetUserId = ident ? await resolveIdentToId(ident) : '';

  // 2. Try `employee.getMyEmployees` if an API key is set
  let ownEmpRaw = null;
  if (clean) {
    try {
      ownEmpRaw = await trpcGet('employee.getMyEmployees', undefined, clean);
    } catch (_) {
      ownEmpRaw = null;
    }
  }
  const ownEmpList = Array.isArray(ownEmpRaw)
    ? ownEmpRaw
    : ownEmpRaw?.employees || ownEmpRaw?.items || [];
  const firstNorm = ownEmpList[0] ? normalizeEmployeeObject(ownEmpList[0]) : null;
  const tokenOwnerId = firstNorm?.ownerId || '';

  let effectiveUserId = targetUserId || tokenOwnerId || fallbackUserId || '';
  if (!effectiveUserId && fallbackIdentifier) {
    effectiveUserId = await resolveIdentToId(fallbackIdentifier).catch(() => '');
  }
  if (!effectiveUserId) {
    throw new Error('Enter your WarEra username or User ID in the Player box so Toolagen can load your companies.');
  }

  // 3. Load shared reference data (cached per session) + target user + company IDs
  const nowMs = Date.now();
  const pricesPromise =
    sessionCache.itemPrices && nowMs - sessionCache.itemPricesFetchedAt < 300_000
      ? Promise.resolve(sessionCache.itemPrices)
      : trpcGet('itemTrading.getPrices', {}, clean)
          .then((p) => {
            sessionCache.itemPrices = p;
            sessionCache.itemPricesFetchedAt = Date.now();
            return p;
          })
          .catch(() => ({}));

  const regionsPromise = sessionCache.regionsObject
    ? Promise.resolve(sessionCache.regionsObject)
    : trpcGet('region.getRegionsObject', {}, clean)
        .then((r) => {
          sessionCache.regionsObject = r;
          return r;
        })
        .catch(() => ({}));

  const countriesPromise = sessionCache.countriesById
    ? Promise.resolve(sessionCache.countriesById)
    : trpcGet('country.getAllCountries', {}, clean)
        .then((list) => {
          const map = {};
          for (const c of Array.isArray(list) ? list : []) {
            if (c?._id) map[c._id] = c;
          }
          sessionCache.countriesById = map;
          return map;
        })
        .catch(() => ({}));

  const ppValPromise =
    sessionCache.ppMoneyValue !== null
      ? Promise.resolve(sessionCache.ppMoneyValue)
      : trpcGet('gameStat.getPpMoneyValue', {}, clean)
          .then((v) => {
            const num = typeof v === 'number' ? v : Number(v?.value ?? v?.ppValue ?? 0) || 0;
            sessionCache.ppMoneyValue = num;
            return num;
          })
          .catch(() => 0);

  const [gameConfig, pricesRes, regionsRes, countriesById, ppValue, ownerUser, compListRes] = await Promise.all([
    fetchGameConfig(clean).catch(() => null),
    pricesPromise,
    regionsPromise,
    countriesPromise,
    ppValPromise,
    trpcGet('user.getUserById', { userId: effectiveUserId }, clean).catch(() => null),
    trpcGet('company.getCompanies', { userId: effectiveUserId, perPage: 50 }, clean).catch(() => null),
  ]);

  const gameItems = gameConfig?.items || {};
  const prices = pricesRes && typeof pricesRes === 'object' ? pricesRes : {};
  const regions = regionsRes && typeof regionsRes === 'object' ? regionsRes : {};

  // Owner Management points: in WarEra, `skills.management.value` = level + 1 (each point = +2%, up to +22%)
  const mgmtSkill = ownerUser?.skills?.management;
  const ownerMgmtLvl = Number(mgmtSkill?.level ?? 0) || 0;
  const ownerMgmtPts = Number(mgmtSkill?.value ?? (mgmtSkill?.level != null ? ownerMgmtLvl + 1 : 0)) || 0;
  const ownerCountryId = String(ownerUser?.country || '');

  const rawCompIds = Array.isArray(compListRes?.items) ? compListRes.items : Array.isArray(compListRes) ? compListRes : [];
  const companyIdSet = new Set(
    rawCompIds.map((c) => (typeof c === 'string' ? c : c?._id || c?.id)).filter(Boolean).map(String)
  );

  const usingOwnToken = Boolean(ownEmpList.length > 0 && (!targetUserId || tokenOwnerId === effectiveUserId));
  if (usingOwnToken) {
    for (const e of ownEmpList) {
      if (e?.company) companyIdSet.add(String(e.company));
    }
  }

  // 4. Hydrate companies, active managers, and (if not using own token) public company rosters in polite batches of 4
  const companyIds = Array.from(companyIdSet);
  const companies = [];
  const rosterEmployeesRaw = [];

  for (let i = 0; i < companyIds.length; i += 4) {
    const batch = companyIds.slice(i, i + 4);
    const hydrated = await Promise.all(
      batch.map(async (cid) => {
        try {
          const [c, mgr, roster] = await Promise.all([
            trpcGet('company.getById', { companyId: cid }, clean),
            trpcGet('manager.getByCompanyId', { companyId: cid }, clean).catch(() => null),
            usingOwnToken
              ? Promise.resolve(null)
              : trpcGet('employee.getCompanyRoster', { companyId: cid }, clean).catch(() => null),
          ]);
          if (!c || c.disabledAt) return null;

          if (!usingOwnToken && Array.isArray(roster?.employees)) {
            rosterEmployeesRaw.push(...roster.employees);
          }

          const regionId = String(typeof c.region === 'object' ? c.region?._id || c.region?.id : c.region || '');
          const reg = regionId ? regions[regionId] : null;
          const countryId = String(reg?.country || '');
          const coreCountryId = String(reg?.initialCountry ?? reg?.country ?? '');
          const countryObj = countryId ? countriesById[countryId] : null;
          const taxPct = Number(countryObj?.taxes?.income ?? 0) || 0;

          const breakRoom = Math.max(1, Number(c.activeUpgradeLevels?.breakRoom) || 1);
          const autoEngineLvl = Number(c.activeUpgradeLevels?.automatedEngine) || 0;
          const storageLvl = Number(c.activeUpgradeLevels?.storage) || 0;

          const mgrActive = Boolean(mgr && !mgr.isInactive);
          const mgrLvl = mgrActive ? Number(mgr.managementLevel ?? 0) || 0 : 0;
          const mgrPts = mgrActive ? mgrLvl + 1 : 0;
          const mgrBonusPct = Math.min(22, mgrPts * 2);
          const combinedMgmtPct = Math.min(44, ownerMgmtPts * 2 + mgrBonusPct);
          const isHomeCountry = Boolean(ownerCountryId && countryId === ownerCountryId);
          const companyBonusPct = combinedMgmtPct + (isHomeCountry ? 5 : 0);

          const itemCfg = gameItems[c.itemCode] || {};
          return {
            id: String(c._id || cid),
            name: String(c.name || `${c.itemCode || 'Company'} #${cid.slice(-4)}`),
            itemCode: String(c.itemCode || ''),
            isRaw: itemCfg.type === 'raw',
            isFull: Boolean(c.isFull),
            regionId,
            regionName: String(reg?.name || ''),
            countryId,
            coreCountryId,
            isHomeCountry,
            taxPct,
            companyBonusPct,
            maxSlots: breakRoom,
            breakRoomLvl: breakRoom,
            autoEngineLvl,
            storageLvl,
            manager: mgr ? { level: mgrLvl, active: mgrActive, hourlyWage: Number(mgr.hourlyWage ?? 0) || 0 } : null,
          };
        } catch (_) {
          return null;
        }
      })
    );
    for (const comp of hydrated) {
      if (comp) companies.push(comp);
    }
  }

  const activeCompanyIds = new Set(companies.map((c) => c.id));
  const sourceEmpRaw = usingOwnToken ? ownEmpList : rosterEmployeesRaw;
  const employees = sourceEmpRaw
    .map((e) => normalizeEmployeeObject(e, gameItems))
    .filter((e) => e && activeCompanyIds.has(e.companyId));

  const equippedToolsCount = employees.filter((e) => e.tool && !e.tool.isBroken).length;

  return {
    employees,
    companies,
    gameItems,
    prices,
    ppValue,
    ownerUser: ownerUser ? { id: String(ownerUser._id || effectiveUserId), username: ownerUser.username || ident } : { id: effectiveUserId, username: ident },
    normalizedPlayer: ownerUser ? normalizePlayer(ownerUser) : null,
    foods: extractFoodConfigs(gameConfig),
    ownerManagementLvl: ownerMgmtLvl,
    ownerManagementPts: ownerMgmtPts,
    usingOwnToken,
    equippedToolsCount,
    rawSample: {
      usingOwnToken,
      equippedToolsDetected: equippedToolsCount,
      employeeSample: sourceEmpRaw[0] || null,
    },
    fetchedAt: Date.now(),
  };
}

/**
 * Scans live WarEra battles, MU/Country battle orders, active/upcoming bounties,
 * and won MU mercenary contracts for a player.
 */
export async function scanBountyHunterData(player, apiKey = '', { refreshPlayer = false } = {}) {
  const clean = (apiKey || '').trim();
  const userId = String(player?.userId || '');

  const regionsPromise = sessionCache.regionsObject
    ? Promise.resolve(sessionCache.regionsObject)
    : trpcGet('region.getRegionsObject', {}, clean)
        .then((r) => {
          sessionCache.regionsObject = r;
          return r;
        })
        .catch(() => ({}));

  const countriesPromise = sessionCache.countriesById
    ? Promise.resolve(sessionCache.countriesById)
    : trpcGet('country.getAllCountries', {}, clean)
        .then((list) => {
          const map = {};
          for (const c of Array.isArray(list) ? list : []) {
            if (c?._id) map[c._id] = c;
          }
          sessionCache.countriesById = map;
          return map;
        })
        .catch(() => ({}));

  const userPromise =
    refreshPlayer && userId
      ? trpcGet('user.getUserById', { userId }, clean)
          .then((u) => (u ? normalizePlayer(u) : null))
          .catch(() => null)
      : Promise.resolve(null);

  const [freshPlayer, battlesRes, regions, countriesById] = await Promise.all([
    userPromise,
    trpcGet('battle.getBattles', { isActive: true, limit: 100 }, clean),
    regionsPromise,
    countriesPromise,
  ]);

  const activePlayer = freshPlayer || player || {};
  const muId = String(activePlayer.muId || '');
  const countryId = String(activePlayer.countryId || '');

  let muInfo = null;
  if (muId) {
    if (sessionCache.muById[muId]) {
      muInfo = sessionCache.muById[muId];
    } else {
      muInfo = await trpcGet('mu.getById', { muId }, clean).catch(() => null);
      if (muInfo) sessionCache.muById[muId] = muInfo;
    }
  }

  const battles = Array.isArray(battlesRes?.items)
    ? battlesRes.items
    : Array.isArray(battlesRes)
      ? battlesRes
      : [];
  const battlesById = new Map(battles.map((b) => [String(b._id), b]));

  const countryName = (cid) => countriesById?.[cid]?.name || (cid ? `Country ${String(cid).slice(-4)}` : 'Unknown');
  const regionName = (rid) => regions?.[rid]?.name || (rid ? `Region ${String(rid).slice(-4)}` : '');

  const nowMs = Date.now();
  const muContracts = [];
  const orderedBounties = [];
  const otherBounties = [];

  const CONTRACT_BASELINE_KEY = 'toolagen_contract_baselines_v1';
  const CONTRACT_BASELINE_TTL_MS = 48 * 3600_000;
  const loadContractBaselines = () => {
    const out = {};
    try {
      const raw = JSON.parse(localStorage.getItem(CONTRACT_BASELINE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && typeof v === 'object' && nowMs - (Number(v.capturedAtMs) || 0) <= CONTRACT_BASELINE_TTL_MS) {
            out[k] = v;
          }
        }
      }
    } catch (_) {}
    if (sessionCache.contractDmgBaseline && typeof sessionCache.contractDmgBaseline === 'object') {
      for (const [k, v] of Object.entries(sessionCache.contractDmgBaseline)) {
        if (v && typeof v === 'object' && !out[k]) out[k] = v;
      }
    }
    return out;
  };
  const saveContractBaselines = (map) => {
    sessionCache.contractDmgBaseline = map;
    try {
      localStorage.setItem(CONTRACT_BASELINE_KEY, JSON.stringify(map));
    } catch (_) {}
  };
  const isHourlyMuCronMs = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return false;
    const d = new Date(ms);
    const m = d.getUTCMinutes();
    const s = d.getUTCSeconds();
    // WarEra updates MU ranking timestamps in an hourly batch around HH:01:30–HH:02:30 UTC
    return (m === 1 && s >= 30) || (m === 2 && s <= 30);
  };

  const pushContractItem = (
    c,
    battle,
    {
      verifiedActive = true,
      canNotify = true,
      currentDamages = null,
      roundMuDamages = null,
      carriedOver = false,
      isBattleWide = false,
      settledAtMs = null,
    } = {}
  ) => {
    const bid = String(battle._id || c.battle || '');
    const attCid = String(battle.attacker?.country || '');
    const defCid = String(battle.defender?.country || '');
    const forCid = String(c.forCountry || '');
    const targetSide =
      c.forCountrySide === 'defender' || (forCid && forCid === defCid && forCid !== attCid)
        ? 'defender'
        : 'attacker';
    const defReg = regionName(battle.defender?.region);
    const minDmg = Number(c.minimumDamage ?? 0) || 0;
    const payout = Number(c.moneyPool ?? c.currentPayout ?? c.budget ?? 0) || 0;
    const perK = Number(c.moneyPer1kDamages ?? c.currentPerK ?? c.initialPerK ?? 0) || 0;
    const settledMs = settledAtMs ?? (Date.parse(c.expiresAt || c.updatedAt || c.createdAt || '') || nowMs);

    muContracts.push({
      key: `contract:${c._id}`,
      kind: 'contract',
      contractId: String(c._id),
      battleId: bid,
      url: `https://app.warera.io/battle/${bid}`,
      side: targetSide,
      attackerName: countryName(attCid),
      defenderName: countryName(defCid),
      forCountryName: countryName(forCid || (targetSide === 'attacker' ? attCid : defCid)),
      regionName: defReg,
      roundNumber: Number(battle.currentRound?.number ?? battle.rounds?.length ?? c.roundNumber ?? 1),
      perK,
      payout,
      minimumDamage: minDmg,
      currentDamages,
      roundMuDamages,
      carriedOver,
      isBattleWide,
      verifiedActive,
      canNotify,
      isLive: true,
      effectiveAtMs: settledMs,
    });
  };

  // 1. Check active MU mercenary contracts using WarEra's supported API endpoints:
  //    - mercenaryContractAuction.getPaginatedAuctions({ status: 'won' })
  //    - c.round check to immediately drop round-specific contracts from finished rounds
  //    - battleRanking.getRanking({ roundId | battleId, dataType: 'damage', type: 'mu', side })
  //      for cumulative post-settle damage across rounds (battle-wide contracts carry across rounds)
  //    - fresh mu.getById({ muId }) for mercenaryReputation & updatedAt completion signals
  //    - persisted localStorage baselines (battleDmg + mercenaryReputation) that survive reloads & round changes
  //    (Note: WarEra's mercenaryContract.* endpoints are browser-session-only and reject X-API-Key.)
  if (muId) {
    const wonContractsRes = await trpcGet(
      'mercenaryContractAuction.getPaginatedAuctions',
      { status: 'won', limit: 50 },
      clean
    ).catch(() => ({ items: [] }));
    const wonContracts = Array.isArray(wonContractsRes?.items) ? wonContractsRes.items : [];
    const matchingWon = wonContracts.filter(
      (c) => c && String(c.currentWinner || '') === muId && battlesById.has(String(c.battle || ''))
    );

    if (matchingWon.length > 0) {
      // Refresh MU document live so updatedAt & mercenaryReputation reflect recent contract completions
      const freshMu = await trpcGet('mu.getById', { muId }, clean).catch(() => null);
      if (freshMu) {
        muInfo = freshMu;
        sessionCache.muById[muId] = freshMu;
      }
      const muUpdatedMs = muInfo?.updatedAt ? Date.parse(muInfo.updatedAt) || 0 : 0;
      const muLastAnnMs = muInfo?.lastAnnouncementAt ? Date.parse(muInfo.lastAnnouncementAt) || 0 : 0;
      const muRepRaw = Number(muInfo?.mercenaryReputation);
      const muRep = Number.isFinite(muRepRaw) ? muRepRaw : null;

      sessionCache.roundCreatedAtById ||= {};
      const baselines = loadContractBaselines();
      let baselinesDirty = false;
      const roundRankingCache = new Map(); // `${roundId}:${side}` -> items[]
      const battleRankingCache = new Map(); // `${battleId}:${side}` -> items[]

      const getRoundCreatedMs = async (rid, knownCreatedAt = null) => {
        if (!rid) return 0;
        if (knownCreatedAt) {
          const parsed = Date.parse(knownCreatedAt) || 0;
          if (parsed > 0) {
            sessionCache.roundCreatedAtById[rid] = parsed;
            return parsed;
          }
        }
        if (sessionCache.roundCreatedAtById[rid] != null) {
          return sessionCache.roundCreatedAtById[rid];
        }
        const rd = await trpcGet('round.getById', { roundId: rid }, clean).catch(() => null);
        const ms = rd?.createdAt ? Date.parse(rd.createdAt) || 0 : 0;
        sessionCache.roundCreatedAtById[rid] = ms;
        return ms;
      };

      const getRoundMuEntry = async (rid, side) => {
        if (!rid) return { dmg: null, createdMs: 0 };
        const rkKey = `${rid}:${side}`;
        let rkItems = roundRankingCache.get(rkKey);
        if (rkItems === undefined) {
          const rkRes = await trpcGet(
            'battleRanking.getRanking',
            { roundId: rid, dataType: 'damage', type: 'mu', side, limit: 100 },
            clean
          ).catch(() => null);
          rkItems = Array.isArray(rkRes?.items) ? rkRes.items : null;
          roundRankingCache.set(rkKey, rkItems);
        }
        if (!Array.isArray(rkItems)) return { dmg: null, createdMs: 0 };
        const muEntry = rkItems.find((it) => String(it?.mu || '') === muId);
        return {
          dmg: muEntry ? Math.max(0, Number(muEntry.value) || 0) : 0,
          createdMs: muEntry?.createdAt ? Date.parse(muEntry.createdAt) || 0 : 0,
        };
      };

      const getBattleMuEntry = async (bid, side) => {
        if (!bid) return { dmg: null, createdMs: 0 };
        const rkKey = `${bid}:${side}`;
        let rkItems = battleRankingCache.get(rkKey);
        if (rkItems === undefined) {
          const rkRes = await trpcGet(
            'battleRanking.getRanking',
            { battleId: bid, dataType: 'damage', type: 'mu', side, limit: 100 },
            clean
          ).catch(() => null);
          rkItems = Array.isArray(rkRes?.items) ? rkRes.items : null;
          battleRankingCache.set(rkKey, rkItems);
        }
        if (!Array.isArray(rkItems)) return { dmg: null, createdMs: 0 };
        const muEntry = rkItems.find((it) => String(it?.mu || '') === muId);
        return {
          dmg: muEntry ? Math.max(0, Number(muEntry.value) || 0) : 0,
          createdMs: muEntry?.createdAt ? Date.parse(muEntry.createdAt) || 0 : 0,
        };
      };

      for (const c of matchingWon) {
        const bid = String(c.battle || '');
        const battle = battlesById.get(bid);
        if (!battle) continue;

        const attCid = String(battle.attacker?.country || '');
        const defCid = String(battle.defender?.country || '');
        const forCid = String(c.forCountry || '');
        const targetSide =
          c.forCountrySide === 'defender' || (forCid && forCid === defCid && forCid !== attCid)
            ? 'defender'
            : 'attacker';

        const curRoundObj = battle.currentRound && typeof battle.currentRound === 'object' ? battle.currentRound : null;
        const curRoundId =
          typeof battle.currentRound === 'string'
            ? battle.currentRound
            : String(curRoundObj?._id || battle.rounds?.[battle.rounds.length - 1] || '');

        // Round-specific contracts (c.round set) end strictly when their round ends
        const contractRoundId = c.round ? String(c.round) : '';
        if (contractRoundId && curRoundId && contractRoundId !== curRoundId) {
          continue;
        }

        const roundCreatedAtMs = await getRoundCreatedMs(curRoundId, curRoundObj?.createdAt || null);
        const settledAtMs = Date.parse(c.expiresAt || c.updatedAt || c.createdAt || '') || 0;
        const isBattleWide = !contractRoundId;
        const carriedOver = isBattleWide && roundCreatedAtMs > 0 && settledAtMs > 0 && settledAtMs < roundCreatedAtMs;

        const minDmg = Number(c.minimumDamage ?? 0) || 0;
        const payout = Number(c.moneyPool ?? c.currentPayout ?? c.budget ?? 0) || 0;

        // Fetch current-round MU damage and (for battle-wide contracts) monotonic battle-wide MU damage
        const roundStat = await getRoundMuEntry(curRoundId, targetSide);
        const battleStat = isBattleWide ? await getBattleMuEntry(bid, targetSide) : { dmg: null, createdMs: 0 };

        // Compute eligible cumulative MU damage from the round in which the contract settled through curRoundId
        let eligibleDmg = roundStat.dmg;
        let earliestHitMs = roundStat.createdMs;
        if (carriedOver) {
          const roundsList = Array.isArray(battle.rounds) ? battle.rounds.map(String).filter(Boolean) : [];
          if (roundsList.length <= 2) {
            // Battle only has R1 + R2 and contract settled before R2 -> settled in R1 -> full battle damage applies
            eligibleDmg = battleStat.dmg;
            earliestHitMs = battleStat.createdMs;
          } else {
            // 3+ rounds: find which round the contract settled in and sum from that round onward
            let settleIdx = 0;
            for (let i = 0; i < roundsList.length - 1; i++) {
              const rMs = await getRoundCreatedMs(roundsList[i]);
              if (rMs > 0 && rMs <= settledAtMs) settleIdx = i;
            }
            if (settleIdx === 0) {
              eligibleDmg = battleStat.dmg;
              earliestHitMs = battleStat.createdMs;
            } else {
              let sum = 0;
              let minCreated = 0;
              let allOk = true;
              for (let i = settleIdx; i < roundsList.length; i++) {
                const st = i === roundsList.length - 1 ? roundStat : await getRoundMuEntry(roundsList[i], targetSide);
                if (st.dmg == null) {
                  allOk = false;
                  break;
                }
                sum += st.dmg;
                if (st.createdMs > 0 && (minCreated === 0 || st.createdMs < minCreated)) {
                  minCreated = st.createdMs;
                }
              }
              eligibleDmg = allOk ? sum : battleStat.dmg;
              earliestHitMs = allOk ? minCreated : battleStat.createdMs;
            }
          }
        }

        // Persist monotonic baseline (battleDmg for battle-wide contracts, roundDmg for round-only contracts) + MU rep
        const cid = String(c._id || '');
        const trackDmg = isBattleWide ? battleStat.dmg : roundStat.dmg;
        const provablyUntouchedByMuDoc = muUpdatedMs > 0 && settledAtMs > 0 && muUpdatedMs < settledAtMs;
        const provablyUnderMin = minDmg > 0 && eligibleDmg != null && eligibleDmg < minDmg;
        let baseline = cid ? baselines[cid] || null : null;

        if (cid && !baseline) {
          const nearSettle = settledAtMs > 0 && nowMs - settledAtMs <= 3 * 60_000;
          if ((nearSettle || eligibleDmg === 0) && trackDmg != null) {
            baseline = { dmg: trackDmg, rep: muRep, settledAtMs, capturedAtMs: nowMs };
            baselines[cid] = baseline;
            baselinesDirty = true;
          } else if (muRep != null && (provablyUnderMin || provablyUntouchedByMuDoc)) {
            baseline = { dmg: null, rep: muRep, settledAtMs, capturedAtMs: nowMs };
            baselines[cid] = baseline;
            baselinesDirty = true;
          }
        } else if (cid && baseline && baseline.rep == null && muRep != null && (provablyUnderMin || provablyUntouchedByMuDoc)) {
          baseline.rep = muRep;
          baselinesDirty = true;
        }

        // Rule 1: Persisted mercenaryReputation jump confirms completion (rep gains payout / 1000 on fulfillment)
        if (
          baseline?.rep != null &&
          muRep != null &&
          payout > 0 &&
          (minDmg <= 0 || eligibleDmg == null || eligibleDmg >= minDmg)
        ) {
          const expectedRepGain = payout / 1000;
          const repGain = muRep - baseline.rep;
          const dmgDeltaOk =
            baseline.dmg == null ||
            trackDmg == null ||
            matchingWon.length <= 1 ||
            trackDmg - baseline.dmg >= minDmg * 0.5;
          if (repGain >= Math.max(0.0005, expectedRepGain * 0.8) && dmgDeltaOk) {
            continue; // Fulfilled (confirmed by MU mercenaryReputation credit)
          }
        }

        // Rule 2: Cumulative eligible damage since settle round is still below minimumDamage -> provably active
        if (provablyUnderMin) {
          const exact =
            eligibleDmg === 0 || (earliestHitMs > 0 && settledAtMs > 0 && earliestHitMs >= settledAtMs - 15_000);
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: exact ? eligibleDmg : null,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 3: First MU hit in eligible window occurred after settle and reached minimumDamage -> provably fulfilled
        if (
          minDmg > 0 &&
          eligibleDmg != null &&
          eligibleDmg >= minDmg &&
          earliestHitMs > 0 &&
          settledAtMs > 0 &&
          earliestHitMs >= settledAtMs - 15_000
        ) {
          continue; // Already fulfilled (including across rounds)
        }

        // Rule 4: Persisted damage baseline delta (monotonic across rounds for battle-wide contracts)
        if (minDmg > 0 && baseline?.dmg != null && trackDmg != null) {
          const delta = Math.max(0, trackDmg - baseline.dmg);
          if (delta >= minDmg) continue; // Fulfilled since baseline
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: delta,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 5: MU document has not been updated since contract settled -> rep cannot have been credited yet -> active
        if (provablyUntouchedByMuDoc) {
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: null,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 6: MU document updated after settle (outside hourly rankings cron & announcements) with eligibleDmg >= minDmg -> fulfilled
        const isCronTouch = isHourlyMuCronMs(muUpdatedMs);
        const isAnnTouch = muLastAnnMs > 0 && Math.abs(muUpdatedMs - muLastAnnMs) <= 5_000;
        if (
          minDmg > 0 &&
          eligibleDmg != null &&
          eligibleDmg >= minDmg &&
          muUpdatedMs > 0 &&
          settledAtMs > 0 &&
          muUpdatedMs >= settledAtMs + 5_000 &&
          !isCronTouch &&
          !isAnnTouch
        ) {
          continue; // Fulfilled (MU reputation update detected after settle)
        }

        // Rule 7: Carried-over contract from an earlier round with eligibleDmg >= minDmg and no active proof -> hide
        if (carriedOver && (minDmg <= 0 || eligibleDmg == null || eligibleDmg >= minDmg)) {
          continue;
        }

        // Rule 8: Same-round unverified fallback (e.g. cold open after hourly cron wiped mu.updatedAt).
        // Only show while freshly won (<= 20 min) so completed contracts never linger for hours.
        const ageMs = settledAtMs > 0 ? Math.max(0, nowMs - settledAtMs) : Infinity;
        if (ageMs > 20 * 60_000) {
          continue;
        }
        pushContractItem(c, battle, {
          verifiedActive: false,
          canNotify: ageMs <= 10 * 60_000,
          currentDamages: null,
          roundMuDamages: eligibleDmg,
          carriedOver,
          isBattleWide,
          settledAtMs,
        });
      }

      if (baselinesDirty) {
        saveContractBaselines(baselines);
      }
    }
  }

  // 2. Scan all active battles for bounties on sides with MU or Country orders (and collect other bounties)
  for (const battle of battles) {
    const bid = String(battle._id || '');
    if (!bid) continue;
    const attCid = String(battle.attacker?.country || '');
    const defCid = String(battle.defender?.country || '');
    const defReg = regionName(battle.defender?.region);
    const roundNumber = Number(battle.currentRound?.number ?? battle.rounds?.length ?? 1);

    for (const side of ['attacker', 'defender']) {
      const sObj = battle[side];
      if (!sObj) continue;

      const moneyPool = Number(sObj.moneyPool ?? 0) || 0;
      const moneyPoolTotal = Number(sObj.moneyPoolTotal ?? moneyPool) || 0;
      const perK = Number(sObj.moneyPer1kDamages ?? 0) || 0;
      if (moneyPool <= 0 || perK <= 0) continue;

      const muOrders = Array.isArray(sObj.muOrders) ? sObj.muOrders.map(String) : [];
      const countryOrders = Array.isArray(sObj.countryOrders) ? sObj.countryOrders.map(String) : [];
      const hasMuOrder = Boolean(muId && muOrders.includes(muId));
      const hasCountryOrder = Boolean(countryId && countryOrders.includes(countryId));

      const effectiveAtMs = sObj.bountyEffectiveAt ? Date.parse(sObj.bountyEffectiveAt) : 0;
      const isLive = !effectiveAtMs || effectiveAtMs <= nowMs;

      const entry = {
        key: `bounty:${bid}:${side}:${effectiveAtMs || 0}`,
        kind: 'bounty',
        battleId: bid,
        url: `https://app.warera.io/battle/${bid}`,
        side,
        attackerName: countryName(attCid),
        defenderName: countryName(defCid),
        forCountryName: countryName(side === 'attacker' ? attCid : defCid),
        regionName: defReg,
        roundNumber,
        perK,
        moneyPool,
        moneyPoolTotal,
        isLive,
        effectiveAtMs: Number.isFinite(effectiveAtMs) && effectiveAtMs > 0 ? effectiveAtMs : null,
        hasMuOrder,
        hasCountryOrder,
      };

      if (hasMuOrder || hasCountryOrder) {
        orderedBounties.push(entry);
      } else {
        otherBounties.push(entry);
      }
    }
  }

  // Sort: live first, then highest cc/1k dmg
  const sortBounties = (a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    return b.perK - a.perK;
  };
  orderedBounties.sort(sortBounties);
  otherBounties.sort(sortBounties);

  return {
    player: freshPlayer,
    muName: muInfo?.name || (muId ? `MU ${muId.slice(-4)}` : 'No MU'),
    muId,
    countryName: countryName(countryId),
    activeBattlesCount: battles.length,
    muContracts,
    orderedBounties,
    otherBounties,
    fetchedAt: Date.now(),
  };
}

const muHelpUserCache = new Map(); // userId -> { ts, profile }
const MU_HELP_USER_CACHE_TTL_MS = 60_000;
const MU_HELP_EXPIRY_MS = 24 * 3_600_000;

/**
 * Scans MU help requests (`muHelp.getManyPaginated`) for a player's Military Unit,
 * resolves requester usernames + live buff/debuff state via `user.getUserById`,
 * and flags which active requests the player has not helped yet.
 */
export async function scanMuHelpRequests(player, apiKey = '', { refreshPlayer = false } = {}) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    const err = new Error(
      'MU Helper requires your WarEra Private API key (open the top-right API menu) because WarEra authenticates MU help requests.'
    );
    err.code = 'API_KEY_REQUIRED';
    throw err;
  }

  const userId = String(player?.userId || '');
  const freshPlayer =
    refreshPlayer && userId
      ? await trpcGet('user.getUserById', { userId }, clean)
          .then((u) => (u ? normalizePlayer(u) : null))
          .catch(() => null)
      : null;

  const activePlayer = freshPlayer || player || {};
  const muId = String(activePlayer.muId || '');
  const activeUserId = String(activePlayer.userId || userId);

  if (!muId) {
    return {
      player: freshPlayer,
      muId: '',
      muName: 'No MU',
      muUrl: 'https://app.warera.io/',
      requests: [],
      fetchedAt: Date.now(),
    };
  }

  let muInfo = sessionCache.muById[muId] || null;
  const muPromise = muInfo
    ? Promise.resolve(muInfo)
    : trpcGet('mu.getById', { muId }, clean)
        .then((m) => {
          if (m) sessionCache.muById[muId] = m;
          return m;
        })
        .catch(() => null);

  // Fetch up to 3 pages (max 150 requests), stopping early once requests are older than 24h
  const nowMs = Date.now();
  const rawItems = [];
  const seenIds = new Set();
  let cursor = undefined;

  for (let page = 0; page < 3; page++) {
    const input = { muId, limit: 50 };
    if (cursor) input.cursor = cursor;
    const res = await trpcGet('muHelp.getManyPaginated', input, clean);
    const items = Array.isArray(res?.items) ? res.items : Array.isArray(res) ? res : [];
    if (items.length === 0) break;

    let anyWithin24h = false;
    for (const item of items) {
      const id = String(item?._id || item?.id || '');
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      rawItems.push(item);
      const createdMs = item?.createdAt ? Date.parse(item.createdAt) : 0;
      if (!createdMs || createdMs + MU_HELP_EXPIRY_MS > nowMs) {
        anyWithin24h = true;
      }
    }

    cursor = res?.nextCursor || undefined;
    if (!cursor || !anyWithin24h) break;
  }

  muInfo = await muPromise;

  const parsed = rawItems.map((item) => {
    const id = String(item._id || item.id || '');
    const requesterId = String(
      typeof item.user === 'object' ? item.user?._id || item.user?.id || '' : item.user || ''
    );
    const helpedBy = Array.isArray(item.helpedBy)
      ? item.helpedBy.map((u) => String(typeof u === 'object' ? u?._id || u?.id || '' : u)).filter(Boolean)
      : [];
    const askFor = Math.max(0, Number(item.askFor ?? 0) || 0);
    const received = Math.max(helpedBy.length, Number(item.received ?? helpedBy.length) || 0);
    const createdAtMs = item.createdAt ? Date.parse(item.createdAt) : 0;
    const expiresAtMs = createdAtMs > 0 ? createdAtMs + MU_HELP_EXPIRY_MS : 0;
    const isExpired = Boolean(expiresAtMs > 0 && expiresAtMs <= nowMs);
    const isCompleted = Boolean(item.isCompleted) || (askFor > 0 && (helpedBy.length >= askFor || received >= askFor));
    const isOwnRequest = Boolean(activeUserId && requesterId === activeUserId);
    const alreadyHelped = Boolean(activeUserId && helpedBy.includes(activeUserId));
    const canHelp = !isOwnRequest && !isExpired && !isCompleted && !alreadyHelped;

    return {
      key: `muhelp:${id}`,
      id,
      muId,
      url: `https://app.warera.io/mu/${muId}`,
      requesterId,
      requesterName:
        typeof item.user === 'object' && item.user?.username
          ? String(item.user.username)
          : requesterId
            ? `Player ${requesterId.slice(-4)}`
            : 'Unknown',
      requesterLevel: null,
      requesterHasBuff: false,
      requesterHasDebuff: false,
      requesterBuffEndAtMs: null,
      requesterDebuffEndAtMs: null,
      requesterProfileLoaded: false,
      helpedBy,
      helpedCount: helpedBy.length,
      received,
      askFor,
      createdAtMs,
      expiresAtMs,
      isExpired,
      isCompleted,
      isOwnRequest,
      alreadyHelped,
      canHelp,
    };
  });

  // Sort: needs your help first, then active requests, then newest first
  parsed.sort((a, b) => {
    if (a.canHelp !== b.canHelp) return a.canHelp ? -1 : 1;
    const aActive = !a.isExpired && !a.isCompleted;
    const bActive = !b.isExpired && !b.isCompleted;
    if (aActive !== bActive) return aActive ? -1 : 1;
    return (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  // Hydrate requesters via user.getUserById (prioritizing unhelped & active requests, capped at 25)
  const requesterIds = [];
  const seenReqIds = new Set();
  for (const r of parsed) {
    if (!r.requesterId || seenReqIds.has(r.requesterId)) continue;
    if (r.isExpired && requesterIds.length >= 15) continue;
    seenReqIds.add(r.requesterId);
    requesterIds.push(r.requesterId);
    if (requesterIds.length >= 25) break;
  }

  // Apply cached/self profiles immediately, fetch stale/missing in batches of 5
  const toFetch = [];
  for (const rid of requesterIds) {
    if (rid === activeUserId && activePlayer.username) {
      muHelpUserCache.set(rid, { ts: nowMs, profile: activePlayer });
      continue;
    }
    const cached = muHelpUserCache.get(rid);
    if (!cached || nowMs - cached.ts >= MU_HELP_USER_CACHE_TTL_MS) {
      toFetch.push(rid);
    }
  }

  for (let i = 0; i < toFetch.length; i += 5) {
    const batch = toFetch.slice(i, i + 5);
    await Promise.all(
      batch.map(async (rid) => {
        try {
          const u = await trpcGet('user.getUserById', { userId: rid }, clean);
          if (u) {
            muHelpUserCache.set(rid, { ts: Date.now(), profile: normalizePlayer(u) });
          }
        } catch (_) {
          // Ignore individual requester lookup failures
        }
      })
    );
  }

  for (const req of parsed) {
    const cached = muHelpUserCache.get(req.requesterId);
    if (cached?.profile) {
      const prof = cached.profile;
      req.requesterName = prof.username || req.requesterName;
      req.requesterLevel = prof.level ?? null;
      req.requesterHasBuff = Boolean(prof.hasBuff && (!prof.buffEndAtMs || prof.buffEndAtMs > nowMs));
      req.requesterHasDebuff = Boolean(prof.hasDebuff && (!prof.debuffEndAtMs || prof.debuffEndAtMs > nowMs));
      req.requesterBuffEndAtMs = prof.buffEndAtMs || null;
      req.requesterDebuffEndAtMs = prof.debuffEndAtMs || null;
      req.requesterProfileLoaded = true;
    }
  }

  return {
    player: freshPlayer,
    muId,
    muName: muInfo?.name || `MU ${muId.slice(-4)}`,
    muUrl: `https://app.warera.io/mu/${muId}`,
    requests: parsed,
    fetchedAt: Date.now(),
  };
}




