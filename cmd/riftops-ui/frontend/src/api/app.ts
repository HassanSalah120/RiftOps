import type { DesktopWindowBridge, Release, Snapshot } from '../types.ts';

export async function fetchSnapshot(): Promise<Snapshot> {
  const res = await fetch('/api/snapshot');
  if (!res.ok) throw new Error('Failed to fetch current state');
  return res.json();
}


export async function toggleMasking(enabled: boolean): Promise<void> {
  const res = await fetch('/api/set-enabled', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error(await res.text());
}

export async function setStatus(status: string): Promise<void> {
  const res = await fetch('/api/set-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(await res.text());
}

export async function launchGame(game: string, stopExisting = false): Promise<void> {
  const res = await fetch('/api/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: String(game), stopExisting: stopExisting === true }),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || `Launch request failed (${res.status})`);
}

export async function stopEngine(): Promise<void> {
  const res = await fetch('/api/stop', { method: 'POST' });
  if (!res.ok) throw new Error(await res.text());
}

export async function checkUpdate(manual = false): Promise<{
  available: boolean;
  release?: Release;
  currentVersion?: string;
  latestVersion?: string;
  skipped?: boolean;
  error?: string;
}> {
  const res = await fetch(`/api/check-update${manual ? '?manual=1' : ''}`);
  if (!res.ok) return { available: false, error: 'Update service unavailable' };
  return res.json();
}

export async function skipUpdate(version: string): Promise<void> {
  const res = await fetch('/api/skip-update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version }),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Could not skip this update');
}

export interface Preferences {
  game: string;
  startupStatus: string;
  connectToMUC: boolean;
  checkUpdates: boolean;
  riotClientPath: string;
}

export async function fetchPreferences(): Promise<Preferences> {
  const res = await fetch('/api/preferences');
  if (!res.ok) throw new Error('Failed to load preferences');
  return res.json();
}

export async function savePreferences(prefs: Preferences): Promise<void> {
  const res = await fetch('/api/save-preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
  if (!res.ok) throw new Error(await res.text());
}

export interface RiotClientLocation {
  path: string;
  source: 'configured' | 'detected' | 'browse' | 'automatic' | 'not-found';
}

async function locationResponse(res: Response): Promise<RiotClientLocation> {
  if (!res.ok) throw new Error((await res.text()).trim() || 'Riot Client location request failed');
  return res.json();
}

export function fetchRiotClientLocation(): Promise<RiotClientLocation> {
  return fetch('/api/riot-client-location').then(locationResponse);
}

export function saveRiotClientLocation(path: string): Promise<RiotClientLocation> {
  return fetch('/api/riot-client-location', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  }).then(locationResponse);
}

export function detectRiotClientLocation(): Promise<RiotClientLocation> {
  return fetch('/api/riot-client-location/detect', { method: 'POST' }).then(locationResponse);
}

export function browseRiotClientLocation(): Promise<RiotClientLocation> {
  return fetch('/api/riot-client-location/browse', { method: 'POST' }).then(locationResponse);
}

export function clearRiotClientLocation(): Promise<RiotClientLocation> {
  return fetch('/api/riot-client-location', { method: 'DELETE' }).then(locationResponse);
}

export interface ProxySetupStatus {
  configured: boolean;
  bundled: boolean;
  hostname?: string;
  certificateReady: boolean;
  loopbackReady: boolean;
  mode: 'trusted-local-proxy' | 'loopback-self-signed' | 'native-fallback' | string;
  expiresAt?: string;
}

export async function fetchProxySetupStatus(): Promise<ProxySetupStatus> {
  const res = await fetch('/api/proxy/status', { cache: 'no-store' });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Proxy setup status unavailable');
  return res.json();
}

export async function setupProxyCertificate(hostname: string, token: string, email = ''): Promise<ProxySetupStatus> {
  const res = await fetch('/api/proxy/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostname, token, email }),
  });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Trusted local chat setup failed');
  return res.json();
}

export async function clearProxySetup(): Promise<ProxySetupStatus> {
  const res = await fetch('/api/proxy/clear', { method: 'DELETE' });
  if (!res.ok) throw new Error((await res.text()).trim() || 'Could not clear trusted local chat setup');
  return res.json();
}

export async function quitApp(): Promise<void> {
  await fetch('/api/quit', { method: 'POST' });
}

export interface RemoteAccessStatus {
  enabled: boolean;
  remote?: boolean;
  client?: 'desktop' | 'phone';
  capabilities?: string[];
  pairingAvailable?: boolean;
  url?: string;
  displayUrl?: string;
  port?: number;
  expiresAt?: string;
  sessionExpiresInSeconds?: number;
  sessions?: Array<{ id: string; device: string; createdAt: string; lastSeen: string; expiresAt: string }>;
}

export async function fetchRemoteAccessStatus(): Promise<RemoteAccessStatus> {
  const response = await fetch('/api/remote/status', { cache: 'no-store' });
  if (!response.ok) throw new Error((await response.text()).trim() || 'Phone control is unavailable');
  return response.json();
}

export async function rotateRemoteAccess(): Promise<RemoteAccessStatus> {
  const response = await fetch('/api/remote/rotate', { method: 'POST', cache: 'no-store' });
  if (!response.ok) throw new Error((await response.text()).trim() || 'Could not regenerate pairing access');
  return response.json();
}

export async function setRemoteAccessEnabled(enabled: boolean): Promise<RemoteAccessStatus> {
  const response = await fetch('/api/remote/enable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error((await response.text()).trim() || 'Could not change phone access');
  return response.json();
}

export async function revokeRemoteSession(id: string): Promise<RemoteAccessStatus> {
  const response = await fetch('/api/remote/sessions/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), cache: 'no-store' });
  if (!response.ok) throw new Error((await response.text()).trim() || 'Could not revoke phone session');
  return response.json();
}

export async function revokeAllRemoteSessions(): Promise<RemoteAccessStatus> {
  const response = await fetch('/api/remote/sessions/revoke-all', { method: 'POST', cache: 'no-store' });
  if (!response.ok) throw new Error((await response.text()).trim() || 'Could not revoke phone sessions');
  return response.json();
}

export async function getAutostart(): Promise<{ enabled: boolean }> {
  const res = await fetch('/api/autostart');
  if (!res.ok) throw new Error('Failed to get autostart status');
  return res.json();
}

export async function setAutostart(enabled: boolean): Promise<void> {
  const res = await fetch('/api/set-autostart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error(await res.text());
}


export function startWindowResize(edge: string): void {
  const resizeFn = (window as unknown as DesktopWindowBridge).riftopsStartWindowResize;
  if (typeof resizeFn === 'function') {
    resizeFn(edge);
    return;
  }
  fetch(`/api/window/resize?edge=${encodeURIComponent(edge)}`, { method: 'POST' }).catch(() => {});
}
