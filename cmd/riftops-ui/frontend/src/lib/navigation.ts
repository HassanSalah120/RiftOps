import type { Tab } from '../types';
import { tabAvailable } from './clientCapabilities.ts';

export interface NavEntry {
  key: Tab;
  label: string;
  mobileLabel: string;
  hint: string;
  localeKey: string;
}

export const PRIMARY_NAV_ENTRIES: readonly NavEntry[] = [
  { key: 'dashboard', label: 'Home', mobileLabel: 'Home', hint: 'Summoner & quick actions', localeKey: 'nav.command' },
  { key: 'accounts', label: 'Accounts', mobileLabel: 'Accounts', hint: 'Saved accounts & instant switch', localeKey: 'nav.accounts' },
  { key: 'play', label: 'Play & Queue', mobileLabel: 'Play', hint: 'Queue & auto pick/ban', localeKey: 'nav.play' },
  { key: 'live', label: 'Live Game', mobileLabel: 'Live', hint: 'Matchup & build helper', localeKey: 'nav.live' },
  { key: 'history', label: 'Match History', mobileLabel: 'History', hint: 'Recent games & stats', localeKey: 'nav.history' },
  { key: 'social', label: 'Friends', mobileLabel: 'Friends', hint: 'Friends & invites', localeKey: 'nav.social' },
];

export const COLLECTION_NAV_ENTRIES: readonly NavEntry[] = [
  { key: 'skins', label: 'Skins & Splash', mobileLabel: 'Skins', hint: 'Catalog & profile studio', localeKey: 'nav.skins' },
  { key: 'progress', label: 'Progress', mobileLabel: 'Progress', hint: 'Missions, mastery & rewards', localeKey: 'nav.progress' },
  { key: 'loot', label: 'Hextech Loot', mobileLabel: 'Loot', hint: 'Disenchant & craft', localeKey: 'nav.loot' },
];

export const UTILITY_NAV_ENTRIES: readonly NavEntry[] = [
  { key: 'qol', label: 'Automations', mobileLabel: 'Tools', hint: 'Client tools & helpers', localeKey: 'nav.qol' },
  { key: 'remote', label: 'Phone Companion', mobileLabel: 'Phone', hint: 'Pair your smartphone', localeKey: 'nav.remote' },
  { key: 'settings', label: 'Settings', mobileLabel: 'Settings', hint: 'Options & developer tools', localeKey: 'nav.settings' },
];

export const MOBILE_PRIMARY_TABS: readonly Tab[] = ['dashboard', 'play', 'live', 'social'];

export function isCollectionTab(tab: Tab): boolean {
  return COLLECTION_NAV_ENTRIES.some((entry) => entry.key === tab);
}

export function visiblePrimaryTabs(remoteClient: boolean): NavEntry[] {
  return PRIMARY_NAV_ENTRIES.filter((entry) => tabAvailable(entry.key, remoteClient));
}

export function visibleCollectionTabs(remoteClient: boolean): NavEntry[] {
  return COLLECTION_NAV_ENTRIES.filter((entry) => tabAvailable(entry.key, remoteClient));
}

export function visibleAllNavEntries(remoteClient: boolean): NavEntry[] {
  return [...PRIMARY_NAV_ENTRIES, ...COLLECTION_NAV_ENTRIES, ...UTILITY_NAV_ENTRIES].filter((entry) =>
    tabAvailable(entry.key, remoteClient),
  );
}
