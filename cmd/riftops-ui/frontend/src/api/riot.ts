export interface RiotAccount {
  puuid: string;
  gameName: string;
  tagLine: string;
}

export interface RiotSummoner {
  id: string;
  accountId: string;
  puuid: string;
  profileIconId: number;
  revisionDate: number;
  summonerLevel: number;
}

export interface RiotChampionMastery {
  championId: number;
  championLevel: number;
  championPoints: number;
  lastPlayTime: number;
  chestGranted: boolean;
  tokensEarned: number;
}

export interface RiotLeagueEntry {
  leagueId: string;
  queueType: string;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  miniSeries?: { target: number; wins: number; losses: number; progress: string };
}

export interface RiotCurrentGame {
  gameId: number;
  gameType: string;
  gameStartTime: number;
  gameLength: number;
  gameMode: string;
  mapId: number;
  participants: Array<{
    puuid: string;
    summonerId: string;
    championId: number;
    teamId: number;
    profileIcon: number;
    summonerName: string;
  }>;
}

export function isRiotConfigured(): Promise<{ configured: boolean }> {
  return fetch('/api/riot/configured').then((r) => r.json());
}

export function fetchRiotAccount(region: string, gameName: string, tagLine: string): Promise<RiotAccount> {
  return fetch(`/api/riot/account?region=${encodeURIComponent(region)}&gameName=${encodeURIComponent(gameName)}&tagLine=${encodeURIComponent(tagLine)}`).then((r) => {
    if (!r.ok) throw new Error('Account not found');
    return r.json();
  });
}

export function fetchRiotSummoner(region: string, puuid: string): Promise<RiotSummoner> {
  return fetch(`/api/riot/summoner?region=${encodeURIComponent(region)}&puuid=${encodeURIComponent(puuid)}`).then((r) => {
    if (!r.ok) throw new Error('Summoner not found');
    return r.json();
  });
}

export function fetchRiotMastery(region: string, puuid: string, count = 6): Promise<RiotChampionMastery[]> {
  return fetch(`/api/riot/mastery?region=${encodeURIComponent(region)}&puuid=${encodeURIComponent(puuid)}&count=${count}`).then((r) => {
    if (!r.ok) throw new Error('Mastery not found');
    return r.json();
  });
}

export function fetchRiotLeague(region: string, summonerId: string): Promise<RiotLeagueEntry[]> {
  return fetch(`/api/riot/league?region=${encodeURIComponent(region)}&summonerId=${encodeURIComponent(summonerId)}`).then((r) => {
    if (!r.ok) throw new Error('League data not found');
    return r.json();
  });
}

export function fetchRiotCurrentGame(region: string, puuid: string): Promise<RiotCurrentGame> {
  return fetch(`/api/riot/current-game?region=${encodeURIComponent(region)}&puuid=${encodeURIComponent(puuid)}`).then((r) => {
    if (!r.ok) throw new Error('Not in game');
    return r.json();
  });
}

export interface RiotMatchIDsResponse {
  source: 'riot-api';
  matchIds: string[];
  start: number;
  count: number;
}

export function fetchRiotMatchIDs(region: string, puuid: string, start = 0, count = 20): Promise<RiotMatchIDsResponse> {
  return fetch(`/api/riot/match-ids?region=${encodeURIComponent(region)}&puuid=${encodeURIComponent(puuid)}&start=${start}&count=${count}`).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()) || 'Riot Match-V5 is unavailable');
    return response.json();
  });
}

export function fetchRiotMatch(region: string, matchId: string): Promise<Record<string, unknown>> {
  return fetch(`/api/riot/match?region=${encodeURIComponent(region)}&matchId=${encodeURIComponent(matchId)}`).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()) || 'Riot match data is unavailable');
    return response.json();
  });
}

export function fetchRiotMatchTimeline(region: string, matchId: string): Promise<Record<string, unknown>> {
  return fetch(`/api/riot/match-timeline?region=${encodeURIComponent(region)}&matchId=${encodeURIComponent(matchId)}`).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()) || 'Riot match timeline is unavailable');
    return response.json();
  });
}

// ---------------------------------------------------------------------------
// Data Dragon
// ---------------------------------------------------------------------------
