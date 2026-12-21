/**
 * Toolagen — MU Helper API Scanner
 */
import { trpcGet, sessionCache, normalizePlayer } from '../../js/warera-api.js?v=1.0.25-dev';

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




