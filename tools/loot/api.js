/**
 * Toolagen — Loot Sniper API Loader
 *
 * Fetches active WarEra battles, real per-side round rankings (`lootItem` drops),
 * cached regions/countries/gameConfig, and fresh player combat stats so the tool
 * can show exactly what gear you can claim right now for X damage.
 */
import {
  trpcGet,
  sessionCache,
  normalizePlayer,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.49-dev';

function extractCombatStats(rawUser, equip) {
  if (!rawUser || !rawUser.skills) return null;
  const s = rawUser.skills;
  const num = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(v) : fb);

  const hpCur = num(s.health?.currentBarValue, 0);
  const hpMax = num(s.health?.total ?? s.health?.value, 100);
  const hpRegen = num(s.health?.hourlyBarRegen, hpMax * 0.1);
  const foodCur = num(s.hunger?.currentBarValue, 0);
  const foodMax = num(s.hunger?.total ?? s.hunger?.value, 8);

  const attackTotal = num(s.attack?.total ?? s.attack?.value, 100);
  const critChance = num(s.criticalChance?.total ?? s.criticalChance?.value, 0);
  const critDmg = num(s.criticalDamages?.total ?? s.criticalDamages?.value, 100);
  const armorPct = num(s.armor?.totalAfterSoftCap ?? s.armor?.total ?? s.armor?.value, 0);
  const dodgePct = num(s.dodge?.totalAfterSoftCap ?? s.dodge?.total ?? s.dodge?.value, 0);
  const precisionPct = num(s.precision?.total ?? s.precision?.value, 100);
  const lootChancePct = num(s.lootChance?.total ?? s.lootChance?.value, 5);

  const weaponCode = equip?.weapon?.code || '';
  const weaponAtk = num(equip?.weapon?.skills?.attack, 0);

  return {
    userId: String(rawUser._id || rawUser.id || ''),
    username: String(rawUser.username || 'Player'),
    countryId: String(rawUser.country || ''),
    level: num(rawUser.leveling?.level, 0),
    hpCur,
    hpMax,
    hpRegen,
    foodCur,
    foodMax,
    attackTotal,
    critChance,
    critDmg,
    armorPct,
    dodgePct,
    precisionPct,
    lootChancePct,
    weaponCode,
    weaponAtk,
  };
}

export async function loadLootSniperData(
  player,
  apiKey = '',
  { playerIdentifier = '', onProgress = null } = {}
) {
  const clean = (apiKey || '').trim();
  let userId = extractUserIdFromInput(playerIdentifier) || '';
  if (!userId && playerIdentifier.trim()) {
    const sug = await searchPlayerSuggestions(playerIdentifier.trim(), clean).catch(() => []);
    const exact = sug.find((s) => (s.username || '').toLowerCase() === playerIdentifier.trim().toLowerCase());
    userId = exact?.id || sug[0]?.id || '';
  }
  if (!userId && player?.userId) userId = String(player.userId);
  if (!userId && clean) {
    const ownEmps = await trpcGet('employee.getMyEmployees', undefined, clean).catch(() => null);
    const items = Array.isArray(ownEmps?.items) ? ownEmps.items : Array.isArray(ownEmps) ? ownEmps : [];
    userId = String(items[0]?.owner || items[0]?.employer || '');
  }

  if (onProgress) onProgress('Fetching active WarEra battles & combat stats…');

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

  const cfgPromise = sessionCache.gameConfig
    ? Promise.resolve(sessionCache.gameConfig)
    : trpcGet('gameConfig.getGameConfig', undefined, clean)
        .then((cfg) => {
          if (cfg) sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const userPromise = userId
    ? trpcGet('user.getUserById', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const equipPromise = userId
    ? trpcGet('inventory.fetchCurrentEquipment', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const [battlesRes, regions, countriesById, gameConfig, rawUser, equip] = await Promise.all([
    trpcGet('battle.getBattles', { isActive: true, limit: 100 }, clean),
    regionsPromise,
    countriesPromise,
    cfgPromise,
    userPromise,
    equipPromise,
  ]);

  const rawBattles = Array.isArray(battlesRes?.items)
    ? battlesRes.items
    : Array.isArray(battlesRes)
      ? battlesRes
      : [];

  // Prefer active battles with a live currentRound._id and modest-to-medium damage (best easy-loot pool!)
  const getRoughRoundDmg = (b) => {
    const r = b?.currentRound;
    return (Number(r?.attacker?.damages) || 0) + (Number(r?.defender?.damages) || 0);
  };
  const withRound = rawBattles.filter((b) => b?.currentRound?._id);
  const sortedByDmg = [...withRound].sort((a, b) => getRoughRoundDmg(a) - getRoughRoundDmg(b));
  // Keep up to 18 battles: start from lowest damage > 0 (so loot actually exists), fallback to all
  const activeWithDmg = sortedByDmg.filter((b) => getRoughRoundDmg(b) > 0);
  const toRank = (activeWithDmg.length >= 12 ? activeWithDmg : sortedByDmg).slice(0, 18);

  const tasks = [];
  for (const b of toRank) {
    const rid = String(b.currentRound._id);
    const bid = String(b._id);
    tasks.push({ bid, rid, side: 'attacker' });
    tasks.push({ bid, rid, side: 'defender' });
  }

  const rankingsByBattle = new Map();
  for (let i = 0; i < tasks.length; i += 6) {
    const batch = tasks.slice(i, i + 6);
    if (onProgress) {
      onProgress(`Checking live gear loot ladders (${Math.min(i + 6, tasks.length)}/${tasks.length})…`);
    }
    await Promise.all(
      batch.map(async (t) => {
        const res = await trpcGet(
          'battleRanking.getRanking',
          { roundId: t.rid, dataType: 'damage', type: 'user', side: t.side, limit: 50 },
          clean
        ).catch(() => null);
        const items = Array.isArray(res?.items) ? res.items : [];
        if (!rankingsByBattle.has(t.bid)) rankingsByBattle.set(t.bid, { attacker: [], defender: [] });
        rankingsByBattle.get(t.bid)[t.side] = items;
      })
    );
  }

  const enrichedBattles = toRank.map((b) => ({
    ...b,
    _rankings: rankingsByBattle.get(String(b._id)) || { attacker: [], defender: [] },
  }));

  const combatStats = extractCombatStats(rawUser, equip);
  const normalizedPlayer = rawUser ? normalizePlayer(rawUser) : null;
  const itemsCfg = gameConfig?.items || {};
  const lootConfig = {
    weaponChancePercent: Number(gameConfig?.loot?.weaponChancePercent) || 30,
    damagePerLootItem: Number(gameConfig?.loot?.damagePerLootItem) || 200_000,
    battleLootDamagePerLootItem: Number(gameConfig?.loot?.battleLootDamagePerLootItem) || 500_000,
  };

  return {
    battles: enrichedBattles,
    totalActiveBattles: rawBattles.length,
    regions: regions || {},
    countriesById: countriesById || {},
    itemsCfg,
    lootConfig,
    combatStats,
    normalizedPlayer,
    playerCountryId: String(rawUser?.country || player?.countryId || ''),
    fetchedAt: Date.now(),
  };
}

export const loadLootVultureData = loadLootSniperData;
