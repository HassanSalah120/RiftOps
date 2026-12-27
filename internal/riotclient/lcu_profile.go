package riotclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// LCUSummoner is the response from /lol-summoner/v1/current-summoner.
type LCUSummoner struct {
	SummonerID             int64  `json:"summonerId"`
	AccountID              int64  `json:"accountId"`
	PUUID                  string `json:"puuid"`
	DisplayName            string `json:"displayName"`
	GameName               string `json:"gameName"`
	TagLine                string `json:"tagLine"`
	ProfileIconID          int    `json:"profileIconId"`
	SummonerLevel          int    `json:"summonerLevel"`
	XPSinceLastLevel       int64  `json:"xpSinceLastLevel"`
	XPUntilNextLevel       int64  `json:"xpUntilNextLevel"`
	PercentCompleteForNext int    `json:"percentCompleteForNext"`
}

// Name returns the best available summoner name: gameName#tagLine (Riot ID),
// falling back to displayName for legacy accounts.
func (s *LCUSummoner) Name() string {
	if s.GameName != "" {
		if s.TagLine != "" {
			return s.GameName + "#" + s.TagLine
		}
		return s.GameName
	}
	if s.DisplayName != "" {
		return s.DisplayName
	}
	return "Unknown"
}

// LCULeagueWarnings contains decay and demotion warning thresholds from the LCU.
type LCULeagueWarnings struct {
	DaysUntilDecay                   int   `json:"daysUntilDecay"`
	DemotionWarning                  int   `json:"demotionWarning"`
	DisplayDecayWarning              bool  `json:"displayDecayWarning"`
	TimeUntilInactivityStatusChanges int64 `json:"timeUntilInactivityStatusChanges"`
}

// LCULeagueEntry is a single ranked entry from the LCU league endpoint.
type LCULeagueEntry struct {
	QueueType    string             `json:"queueType"`
	Tier         string             `json:"tier"`
	Rank         string             `json:"rank"`
	Division     string             `json:"division,omitempty"`
	LeaguePoints int                `json:"leaguePoints"`
	Wins         int                `json:"wins"`
	Losses       int                `json:"losses"`
	Warnings     *LCULeagueWarnings `json:"warnings,omitempty"`
	MiniSeries   *struct {
		Target   int    `json:"target"`
		Progress string `json:"progress"`
		Wins     int    `json:"wins"`
		Losses   int    `json:"losses"`
	} `json:"miniSeries,omitempty"`
}

// LCUChampionMastery is a single champion mastery entry from the LCU.
type LCUChampionMastery struct {
	ChampionID                   int   `json:"championId"`
	ChampionLevel                int   `json:"championLevel"`
	ChampionPoints               int   `json:"championPoints"`
	LastPlayTime                 int64 `json:"lastPlayTime"`
	ChampionPointsSinceLastLevel int   `json:"championPointsSinceLastLevel"`
	ChampionPointsUntilNextLevel int   `json:"championPointsUntilNextLevel"`
	ChestGranted                 bool  `json:"chestGranted"`
}

// LCUProfile is the aggregated profile data from the LCU.
type LCUProfile struct {
	Summoner     *LCUSummoner         `json:"summoner,omitempty"`
	League       []LCULeagueEntry     `json:"league,omitempty"`
	Mastery      []LCUChampionMastery `json:"mastery,omitempty"`
	LeagueError  string               `json:"leagueError,omitempty"`
	MasteryError string               `json:"masteryError,omitempty"`
}

// FetchLCUSummoner fetches summoner info from the LCU API directly.
func (lf *Lockfile) FetchLCUSummoner(ctx context.Context) (*LCUSummoner, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-summoner/v1/current-summoner")
	if err != nil {
		return nil, err
	}
	var s struct {
		LCUSummoner
		PercentCompleteForNextLevel int `json:"percentCompleteForNextLevel"`
	}
	if err := json.Unmarshal(body, &s); err != nil {
		return nil, fmt.Errorf("parse LCU summoner: %w", err)
	}
	if s.PercentCompleteForNext == 0 && s.PercentCompleteForNextLevel > 0 {
		s.PercentCompleteForNext = s.PercentCompleteForNextLevel
	}
	return &s.LCUSummoner, nil
}

