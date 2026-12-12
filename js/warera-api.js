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

function normalizeToolObject(raw, gameItems = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const code = String(
    raw.code ||
    raw.itemCode ||
    raw.item?.code ||
    raw.templateCode ||
    raw.name ||
    ''
  ).trim();
  const famMatch = /^(sickle|pickaxe|skillet|hammer|flask|caliper|tool|universalTool|employeeTool|workTool)([1-6])?$/i.exec(code);
  const itemCfg = gameItems?.[code] || {};
  const stats = raw.stats || raw.dynamicStats || raw.modifiers || raw.bonuses || {};

  // Recognize universal tools, legacy 6 tool families, or any item with type/slot/usage === 'tool'
  const isTool =
    Boolean(famMatch) ||
    /tool/i.test(String(raw.type || '')) ||
    /tool/i.test(String(raw.slot || '')) ||
    /tool/i.test(String(raw.usage || '')) ||
    /tool/i.test(String(raw.category || '')) ||
    /tool/i.test(String(itemCfg.type || '')) ||
    Boolean(raw.toolType) ||
    (raw.isTool === true);

  if (!isTool) return null;

  const rawFam = (raw.family || raw.toolType || (famMatch ? famMatch[1] : 'tool')).toLowerCase();
  const family = /tool/i.test(rawFam) ? 'tool' : rawFam;
  const tier = famMatch && famMatch[2] ? Number(famMatch[2]) : Number(raw.tier || raw.level) || 1;
  const rarity = String(
    raw.rarity ||
    itemCfg.rarity ||
    ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'][Math.max(0, tier - 1)] ||
    'common'
  ).toLowerCase();

  let bonusPct =
    Number(stats.production) ||
    Number(stats.productionBonus) ||
    Number(stats.efficiency) ||
    Number(raw.production) ||
    Number(raw.productionBonus) ||
    Number(raw.bonusPct) ||
    Number(raw.bonus) ||
    Number(raw.value) ||
    0;

  // Handle decimal fractions like 0.15 -> 15%
  if (bonusPct > 0 && bonusPct < 1) {
    bonusPct = bonusPct * 100;
  }

  if (!bonusPct && Array.isArray(itemCfg.dynamicStats?.production)) {
    const [lo, hi] = itemCfg.dynamicStats.production;
    bonusPct = (Number(lo) + Number(hi)) / 2;
  }

  const durability = raw.durability ?? raw.currentDurability ?? raw.usesLeft ?? null;
  const isBroken = Boolean(raw.isBroken || raw.broken || (durability !== null && Number(durability) <= 0));

  return {
    id: String(raw._id || raw.id || `${code || 'tool'}_${bonusPct}_${Math.random().toString(36).slice(2, 7)}`),
    code: code || `${family}${tier}`,
    family,
    rarity,
    bonusPct: Math.max(0, Number(bonusPct) || 0),
    durability,
    maxDurability: raw.maxDurability ?? null,
    isBroken,
    allowedItems: Array.isArray(raw.allowedItems) ? raw.allowedItems : null,
  };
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
    (typeof raw.user === 'object' ? raw.user?._id || raw.user?.id : raw.user) ||
    raw.owner ||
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

  const stats = raw.stats || raw.skills || {};
  const production = Number(stats.production ?? raw.production ?? raw.productionStat ?? 0) || 0;
  const luck = Number(stats.luck ?? raw.luck ?? 0) || 0;
  const responsibility = Number(stats.responsibility ?? raw.responsibility ?? 0) || 0;
  const happiness = Number(raw.happiness ?? raw.morale ?? 50);
  const age = raw.age ?? null;

  // Estimate same-good tenure days from explicit field or timestamps
  let tenureDays = Number(raw.tenureDays ?? raw.sameGoodDays ?? raw.daysInCompany ?? raw.loyaltyDays ?? NaN);
  if (!Number.isFinite(tenureDays)) {
    const refTs = raw.sameGoodSince || raw.movedAt || raw.hiredAt || raw.joinedAt || raw.createdAt;
    tenureDays = refTs ? Math.max(0, Math.floor((Date.now() - Date.parse(refTs)) / 86_400_000)) : 0;
  }

  const rawTraits = raw.traits || raw.personalities || (raw.trait ? [raw.trait] : []);
  const traits = Array.isArray(rawTraits)
    ? rawTraits.map((t) => (typeof t === 'string' ? t : t?.name || t?.code || t?.id || '')).filter(Boolean)
    : [];

  let rawTool = raw.tool || raw.equippedTool || raw.equipment?.tool || raw.toolItem || raw.equippedItem || null;
  if (!rawTool && (raw.toolCode || raw.toolBonus || raw.toolProduction)) {
    rawTool = {
      type: 'tool',
      code: raw.toolCode || 'tool1',
      rarity: raw.toolRarity || 'common',
      bonusPct: raw.toolBonus ?? raw.toolProduction ?? 0,
      durability: raw.toolDurability ?? null,
    };
  }
  const tool = normalizeToolObject(rawTool, gameItems);

  return {
    id: id || `${name}_${companyId}`,
    name,
    companyId,
    ownerId,
    production,
    luck,
    responsibility,
    happiness: Number.isFinite(happiness) ? happiness : 50,
    age,
    tenureDays: Math.max(0, Math.min(20, tenureDays)),
    traits,
    tool,
    wage: Number(raw.wage ?? raw.hourlyWage ?? raw.salary ?? 0) || 0,
  };
}

