import { useCallback, useEffect, useRef, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import { CircleUserRound, Info, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, X, Zap } from 'lucide-react';
import {
  captureSavedLogin,
  deleteLaunchProfile,
  fetchConnectedLeagueAccount,
  fetchLaunchProfiles,
  fetchProfileSessionStatuses,
  saveLaunchProfile,
  switchLaunchProfile,
  type LaunchProfile,
  type ConnectedLeagueAccount,
  type ProfileSessionStatus,
} from '../api';
import ConfirmModal from './ConfirmModal';
import GlassSelect from './GlassSelect';
import type { ConfirmAction } from '../types';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { accountRankLabel } from '../lib/accountRank';
import { errorCode, errorMessage } from '../lib/errors';
import { DisabledHint, SkeletonRowList, StateBanner, StatePanel } from './StatePrimitives';

type Toast = (title: string, message: string, type?: 'info' | 'success' | 'error') => void;

const REGIONS = [
  { group: 'Europe', options: [['EUW1', 'Europe West'], ['EUN1', 'Europe Nordic & East'], ['TR1', 'Türkiye'], ['RU', 'Russia']] },
  { group: 'Americas', options: [['NA1', 'North America'], ['BR1', 'Brazil'], ['LA1', 'Latin America North'], ['LA2', 'Latin America South']] },
  { group: 'Asia & Oceania', options: [['KR', 'Korea'], ['JP1', 'Japan'], ['OC1', 'Oceania'], ['PH2', 'Philippines'], ['SG2', 'Singapore'], ['TH2', 'Thailand'], ['TW2', 'Taiwan'], ['VN2', 'Vietnam']] },
] as const;
const LOCALES = ['auto', 'en_US', 'en_GB', 'de_DE', 'fr_FR', 'es_ES', 'it_IT', 'pt_BR', 'pl_PL', 'tr_TR', 'ru_RU', 'ja_JP', 'ko_KR', 'zh_CN', 'zh_TW'] as const;

function sessionLabel(status: ProfileSessionStatus | undefined): string {
  if (!status) return 'Checking saved login…';
  if (status.incomplete) return 'Login incomplete · enable "Stay signed in" in Riot Client and re-save';
  if (status.needsRecapture) return 'Re-save needed after Riot account verification';
  if (status.error) return 'Saved login unavailable · sign in to refresh';
  if (status.expired) return 'Local save expired · sign into Riot Client and re-save';
  if (!status.saved) return 'No saved login yet · sign in and click "Save current login"';
  if (!status.expiresAt) return 'Ready to launch · Verified local save';
  const remaining = new Date(status.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return 'Session expired · sign in again';
  const days = Math.max(1, Math.ceil(remaining / 86_400_000));
  return `Ready to launch · Verified (${days}d remaining)`;
}

function sameRiotId(left?: string, right?: string): boolean {
  return Boolean(left && right && left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase());
}

function profileLoginUsername(profile: LaunchProfile): string {
  if (profile.loginUsername?.trim()) return profile.loginUsername.trim();
  const legacyValue = profile.riotId?.trim() || '';
  return legacyValue.includes('#') ? '' : legacyValue;
}

function profileGameRiotId(profile: LaunchProfile): string {
  const value = profile.riotId?.trim() || '';
  return value.includes('#') ? value : '';
}

export default function LaunchProfilesPanel({
  activeProfileId,
  showToast,
  onRefreshSnapshot,
  onOpenAccountsHub,
}: {
  activeProfileId: string;
  showToast: Toast;
  onRefreshSnapshot: () => Promise<void>;
  onOpenAccountsHub?: () => void;
}) {
  const { streamerMode, connected: leagueConnected, pageVisible, performanceMode } = useLCUConnection();
  const [profiles, setProfiles] = useState<LaunchProfile[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ProfileSessionStatus>>({});
  const [connected, setConnected] = useState<ConnectedLeagueAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const accountActionLock = useRef(false);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: '', accountLabel: '', loginUsername: '', riotId: '', region: '', leagueLocale: 'auto' });

  const resetDraft = () => {
    setDraft({ name: '', accountLabel: '', loginUsername: '', riotId: '', region: '', leagueLocale: 'auto' });
    setEditingId(null);
    setAdding(false);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextProfiles, nextStatuses, nextConnected] = await Promise.all([
        fetchLaunchProfiles(),
        fetchProfileSessionStatuses(),
        fetchConnectedLeagueAccount().catch(() => ({ available: false, reason: 'Could not check the League Client. Try Refresh.' })),
      ]);
      setProfiles(nextProfiles);
      setStatuses(nextStatuses);
      setConnected(nextConnected);
    } catch (cause) {
      setError(errorMessage(cause, 'Launch profiles could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const refreshRanks = useCallback(async () => {
    if (!leagueConnected || !pageVisible) return;
    try {
      setProfiles(await fetchLaunchProfiles());
    } catch { /* Keep the last checked ranks during a disconnect. */ }
  }, [leagueConnected, pageVisible]);

  useEffect(() => {
    void refreshRanks();
  }, [refreshRanks]);

  const ranksPollMs = performanceMode === 'fast' ? 20_000 : performanceMode === 'quiet' ? 90_000 : 45_000;
  usePolling(refreshRanks, ranksPollMs, leagueConnected && pageVisible);

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) || profiles[0];
  const activeProfileRiotId = activeProfile ? profileGameRiotId(activeProfile) : '';
  const activeRiotIdMismatch = Boolean(connected?.available && (!activeProfileRiotId || !sameRiotId(activeProfileRiotId, connected.riotId)));
  const activeRegionMismatch = Boolean(connected?.available && activeProfile?.region && activeProfile.region !== connected.region);

  const openNewProfileEditor = () => {
    setDraft({ name: '', accountLabel: '', loginUsername: '', riotId: connected?.riotId || '', region: connected?.region || '', leagueLocale: 'auto' });
    setEditingId(null);
    setAdding(true);
  };

  const runSwitch = async (profile: LaunchProfile, forceLogin = false) => {
    if (accountActionLock.current) return;
    accountActionLock.current = true;
    const profileLabel = streamerMode ? 'this profile' : profile.name;
    setBusy(`switch:${profile.id}${forceLogin ? ':force' : ''}`);
    setError('');
    try {
      const result = await switchLaunchProfile(profile.id, forceLogin);
      await onRefreshSnapshot().catch(() => undefined);
      await load();
      if (result.verification === 'verified') {
        showToast('Account verified', `${profileLabel} signed in with the saved Riot account.`, 'success');
        if (result.sessionRefreshed === false) setError('Sign-in succeeded, but the saved login could not be refreshed. Keep Riot open and use Save current login to update it.');
      } else if (result.verification === 'wrong-account') {
        setError('Riot opened a different account. Use Fresh sign-in, sign in to the intended account, then save that login again.');
        showToast('Wrong Riot account opened', `Riot opened a different account for ${profileLabel}. Use Re-login, sign in to the intended account, then save it again.`, 'error');
      } else if (result.verification === 'not-verified') {
        setError('RiftOps could not verify which Riot account opened. Check Riot Client before using this profile.');
        showToast('Sign-in not verified', `RiftOps could not confirm ${profileLabel}'s account. Check Riot Client; use Re-login if it opened the wrong account.`, 'error');
      } else if (forceLogin) {
        showToast('Fresh sign-in needed', `Sign in to the intended Riot account for ${profileLabel}, then save its login.`, 'info');
      } else if (result.targetSessionUnverified) {
        showToast('One-time re-save needed', `The old save for ${profileLabel} is incomplete or needs identity verification. Sign in to the correct account, then save it again.`, 'info');
      } else if (result.targetSessionExpired) {
        showToast('Local save expired', `${profileLabel} needs a fresh Riot sign-in. Save it afterward.`, 'info');
      } else {
        showToast('Sign-in needed', `${profileLabel} has no verified saved login. Sign in to Riot, then save it.`, 'info');
      }
    } catch (cause) {
      setError(errorMessage(cause, 'RiftOps could not switch Riot profiles.'));
      showToast('Account switch failed', errorMessage(cause, 'RiftOps could not switch Riot profiles.'), 'error');
    } finally {
      accountActionLock.current = false;
      setBusy('');
    }
  };

  const saveCurrentSession = async (closeClient = false) => {
    if (!activeProfile) return;
    if (accountActionLock.current) return;
    accountActionLock.current = true;
    setBusy('capture');
    setError('');
    try {
      await captureSavedLogin(closeClient);
      await load();
      if (closeClient) await onRefreshSnapshot().catch(() => undefined);
      showToast('Riot login saved', `${streamerMode ? 'This profile' : activeProfile.name} is bound to the signed-in Riot account. Riot may still require sign-in later.`, 'success');
    } catch (cause) {
      if (errorCode(cause) === 'login-not-persisted') {
        setConfirmation({
          open: true,
          title: "'Stay signed in' Required",
          message: "Riot Client was signed in without 'Stay signed in' checked. Riot did not generate a persistent session token. To enable 1-click account switching, please sign out of Riot Client, sign back in with 'Stay signed in' checked below your password, and click Save.",
          actionLabel: 'Understood',
          danger: false,
          onConfirm: () => { setConfirmation(null); },
        });
        return;
      }
      setError(errorMessage(cause, 'The current Riot login could not be saved.'));
      showToast('Could not save Riot session', errorMessage(cause, 'Keep Riot Client open and signed in, then try again.'), 'error');
    } finally {
      accountActionLock.current = false;
      setBusy('');
    }
  };

  const openProfileEditor = (profile: LaunchProfile) => {
    setDraft({
      name: profile.name,
      accountLabel: profile.accountLabel || '',
      loginUsername: profileLoginUsername(profile),
      riotId: profileGameRiotId(profile),
      region: profile.region || '',
      leagueLocale: profile.leagueLocale || 'auto',
    });
    setEditingId(profile.id);
    setAdding(true);
  };

  const useConnectedAccount = () => {
    if (!connected?.available || !connected.riotId || !connected.region) return;
    setDraft((current) => ({ ...current, riotId: connected.riotId || '', region: connected.region || '' }));
  };

  const updateDetectedServer = async (profile: LaunchProfile) => {
    if (!connected?.available || !connected.region) return;
    setBusy(`region:${profile.id}`);
    try {
      await saveLaunchProfile({ ...profile, region: connected.region });
      await load();
      showToast('Server updated', `${streamerMode ? 'This profile' : profile.name} now uses the server reported by League.`, 'success');
    } catch (cause) {
      setError(errorMessage(cause, 'Could not update the profile server.'));
    } finally {
      setBusy('');
    }
  };

  const saveProfile = async () => {
    const name = draft.name.trim();
    if (!name || !draft.region) return;
    const editingProfile = editingId ? profiles.find((profile) => profile.id === editingId) : undefined;
    setBusy('add');
    try {
      await saveLaunchProfile(editingProfile ? {
        ...editingProfile,
        name,
        accountLabel: draft.accountLabel.trim(),
        loginUsername: draft.loginUsername.trim(),
        riotId: draft.riotId.trim(),
        region: draft.region,
        leagueLocale: draft.leagueLocale,
      } : {
        id: '',
        name,
        accountLabel: draft.accountLabel.trim(),
        loginUsername: draft.loginUsername.trim(),
        riotId: draft.riotId.trim(),
        region: draft.region,
        enabled: true,
        status: 'offline',
        defaultGame: 'lol',
        startupStatus: 'last',
        connectToMUC: true,
        patchline: 'live',
        leagueLocale: draft.leagueLocale,
      });
      resetDraft();
      await load();
      await onRefreshSnapshot().catch(() => undefined);
      showToast(editingProfile ? 'Profile updated' : 'Profile added', editingProfile
        ? `${streamerMode ? 'This profile' : name} was updated. Its saved login is verified separately from the sign-in username.`
        : `${streamerMode ? 'The new profile' : name} is now selected. Sign in to that account, then save the current login.`, 'success');
    } catch (cause) {
      showToast(editingProfile ? 'Profile could not be updated' : 'Profile could not be added', errorMessage(cause, 'Check the profile details and try again.'), 'error');
    } finally {
      setBusy('');
    }
  };

  const removeProfile = async (profile: LaunchProfile) => {
    if (profiles.length <= 1 || busy) return;
    setBusy(`delete:${profile.id}`);
    try {
      await deleteLaunchProfile(profile.id);
      await load();
      await onRefreshSnapshot().catch(() => undefined);
      showToast('Profile deleted', `${streamerMode ? 'The profile' : profile.name} and its saved session were removed.`, 'success');
    } catch (cause) {
      showToast('Profile could not be deleted', errorMessage(cause, 'The profile is still in use.'), 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <>{confirmation && <ConfirmModal action={confirmation} onClose={() => setConfirmation(null)} />}
    <section className="dashboard-section account-switcher glass-card" aria-labelledby="launch-profiles-title">
      <header className="account-switcher__header">
        <div className="account-switcher__heading">
          <CircleUserRound aria-hidden="true" />
          <div>
            <h2 id="launch-profiles-title">Riot accounts</h2>
            <p>Choose an account to launch. Save its login after signing in.</p>
          </div>
        </div>
        <div className="account-switcher__header-actions">
          {onOpenAccountsHub && (
            <button
              type="button"
              className="account-switcher__open-hub"
              onClick={onOpenAccountsHub}
              title="Open full Hextech Accounts Hub"
            >
              Accounts Hub &rarr;
            </button>
          )}
          <button type="button" className="account-switcher__icon-button" onClick={() => void load()} disabled={loading || busy !== ''} aria-label="Refresh accounts and detect server" title="Refresh accounts and detect server">
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
          <button type="button" className="btn-secondary account-switcher__add" onClick={openNewProfileEditor} disabled={busy !== ''}>
            <Plus aria-hidden="true" /> Add account
          </button>
        </div>
      </header>

      <div className="account-switcher__current" role="status" aria-live="polite">
        <span className={`account-switcher__signal ${connected?.available ? 'is-connected' : ''}`} aria-hidden="true" />
        <div className="account-switcher__current-copy">
          <strong>{connected?.available ? `League connected · ${connected.region}` : loading ? 'Checking League server…' : 'Server not detected'}</strong>
          <span>{connected?.available ? (streamerMode ? 'Current Riot identity hidden' : connected.riotId) : connected?.reason || 'Connect League to detect the signed-in account.'}</span>
          {activeRiotIdMismatch && <span className="account-switcher__identity-warning">{activeProfileRiotId ? 'Connected Riot ID differs from this profile. Check the account before saving.' : 'Edit this profile and use the connected Riot ID before saving its login.'}</span>}
        </div>
        {activeProfile && (
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              className="btn-primary account-switcher__save-login"
              onClick={() => void saveCurrentSession()}
              disabled={busy !== '' || loading || !connected?.available || activeRegionMismatch || activeRiotIdMismatch}
              title={
                !connected?.available
                  ? 'Connect League Client before saving login credentials'
                  : activeRegionMismatch
                    ? 'Update this profile to the server League reports before saving its login'
                    : activeRiotIdMismatch
                      ? 'Update this profile Riot ID to match the connected account'
                      : undefined
              }
            >
              {busy === 'capture' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
              Save current login
            </button>
            {(!connected?.available || activeRegionMismatch || activeRiotIdMismatch) && (
              <DisabledHint
                reason={
                  !connected?.available
                    ? 'Connect League Client to save login'
                    : activeRegionMismatch
                      ? 'Profile region differs from League server'
                      : 'Riot ID mismatch'
                }
              />
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-hextech-gold/5 border border-hextech-gold/20 text-xs text-text-dim">
        <Info className="w-4 h-4 text-hextech-gold shrink-0" aria-hidden="true" />
        <span><strong>1-Click Switching Requirement:</strong> Check the <strong>"Stay signed in"</strong> checkbox when signing into Riot Client so your session can be saved.</span>
      </div>

      {error && (
        <StateBanner
          kind="error"
          compact
          message={error}
          actionLabel="Retry"
          actionDisabled={loading}
          onAction={() => void load()}
        />
      )}

      {adding && (
        <form className="account-switcher__editor" onSubmit={(event) => { event.preventDefault(); void saveProfile(); }}>
          <div className="account-switcher__editor-heading">
            <div>
              <h3>{editingId ? 'Edit account' : 'Add account'}</h3>
              <p>Sign-in username and in-game Riot ID are separate. RiftOps binds saved logins to the verified account.</p>
            </div>
            <button type="button" className="account-switcher__icon-button" onClick={resetDraft} disabled={busy !== ''} aria-label="Close account editor"><X aria-hidden="true" /></button>
          </div>
          {connected?.available && (
            <button type="button" className="account-switcher__detect-button" onClick={useConnectedAccount} disabled={busy !== ''}>
              Use connected account <span>{streamerMode ? connected.region : `${connected.riotId} · ${connected.region}`}</span>
            </button>
          )}
          <div className="account-switcher__fields">
            <label>Profile name<input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Main account" maxLength={48} required autoFocus /></label>
            <label>Sign-in username<input value={draft.loginUsername} onChange={(event) => setDraft((current) => ({ ...current, loginUsername: event.target.value }))} placeholder="Username or email" maxLength={80} type={streamerMode ? 'password' : 'text'} autoComplete="username" /></label>
            <label>Riot ID<input value={draft.riotId} onChange={(event) => setDraft((current) => ({ ...current, riotId: event.target.value }))} placeholder="Name#Tag" maxLength={80} type={streamerMode ? 'password' : 'text'} autoComplete="off" required /><small>In-game name and tag. Use the connected Riot ID to verify this account.</small></label>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#c4cfce]">League server</span>
              <GlassSelect
                variant="field"
                layout="grid"
                columns={2}
                menuTitle="Select League server"
                minMenuWidth={360}
                value={draft.region}
                onChange={(val) => setDraft((current) => ({ ...current, region: val }))}
                ariaLabel="League server"
                placeholder="Choose a server"
                options={[
                  ...(draft.region && !REGIONS.some((group) => group.options.some(([value]) => value === draft.region))
                    ? [{ value: draft.region, label: `${draft.region} · previously saved` }]
                    : []),
                  ...REGIONS.flatMap((group) =>
                    group.options.map(([value, label]) => ({
                      value,
                      label,
                      badge: value,
                      group: group.group,
                      accentColor: '#22d3ee',
                    })),
                  ),
                ]}
              />
            </div>
          </div>
          <details className="account-switcher__advanced">
            <summary>Language and account label</summary>
            <div className="account-switcher__fields">
              <label>Account label<input value={draft.accountLabel} onChange={(event) => setDraft((current) => ({ ...current, accountLabel: event.target.value }))} placeholder="Optional note" maxLength={80} /></label>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[#c4cfce]">League language</span>
                <GlassSelect
                  variant="field"
                  value={draft.leagueLocale}
                  onChange={(val) => setDraft((current) => ({ ...current, leagueLocale: val }))}
                  ariaLabel="League language"
                  options={[
                    { value: 'auto', label: 'System default' },
                    ...LOCALES.filter((locale) => locale !== 'auto').map((locale) => ({ value: locale, label: locale })),
                  ]}
                />
              </div>
            </div>
          </details>
          <div className="account-switcher__editor-actions">
            <button type="submit" className="btn-primary" disabled={busy !== '' || !draft.name.trim() || !draft.region}>{busy === 'add' && <Loader2 className="animate-spin" aria-hidden="true" />}{editingId ? 'Save changes' : 'Add account'}</button>
            <button type="button" className="btn-secondary" onClick={resetDraft} disabled={busy !== ''}>Cancel</button>
            {editingId && profiles.length > 1 && <button type="button" className="account-switcher__delete" onClick={() => {
              const profile = profiles.find((item) => item.id === editingId);
              if (!profile) return;
              setConfirmation({
                open: true, danger: true, title: 'Delete account?', actionLabel: 'Delete account',
                message: `Delete ${streamerMode ? 'this account' : profile.name} and its saved Riot login?`,
                onConfirm: () => { setConfirmation(null); void removeProfile(profile); },
              });
            }} disabled={busy !== ''}><Trash2 aria-hidden="true" /> Delete account</button>}
          </div>
        </form>
      )}

      {loading && profiles.length === 0 ? (
        <SkeletonRowList count={3} />
      ) : profiles.length === 0 ? (
        <StatePanel
          compact
          kind="empty"
          icon={CircleUserRound}
          title="No saved profiles yet"
          description="Add a League profile to save credentials and switch between accounts in one click."
          action={
            <button type="button" className="btn-primary text-xs" onClick={openNewProfileEditor}>
              <Plus aria-hidden="true" /> Add account
            </button>
          }
        />
      ) : (
      <div className="account-switcher__list">
        {profiles.map((profile, index) => {
          const active = profile.id === activeProfileId;
          const switching = busy === `switch:${profile.id}`;
          const forceSwitching = busy === `switch:${profile.id}:force`;
          const status = statuses[profile.id];
          const profileRiotId = profileGameRiotId(profile);
          const detectedMismatch = active && connected?.available && profile.region !== connected.region;
          const profileDisplayName = streamerMode ? (active ? 'Main profile' : `Profile ${index + 1}`) : profile.name;
          const accountDetails = streamerMode
            ? 'Account details hidden'
            : [profileLoginUsername(profile) ? `Login: ${profileLoginUsername(profile)}` : '', profileRiotId ? `Riot ID: ${profileRiotId}` : ''].filter(Boolean).join(' · ');
          const tierSolo = (profile.rank?.solo?.tier || 'unranked').toLowerCase();
          return (
            <article key={profile.id} className={`account-switcher__row ${active ? 'is-active' : ''}`}>
              <div className="account-switcher__identity">
                <div className="account-switcher__avatar-wing" aria-hidden="true" title={profile.rank?.solo ? accountRankLabel(profile.rank.solo) : 'Unranked'}>
                  <img
                    src={`/league/ranks/${tierSolo}.png`}
                    alt=""
                    onError={(e) => { e.currentTarget.src = '/league/ranks/unranked.png'; }}
                  />
                </div>
                <div className="account-switcher__identity-copy">
                  <div className="account-switcher__name"><strong>{profileDisplayName}</strong>{active && <span>Selected</span>}</div>
                  <p>{accountDetails || 'No sign-in username saved'} <span aria-hidden="true">·</span> {profile.region || 'Server not set'}</p>
                  <small className={status?.saved ? 'is-ready' : status?.needsRecapture || status?.expired ? 'is-warning' : ''}>{sessionLabel(status)}</small>
                  {detectedMismatch && <div className="account-switcher__region-note">League reports {connected.region}. <button type="button" onClick={() => void updateDetectedServer(profile)} disabled={busy !== ''}>Update server</button></div>}
                </div>
              </div>
              <div className="account-switcher__ranks" aria-label={`${profileDisplayName} League ranks`}>
                {profile.rank ? <>
                  <div><span>Solo/Duo</span><strong>{accountRankLabel(profile.rank.solo)}</strong></div>
                  <div><span>Flex</span><strong>{accountRankLabel(profile.rank.flex)}</strong></div>
                  <small title={`Last checked ${new Date(profile.rank.updatedAt).toLocaleString()}`}>Last checked {new Date(profile.rank.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
                </> : <>
                  <strong className="account-switcher__rank-unknown">Rank not loaded</strong>
                  <small>Open League once to load ranks.</small>
                </>}
              </div>
              <div className="account-switcher__row-actions">
                <button type="button" className={active ? 'btn-primary' : 'btn-secondary'} onClick={() => void runSwitch(profile)} disabled={busy !== ''}>
                  {switching ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Zap aria-hidden="true" />}
                  {switching ? 'Switching…' : active ? 'Launch' : status?.saved ? 'Switch' : 'Sign in'}
                </button>
                <button type="button" className="account-switcher__text-button" onClick={() => void runSwitch(profile, true)} disabled={busy !== ''} title="Clear the active Riot login and open a fresh sign-in screen">
                  {forceSwitching ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}Fresh sign-in
                </button>
                <button type="button" className="account-switcher__icon-button" onClick={() => openProfileEditor(profile)} disabled={busy !== ''} aria-label={`Edit ${profileDisplayName}`} title="Edit account"><Pencil aria-hidden="true" /></button>
              </div>
            </article>
          );
        })}
      </div>
      )}
      <p className="account-switcher__footnote">Enable Stay signed in before saving. For fewer MFA prompts, also check Riot’s separate Remember this app for 30 days option. RiftOps preserves verified saved logins when Riot closes and keeps this account’s valid device trust during re-login. The local save’s 30-day retention does not extend Riot’s authentication or device-trust expiry.</p>
    </section></>
  );
}
