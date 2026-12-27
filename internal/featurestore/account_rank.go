package featurestore

import (
	"strings"
	"time"
)

type QueueRank struct {
	Tier         string `json:"tier"`
	Division     string `json:"division,omitempty"`
	LeaguePoints int    `json:"leaguePoints"`
}

// AccountRank holds the last successful League read, not authentication data.
type AccountRank struct {
	Solo          QueueRank `json:"solo"`
	Flex          QueueRank `json:"flex"`
	ProfileIconID int       `json:"profileIconId,omitempty"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// AccountCurrencies holds cached wallet balances for an account.
type AccountCurrencies struct {
	BlueEssence   int       `json:"blueEssence"`
	RP            int       `json:"rp"`
	OrangeEssence int       `json:"orangeEssence"`
	MythicEssence int       `json:"mythicEssence"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// AccountHonor holds cached Honor status for an account.
type AccountHonor struct {
	HonorLevel    int       `json:"honorLevel"`
	Checkpoint    int       `json:"checkpoint"`
	RewardsLocked bool      `json:"rewardsLocked"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// RankKey separates accounts and servers without persisting account names.
func RankKey(riotID, region string) string {
	return AccountKey("rank\x00" + strings.ToLower(strings.TrimSpace(riotID)) + "\x00" + strings.ToUpper(strings.TrimSpace(region)))
}
