import assert from 'node:assert/strict';
import test from 'node:test';
import {
  championIconSources,
  championName,
  normalizeSkinCatalog,
  resolveLootDisplay,
  resolveMissionRewardVisual,
  resolveRewardDisplay,
  skinIDFromLootID,
  type ChampionCatalog,
} from '../src/lib/leagueCatalog.ts';

const champions: ChampionCatalog = {
  '103': {
    id: 'Ahri',
    key: '103',
    name: 'Ahri',
    title: 'the Nine-Tailed Fox',
    blurb: '',
    tags: ['Mage'],
    image: { full: 'Ahri.png', sprite: '', group: 'champion' },
  },
};

test('champion catalog returns names and stable local icon fallback', () => {
  assert.equal(championName(103, champions), 'Ahri');
  assert.equal(championName(999, champions), 'Champion 999');
  assert.deepEqual(championIconSources(103, champions), ['/lol-game-data/assets/v1/champion-icons/103.png']);
});

test('skin catalog normalizes nested LCU records and preserves art metadata', () => {
  const skins = normalizeSkinCatalog({
    champions: [{
      championId: 103,
      skins: [{
        id: 103001,
        name: 'Dynasty Ahri',
        splashPath: '/lol-game-data/assets/ASSETS/Characters/Ahri/Skins/Skin01/Images/ahri.jpg',
        championId: 103,
      }],
    }],
  }, champions);
  assert.equal(skins['103001']?.name, 'Dynasty Ahri');
  assert.equal(skins['103001']?.championName, 'Ahri');
  assert.equal(skins['103001']?.assetPaths.length, 1);
});

test('loot and reward IDs resolve to readable skin details', () => {
  const skins = normalizeSkinCatalog([{ id: 103001, championId: 103, name: 'Dynasty Ahri' }], champions);
  assert.equal(skinIDFromLootID('CHAMPION_SKIN_103001'), 103001);
  assert.equal(resolveLootDisplay({ lootId: 'CHAMPION_SKIN_103001' }, skins).label, 'Dynasty Ahri');
  const reward = resolveRewardDisplay({ itemId: '103001', itemType: 'SKIN', quantity: 1 }, skins, champions, 0);
  assert.equal(reward.label, 'Dynasty Ahri');
  assert.match(reward.detail, /Ahri/);
  assert.ok(reward.iconSources.length > 0);
});

test('flat skins.json map derives real champion names and resolves rental shard labels cleanly', () => {
  const flatChampions: ChampionCatalog = {
    ...champions,
    '92': { id: 'Riven', key: '92', name: 'Riven', title: 'the Exile', blurb: '', tags: [], image: { full: '', sprite: '', group: 'champion' } },
  };
  const skins = normalizeSkinCatalog({ '92006': { id: 92006, name: 'Arcade Riven' } }, flatChampions);
  assert.equal(skins['92006']?.championId, 92);
  assert.equal(skins['92006']?.championName, 'Riven');
  const shard = resolveLootDisplay({ lootId: 'CHAMPION_SKIN_RENTAL_92006' }, skins, flatChampions);
  assert.equal(shard.label, 'Arcade Riven');
  assert.equal(shard.detail, 'Riven · Skin Shard');
  const champShard = resolveLootDisplay({ lootId: 'CHAMPION_RENTAL_92' }, skins, flatChampions);
  assert.equal(champShard.label, 'Riven');
  assert.equal(champShard.detail, 'Champion Shard');
});

test('mission reward visuals resolve BXP and essence icons cleanly', () => {
  const bxp = resolveMissionRewardVisual({
    description: '750 BXP',
    type: 'PROGRESSION',
    iconUrl: '/lol-game-data/assets/ASSETS/Missions/Season_BXP.png',
    quantity: 750,
  });
  assert.equal(bxp.label, '750 BXP');
  assert.equal(bxp.kind, 'bxp');
  assert.equal(bxp.iconSrc, '/lol-game-data/assets/ASSETS/Missions/Season_BXP.png');

  const be = resolveMissionRewardVisual({ type: 'BLUE_ESSENCE', rawIconPath: '/fe/lol-loot/assets/loot_item_icons/currency_champion.png', quantity: 450 });
  assert.equal(be.label, '450 BE');
  assert.equal(be.iconSrc, '/league/blue-essence.svg');
});