// FetchLCULeague fetches ranked league entries for the current summoner from the LCU.
func (lf *Lockfile) FetchLCULeague(ctx context.Context, puuid string) ([]LCULeagueEntry, error) {
	// Primary endpoint: /lol-ranked/v1/current-ranked-stats
	body, err := lf.DoRequest(ctx, "GET", "/lol-ranked/v1/current-ranked-stats")
	if err == nil {
		if queues, err := decodeRankedQueues(body); err == nil {
			return queues, nil
		}
	}

	// Fallback endpoint: /lol-ranked/v1/ranked-stats/{puuid}
	if puuid != "" {
		path := fmt.Sprintf("/lol-ranked/v1/ranked-stats/%s", url.PathEscape(strings.TrimSpace(puuid)))
		if body, err := lf.DoRequest(ctx, "GET", path); err == nil {
			if queues, err := decodeRankedQueues(body); err == nil {
				return queues, nil
			}
		}
	}

	return nil, fmt.Errorf("no ranked stats available")
}

func decodeRankedQueues(body []byte) ([]LCULeagueEntry, error) {
	var stats struct {
		Queues   []LCULeagueEntry          `json:"queues"`
		QueueMap map[string]LCULeagueEntry `json:"queueMap"`
	}
	if err := json.Unmarshal(body, &stats); err != nil {
		return nil, err
	}
	if stats.Queues == nil && stats.QueueMap == nil {
		return nil, errors.New("ranked queues are unavailable")
	}
	queues := stats.Queues
	if len(stats.QueueMap) > 0 {
		keys := make([]string, 0, len(stats.QueueMap))
		for key := range stats.QueueMap {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		queues = make([]LCULeagueEntry, 0, len(keys))
		for _, key := range keys {
			entry := stats.QueueMap[key]
			if entry.QueueType == "" {
				entry.QueueType = key
			}
			queues = append(queues, entry)
		}
	}
	if queues == nil {
		queues = []LCULeagueEntry{}
	}
	for i := range queues {
		if queues[i].Rank == "" {
			queues[i].Rank = queues[i].Division
		}
	}
	return queues, nil
}

// FetchLCUMastery fetches top champion masteries from the LCU.
func (lf *Lockfile) FetchLCUMastery(ctx context.Context, limit int) ([]LCUChampionMastery, error) {
	if limit <= 0 || limit > 20 {
		limit = 6
	}

	// Primary endpoint: /lol-champion-mastery/v1/local-player/champion-mastery/top?limit=N
	path := fmt.Sprintf("/lol-champion-mastery/v1/local-player/champion-mastery/top?limit=%d", limit)
	body, err := lf.DoRequest(ctx, "GET", path)
	if err == nil {
		var mastery []LCUChampionMastery
		if err := json.Unmarshal(body, &mastery); err == nil {
			return mastery, nil
		}
	}

	return nil, fmt.Errorf("no mastery data available")
}

// FetchLCUProfile fetches the full profile (summoner + league + mastery) from the LCU.
// League and mastery are fetched concurrently after summoner resolves.
func (lf *Lockfile) FetchLCUProfile(ctx context.Context) (*LCUProfile, error) {
	summoner, err := lf.FetchLCUSummoner(ctx)
	if err != nil {
		return nil, fmt.Errorf("fetch LCU summoner: %w", err)
	}
	profile := &LCUProfile{Summoner: summoner}

	var wg sync.WaitGroup
	wg.Add(2)

	go func() {
		defer wg.Done()
		league, err := lf.FetchLCULeague(ctx, summoner.PUUID)
		if err == nil {
			profile.League = league
		} else {
			profile.LeagueError = err.Error()
			slog.Debug("lcu: failed to fetch league entries", "error", err)
		}
	}()

	go func() {
		defer wg.Done()
		mastery, err := lf.FetchLCUMastery(ctx, 6)
		if err == nil {
			profile.Mastery = mastery
		} else {
			profile.MasteryError = err.Error()
			slog.Debug("lcu: failed to fetch mastery", "error", err)
		}
	}()

	wg.Wait()
	return profile, nil
}

const leagueProductLaunchPath = "/product-launcher/v1/products/league_of_legends/patchlines/live"

func (lf *Lockfile) launchLeagueProduct(ctx context.Context) error {
	_, err := lf.doJSON(ctx, http.MethodPost, leagueProductLaunchPath, map[string]any{})
	return err
}

// LaunchLeague tells the Riot Client LCU to launch League of Legends.
// It tries the Riot Client's product-launcher API first, then uses the
// operating system's app-launch mechanism when the LCU is not ready yet.
func LaunchLeague(ctx context.Context) error {
	lf, err := ReadLockfile()
	if err == nil && lf != nil {
		// A live League lockfile means the client is already open. Do not
		// relaunch it, which can create duplicate UX processes and slow startup.
		if lf.Source == "league" {
			checkCtx, checkCancel := context.WithTimeout(ctx, 2*time.Second)
			_, phaseErr := lf.GetGameflowPhase(checkCtx)
			checkCancel()
			if phaseErr == nil {
				slog.Info("lcu: League is already running; reusing existing client")
				return nil
			}
			// A League process with a valid lockfile is already starting. Wait
			// for its gameflow service instead of launching a duplicate UX
			// process through the OS fallback.
			return waitForLeagueReady(ctx)
		}
		// Try the Riot Client product-launcher API first. Use the shared LCU
		// transport so loopback validation, auth, bounded responses, and useful
		// status errors are consistent with every other endpoint.
		launchCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		launchErr := lf.launchLeagueProduct(launchCtx)
		cancel()
		if launchErr == nil {
			slog.Info("lcu: launched League via Riot Client API")
			return waitForLeagueReady(ctx)
		}
		slog.Debug("lcu: product launcher request failed; using OS fallback", "error", launchErr)
	}

	if err := launchLeagueFallback(ctx); err != nil {
		return err
	}
	return waitForLeagueReady(ctx)
}

func waitForLeagueReady(ctx context.Context) error {
	readyCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		if lf, err := ReadLockfile(); err == nil && lf != nil && lf.Source == "league" {
			phaseCtx, phaseCancel := context.WithTimeout(readyCtx, 2*time.Second)
			_, phaseErr := lf.GetGameflowPhase(phaseCtx)
			phaseCancel()
			if phaseErr == nil {
				return nil
			}
		}
		select {
		case <-readyCtx.Done():
			return fmt.Errorf("League launched but the client did not become ready: %w", readyCtx.Err())
		case <-ticker.C:
		}
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// KO3 LCU Extensions: Match History, Skins & QoL Actions
// ─────────────────────────────────────────────────────────────────────────────

// FetchLCUMatchHistory returns raw match history JSON for the current summoner.

func (lf *Lockfile) FetchLCUSkins(ctx context.Context) ([]byte, error) {
	var failures []string
	usableJSON := func(body []byte) bool {
		trimmed := bytes.TrimSpace(body)
		return len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null")) && json.Valid(trimmed)
	}

	summoner, err := lf.FetchLCUSummoner(ctx)
	if err == nil && summoner != nil && summoner.SummonerID > 0 {
		path := fmt.Sprintf("/lol-champions/v1/inventories/%d/skins-minimal", summoner.SummonerID)
		body, err := lf.DoRequest(ctx, "GET", path)
		if err == nil && usableJSON(body) {
			return body, nil
		}
		if err != nil {
			failures = append(failures, path+": "+err.Error())
		}
	} else if err != nil {
		failures = append(failures, "current-summoner: "+err.Error())
	} else {
		failures = append(failures, "current-summoner: missing summonerId")
	}

	// Fallback 1: Try local-player champions endpoint
	body, err := lf.DoRequest(ctx, "GET", "/lol-champions/v1/inventories/local-player/champions")
	if err == nil && usableJSON(body) {
		return body, nil
	}
	if err != nil {
		failures = append(failures, "/lol-champions/v1/inventories/local-player/champions: "+err.Error())
	}

	if len(failures) == 0 {
		return nil, errors.New("skin inventory endpoints returned no JSON")
	}
	return nil, fmt.Errorf("skin inventory unavailable: %s", strings.Join(failures, "; "))
}

// FetchLCUChampions returns the local client's champion catalogue. Unlike the
// skin collection endpoint, it is not limited to champions or skins owned by
// the account.
func (lf *Lockfile) FetchLCUChampions(ctx context.Context) ([]byte, error) {
	summoner, err := lf.FetchLCUSummoner(ctx)
	if err != nil || summoner == nil || summoner.SummonerID <= 0 {
		if err == nil {
			err = errors.New("current summoner id is unavailable")
		}
		return nil, err
	}
	return lf.DoRequest(ctx, "GET", fmt.Sprintf("/lol-champions/v1/inventories/%d/champions-minimal", summoner.SummonerID))
}

// FetchLCUChampionSkins returns every skin that League exposes for one
// champion. Profile backgrounds are cosmetic preferences and are not limited
// to owned skins.
func (lf *Lockfile) FetchLCUChampionSkins(ctx context.Context, championID int) ([]byte, error) {
	if championID <= 0 {
		return nil, fmt.Errorf("champion ID must be positive")
	}
	summoner, err := lf.FetchLCUSummoner(ctx)
	if err != nil || summoner == nil || summoner.SummonerID <= 0 {
		if err == nil {
			err = errors.New("current summoner id is unavailable")
		}
		return nil, err
	}
	path := fmt.Sprintf("/lol-champions/v1/inventories/%d/champions/%d/skins", summoner.SummonerID, championID)
	return lf.DoRequest(ctx, "GET", path)
}

// AcceptReadyCheck accepts an active match ready check pop.

func (lf *Lockfile) FetchLCULoot(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-loot/v1/player-loot")
}

// LCUWallet represents the normalized wallet response.
type LCUWallet struct {
	BlueEssence   int `json:"blueEssence"`
	RP            int `json:"rp"`
	OrangeEssence int `json:"orangeEssence"`
	MythicEssence int `json:"mythicEssence"`
	IP            int `json:"ip"` // backward-compat with store plugin
}

// FetchLCUWallet returns the authoritative RP and blue-essence wallet. League
// has exposed this through loot, login, and store plugins across client versions.
func (lf *Lockfile) FetchLCUWallet(ctx context.Context) ([]byte, error) {
	lootBytes, lootErr := lf.DoRequest(ctx, "GET", "/lol-loot/v1/player-loot")
	if lootErr == nil && len(lootBytes) > 2 {
		var lootItems []struct {
			LootID string `json:"lootId"`
			Count  int    `json:"count"`
		}
		if err := json.Unmarshal(lootBytes, &lootItems); err == nil && len(lootItems) > 0 {
			wallet := LCUWallet{}
			hasCurrency := false
			for _, item := range lootItems {
				switch item.LootID {
				case "CURRENCY_champion":
					wallet.BlueEssence = item.Count
					wallet.IP = item.Count
					hasCurrency = true
				case "CURRENCY_RP":
					wallet.RP = item.Count
					hasCurrency = true
				case "CURRENCY_cosmetic":
					wallet.OrangeEssence = item.Count
					hasCurrency = true
				case "CURRENCY_mythic":
					wallet.MythicEssence = item.Count
					hasCurrency = true
				}
			}
			if hasCurrency {
				return json.Marshal(wallet)
			}
		}
	}

	var lastErr error
	for _, route := range []string{"/lol-login/v1/wallet", "/lol-store/v1/wallet"} {
		body, err := lf.DoRequest(ctx, "GET", route)
		if err == nil {
			var raw struct {
				RP int `json:"rp"`
				IP int `json:"ip"`
			}
			if json.Unmarshal(body, &raw) == nil && (raw.RP > 0 || raw.IP > 0) {
				wallet := LCUWallet{
					BlueEssence: raw.IP,
					IP:          raw.IP,
					RP:          raw.RP,
				}
				return json.Marshal(wallet)
			}
			return body, nil
		}
		lastErr = err
		if !isRetryableLCURouteError(err) {
			break
		}
	}
	return nil, lastErr
}

// FetchLCULootRecipes returns the live crafting recipes League exposes for an
// inventory item. Keeping recipe discovery in the LCU avoids hard-coded costs
// that become stale when Riot changes the loot system.
func (lf *Lockfile) FetchLCULootRecipes(ctx context.Context, lootID string) ([]byte, error) {
	lootID = strings.TrimSpace(lootID)
	if lootID == "" {
		return nil, fmt.Errorf("loot id is required")
	}
	return lf.DoRequest(ctx, "GET", "/lol-loot/v1/recipes/initial-item/"+url.PathEscape(lootID))
}

// CraftLCULootRecipe executes a recipe selected from FetchLCULootRecipes.
func (lf *Lockfile) CraftLCULootRecipe(ctx context.Context, recipeName string, lootIDs []string, repeat int) ([]byte, error) {
	recipeName = strings.TrimSpace(recipeName)
	if recipeName == "" {
		return nil, fmt.Errorf("recipe name is required")
	}
	if repeat < 1 || repeat > 100 {
		return nil, fmt.Errorf("repeat must be between 1 and 100")
	}
	cleanIDs := make([]string, 0, len(lootIDs))
	for _, lootID := range lootIDs {
		if lootID = strings.TrimSpace(lootID); lootID != "" {
			cleanIDs = append(cleanIDs, lootID)
		}
	}
	if len(cleanIDs) == 0 {
		return nil, fmt.Errorf("at least one loot id is required")
	}
	path := "/lol-loot/v1/recipes/" + url.PathEscape(recipeName) + "/craft?repeat=" + strconv.Itoa(repeat)
	return lf.doJSON(ctx, "POST", path, cleanIDs)
}

// GetGameflowPhase returns the current League client phase (e.g. "Lobby", "ChampSelect", "InProgress").

func (lf *Lockfile) SetAppearOffline(ctx context.Context, offline bool) error {
	availability := "chat"
	if offline {
		availability = "offline"
	}
	return lf.SetAvailability(ctx, availability)
}

func (lf *Lockfile) SetAvailability(ctx context.Context, availability string) error {
	availability = strings.ToLower(strings.TrimSpace(availability))
	if availability != "chat" && availability != "away" && availability != "mobile" && availability != "offline" {
		return fmt.Errorf("availability must be chat, away, mobile, or offline")
	}
	_, err := lf.doJSON(ctx, "PUT", "/lol-chat/v1/me", map[string]string{"availability": availability})
	return err
}

// SetStatusMessage sets a custom chat status/bio message. The chat service
// rate-limits rapid consecutive updates, so one delayed retry is attempted.
func (lf *Lockfile) SetStatusMessage(ctx context.Context, msg string) error {
	if len([]rune(msg)) > 255 {
		return fmt.Errorf("status message must be 255 characters or fewer")
	}
	for attempt := 0; ; attempt++ {
		_, err := lf.doJSON(ctx, "PUT", "/lol-chat/v1/me", map[string]string{"statusMessage": msg})
		if err == nil || attempt >= 1 || !isTransientLCUError(err) {
			return err
		}
		select {
		case <-ctx.Done():
			return err
		case <-time.After(1200 * time.Millisecond):
		}
	}
}

func isTransientLCUError(err error) bool {
	var lcuErr *LCUError
	if !errors.As(err, &lcuErr) {
		return false
	}
	return lcuErr.StatusCode == http.StatusTooManyRequests || lcuErr.StatusCode >= 500
}

// LCUHonorProfile represents the honor level and checkpoint status.
type LCUHonorProfile struct {
	HonorLevel    int  `json:"honorLevel"`
	Checkpoint    int  `json:"checkpoint"`
	RewardsLocked bool `json:"rewardsLocked"`
}

// FetchLCUHonor queries /lol-honor-v2/v1/profile and parses honor status.
func (lf *Lockfile) FetchLCUHonor(ctx context.Context) (*LCUHonorProfile, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-honor-v2/v1/profile")
	if err != nil {
		return nil, err
	}
	var profile LCUHonorProfile
	if err := json.Unmarshal(body, &profile); err != nil {
		return nil, fmt.Errorf("decode honor profile: %w", err)
	}
	return &profile, nil
}

// ApexStanding represents an entry in an apex tier standings list.
type ApexStanding struct {
	LeaguePoints int `json:"leaguePoints"`
	Position     int `json:"position"`
	Wins         int `json:"wins"`
	Losses       int `json:"losses"`
}

// ApexTierData describes the promotion threshold and ladder stats for an apex tier.
type ApexTierData struct {
	Tier        string `json:"tier"`
	MinLP       int    `json:"minLp,omitempty"`
	CutoffLP    int    `json:"cutoffLp,omitempty"`
	LadderSize  int    `json:"ladderSize"`
	MaxCapacity int    `json:"maxCapacity"`
	HighestLP   int    `json:"highestLp"`
}

// ApexCutoffs bundles Grandmaster and Challenger promotion cutoffs and timer.
type ApexCutoffs struct {
	QueueType            string       `json:"queueType"`
	NextApexUpdateMillis int64        `json:"nextApexUpdateMillis"`
	Grandmaster          ApexTierData `json:"grandmaster"`
	Challenger           ApexTierData `json:"challenger"`
}

func parseApexLeagueTier(body []byte, tier string) ApexTierData {
	data := ApexTierData{Tier: tier}
	var raw struct {
		Tier      string `json:"tier"`
		Divisions []struct {
			Tier             string `json:"tier"`
			MinLpForApexTier *int   `json:"minLpForApexTier"`
			MaxLeagueSize    int    `json:"maxLeagueSize"`
			Standings        []struct {
				LeaguePoints int `json:"leaguePoints"`
				Position     int `json:"position"`
			} `json:"standings"`
		} `json:"divisions"`
	}
	if json.Unmarshal(body, &raw) != nil || len(raw.Divisions) == 0 {
		return data
	}
	// One apex response lists every tier. The first division is Challenger
	// even when Grandmaster was requested, so the tier has to be selected.
	var div struct {
		Tier             string `json:"tier"`
		MinLpForApexTier *int   `json:"minLpForApexTier"`
		MaxLeagueSize    int    `json:"maxLeagueSize"`
		Standings        []struct {
			LeaguePoints int `json:"leaguePoints"`
			Position     int `json:"position"`
		} `json:"standings"`
	}
	found := false
	for _, candidate := range raw.Divisions {
		candidateTier := candidate.Tier
		if candidateTier == "" {
			candidateTier = raw.Tier
		}
		if strings.EqualFold(candidateTier, tier) {
			div = candidate
			found = true
			break
		}
	}
	if !found {
		return data
	}
	if div.Tier != "" {
		data.Tier = div.Tier
	}
	data.MaxCapacity = div.MaxLeagueSize
	data.LadderSize = len(div.Standings)

	floorKnown := false
	floor := 0
	if div.MinLpForApexTier != nil && *div.MinLpForApexTier > 0 {
		floorKnown = true
		floor = *div.MinLpForApexTier
		data.MinLP = floor
	}
	closingKnown := false
	closingLP := 0
	lowestKnown := false
	lowestLP := 0
	highestPosition := 0
	for _, standing := range div.Standings {
		if standing.LeaguePoints > data.HighestLP {
			data.HighestLP = standing.LeaguePoints
		}
		if !lowestKnown || standing.LeaguePoints < lowestLP {
			lowestLP = standing.LeaguePoints
			lowestKnown = true
		}
		if standing.Position > highestPosition {
			highestPosition = standing.Position
		}
		if data.MaxCapacity > 0 && standing.Position == data.MaxCapacity {
			closingLP = standing.LeaguePoints
			closingKnown = true
		}
	}
	// The cutoff is the player in the last ladder spot. Until that spot is
	// filled, League's own floor is the threshold.
	ladderFull := data.MaxCapacity > 0 && (data.LadderSize >= data.MaxCapacity || highestPosition >= data.MaxCapacity)
	switch {
	case closingKnown && (!floorKnown || closingLP >= floor):
		data.CutoffLP = closingLP
	case ladderFull && lowestKnown && (!floorKnown || lowestLP >= floor):
		data.CutoffLP = lowestLP
	case floorKnown:
		data.CutoffLP = floor
	}
	return data
}

// FetchApexCutoffs fetches both Grandmaster and Challenger ladders to extract live promotion cutoffs.
func (lf *Lockfile) FetchApexCutoffs(ctx context.Context, queueType string) (*ApexCutoffs, error) {
	if queueType == "" {
		queueType = "RANKED_SOLO_5x5"
	}
	gmPath := fmt.Sprintf("/lol-ranked/v1/apex-leagues/%s/GRANDMASTER", queueType)
	chPath := fmt.Sprintf("/lol-ranked/v1/apex-leagues/%s/CHALLENGER", queueType)

	gmBody, gmErr := lf.DoRequest(ctx, "GET", gmPath)
	if gmErr != nil {
		return nil, gmErr
	}
	chBody, chErr := lf.DoRequest(ctx, "GET", chPath)
	if chErr != nil {
		return nil, chErr
	}

	var updateTimer struct {
		NextApexUpdateMillis int64 `json:"nextApexUpdateMillis"`
	}
	_ = json.Unmarshal(gmBody, &updateTimer)

	result := &ApexCutoffs{
		QueueType:            queueType,
		NextApexUpdateMillis: updateTimer.NextApexUpdateMillis,
		Grandmaster:          parseApexLeagueTier(gmBody, "GRANDMASTER"),
		Challenger:           parseApexLeagueTier(chBody, "CHALLENGER"),
	}
	return result, nil
}

// FetchProfileBackground returns the current summoner's equipped backgroundSkinId.
func (lf *Lockfile) FetchProfileBackground(ctx context.Context) (int, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-summoner/v1/current-summoner/summoner-profile")
	if err != nil {
		return 0, err
	}
	var res struct {
		BackgroundSkinID int `json:"backgroundSkinId"`
	}
	if err := json.Unmarshal(body, &res); err != nil {
		return 0, fmt.Errorf("decode summoner profile: %w", err)
	}
	return res.BackgroundSkinID, nil
}

// SetProfileBackground sets the player's loading screen background skin ID.
func (lf *Lockfile) SetProfileBackground(ctx context.Context, skinID int) error {
	if skinID <= 0 {
		return fmt.Errorf("skin ID must be positive")
	}
	_, err := lf.doJSON(ctx, "POST", "/lol-summoner/v1/current-summoner/summoner-profile", map[string]any{
		"key": "backgroundSkinId", "value": skinID,
	})
	return err
}

// SetProfileIcon changes the player's profile icon.
func (lf *Lockfile) SetProfileIcon(ctx context.Context, iconID int) error {
	if iconID <= 0 {
		return fmt.Errorf("profile icon ID must be positive")
	}
	inventoryToken, tokenErr := lf.FetchInventoryToken(ctx)
	payload := map[string]any{"profileIconId": iconID}
	// Newer LCU schemas require inventoryToken; older clients reject unknown
	// or empty token fields. Include it only when the live registration route
	// returned one, letting the server choose the compatible model.
	if tokenErr == nil && inventoryToken != "" {
		payload["inventoryToken"] = inventoryToken
	}
	_, err := lf.doJSON(ctx, "PUT", "/lol-summoner/v1/current-summoner/icon", payload)
	if err != nil && tokenErr != nil {
		slog.Debug("lcu: profile icon request ran without an inventory token", "error", tokenErr)
	}
	return err
}

// LCUProfileIconInventory is the ownership-aware summoner-icon inventory.
// Complete is false when League only exposed the currently equipped icon; in
// that state callers must not assume that other catalogue entries are owned.
type LCUProfileIconInventory struct {
	IconIDs  []int  `json:"iconIds"`
	Complete bool   `json:"complete"`
	Source   string `json:"source"`
}

// FetchLCUProfileIconInventory reads the account inventory instead of the
// public icon catalogue. League has shipped this inventory through several
// routes, so the first usable response wins. The equipped icon is always
// included as a safe fallback, but a fallback-only result is marked incomplete.
func (lf *Lockfile) FetchLCUProfileIconInventory(ctx context.Context) (LCUProfileIconInventory, error) {
	summoner, summonerErr := lf.FetchLCUSummoner(ctx)
	iconIDs := make(map[int]struct{})
	if summonerErr == nil && summoner.ProfileIconID > 0 {
		iconIDs[summoner.ProfileIconID] = struct{}{}
	}

	routes := []string{
		"/lol-collections/v1/inventories/local-player/summoner-icons",
		"/lol-inventory/v1/inventory?inventoryTypes=%5B%22SUMMONER_ICON%22%5D",
		"/lol-inventory/v1/inventory/SUMMONER_ICON",
	}
	if summonerErr == nil && summoner.SummonerID > 0 {
		routes = append([]string{fmt.Sprintf("/lol-collections/v1/inventories/%d/summoner-icons", summoner.SummonerID)}, routes...)
	}

	var failures []string
	for _, route := range routes {
		body, err := lf.DoRequest(ctx, "GET", route)
		if err != nil {
			failures = append(failures, route+": "+err.Error())
			continue
		}
		var payload any
		if err := json.Unmarshal(body, &payload); err != nil {
			failures = append(failures, route+": invalid JSON")
			continue
		}
		routeIconIDs := make(map[int]struct{})
		collectOwnedProfileIconIDs(payload, routeIconIDs)
		if len(routeIconIDs) > 0 {
			for id := range routeIconIDs {
				iconIDs[id] = struct{}{}
			}
			ids := sortedProfileIconIDs(iconIDs)
			return LCUProfileIconInventory{IconIDs: ids, Complete: true, Source: route}, nil
		}
		failures = append(failures, route+": empty inventory")
	}

	if ids := sortedProfileIconIDs(iconIDs); len(ids) > 0 {
		return LCUProfileIconInventory{IconIDs: ids, Complete: false, Source: "current-summoner"}, nil
	}
	if len(failures) == 0 && summonerErr != nil {
		failures = append(failures, summonerErr.Error())
	}
	return LCUProfileIconInventory{}, fmt.Errorf("profile icon inventory unavailable: %s", strings.Join(failures, "; "))
}

func collectOwnedProfileIconIDs(value any, target map[int]struct{}) {
	switch typed := value.(type) {
	case []any:
		for _, item := range typed {
			collectOwnedProfileIconIDs(item, target)
		}
	case map[string]any:
		if id, ok := profileIconRecordID(typed); ok && profileIconRecordOwned(typed) {
			target[id] = struct{}{}
		}
		for _, child := range typed {
			if _, nested := child.(map[string]any); nested {
				collectOwnedProfileIconIDs(child, target)
			} else if _, nested := child.([]any); nested {
				collectOwnedProfileIconIDs(child, target)
			}
		}
	case float64:
		if id := int(typed); typed == float64(id) && id > 0 {
			target[id] = struct{}{}
		}
	case string:
		if id, err := strconv.Atoi(strings.TrimSpace(typed)); err == nil && id > 0 {
			target[id] = struct{}{}
		}
	}
}

func profileIconRecordID(record map[string]any) (int, bool) {
	for _, key := range []string{"summonerIconId", "profileIconId", "iconId", "itemId"} {
		if id, ok := positiveJSONInt(record[key]); ok {
			return id, true
		}
	}
	// Collection records sometimes use a plain id. Only accept it when the
	// surrounding object also carries ownership/icon metadata, avoiding an
	// unrelated envelope id being treated as a profile icon.
	if _, ownership := record["owned"]; ownership {
		if id, ok := positiveJSONInt(record["id"]); ok {
			return id, true
		}
	}
	if _, ownership := record["ownershipType"]; ownership {
		if id, ok := positiveJSONInt(record["id"]); ok {
			return id, true
		}
	}
	return 0, false
}

func positiveJSONInt(value any) (int, bool) {
	switch typed := value.(type) {
	case float64:
		id := int(typed)
		return id, typed == float64(id) && id > 0
	case int:
		return typed, typed > 0
	case string:
		id, err := strconv.Atoi(strings.TrimSpace(typed))
		return id, err == nil && id > 0
	default:
		return 0, false
	}
}

func profileIconRecordOwned(record map[string]any) bool {
	if owned, present := record["owned"]; present {
		if value, ok := owned.(bool); ok {
			return value
		}
	}
	for _, key := range []string{"quantity", "count"} {
		if value, present := record[key]; present {
			if count, ok := positiveJSONInt(value); !ok || count <= 0 {
				return false
			}
		}
	}
	for _, key := range []string{"ownershipType", "status"} {
		status := strings.ToUpper(strings.TrimSpace(fmt.Sprint(record[key])))
		if strings.Contains(status, "NOT_OWNED") || strings.Contains(status, "UNOWNED") || strings.Contains(status, "LOCKED") {
			return false
		}
	}
	return true
}

func sortedProfileIconIDs(values map[int]struct{}) []int {
	ids := make([]int, 0, len(values))
	for id := range values {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	return ids
}

// FetchInventoryToken returns the current LCU simple-inventory token used by
// account customization requests. The token is exposed only while the LCU
// party registration is ready and is intentionally never persisted.
func (lf *Lockfile) FetchInventoryToken(ctx context.Context) (string, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-lobby/v1/parties/player")
	if err != nil {
		return "", err
	}
	var payload struct {
		Registration struct {
			InventoryToken       string   `json:"inventoryToken"`
			InventoryTokens      []string `json:"inventoryTokens"`
			SimpleInventoryToken string   `json:"simpleInventoryToken"`
		} `json:"registration"`
		MultiProductRegistration struct {
			InventoryTokens      []string `json:"inventoryTokens"`
			SimpleInventoryToken string   `json:"simpleInventoryToken"`
		} `json:"multiProductRegistration"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return "", fmt.Errorf("parse LCU inventory token: %w", err)
	}
	for _, token := range []string{
		payload.Registration.InventoryToken,
		firstNonEmpty(payload.Registration.InventoryTokens),
		firstNonEmpty(payload.MultiProductRegistration.InventoryTokens),
		payload.Registration.SimpleInventoryToken,
		payload.MultiProductRegistration.SimpleInventoryToken,
	} {
		if strings.TrimSpace(token) != "" {
			return token, nil
		}
	}
	return "", fmt.Errorf("lcu inventory token is not ready")
}

func firstNonEmpty(values []string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// GetHonorBallot returns the post-game honor ballot (eligible players to honor).
