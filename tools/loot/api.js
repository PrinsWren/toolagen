/**
 * Toolagen — Loot Sniper API Loader
 *
 * Fetches active WarEra battles, real per-side round rankings (`lootItem` drops),
 * cached regions/countries/gameConfig, and fresh player combat stats so the tool
 * can show exactly what gear you can claim right now for X damage.
 */
import {
  trpcGet,
  trpcBatchGet,
  sessionCache,
  normalizePlayer,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.86-dev';
import { isPlayerInTournamentTeam } from './engine.js?v=1.0.86-dev';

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
    muId: String(rawUser.mu || ''),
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
    if (!userId) {
      throw new Error(`No WarEra player found matching "${playerIdentifier.trim()}".`);
    }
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

  const COUNTRIES_TTL_MS = 5 * 60_000;
  const countriesFresh =
    sessionCache.countriesById && Date.now() - (Number(sessionCache.countriesByIdFetchedAt) || 0) < COUNTRIES_TTL_MS;
  const countriesPromise = countriesFresh
    ? Promise.resolve(sessionCache.countriesById)
    : trpcGet('country.getAllCountries', {}, clean)
        .then((list) => {
          const map = {};
          for (const c of Array.isArray(list) ? list : []) {
            if (c?._id) map[c._id] = c;
          }
          sessionCache.countriesById = map;
          sessionCache.countriesByIdFetchedAt = Date.now();
          return map;
        })
        .catch(() => sessionCache.countriesById || {});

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
  const playerUserId = String(rawUser?._id || userId || '');
  const playerMuId = String(rawUser?.mu || player?.muId || '');
  const playerCountryId = String(rawUser?.country || player?.countryId || '');

  const withRound = rawBattles.filter((b) => b?.currentRound?._id);
  const regularBattles = withRound.filter((b) => b.type !== 'tournament');
  const tournamentBattles = withRound.filter((b) => b.type === 'tournament');

  // Pre-filter tournaments BEFORE picking top 18 battles so inaccessible tournaments
  // never waste battleRanking.getRanking slots or appear in results.
  const eligibleTournaments = [];
  let skippedTournamentsCount = 0;

  if (!playerUserId && !playerMuId && !playerCountryId) {
    skippedTournamentsCount = tournamentBattles.length;
  } else if (tournamentBattles.length > 0) {
    sessionCache.tournamentTeamById ||= {};
    const teamIds = new Set();
    for (const b of tournamentBattles) {
      if (b.attacker?.tournamentTeam) teamIds.add(String(b.attacker.tournamentTeam));
      if (b.defender?.tournamentTeam) teamIds.add(String(b.defender.tournamentTeam));
    }
    const missingIds = Array.from(teamIds).filter((id) => !(id in sessionCache.tournamentTeamById));
    for (let i = 0; i < missingIds.length; i += 16) {
      const chunk = missingIds.slice(i, i + 16);
      const batchResults = await trpcBatchGet(
        chunk.map((tournamentTeamId) => ({
          procedure: 'tournamentTeam.getById',
          input: { tournamentTeamId },
        })),
        clean
      ).catch(() => chunk.map(() => null));
      chunk.forEach((id, idx) => {
        sessionCache.tournamentTeamById[id] = batchResults[idx] || null;
      });
    }

    const identity = { userId: playerUserId, muId: playerMuId, countryId: playerCountryId };
    for (const b of tournamentBattles) {
      const attTeam = b.attacker?.tournamentTeam
        ? sessionCache.tournamentTeamById[String(b.attacker.tournamentTeam)] || null
        : null;
      const defTeam = b.defender?.tournamentTeam
        ? sessionCache.tournamentTeamById[String(b.defender.tournamentTeam)] || null
        : null;
      const inAtt = isPlayerInTournamentTeam(attTeam, b.attacker, identity);
      const inDef = isPlayerInTournamentTeam(defTeam, b.defender, identity);
      if (inAtt || inDef) {
        eligibleTournaments.push({
          ...b,
          _tournamentTeams: { attacker: attTeam, defender: defTeam },
        });
      } else {
        skippedTournamentsCount += 1;
      }
    }
  }

  const sortedRegular = [...regularBattles].sort((a, b) => getRoughRoundDmg(a) - getRoughRoundDmg(b));
  const activeRegular = sortedRegular.filter((b) => getRoughRoundDmg(b) > 0);
  const regPool = activeRegular.length >= 12 ? activeRegular : sortedRegular;
  // Mix lowest-damage fronts (easy drops) with funded-bounty / higher-damage fronts (high-tier drops)
  const highOrBounty = [...activeRegular]
    .sort((a, b) => {
      const aPool = (Number(a.attacker?.moneyPool) || 0) + (Number(a.defender?.moneyPool) || 0);
      const bPool = (Number(b.attacker?.moneyPool) || 0) + (Number(b.defender?.moneyPool) || 0);
      if ((aPool > 0) !== (bPool > 0)) return bPool > 0 ? 1 : -1;
      return getRoughRoundDmg(b) - getRoughRoundDmg(a);
    });
  const toRankMap = new Map();
  for (const b of [...eligibleTournaments, ...regPool.slice(0, 18), ...highOrBounty.slice(0, 18)]) {
    if (b && b._id && !toRankMap.has(String(b._id))) toRankMap.set(String(b._id), b);
    if (toRankMap.size >= 30) break;
  }
  const toRank = Array.from(toRankMap.values());

  const tasks = [];
  for (const b of toRank) {
    const rid = String(b.currentRound._id);
    const bid = String(b._id);
    tasks.push({ bid, rid, side: 'attacker' });
    tasks.push({ bid, rid, side: 'defender' });
  }

  const rankingsByBattle = new Map();
  const BATCH_SIZE = 10;
  for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
    const batch = tasks.slice(i, i + BATCH_SIZE);
    if (onProgress) {
      onProgress(`Checking live gear loot ladders (${Math.min(i + BATCH_SIZE, tasks.length)}/${tasks.length})…`);
    }
    const batchRes = await trpcBatchGet(
      batch.map((t) => ({
        procedure: 'battleRanking.getRanking',
        input: { roundId: t.rid, dataType: 'damage', type: 'user', side: t.side, limit: 50 },
      })),
      clean
    ).catch(() => []);
    for (let k = 0; k < batch.length; k++) {
      const t = batch[k];
      const res = batchRes[k];
      const items = Array.isArray(res?.items) ? res.items : [];
      if (!rankingsByBattle.has(t.bid)) rankingsByBattle.set(t.bid, { attacker: [], defender: [] });
      rankingsByBattle.get(t.bid)[t.side] = items;
    }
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
    playerUserId,
    playerMuId,
    playerCountryId,
    skippedTournamentsCount,
    fetchedAt: Date.now(),
  };
}

export const loadLootVultureData = loadLootSniperData;
