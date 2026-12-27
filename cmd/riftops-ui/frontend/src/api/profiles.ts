import { fetchSWRJSON, invalidateCachedJSON, setCacheAccountScope } from './client.ts';

export interface LaunchProfile {
  rank?: AccountRank;
  currencies?: AccountCurrencies;
  honor?: AccountHonor;
  id: string;
  name: string;
  accountLabel?: string;
  notes?: string;
  starred?: boolean;
  loginUsername?: string;
  riotId?: string;
  region?: string;
  enabled: boolean;
  status: 'chat' | 'offline' | 'mobile';
  defaultGame: string;
  startupStatus: string;
  connectToMUC: boolean;
  patchline: string;
  leagueLocale?: string;
  riotClientArgs?: string[];
  gameArgs?: string[];
  gameStatuses?: Record<string, 'chat' | 'offline' | 'mobile'>;
}

export interface QueueRank {
  tier: string;
  division?: string;
  leaguePoints: number;
}

export interface AccountRank {
  solo: QueueRank;
  flex: QueueRank;
  profileIconId?: number;
  updatedAt: string;
}

export interface AccountCurrencies {
  blueEssence: number;
  rp: number;
  orangeEssence: number;
  mythicEssence: number;
  updatedAt?: string;
  [key: string]: number | string | undefined;
}

export interface AccountHonor {
  honorLevel: number;
  checkpoint: number;
  rewardsLocked: boolean;
  updatedAt?: string;
}

export interface ApexTierData {
  tier: string;
  minLp: number;
  cutoffLp: number;
  ladderSize: number;
  maxCapacity: number;
  highestLp: number;
}

export interface ApexCutoffs {
  queueType: string;
  nextApexUpdateMillis: number;
  grandmaster: ApexTierData;
  challenger: ApexTierData;
}

export interface ProfileSessionStatus {
  incomplete?: boolean;
  saved: boolean;
  expired: boolean;
  needsRecapture?: boolean;
  capturedAt?: string;
  expiresAt?: string;
  error?: string;
}

export async function fetchLaunchProfiles(force = false): Promise<LaunchProfile[]> {
  return fetchSWRJSON<LaunchProfile[]>('/api/profiles', {
    staleMs: 15_000,
    ttlMs: 120_000,
    force,
    errorFallback: 'Failed to load launch profiles',
  });
}

export async function fetchProfileSessionStatuses(force = false): Promise<Record<string, ProfileSessionStatus>> {
  return fetchSWRJSON<Record<string, ProfileSessionStatus>>('/api/profiles/session-status', {
    staleMs: 15_000,
    ttlMs: 120_000,
    force,
    errorFallback: 'Failed to load saved login status',
  });
}

export interface ConnectedLeagueAccount {
  available: boolean;
  riotId?: string;
  region?: string;
  profileIconId?: number;
  reason?: string;
}

export async function fetchConnectedLeagueAccount(): Promise<ConnectedLeagueAccount> {
  return fetchSWRJSON<ConnectedLeagueAccount>('/api/profiles/connected-account', {
    staleMs: 15_000,
    ttlMs: 120_000,
    errorFallback: 'Could not detect the connected League account',
  });
}

export async function saveLaunchProfile(profile: Partial<LaunchProfile>): Promise<LaunchProfile> {
  const res = await fetch('/api/save-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to save launch profile');
  invalidateCachedJSON('/api/profiles');
  return res.json();
}

export async function deleteLaunchProfile(id: string): Promise<void> {
  const res = await fetch('/api/delete-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to delete launch profile');
  invalidateCachedJSON('/api/profiles');
}

export async function exportLaunchProfiles(): Promise<LaunchProfile[]> {
  const res = await fetch('/api/profiles/export', { cache: 'no-store' });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to export launch profiles');
  return res.json();
}

export async function importLaunchProfiles(profiles: LaunchProfile[]): Promise<void> {
  const res = await fetch('/api/profiles/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profiles),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to import launch profiles');
  invalidateCachedJSON('/api/profiles');
}

export async function switchLaunchProfile(id: string, forceLogin = false): Promise<{
  profile: LaunchProfile;
  targetSessionAvailable: boolean;
  targetSessionExpired: boolean;
  targetSessionUnverified: boolean;
  verification: 'verified' | 'login-required' | 'wrong-account' | 'not-verified';
  sessionRefreshed?: boolean;
}> {
  const res = await fetch('/api/switch-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, forceLogin }),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to switch launch profile');
  setCacheAccountScope(`profile:${id}`);
  invalidateCachedJSON('/api/lcu/');
  invalidateCachedJSON('/api/profiles');
  return res.json();
}

export async function captureSavedLogin(closeClient = false): Promise<{ profileId: string; profileName: string }> {
  const res = await fetch('/api/capture-session', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ closeClient }) });
  if (!res.ok) throw Object.assign(new Error((await res.text()).trim() || 'Could not save the current Riot login'), { code: res.headers.get('X-RiftOps-Error-Code') });
  invalidateCachedJSON('/api/profiles');
  return res.json();
}

export async function forgetSavedLogin(): Promise<void> {
  const res = await fetch('/api/forget-session', { method: 'POST', cache: 'no-store' });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Could not forget the saved Riot login');
  invalidateCachedJSON('/api/profiles');
}
