package main

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/settings"
)

type rankedLaunchProfile struct {
	settings.LaunchProfile
	Rank       *featurestore.AccountRank       `json:"rank,omitempty"`
	Currencies *featurestore.AccountCurrencies `json:"currencies,omitempty"`
	Honor      *featurestore.AccountHonor      `json:"honor,omitempty"`
}

func profilesWithRanks(profiles []settings.LaunchProfile, ranks map[string]featurestore.AccountRank) []rankedLaunchProfile {
	return profilesWithMetadata(profiles, ranks, nil, nil)
}

func profilesWithMetadata(
	profiles []settings.LaunchProfile,
	ranks map[string]featurestore.AccountRank,
	currencies map[string]featurestore.AccountCurrencies,
	honors map[string]featurestore.AccountHonor,
) []rankedLaunchProfile {
	result := make([]rankedLaunchProfile, 0, len(profiles))
	for _, profile := range profiles {
		item := rankedLaunchProfile{LaunchProfile: profile}
		if profile.RiotID != "" && profile.Region != "" {
			key := featurestore.RankKey(profile.RiotID, metadataRegion(profile.Region))
			if rank, ok := ranks[key]; ok {
				item.Rank = &rank
			}
			if curr, ok := currencies[key]; ok {
				item.Currencies = &curr
			}
			if h, ok := honors[key]; ok {
				item.Honor = &h
			}
		}
		result = append(result, item)
	}
	return result
}

func queueRanks(entries []riotclient.LCULeagueEntry) featurestore.AccountRank {
	rank := featurestore.AccountRank{
		Solo:      featurestore.QueueRank{Tier: "UNRANKED"},
		Flex:      featurestore.QueueRank{Tier: "UNRANKED"},
		UpdatedAt: time.Now().UTC(),
	}
	for _, entry := range entries {
		value := featurestore.QueueRank{Tier: strings.ToUpper(strings.TrimSpace(entry.Tier)), Division: entry.Rank, LeaguePoints: entry.LeaguePoints}
		if value.Division == "" {
			value.Division = entry.Division
		}
		if value.Tier == "" || value.Tier == "NONE" {
			value = featurestore.QueueRank{Tier: "UNRANKED"}
		}
		switch entry.QueueType {
		case "RANKED_SOLO_5x5":
			rank.Solo = value
		case "RANKED_FLEX_SR":
			rank.Flex = value
		}
	}
	return rank
}

// refreshAccountRank delegates to refreshAccountMetadata for backward compatibility.
func refreshAccountRank(ctx context.Context, lf *riotclient.Lockfile, store *featurestore.Store, readRiot func(context.Context) (riotclient.RiotAccountSession, error)) {
	refreshAccountMetadata(ctx, lf, store, readRiot)
}

// refreshAccountMetadata only caches a successful, identity-stable League read.
// Failures leave previously checked ranks, currencies, and honor available for offline accounts.
func refreshAccountMetadata(ctx context.Context, lf *riotclient.Lockfile, store *featurestore.Store, readRiot func(context.Context) (riotclient.RiotAccountSession, error)) {
	if store == nil || lf == nil || lf.Source != "league" {
		return
	}
	before, err := lf.FetchConnectedLeagueAccount(ctx)
	if err != nil {
		return
	}
	riot, err := readRiot(ctx)
	if err != nil || !connectedAccountMatches(before, riot) {
		return
	}
	entries, err := lf.FetchLCULeague(ctx, before.PUUID)
	if err != nil || entries == nil {
		return
	}
	walletBytes, walletErr := lf.FetchLCUWallet(ctx)
	honorProfile, honorErr := lf.FetchLCUHonor(ctx)

	after, err := lf.FetchConnectedLeagueAccount(ctx)
	if err != nil || after.PUUID != before.PUUID || after.Region != before.Region || after.Region == "" {
		return
	}
	current, err := readRiot(ctx)
	if err != nil || !connectedAccountMatches(after, current) || !sameAccountRiotID(riot.RiotID, current.RiotID) {
		return
	}
	key := featurestore.RankKey(current.RiotID, after.Region)
	_ = store.Update(func(data *featurestore.Data) error {
		if data.AccountRanks == nil {
			data.AccountRanks = make(map[string]featurestore.AccountRank)
		}
		nextRank := queueRanks(entries)
		if after.ProfileIconID > 0 {
			nextRank.ProfileIconID = after.ProfileIconID
		} else if prev, ok := data.AccountRanks[key]; ok && prev.ProfileIconID > 0 {
			nextRank.ProfileIconID = prev.ProfileIconID
		}
		data.AccountRanks[key] = nextRank

		if walletErr == nil && len(walletBytes) > 0 {
			var w riotclient.LCUWallet
			if json.Unmarshal(walletBytes, &w) == nil {
				if data.AccountCurrencies == nil {
					data.AccountCurrencies = make(map[string]featurestore.AccountCurrencies)
				}
				data.AccountCurrencies[key] = featurestore.AccountCurrencies{
					BlueEssence:   w.BlueEssence,
					RP:            w.RP,
					OrangeEssence: w.OrangeEssence,
					MythicEssence: w.MythicEssence,
					UpdatedAt:     time.Now().UTC(),
				}
			}
		}

		if honorErr == nil && honorProfile != nil {
			if data.AccountHonor == nil {
				data.AccountHonor = make(map[string]featurestore.AccountHonor)
			}
			data.AccountHonor[key] = featurestore.AccountHonor{
				HonorLevel:    honorProfile.HonorLevel,
				Checkpoint:    honorProfile.Checkpoint,
				RewardsLocked: honorProfile.RewardsLocked,
				UpdatedAt:     time.Now().UTC(),
			}
		}
		return nil
	})
}

func metadataRegion(region string) string {
	if normalized := riotclient.NormalizeLeagueRegion(region); normalized != "" {
		return normalized
	}
	return strings.ToUpper(strings.TrimSpace(region))
}

func sameAccountRiotID(a, b string) bool {
	return a != "" && b != "" && strings.EqualFold(strings.TrimSpace(a), strings.TrimSpace(b))
}