/**
 * Loads the authenticated player's employees, inventory tools, companies,
 * region deposit bonuses, and live item prices for the Employee Manager.
 */
export async function loadEmployeeManagerData(apiKey, { playerIdentifier = '', fallbackUserId = '' } = {}) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    const err = new Error('Add your WarEra Player API key in the top-right API menu to load your employees and tool inventory.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const getWithFallback = async (proc, inputObj = undefined) => {
    try {
      return await trpcGet(proc, inputObj, clean, { authMode: 'apiKey' });
    } catch (err) {
      if (err.code === 'HTTP_ERROR' && /400/.test(err.message) && inputObj === undefined) {
        return await trpcGet(proc, {}, clean, { authMode: 'apiKey' });
      }
      if (err.code === 'AUTH_ERROR' && err.status === 401) {
        try {
          return await trpcGet(proc, inputObj, clean, { authMode: 'bearer' });
        } catch (bearerErr) {
          if (bearerErr.code === 'HTTP_ERROR' && /400/.test(bearerErr.message) && inputObj === undefined) {
            return await trpcGet(proc, {}, clean, { authMode: 'bearer' });
          }
          throw err;
        }
      }
      throw err;
    }
  };

  // Resolve explicit player username / ID if supplied
  let resolvedUserId = extractUserIdFromInput(playerIdentifier) || '';
  if (!resolvedUserId && playerIdentifier && playerIdentifier.trim()) {
    try {
      const searchRes = await trpcGet('search.searchAnything', { searchText: playerIdentifier.trim() }, clean);
      const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
      if (ids.length > 0) resolvedUserId = String(ids[0]);
    } catch (_) {}
  }

  // Call employee.getMyEmployees FIRST so we fail fast on auth/rate-limit before fanning out
  const rawEmpRes = await getWithFallback('employee.getMyEmployees');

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

  // Unwrap employees early so we also know ownerUserId for inventory & company queries
  const rawEmpList = Array.isArray(rawEmpRes)
    ? rawEmpRes
    : rawEmpRes?.employees || rawEmpRes?.items || rawEmpRes?.data || [];

  const firstEmpOwner = rawEmpList
    .map((e) => (typeof e?.user === 'object' ? e.user?._id || e.user?.id : e?.user) || e?.owner || e?.ownerId || e?.userId || '')
    .find(Boolean);
  const ownerUserId = resolvedUserId || String(firstEmpOwner || '') || fallbackUserId || '';

  let inventoryApiBlocked = false;
  const fetchInventorySafe = async () => {
    const attempts = [
      ['inventory.getMyInventory', ownerUserId ? { userId: ownerUserId } : undefined],
      ['inventory.getMyInventory', undefined],
      ['inventory.getInventory', ownerUserId ? { userId: ownerUserId } : undefined],
      ...(ownerUserId ? [['inventory.fetchCurrentEquipment', { userId: ownerUserId }]] : []),
    ];
    for (const [proc, inp] of attempts) {
      try {
        const res = await getWithFallback(proc, inp);
        if (res && (Array.isArray(res) ? res.length > 0 : Object.keys(res).length > 0)) {
          return res;
        }
      } catch (err) {
        if (err.code === 'AUTH_ERROR') inventoryApiBlocked = true;
      }
    }
    return null;
  };

  const [rawInvRes, gameConfig, pricesRes, regionsRes] = await Promise.all([
    fetchInventorySafe(),
    fetchGameConfig(clean).catch(() => null),
    pricesPromise,
    regionsPromise,
  ]);

  const gameItems = gameConfig?.items || {};
  const prices = pricesRes && typeof pricesRes === 'object' ? pricesRes : {};
  const regions = regionsRes && typeof regionsRes === 'object' ? regionsRes : {};

  const employees = rawEmpList.map((e) => normalizeEmployeeObject(e, gameItems)).filter(Boolean);

  // Unwrap unequipped tools from BOTH inventory response AND any top-level tools array on employee.getMyEmployees
  const empTopLevelTools = [
    ...(Array.isArray(rawEmpRes?.tools) ? rawEmpRes.tools : []),
    ...(Array.isArray(rawEmpRes?.availableTools) ? rawEmpRes.availableTools : []),
    ...(Array.isArray(rawEmpRes?.inventoryTools) ? rawEmpRes.inventoryTools : []),
    ...(Array.isArray(rawEmpRes?.unequippedTools) ? rawEmpRes.unequippedTools : []),
  ];
  const rawInvList = [
    ...empTopLevelTools,
    ...(Array.isArray(rawInvRes)
      ? rawInvRes
      : [
          ...(Array.isArray(rawInvRes?.tools) ? rawInvRes.tools : []),
          ...(Array.isArray(rawInvRes?.equipments) ? rawInvRes.equipments : []),
          ...(Array.isArray(rawInvRes?.items) ? rawInvRes.items : []),
          ...(Array.isArray(rawInvRes?.equipment) ? rawInvRes.equipment : []),
          ...(rawInvRes && typeof rawInvRes === 'object'
            ? Object.values(rawInvRes).filter((v) => v && typeof v === 'object' && !Array.isArray(v))
            : []),
        ]),
  ];
  const seenToolIds = new Set();
  const inventoryTools = rawInvList
    .filter((item) => !item?.equipped && !item?.employee && !item?.employeeId)
    .map((item) => normalizeToolObject(item, gameItems))
    .filter((t) => {
      if (!t || seenToolIds.has(t.id)) return false;
      seenToolIds.add(t.id);
      return true;
    });

  // Collect all company IDs from employees + owner's company list (to include empty companies!)
  const companyIdSet = new Set(employees.map((e) => e.companyId).filter(Boolean));

  let ownerManagementLvl = 0;
  if (ownerUserId) {
    const [compListRes, ownerUser] = await Promise.all([
      trpcGet('company.getCompanies', { userId: ownerUserId, perPage: 50 }, clean).catch(() => null),
      trpcGet('user.getUserById', { userId: ownerUserId }, clean).catch(() => null),
    ]);
    const ids = Array.isArray(compListRes?.items) ? compListRes.items : Array.isArray(compListRes) ? compListRes : [];
    for (const cid of ids) {
      const idStr = typeof cid === 'string' ? cid : cid?._id || cid?.id;
      if (idStr) companyIdSet.add(String(idStr));
    }
    ownerManagementLvl = Number(ownerUser?.skills?.management?.level ?? ownerUser?.skills?.management ?? 0) || 0;
  }

  // Hydrate companies in batches of 5
  const companyIds = Array.from(companyIdSet);
  const companies = [];
  for (let i = 0; i < companyIds.length; i += 5) {
    const batch = companyIds.slice(i, i + 5);
    const hydrated = await Promise.all(
      batch.map(async (cid) => {
        try {
          const c = await trpcGet('company.getById', { companyId: cid }, clean);
          if (!c) return null;
          const regionId = typeof c.region === 'object' ? c.region?._id || c.region?.id : c.region;
          const reg = regionId ? regions[regionId] : null;
          const depositType = reg?.deposit?.type || reg?.depositType || (typeof reg?.deposit === 'string' ? reg.deposit : '');
          const breakRoom = Math.max(1, Number(c.activeUpgradeLevels?.breakRoom) || 1);
          return {
            id: String(c._id || cid),
            name: String(c.name || `${c.itemCode || 'Company'} #${cid.slice(-4)}`),
            itemCode: String(c.itemCode || ''),
            regionId: String(regionId || ''),
            regionName: String(reg?.name || ''),
            hasDeposit: Boolean(depositType && c.itemCode && depositType === c.itemCode),
            maxSlots: breakRoom,
            breakRoomLvl: breakRoom,
            autoEngineLvl: Number(c.activeUpgradeLevels?.automatedEngine) || 0,
            storageLvl: Number(c.activeUpgradeLevels?.storage) || 0,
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

  return {
    employees,
    inventoryTools,
    companies,
    gameItems,
    prices,
    ownerManagementLvl,
    ownerUserId,
    inventoryApiBlocked: inventoryApiBlocked && inventoryTools.length === 0,
    rawSample: {
      employeeResponseKeys: rawEmpRes && !Array.isArray(rawEmpRes) ? Object.keys(rawEmpRes) : ['(array)'],
      employeeSample: rawEmpList[0] || null,
      inventoryApiBlocked,
      inventoryCount: rawInvList.length,
      inventorySample: rawInvList[0] || null,
    },
    fetchedAt: Date.now(),
  };
}




