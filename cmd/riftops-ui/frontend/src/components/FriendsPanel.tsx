import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import { ChevronDown, ChevronUp, Circle, Loader2, RefreshCw, Search, Star, Users, WifiOff } from 'lucide-react';
import { fetchLCUFriends } from '../api';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { errorMessage } from '../lib/errors';
import { EmptyState, ProfileAvatar } from './DesignPrimitives';

type Friend = {
  id?: string;
  name?: string;
  summonerName?: string;
  displayName?: string;
  gameName?: string;
  tagLine?: string;
  availability?: string;
  productName?: string;
  product?: string;
  puuid?: string;
  profileIconId?: number;
  iconId?: number;
};

const STREAMER_ALIASES = [
  'Hextech Sentinel', 'Piltover Scout', 'Noxian Vanguard', 'Ionian Master',
  'Zaunite Chemist', 'Freljordian Nomad', 'Shuriman Ascendant', 'Bilgewater Corsair',
  'Targon Stargazer', 'Shadow Isles Wraith', 'Demacian Justiciar', 'Bandle Gunner',
  'Void Stalker', 'Celestial Oracle', 'Ironclad Warden', 'Runeterra Wanderer',
];

function displayName(friend: Friend, streamerMode = false, index = 0): string {
  if (streamerMode) {
    const raw = friend.puuid || friend.id || `${index}`;
    const hash = raw.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
    return `${STREAMER_ALIASES[hash % STREAMER_ALIASES.length]} #${(hash % 900) + 100}`;
  }
  if (friend.gameName) return friend.tagLine ? `${friend.gameName}#${friend.tagLine}` : friend.gameName;
  return friend.name || friend.summonerName || friend.displayName || 'Unnamed friend';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function numberValue(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function normalizeFriend(value: unknown): Friend | null {
  if (!isRecord(value)) return null;
  const nested = isRecord(value.summoner) ? value.summoner : isRecord(value.player) ? value.player : {};
  const getString = (...keys: string[]) => keys.map((key) => value[key] ?? nested[key]).find((item): item is string => typeof item === 'string' && item.trim() !== '')?.trim();
  const friend: Friend = {
    id: getString('id', 'summonerId', 'jid'),
    name: getString('name'),
    summonerName: getString('summonerName'),
    displayName: getString('displayName'),
    gameName: getString('gameName'),
    tagLine: getString('tagLine', 'tagline'),
    availability: getString('availability', 'status', 'presence'),
    productName: getString('productName'),
    product: getString('product'),
    puuid: getString('puuid', 'playerUuid'),
    profileIconId: numberValue(value.profileIconId ?? value.summonerIconId ?? nested.profileIconId),
    iconId: numberValue(value.iconId ?? nested.iconId),
  };
  return Object.values(friend).some((item) => item !== undefined && item !== '') ? friend : null;
}

function normalizeFriendsPayload(body: unknown): Friend[] {
  if (Array.isArray(body)) return body.flatMap((item) => normalizeFriendsPayload(item));
  if (!isRecord(body)) return [];

  for (const key of ['friends', 'items', 'entries', 'data']) {
    if (Array.isArray(body[key])) return normalizeFriendsPayload(body[key]);
  }

  const direct = normalizeFriend(body);
  if (direct) return [direct];
  return Object.values(body).flatMap((item) => normalizeFriendsPayload(item));
}

function statusLabel(availability: string | undefined): string {
  const value = (availability || '').toLowerCase();
  if (value === 'chat' || value === 'online') return 'Online';
  if (value === 'dnd') return 'Do not disturb';
  if (value === 'away') return 'Away';
  if (value === 'mobile') return 'Mobile';
  return 'Offline';
}

function statusTone(availability: string | undefined): string {
  const value = (availability || '').toLowerCase();
  if (value === 'chat' || value === 'online') return 'is-online';
  if (value === 'away' || value === 'dnd') return 'is-away';
  if (value === 'mobile') return 'is-mobile';
  return 'is-offline';
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem('riftops.friends.collapsed') === 'true';
  } catch {
    return false;
  }
}

export default function FriendsPanel({ connected, id }: { connected: boolean; id?: string }) {
  const [friends, setFriends] = useState<Friend[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'favorites'>('all');
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('riftops.friends.favorites') || '[]')); } catch { return new Set(); }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const { pageVisible, pollInterval, streamerMode } = useLCUConnection();

  const refresh = useCallback(async () => {
    if (!connected || !pageVisible || collapsed) return;
    setLoading(true);
    try {
      const body = await fetchLCUFriends();
      setFriends(normalizeFriendsPayload(body));
      setError('');
    } catch (reason) {
      setError(errorMessage(reason, 'Friends are unavailable.'));
      setFriends([]);
    } finally {
      setLoading(false);
    }
  }, [collapsed, connected, pageVisible]);

  useEffect(() => {
    if (!connected || !pageVisible || collapsed) return;
    void refresh();
  }, [collapsed, connected, pageVisible, refresh]);
  usePolling(refresh, Math.max(10000, pollInterval * 2), connected && pageVisible && !collapsed);

  const onlineCount = useMemo(() => friends.filter((friend) => ['chat', 'online', 'away', 'mobile'].includes((friend.availability || '').toLowerCase())).length, [friends]);
  const visibleFriends = useMemo(() => friends
    .filter((friend) => filter === 'all' || filter === 'favorites' || ['chat', 'online', 'away', 'mobile'].includes((friend.availability || '').toLowerCase()))
    .filter((friend) => filter !== 'favorites' || favorites.has(friend.puuid || friend.id || displayName(friend, streamerMode)))
    .filter((friend) => !query.trim() || displayName(friend, streamerMode).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(statusTone(b.availability) === 'is-online') - Number(statusTone(a.availability) === 'is-online') || displayName(a, streamerMode).localeCompare(displayName(b, streamerMode))), [filter, friends, query, favorites, streamerMode]);

  const toggleFavorite = (friend: Friend) => {
    const id = friend.puuid || friend.id || displayName(friend);
    setFavorites((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      try { localStorage.setItem('riftops.friends.favorites', JSON.stringify([...next])); } catch { /* Optional preference. */ }
      return next;
    });
  };

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try { window.localStorage.setItem('riftops.friends.collapsed', String(next)); } catch { /* Storage is optional. */ }
      return next;
    });
  };

  return (
    <section id={id} className={`friends-panel ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="friends-panel__header">
        <button type="button" className="friends-panel__toggle" onClick={toggleCollapsed} aria-expanded={!collapsed}>
          <span className="friends-panel__title-icon"><Users /></span>
          <span className="friends-panel__title-copy"><small>SOCIAL</small><strong>Friends</strong></span>
          <span className="friends-panel__summary">{connected ? `${onlineCount} online · ${friends.length} total` : 'League Client offline'}</span>
          {collapsed ? <ChevronDown className="friends-panel__chevron" /> : <ChevronUp className="friends-panel__chevron" />}
        </button>
        <button type="button" className="friends-panel__refresh" onClick={() => void refresh()} disabled={loading || !connected || collapsed} aria-label="Refresh friends">
          <RefreshCw className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {!collapsed && !connected && (
        <div className="p-3">
          <EmptyState size="compact" icon={WifiOff} title="League Client offline" description="Connect League Client to load your friend list and live activity." />
        </div>
      )}
      {!collapsed && connected && <>
        <div className="friends-panel__tools">
          <div className="friends-panel__search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search friends" aria-label="Search friends" /></div>
          <div className="friends-panel__filters">
            <button type="button" className={filter === 'all' ? 'is-selected' : ''} onClick={() => setFilter('all')}>All <span>{friends.length}</span></button>
            <button type="button" className={filter === 'online' ? 'is-selected' : ''} onClick={() => setFilter('online')}>Online <span>{onlineCount}</span></button>
            <button type="button" className={filter === 'favorites' ? 'is-selected' : ''} onClick={() => setFilter('favorites')}>Favorites <span>{favorites.size}</span></button>
          </div>
        </div>
        {loading && friends.length === 0 && <div className="friends-panel__empty"><Loader2 className="animate-spin" /><span>Loading friends…</span></div>}
        {!loading && visibleFriends.length === 0 && (
          <div className="p-3">
            <EmptyState
              size="compact"
              icon={Users}
              title={error ? 'Could not load friends' : query ? 'No matching friends' : filter === 'online' ? 'No friends online' : filter === 'favorites' ? 'No favorite friends' : 'Friend list is empty'}
              description={error || (query ? 'Try another name or clear your search.' : filter !== 'all' ? 'Switch back to All to inspect your full friend roster.' : 'Friends added in League will appear here automatically.')}
              action={query ? <button type="button" className="btn-secondary" onClick={() => setQuery('')}>Clear search</button> : filter !== 'all' ? <button type="button" className="btn-secondary" onClick={() => setFilter('all')}>Show all</button> : undefined}
            />
          </div>
        )}
        {visibleFriends.length > 0 && <div className="friends-panel__list">{visibleFriends.map((friend, index) => {
          const name = displayName(friend, streamerMode, index);
          const friendId = friend.puuid || friend.id || name;
          const favorite = favorites.has(friendId);
          const iconId = friend.profileIconId || friend.iconId;
          return <div className="friends-panel__friend" key={friendId || `${name}-${index}`}>
            <ProfileAvatar
              iconId={iconId}
              size={36}
              className="friends-panel__avatar"
              fallback={<span className={`friends-panel__status ${statusTone(friend.availability)}`}><Circle /></span>}
            />
            <span className="friends-panel__copy"><strong>{name}</strong><small>{friend.productName || friend.product || statusLabel(friend.availability)}</small></span>
            <span className={`friends-panel__availability ${statusTone(friend.availability)}`}>{statusLabel(friend.availability)}</span>
            <button type="button" className={`friends-panel__favorite ${favorite ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(friend)} aria-label={favorite ? `Remove ${name} from favorites` : `Favorite ${name}`}><Star /></button>
          </div>;
        })}</div>}
      </>}
    </section>
  );
}
