import {
  Radio,
  BookOpen,
  CircleUserRound,
  Gem,
  Play,
  House,
  Settings,
  Smartphone,
  Layers,
  Swords,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { Tab } from '../types';
import { useLocale } from '../context/localeContext';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { tabAvailable } from '../lib/clientCapabilities';
import { livePhaseLabel, normalizeLivePhase } from '../lib/liveSession';
import { visibleCollectionTabs, visiblePrimaryTabs } from '../lib/navigation';

const TAB_ICONS: Record<Tab, LucideIcon> = {
  dashboard: House,
  accounts: CircleUserRound,
  play: Play,
  live: Radio,
  history: Swords,
  social: Users,
  skins: Layers,
  progress: BookOpen,
  loot: Gem,
  qol: Zap,
  remote: Smartphone,
  settings: Settings,
};

interface SidebarProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  remoteClient?: boolean;
}

export default function Sidebar({ activeTab, onTabChange, remoteClient = false }: SidebarProps) {
  const { t } = useLocale();
  const { connected, qol } = useLCUConnection();
  const livePhase = normalizeLivePhase(qol?.phase, qol?.queueState);
  const isLiveSession = connected && ['IN_GAME', 'LOADING', 'RECONNECTING', 'CHAMP_SELECT', 'READY_CHECK', 'QUEUE'].includes(livePhase);
  const leagueStatus = !connected ? 'Offline' : livePhaseLabel(livePhase);

  const primaryTabs = visiblePrimaryTabs(remoteClient);
  const collectionTabs = visibleCollectionTabs(remoteClient);
  const automationsVisible = tabAvailable('qol', remoteClient);

  const translatedLabel = (localeKey: string, fallback: string) => {
    const val = t(localeKey);
    return val && val !== localeKey ? val : fallback;
  };

  const renderTabButton = (key: Tab, label: string, hint: string, liveBadge = false) => {
    const Icon = TAB_ICONS[key];
    const active = activeTab === key;
    return (
      <button
        type="button"
        key={key}
        onClick={() => onTabChange(key)}
        aria-current={active ? 'page' : undefined}
        title={hint}
        className={`ro-sidebar__item ${active ? 'is-active' : ''}`}
      >
        <Icon className="ro-sidebar__icon shrink-0" aria-hidden="true" />
        <span className="truncate flex-1 text-start">{label}</span>
        {liveBadge && isLiveSession && (
          <span
            title={leagueStatus}
            className="w-1.5 h-1.5 rounded-full shrink-0 bg-[#34d399]"
          />
        )}
      </button>
    );
  };

  return (
    <aside className="ro-sidebar" aria-label="RiftOps workspaces">
      <div className="ro-sidebar__scroll">
        <div className="ro-sidebar__section">
          <div className="ro-sidebar__group">
            {primaryTabs.map((item) =>
              renderTabButton(
                item.key,
                translatedLabel(item.localeKey, item.label),
                item.hint,
                item.key === 'live',
              ),
            )}
          </div>
        </div>

        {collectionTabs.length > 0 && (
          <div className="ro-sidebar__section">
            <div className="ro-sidebar__group">
              {collectionTabs.map((item) =>
                renderTabButton(
                  item.key,
                  translatedLabel(item.localeKey, item.label),
                  item.hint,
                ),
              )}
            </div>
          </div>
        )}

        {automationsVisible && (
          <div className="ro-sidebar__section">
            <div className="ro-sidebar__group">
              {renderTabButton(
                'qol',
                translatedLabel('nav.qol', 'Automations'),
                'Client tools & helpers',
              )}
            </div>
          </div>
        )}
      </div>
      {!remoteClient && (
        <div className="ro-sidebar__footer">
          {renderTabButton('remote', translatedLabel('nav.remote', 'Phone Companion'), 'Pair your phone')}
          {renderTabButton('settings', translatedLabel('nav.settings', 'Settings'), 'App preferences')}
        </div>
      )}
    </aside>
  );
}
