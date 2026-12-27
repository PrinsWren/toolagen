/**
 * Toolagen — Giveaway Finder API Scanner
 */
import { trpcGet, trpcBatchGet, userLiteCache } from '../../js/warera-api.js?v=1.0.86-dev';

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
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#x([a-f0-9]+);/gi, (_, h) => {
      const cp = parseInt(h, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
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

    let oldCountOnPage = 0;
    let datedCountOnPage = 0;
    for (const art of pageItems) {
      if (!art || !art._id || seenArticleIds.has(art._id)) continue;
      seenArticleIds.add(art._id);

      const tsStr = art.publishedAt || art.createdAt;
      const publishedMs = tsStr ? Date.parse(tsStr) : 0;
      if (publishedMs) {
        datedCountOnPage += 1;
        if (publishedMs < cutoffMs) {
          oldCountOnPage += 1;
          continue;
        }
      }

      scannedCount += 1;
      const giveawayIds = extractGiveawayIds(art.content);
      const plainText = stripHtmlToText(art.content);
      const title = String(art.title || 'Untitled article').trim();
      const haystack = `${title} ${plainText}`;
      const hasKeyword =
        /(?:^|[^\p{L}\p{N}])(give\s*aways?|raffles?|lotter(?:y|ies|ie[sn]?)|gewinnspiele?|sorteos?|sorteios?|concours|loteria|airdrops?|konkurs(?:y|ów)?|çekiliş|розыгрыш|конкурс)(?=$|[^\p{L}\p{N}])/iu.test(
          haystack
        );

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

    if (datedCountOnPage > 0 && oldCountOnPage >= Math.max(3, Math.ceil(datedCountOnPage * 0.6))) {
      reachedCutoff = true;
    }

    cursor = res?.nextCursor || undefined;
    if (reachedCutoff || !cursor) break;
  }

  // Hydrate author usernames in batches using trpcBatchGet (cuts API calls ~5x)
  const missingAuthors = Array.from(
    new Set(matches.filter((m) => m.authorId && !m.authorName && !userLiteCache.has(m.authorId)).map((m) => m.authorId))
  ).slice(0, 25);

  for (let i = 0; i < missingAuthors.length; i += 10) {
    const batch = missingAuthors.slice(i, i + 10);
    const resList = await trpcBatchGet(
      batch.map((uid) => ({ procedure: 'user.getUserLite', input: { userId: uid } })),
      apiKey
    ).catch(() => []);
    for (let bi = 0; bi < batch.length; bi++) {
      const uid = batch[bi];
      const u = resList?.[bi];
      if (u && (u._id || u.username)) {
        userLiteCache.set(uid, {
          id: u._id || uid,
          username: u.username || uid,
          level: u.leveling?.level ?? null,
        });
      }
    }
  }

  for (const m of matches) {
    if (!m.authorName && m.authorId && userLiteCache.has(m.authorId)) {
      m.authorName = userLiteCache.get(m.authorId).username;
    }
  }

  matches.sort((a, b) => b.publishedAtMs - a.publishedAtMs);

  const hitPageCap = !reachedCutoff && Boolean(cursor);
  return {
    items: matches,
    scannedCount,
    pagesFetched,
    reachedCutoff,
    hitPageCap,
    fetchedAt: Date.now(),
  };
}
