import { useState } from 'react';
import {
  BarChart3,
  Coins,
  Crosshair,
  Eye,
  Flame,
  Loader2,
  Shield,
  Sparkles,
  Swords,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { RiotAssetImage } from '../../components/riotAssets';
import { normalizeArenaMatch } from '../../lib/arenaTelemetry';
import { orderedTeamIDs } from '../../lib/matchBoard';
import {
  TRINKET_IDS,
  durationLabel,
  isArenaMatch,
  matchDate,
  participantName,
  participantStats,
  positionLabel,
  runeSelection,
  type MatchAssets,
  type MatchParticipant,
  type MatchRecord,
  type MatchStats,
} from './matchTypes';

export function ItemStrip({ stats, assets, compact = false }: { stats: MatchStats; assets: MatchAssets; compact?: boolean }) {
  const ids = [stats.item0, stats.item1, stats.item2, stats.item3, stats.item4, stats.item5, stats.item6].map(Number);
  return (
    <div className={compact ? 'history-match__items flex items-center gap-1' : 'match-score-row__items'}>
      {ids.map((id, index) => {
        const item = assets.items.get(id);
        const isTrinket = TRINKET_IDS.has(id);
        const isQuest = Boolean(item && /quest/i.test(item.name));
        const isUpgrade = Boolean(
          item && (Number(item.specialRecipe) > 0 || (item.inStore === false && Array.isArray(item.from) && item.from.length > 0)),
        );
        return id > 0 ? (
          <span key={`${id}-${index}`} className={`match-item ${isTrinket ? 'is-trinket' : ''}`} title={item?.name || `Unknown item ${id}`}>
            <RiotAssetImage path={item?.iconPath} alt={item?.name || ''} loading="lazy" fallback={<i>{id}</i>} />
            {!compact && (isQuest || isUpgrade) && <b>{isQuest ? 'Quest' : 'Upgrade'}</b>}
          </span>
        ) : (
          <i key={index} />
        );
      })}
    </div>
  );
}

function ArenaMatchSummary({ match, detail }: { match: MatchRecord; detail?: MatchRecord }) {
  const detailSource = detail && typeof detail === 'object' && Object.keys(detail).length ? detail : match;
  const telemetry = normalizeArenaMatch(detailSource);
  if (!telemetry.isArena) return null;
  const fields = [
    ['EVENT', telemetry.eventLabel],
    ['ROUND', telemetry.round === null ? 'Not exposed' : telemetry.round],
    ['PLACEMENT', telemetry.placement === null ? 'In progress' : `#${telemetry.placement}`],
    ['TEAMS LEFT', telemetry.teamsRemaining === null ? 'Not exposed' : telemetry.teamsRemaining],
    ['FAME', telemetry.fame === null ? 'Not exposed' : telemetry.fame.toLocaleString()],
  ];
  return (
    <section className="arena-match-summary" aria-label="Arena progress">
      <header>
        <div>
          <small>ARENA PROGRESS</small>
          <strong>Round and event context</strong>
        </div>
        <span>{telemetry.source}</span>
      </header>
      <div className="arena-match-summary__grid">
        {fields.map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {telemetry.partnerName && (
        <p>
          Partner · <strong>{telemetry.partnerName}</strong>
        </p>
      )}
      <div className="arena-match-summary__augments">
        <small>AUGMENTS</small>
        {telemetry.augments.length ? (
          telemetry.augments.map((augment, index) => (
            <span key={`${augment.id || augment.name}-${index}`} title={augment.description || augment.name}>
              {augment.name}
            </span>
          ))
        ) : (
          <em>League did not expose augment details for this match.</em>
        )}
      </div>
    </section>
  );
}

function ParticipantLoadout({ participant, assets }: { participant: MatchParticipant; assets: MatchAssets }) {
  const stats = participantStats(participant);
  const spellIds = [participant.spell1Id, participant.spell2Id].map(Number);
  const runes = runeSelection(participant);
  return (
    <div className="match-score-row__loadout">
      <div className="match-score-row__spells">
        {spellIds.map((id, index) => {
          const spell = assets.spells.get(id);
          return id ? (
            <RiotAssetImage
              key={`${id}-${index}`}
              path={spell?.iconPath}
              alt={spell?.name || ''}
              title={spell?.name || `Unknown spell ${id}`}
              loading="lazy"
              fallback={<i />}
            />
          ) : (
            <i key={index} />
          );
        })}
      </div>
      <div className="match-score-row__runes">
        {runes.styles.slice(0, 2).map((id) => {
          const style = assets.styles.get(id);
          return <RiotAssetImage key={`style-${id}`} path={style?.iconPath} alt={style?.name || ''} title={style?.name || `Rune style ${id}`} loading="lazy" fallback={<i />} />;
        })}
        {runes.perks.slice(0, 1).map((id) => {
          const perk = assets.perks.get(id);
          return <RiotAssetImage key={`perk-${id}`} path={perk?.iconPath} alt={perk?.name || ''} title={perk?.name || `Rune ${id}`} loading="lazy" fallback={<i />} />;
        })}
      </div>
      <ItemStrip stats={stats} assets={assets} />
    </div>
  );
}

export function MatchDetails({
  match,
  detail,
  loading,
  player,
  queueName,
  championName,
  championNames,
  assets,
  streamerMode = false,
}: {
  match: MatchRecord;
  detail?: MatchRecord;
  loading: boolean;
  player: MatchParticipant;
  queueName: string;
  championName: string;
  championNames: Record<number, string>;
  assets: MatchAssets;
  streamerMode?: boolean;
}) {
  const [tab, setTab] = useState<'scoreboard' | 'combat'>('scoreboard');
  const allParticipants = detail?.participants || match.participants || [player];
  const identities = detail?.participantIdentities || match.participantIdentities || [];
  const nameMap: Record<number, string> = {};
  identities.forEach((identity) => {
    if (identity.participantId == null) return;
    if (streamerMode) {
      nameMap[identity.participantId] =
        identity.participantId === (player.participantId || identities[0]?.participantId)
          ? 'Demo Player'
          : `Player ${identity.participantId}`;
      return;
    }
    const name = identity.player?.summonerName || identity.player?.gameName || identity.player?.riotIdGameName;
    if (name) nameMap[identity.participantId] = name;
  });

  const localID = player.participantId || identities[0]?.participantId;
  const localParticipant = allParticipants.find((entry) => entry.participantId === localID) || player;
  const stats = participantStats(localParticipant);
  const arena = isArenaMatch(match) || isArenaMatch(detail);
  const teamID = Number(localParticipant.teamId ?? player.teamId);
  const teamPlayers = allParticipants.filter((entry) => Number(entry.teamId) === teamID);
  const teamKills = teamPlayers.reduce((sum, entry) => sum + (participantStats(entry).kills || 0), 0);
  const teamDamage = teamPlayers.reduce((sum, entry) => sum + (participantStats(entry).totalDamageDealtToChampions || 0), 0);
  const kills = stats.kills || 0;
  const deaths = stats.deaths || 0;
  const assists = stats.assists || 0;
  const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
  const kp = teamKills > 0 ? Math.round(((kills + assists) / teamKills) * 100) : null;
  const dmgTotalChamp = stats.totalDamageDealtToChampions || 0;
  const dmgShare = teamDamage > 0 ? Math.round((dmgTotalChamp / teamDamage) * 100) : null;
  const isWin = Boolean(stats.win || stats.winner);
  const teams = detail?.teams || [];
  const teamOrder = orderedTeamIDs(allParticipants, teamID);
  const maxMatchDamage = Math.max(1, ...allParticipants.map((entry) => participantStats(entry).totalDamageDealtToChampions || 0));

  const dmgMagic = stats.magicDamageDealtToChampions || 0;
  const dmgPhys = stats.physicalDamageDealtToChampions || 0;
  const dmgTrue = stats.trueDamageDealtToChampions || 0;
  const dmgSum = dmgMagic + dmgPhys + dmgTrue || 1;
  const multiKills = (stats.doubleKills || 0) + (stats.tripleKills || 0) + (stats.quadraKills || 0) + (stats.pentaKills || 0);

  return (
    <div className="ro-match-detail">
      {/* Compact Header & Tab Switcher */}
      <div className="ro-match-detail__top">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={`/lol-game-data/assets/v1/champion-icons/${localParticipant?.championId || player?.championId || 0}.png`}
            alt=""
            className="w-11 h-11 rounded-xl border border-cyan-400/35 object-cover shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`ro-match-outcome-pill ${isWin ? 'is-win' : 'is-loss'}`}>
                <Trophy className="w-3 h-3 mr-1" /> {isWin ? 'Victory' : 'Defeat'}
              </span>
              <span className="ro-match-queue-chip">{queueName}</span>
              <span className="text-[11px] text-[#9ba6b8]">
                {durationLabel(Number(match.gameDuration || detail?.gameDuration || 0))} · {matchDate(match)}
              </span>
            </div>
            <div className="text-sm font-bold text-white mt-0.5 truncate">
              {championName} <span className="text-[#9ba6b8] font-medium">· {positionLabel(localParticipant)} · Lv {stats.champLevel || localParticipant?.champLevel || '—'}</span>
            </div>
          </div>
        </div>

        <div className="ro-match-detail__tabs" role="tablist" aria-label="Match analysis view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'scoreboard'}
            onClick={() => setTab('scoreboard')}
            className={`ro-match-detail__tab ${tab === 'scoreboard' ? 'is-active' : ''}`}
          >
            <Swords className="w-3.5 h-3.5" /> Scoreboard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'combat'}
            onClick={() => setTab('combat')}
            className={`ro-match-detail__tab ${tab === 'combat' ? 'is-active' : ''}`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Damage &amp; Combat
          </button>
        </div>
      </div>

      <ArenaMatchSummary match={match} detail={detail} />

      {/* Personal Performance KPI Strip */}
      <div className="ro-match-detail__kpis">
        <div className="ro-match-detail__kpi">
          <small>KDA &amp; Impact</small>
          <strong>
            {kills} / <span className="text-rose-400">{deaths}</span> / {assists}
          </strong>
          <span>
            {deaths === 0 ? 'Perfect KDA' : `${((kills + assists) / deaths).toFixed(2)} ratio`}
            {kp !== null ? ` · ${kp}% KP` : ''}
          </span>
        </div>
        <div className="ro-match-detail__kpi">
          <small>Damage to Champions</small>
          <strong>{dmgTotalChamp.toLocaleString()}</strong>
          <span>{dmgShare !== null ? `${dmgShare}% of team damage` : 'Match damage output'}</span>
        </div>
        <div className="ro-match-detail__kpi">
          <small>Farm &amp; Economy</small>
          <strong>{cs} CS</strong>
          <span>
            {match?.gameDuration ? `${(cs / (match.gameDuration / 60)).toFixed(1)} CS/min` : 'Rate unavailable'} · {(stats.goldEarned || 0).toLocaleString()}g
          </span>
        </div>
        <div className="ro-match-detail__kpi">
          <small>Vision &amp; Highlights</small>
          <strong>{stats.visionScore ?? '—'} Vision</strong>
          <span>
            {stats.wardsPlaced || 0} placed · {stats.wardsKilled || 0} cleared
            {multiKills > 0 ? ` · ${multiKills} multi` : ''}
          </span>
        </div>
      </div>

      {/* Tab 1: Full Team Scoreboard */}
      {tab === 'scoreboard' && (
        <section className="space-y-3" aria-label="Match scoreboard">
          {loading && (
            <div className="match-analysis__loading">
              <Loader2 className="animate-spin" /> Loading full scoreboard…
            </div>
          )}
          {!loading && allParticipants.length <= 1 && (
            <p className="text-xs text-[#9ba6b8] px-3 py-2 rounded-lg bg-white/[0.04] border border-white/[0.09]">
              Full lobby scoreboard is unavailable for this record — showing your own summary row only.
            </p>
          )}
          {!loading &&
            teamOrder.map((id) => {
              const teamList = allParticipants.filter((entry) => Number(entry?.teamId) === id);
              if (!teamList.length) return null;
              const team = teams.find((entry) => entry?.teamId === id) || {};
              const won =
                String(team.win || '').toLowerCase() === 'win' ||
                teamList.some((entry) => participantStats(entry).win === true);
              const totalTeamKills = teamList.reduce((sum, entry) => sum + (participantStats(entry).kills || 0), 0);
              const teamLabel = id === teamID ? 'Your Team' : arena ? `Team ${teamOrder.indexOf(id) + 1}` : 'Enemy Team';

              return (
                <div className={`ro-match-team ${id === teamID ? 'is-yours' : 'is-enemy'}`} key={id}>
                  <header className="ro-match-team__head">
                    <div className="flex items-center gap-2">
                      <strong className="text-xs font-extrabold uppercase tracking-wider text-white">{teamLabel}</strong>
                      <span className={`ro-match-outcome-pill ${won ? 'is-win' : 'is-loss'}`}>
                        {won ? 'Victory' : 'Defeat'}
                      </span>
                      <span className="text-[11px] text-[#9ba6b8] font-semibold">{totalTeamKills} kills</span>
                    </div>

                    {!arena && (
                      <div className="ro-match-team__objectives">
                        <span><Target className="w-3 h-3 text-cyan-300" /> {team.towerKills ?? '—'} towers</span>
                        <span><Sparkles className="w-3 h-3 text-cyan-300" /> {team.dragonKills ?? '—'} dragons</span>
                        <span><Trophy className="w-3 h-3 text-cyan-300" /> {team.baronKills ?? '—'} barons</span>
                        <span><Users className="w-3 h-3 text-[#38bdf8]" /> {team.riftHeraldKills ?? '—'} heralds</span>
                      </div>
                    )}
                  </header>

                  <div>
                    {teamList.map((entry, index) => {
                      const entryStats = participantStats(entry);
                      const entryID = entry?.participantId;
                      const isMe = Boolean(localID && entryID === localID);
                      const championID = entry?.championId || 0;
                      const entryCS = (entryStats.totalMinionsKilled || 0) + (entryStats.neutralMinionsKilled || 0);
                      const entryDmg = entryStats.totalDamageDealtToChampions || 0;
                      const dmgPct = Math.max(4, Math.round((entryDmg / maxMatchDamage) * 100));

                      return (
                        <article className={`ro-score-row ${isMe ? 'is-me' : ''}`} key={entryID || index}>
                          <div className="ro-score-row__player">
                            <img src={`/lol-game-data/assets/v1/champion-icons/${championID}.png`} alt="" loading="lazy" />
                            <div className="min-w-0">
                              <strong className={`block truncate text-xs ${isMe ? 'text-cyan-200' : 'text-white'}`}>
                                {participantName(entry, nameMap, `Player ${index + 1}`)}
                                {isMe ? ' · You' : ''}
                              </strong>
                              <small className="block truncate text-[11px] text-[#8b96ab]">
                                {championNames[championID] || `Champion ${championID}`} · Lv {entryStats.champLevel || entry?.champLevel || '—'}
                              </small>
                            </div>
                          </div>

                          <div>
                            <strong className="block text-xs text-white font-mono">
                              {entryStats.kills || 0} / <span className="text-rose-400">{entryStats.deaths || 0}</span> / {entryStats.assists || 0}
                            </strong>
                            <small className="block text-[10.5px] text-[#8b96ab]">
                              {entryStats.deaths ? `${(((entryStats.kills || 0) + (entryStats.assists || 0)) / entryStats.deaths).toFixed(1)} KDA` : 'Perfect'}
                            </small>
                          </div>

                          <div className="ro-score-row__dmg-bar">
                            <div className="flex items-center justify-between text-[11px] font-mono">
                              <span className="text-slate-50 font-semibold">{entryDmg.toLocaleString()}</span>
                              <span className="text-[#8b96ab]">{entryCS} CS</span>
                            </div>
                            <div className="ro-score-row__dmg-track" aria-hidden="true">
                              <div className="ro-score-row__dmg-fill" style={{ width: `${dmgPct}%` }} />
                            </div>
                          </div>

                          <div className="flex items-center gap-3 text-[11px] text-[#9ba6b8] font-mono">
                            <span className="inline-flex items-center gap-1"><Coins className="w-3 h-3 text-cyan-300" /> {((entryStats.goldEarned || 0) / 1000).toFixed(1)}k</span>
                            <span className="inline-flex items-center gap-1"><Eye className="w-3 h-3 text-cyan-300" /> {entryStats.visionScore ?? '—'}</span>
                          </div>

                          <ParticipantLoadout participant={entry} assets={assets} />
                        </article>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </section>
      )}

      {/* Tab 2: Damage & Combat Telemetry */}
      {tab === 'combat' && (
        <div className="ro-combat-grid">
          <section className="ro-combat-card">
            <h4><Flame className="w-3.5 h-3.5" /> Damage Composition</h4>
            <div className="flex items-baseline justify-between">
              <strong className="text-lg font-extrabold text-white">{dmgTotalChamp.toLocaleString()}</strong>
              <span className="text-[11px] text-[#9ba6b8]">Total Champion Damage</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden flex">
              <div className="h-full bg-cyan-400" style={{ width: `${(dmgMagic / dmgSum) * 100}%` }} title={`Magic: ${dmgMagic.toLocaleString()}`} />
              <div className="h-full bg-rose-400" style={{ width: `${(dmgPhys / dmgSum) * 100}%` }} title={`Physical: ${dmgPhys.toLocaleString()}`} />
              <div className="h-full bg-cyan-400" style={{ width: `${(dmgTrue / dmgSum) * 100}%` }} title={`True: ${dmgTrue.toLocaleString()}`} />
            </div>
            <div className="space-y-1 text-xs">
              <div className="flex justify-between"><span className="text-cyan-300">Magic</span><strong className="font-mono text-white">{dmgMagic.toLocaleString()} ({Math.round((dmgMagic / dmgSum) * 100)}%)</strong></div>
              <div className="flex justify-between"><span className="text-rose-300">Physical</span><strong className="font-mono text-white">{dmgPhys.toLocaleString()} ({Math.round((dmgPhys / dmgSum) * 100)}%)</strong></div>
              <div className="flex justify-between"><span className="text-cyan-300">True</span><strong className="font-mono text-white">{dmgTrue.toLocaleString()} ({Math.round((dmgTrue / dmgSum) * 100)}%)</strong></div>
            </div>
          </section>

          <section className="ro-combat-card">
            <h4><Shield className="w-3.5 h-3.5" /> Survival &amp; Objectives</h4>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Damage Taken</span><strong className="font-mono text-white">{(stats.totalDamageTaken || 0).toLocaleString()}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Self Mitigated</span><strong className="font-mono text-white">{(stats.damageSelfMitigated || 0).toLocaleString()}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Turret Damage</span><strong className="font-mono text-white">{(stats.damageDealtToTurrets || 0).toLocaleString()}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Time CCing Enemies</span><strong className="font-mono text-white">{stats.timeCCingOthers || 0}s</strong></div>
            </div>
          </section>

          <section className="ro-combat-card">
            <h4><Crosshair className="w-3.5 h-3.5" /> Vision &amp; Sprees</h4>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Vision Score</span><strong className="font-mono text-white">{stats.visionScore ?? '—'}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Control Wards Bought</span><strong className="font-mono text-white">{stats.visionWardsBoughtInGame || 0}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Wards Placed / Cleared</span><strong className="font-mono text-white">{stats.wardsPlaced || 0} / {stats.wardsKilled || 0}</strong></div>
              <div className="flex justify-between"><span className="text-[#9ba6b8]">Best Spree · Multi-Kills</span><strong className="font-mono text-white">{stats.largestKillingSpree || 0} · {multiKills}</strong></div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
