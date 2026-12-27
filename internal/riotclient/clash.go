package riotclient

import (
	"bytes"
	"context"
	"encoding/json"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ClashView is the read-only Clash cup RiftOps can show. It keeps roster
// positions and public bracket tags, and leaves summoner ids behind.
type ClashView struct {
	Active          bool              `json:"active"`
	Phase           string            `json:"phase,omitempty"`
	State           string            `json:"state,omitempty"`
	QueueID         int               `json:"queueId,omitempty"`
	Restricted      bool              `json:"restricted"`
	Ready           bool              `json:"ready"`
	Tier            int               `json:"tier,omitempty"`
	BracketSize     int               `json:"bracketSize,omitempty"`
	Wins            int               `json:"wins"`
	Losses          int               `json:"losses"`
	Points          int               `json:"points"`
	YourPosition    string            `json:"yourPosition,omitempty"`
	ScoutingSeconds int               `json:"scoutingSeconds,omitempty"`
	RankRestricted  bool              `json:"rankRestricted"`
	SmsRestricted   bool              `json:"smsRestricted"`
	Roster          []ClashRosterSlot `json:"roster,omitempty"`
	Current         *ClashMatch       `json:"current,omitempty"`
	Completed       []ClashMatch      `json:"completed,omitempty"`
	Opponent        *ClashScout       `json:"opponent,omitempty"`
	Rewards         ClashRewards      `json:"rewards"`
	History         []ClashCup        `json:"history,omitempty"`
}

type ClashRosterSlot struct {
	Position string `json:"position"`
	State    string `json:"state"`
	Ticket   string `json:"ticket"`
	Yours    bool   `json:"yours"`
}

type ClashMatch struct {
	Round            int    `json:"round"`
	Status           string `json:"status"`
	LoserBracket     bool   `json:"loserBracket"`
	OpponentTag      string `json:"opponentTag,omitempty"`
	OpponentAssigned bool   `json:"opponentAssigned"`
	GameStarted      bool   `json:"gameStarted"`
	Win              *bool  `json:"win,omitempty"`
	HighestPlace     int    `json:"highestPlace,omitempty"`
	LowestPlace      int    `json:"lowestPlace,omitempty"`
}

type ClashScout struct {
	Tag       string               `json:"tag,omitempty"`
	Champions []ClashScoutChampion `json:"champions,omitempty"`
}

type ClashScoutChampion struct {
	Position   string `json:"position"`
	ChampionID int    `json:"championId"`
}

type ClashRewards struct {
	SeasonVP int      `json:"seasonVp"`
	ThemeVP  int      `json:"themeVp"`
	Kinds    []string `json:"kinds,omitempty"`
}

type ClashCup struct {
	EndTimeMs int64  `json:"endTimeMs"`
	Tier      int    `json:"tier"`
	Wins      int    `json:"wins"`
	Games     int    `json:"games"`
	Tag       string `json:"tag,omitempty"`
}

type flexID int64

func (id *flexID) UnmarshalJSON(data []byte) error {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || bytes.Equal(data, []byte("null")) {
		*id = 0
		return nil
	}
	if data[0] == '"' {
		var text string
		if err := json.Unmarshal(data, &text); err != nil {
			return err
		}
		if strings.TrimSpace(text) == "" {
			*id = 0
			return nil
		}
		parsed, err := strconv.ParseInt(text, 10, 64)
		if err != nil {
			return err
		}
		*id = flexID(parsed)
		return nil
	}
	var number int64
	if err := json.Unmarshal(data, &number); err != nil {
		return err
	}
	*id = flexID(number)
	return nil
}

type clashSummary struct {
	BracketID    int64  `json:"bracketId"`
	RosterID     flexID `json:"rosterId"`
	State        string `json:"state"`
	TournamentID int64  `json:"tournamentId"`
}

type clashMember struct {
	BuyinType  string `json:"buyinType"`
	Position   string `json:"position"`
	State      string `json:"state"`
	SummonerID int64  `json:"summonerId"`
}

type clashRoster struct {
	ID        flexID        `json:"id"`
	ShortName string        `json:"shortName"`
	Tier      int           `json:"tier"`
	Wins      int           `json:"wins"`
	Losses    int           `json:"losses"`
	Points    int           `json:"points"`
	Members   []clashMember `json:"members"`
}

type clashBracketRoster struct {
	RosterID  int64  `json:"rosterId"`
	ShortName string `json:"shortName"`
}

type clashBracketMatch struct {
	GameID                  int64  `json:"gameId"`
	HighestPossiblePosition int    `json:"highestPossiblePosition"`
	LowestPossiblePosition  int    `json:"lowestPossiblePosition"`
	LoserBracket            bool   `json:"loserBracket"`
	RosterID1               int64  `json:"rosterId1"`
	RosterID2               int64  `json:"rosterId2"`
	Round                   int    `json:"round"`
	Status                  string `json:"status"`
	WinnerID                int64  `json:"winnerId"`
}

type clashBracket struct {
	Size    int                  `json:"size"`
	Matches []clashBracketMatch  `json:"matches"`
	Rosters []clashBracketRoster `json:"rosters"`
}

type clashTournament struct {
	BracketSize        int             `json:"bracketSize"`
	QueueID            int             `json:"queueId"`
	ScoutingDurationMs int             `json:"scoutingDurationMs"`
	RankRestricted     bool            `json:"isRankedRestrictionEnabled"`
	SmsRestricted      bool            `json:"isSmsRestrictionEnabled"`
	RewardConfig       json.RawMessage `json:"rewardConfig"`
}

type clashStats struct {
	PeriodStats []struct {
		MatchStats []struct {
			Round             int            `json:"round"`
			PlayerChampionIDs map[string]int `json:"playerChampionIds"`
		} `json:"matchStats"`
	} `json:"periodStats"`
}

type clashRewardPayload struct {
	SeasonVP int `json:"seasonVp"`
	ThemeVP  []struct {
		VP int `json:"vp"`
	} `json:"themeVp"`
}

type clashHistory struct {
	EndTimeMs       int64  `json:"endTimeMs"`
	Tier            int    `json:"tier"`
	RosterShortName string `json:"rosterShortName"`
	PeriodStats     []struct {
		MatchStats []struct {
			Win bool `json:"win"`
		} `json:"matchStats"`
	} `json:"periodStats"`
}

// ClashParts is the LCU payload set used to build one cup view.
type ClashParts struct {
	Phase          string
	Restricted     bool
	Ready          bool
	SummonerID     int64
	Summary        []clashSummary
	Tournament     clashTournament
	Roster         clashRoster
	Bracket        clashBracket
	OpponentRoster clashRoster
	OpponentStats  clashStats
	Rewards        clashRewardPayload
	History        []clashHistory
}

var clashLaneOrder = map[string]int{"TOP": 0, "JUNGLE": 1, "MIDDLE": 2, "BOTTOM": 3, "UTILITY": 4}

// BuildClashView folds the Clash payloads into the dashboard contract.
func BuildClashView(parts ClashParts) ClashView {
	view := ClashView{
		Phase:           strings.TrimSpace(parts.Phase),
		Restricted:      parts.Restricted,
		Ready:           parts.Ready,
		RankRestricted:  parts.Tournament.RankRestricted,
		SmsRestricted:   parts.Tournament.SmsRestricted,
		QueueID:         parts.Tournament.QueueID,
		BracketSize:     parts.Tournament.BracketSize,
		ScoutingSeconds: positiveSeconds(parts.Tournament.ScoutingDurationMs),
		Rewards:         rewardsFrom(parts.Rewards, parts.Tournament.RewardConfig),
		History:         cupsFrom(parts.History),
	}
	if view.BracketSize == 0 {
		view.BracketSize = parts.Bracket.Size
	}
	if len(parts.Summary) == 0 {
		view.Active = view.Restricted || clashPhase(view.Phase)
		return view
	}
	summary := parts.Summary[0]
	view.Active = true
	view.State = strings.ToUpper(strings.TrimSpace(summary.State))
	view.Tier = parts.Roster.Tier
	view.Wins = parts.Roster.Wins
	view.Losses = parts.Roster.Losses
	view.Points = parts.Roster.Points
	view.Roster = rosterSlots(parts.Roster.Members, parts.SummonerID)
	view.YourPosition = yourPosition(view.Roster)
	tags := map[int64]string{}
	for _, roster := range parts.Bracket.Rosters {
		tags[roster.RosterID] = strings.TrimSpace(roster.ShortName)
	}
	current, completed := matchesFor(parts.Bracket.Matches, int64(summary.RosterID), tags)
	view.Current = current
	view.Completed = completed
	if current != nil && current.OpponentAssigned {
		view.Opponent = scoutOpponent(current.OpponentTag, parts.OpponentRoster, parts.OpponentStats)
	}
	return view
}

func clashPhase(phase string) bool {
	return strings.EqualFold(strings.TrimSpace(phase), "CheckedIntoTournament")
}

func positiveSeconds(ms int) int {
	if ms <= 0 {
		return 0
	}
	return ms / 1000
}

func rosterSlots(members []clashMember, summonerID int64) []ClashRosterSlot {
	slots := make([]ClashRosterSlot, 0, len(members))
	for _, member := range members {
		position := normalizeClashPosition(member.Position)
		if position == "" {
			continue
		}
		slots = append(slots, ClashRosterSlot{
			Position: position,
			State:    strings.ToUpper(strings.TrimSpace(member.State)),
			Ticket:   strings.ToUpper(strings.TrimSpace(member.BuyinType)),
			Yours:    summonerID > 0 && member.SummonerID == summonerID,
		})
	}
	sort.SliceStable(slots, func(i, j int) bool {
		return clashLaneOrder[slots[i].Position] < clashLaneOrder[slots[j].Position]
	})
	return slots
}

func normalizeClashPosition(value string) string {
	switch strings.ToUpper(strings.TrimSpace(value)) {
	case "TOP":
		return "TOP"
	case "JUNGLE", "JG":
		return "JUNGLE"
	case "MIDDLE", "MID":
		return "MIDDLE"
	case "BOTTOM", "BOT", "ADC":
		return "BOTTOM"
	case "UTILITY", "SUPPORT", "SUP":
		return "UTILITY"
	default:
		return ""
	}
}

func yourPosition(slots []ClashRosterSlot) string {
	for _, slot := range slots {
		if slot.Yours {
			return slot.Position
		}
	}
	return ""
}

func matchesFor(matches []clashBracketMatch, rosterID int64, tags map[int64]string) (*ClashMatch, []ClashMatch) {
	var current *ClashMatch
	completed := make([]ClashMatch, 0)
	for _, match := range matches {
		if match.RosterID1 != rosterID && match.RosterID2 != rosterID {
			continue
		}
		other := match.RosterID2
		if match.RosterID2 == rosterID {
			other = match.RosterID1
		}
		row := ClashMatch{
			Round:            match.Round,
			Status:           strings.ToUpper(strings.TrimSpace(match.Status)),
			LoserBracket:     match.LoserBracket,
			OpponentAssigned: other > 0,
			OpponentTag:      tags[other],
			GameStarted:      match.GameID > 0,
			HighestPlace:     match.HighestPossiblePosition,
			LowestPlace:      match.LowestPossiblePosition,
		}
		if match.WinnerID > 0 {
			won := match.WinnerID == rosterID
			row.Win = &won
		}
		if row.Status == "COMPLETED" {
			completed = append(completed, row)
			continue
		}
		if current == nil || matchRank(row) < matchRank(*current) {
			copy := row
			current = &copy
		}
	}
	sort.SliceStable(completed, func(i, j int) bool {
		return completed[i].Round > completed[j].Round
	})
	if len(completed) > 4 {
		completed = completed[:4]
	}
	return current, completed
}

func matchRank(match ClashMatch) int {
	status := 2
	switch match.Status {
	case "STARTED":
		status = 0
	case "UPCOMING":
		status = 1
	}
	return status*100 - match.Round
}

func scoutOpponent(tag string, roster clashRoster, stats clashStats) *ClashScout {
	scout := &ClashScout{Tag: tag}
	if strings.TrimSpace(roster.ShortName) != "" {
		scout.Tag = strings.TrimSpace(roster.ShortName)
	}
	positions := map[string]string{}
	memberIDs := map[string]bool{}
	for _, member := range roster.Members {
		if member.SummonerID <= 0 {
			continue
		}
		key := strconv.FormatInt(member.SummonerID, 10)
		memberIDs[key] = true
		if position := normalizeClashPosition(member.Position); position != "" {
			positions[key] = position
		}
	}
	var champions map[string]int
	bestRound := -1
	for _, period := range stats.PeriodStats {
		for _, match := range period.MatchStats {
			if match.Round < bestRound {
				continue
			}
			bestRound = match.Round
			champions = match.PlayerChampionIDs
		}
	}
	for id, championID := range champions {
		if !memberIDs[id] || championID <= 0 {
			continue
		}
		scout.Champions = append(scout.Champions, ClashScoutChampion{Position: positions[id], ChampionID: championID})
	}
	sort.SliceStable(scout.Champions, func(i, j int) bool {
		left, right := clashLaneOrder[scout.Champions[i].Position], clashLaneOrder[scout.Champions[j].Position]
		if scout.Champions[i].Position == "" {
			left = len(clashLaneOrder)
		}
		if scout.Champions[j].Position == "" {
			right = len(clashLaneOrder)
		}
		if left != right {
			return left < right
		}
		return scout.Champions[i].ChampionID < scout.Champions[j].ChampionID
	})
	if scout.Tag == "" && len(scout.Champions) == 0 {
		return nil
	}
	return scout
}

func rewardsFrom(payload clashRewardPayload, config json.RawMessage) ClashRewards {
	rewards := ClashRewards{SeasonVP: payload.SeasonVP}
	for _, theme := range payload.ThemeVP {
		if theme.VP > 0 {
			rewards.ThemeVP += theme.VP
		}
	}
	rewards.Kinds = rewardKinds(config)
	return rewards
}

func rewardKinds(config json.RawMessage) []string {
	if len(config) == 0 {
		return nil
	}
	var named []struct {
		Name string `json:"name"`
	}
	if json.Unmarshal(config, &named) == nil {
		kinds := make([]string, 0, len(named))
		seen := map[string]bool{}
		for _, entry := range named {
			name := strings.TrimSpace(entry.Name)
			if name == "" || seen[name] {
				continue
			}
			seen[name] = true
			kinds = append(kinds, name)
		}
		if len(kinds) > 0 {
			return kinds
		}
	}
	var decoded any
	if json.Unmarshal(config, &decoded) != nil {
		return nil
	}
	found := map[string]bool{}
	var walk func(any)
	walk = func(value any) {
		switch typed := value.(type) {
		case map[string]any:
			if kind, ok := typed["rewardType"].(string); ok {
				kind = strings.ToUpper(strings.TrimSpace(kind))
				if kind != "" {
					found[kind] = true
				}
			}
			for _, child := range typed {
				walk(child)
			}
		case []any:
			for _, child := range typed {
				walk(child)
			}
		}
	}
	walk(decoded)
	order := []string{"TROPHY", "VP"}
	kinds := make([]string, 0, len(found))
	for _, kind := range order {
		if found[kind] {
			kinds = append(kinds, kind)
			delete(found, kind)
		}
	}
	rest := make([]string, 0, len(found))
	for kind := range found {
		rest = append(rest, kind)
	}
	sort.Strings(rest)
	return append(kinds, rest...)
}

func cupsFrom(history []clashHistory) []ClashCup {
	cups := make([]ClashCup, 0, len(history))
	for _, event := range history {
		games, wins := 0, 0
		for _, period := range event.PeriodStats {
			for _, match := range period.MatchStats {
				games++
				if match.Win {
					wins++
				}
			}
		}
		cups = append(cups, ClashCup{
			EndTimeMs: event.EndTimeMs,
			Tier:      event.Tier,
			Wins:      wins,
			Games:     games,
			Tag:       strings.TrimSpace(event.RosterShortName),
		})
	}
	if len(cups) > 6 {
		cups = cups[:6]
	}
	return cups
}

var clashViewCache struct {
	sync.Mutex
	at   time.Time
	view ClashView
}

// FetchClashView reads the signed-in Clash cup. A two-second cache keeps Home
// and Live from repeating the same LCU reads.
func (lf *Lockfile) FetchClashView(ctx context.Context) (ClashView, error) {
	clashViewCache.Lock()
	if !clashViewCache.at.IsZero() && time.Since(clashViewCache.at) < 2*time.Second {
		view := clashViewCache.view
		clashViewCache.Unlock()
		return view, nil
	}
	clashViewCache.Unlock()
	view, err := lf.loadClashView(ctx)
	if err != nil {
		return ClashView{}, err
	}
	clashViewCache.Lock()
	clashViewCache.at = time.Now()
	clashViewCache.view = view
	clashViewCache.Unlock()
	return view, nil
}

// ClashRosterPosition is the signed-in player's Clash lane, when the cup has one.
func (lf *Lockfile) ClashRosterPosition(ctx context.Context) (string, error) {
	view, err := lf.FetchClashView(ctx)
	if err != nil {
		return "", err
	}
	return normalizeClashPosition(view.YourPosition), nil
}

// ClashQueuesLocked reports that Clash is holding the client off other queues.
func (lf *Lockfile) ClashQueuesLocked(ctx context.Context) (bool, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/playmode-restricted")
	if err != nil {
		return false, err
	}
	var locked bool
	if json.Unmarshal(body, &locked) != nil {
		return false, nil
	}
	return locked, nil
}

func (lf *Lockfile) loadClashView(ctx context.Context) (ClashView, error) {
	parts := ClashParts{}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/gameflow-phase"); err == nil {
		_ = json.Unmarshal(body, &parts.Phase)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/playmode-restricted"); err == nil {
		_ = json.Unmarshal(body, &parts.Restricted)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/ready"); err == nil {
		_ = json.Unmarshal(body, &parts.Ready)
	}
	var summoner struct {
		SummonerID int64 `json:"summonerId"`
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-summoner/v1/current-summoner"); err == nil {
		_ = json.Unmarshal(body, &summoner)
		parts.SummonerID = summoner.SummonerID
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/tournament-summary"); err != nil {
		return ClashView{}, err
	} else if json.Unmarshal(body, &parts.Summary) != nil {
		return ClashView{}, errJSON("tournament summary")
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/rewards"); err == nil {
		_ = json.Unmarshal(body, &parts.Rewards)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/player/history"); err == nil {
		_ = json.Unmarshal(body, &parts.History)
	}
	if len(parts.Summary) == 0 {
		return BuildClashView(parts), nil
	}
	summary := parts.Summary[0]
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/tournament/"+strconv.FormatInt(summary.TournamentID, 10)); err == nil {
		_ = json.Unmarshal(body, &parts.Tournament)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/roster/"+strconv.FormatInt(int64(summary.RosterID), 10)); err == nil {
		_ = json.Unmarshal(body, &parts.Roster)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/bracket/"+strconv.FormatInt(summary.BracketID, 10)); err == nil {
		_ = json.Unmarshal(body, &parts.Bracket)
	}
	view := BuildClashView(parts)
	opponentID := opponentRosterID(parts.Bracket.Matches, int64(summary.RosterID))
	if opponentID <= 0 {
		return view, nil
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/roster/"+strconv.FormatInt(opponentID, 10)); err == nil {
		_ = json.Unmarshal(body, &parts.OpponentRoster)
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-clash/v1/roster/"+strconv.FormatInt(opponentID, 10)+"/stats"); err == nil {
		_ = json.Unmarshal(body, &parts.OpponentStats)
	}
	return BuildClashView(parts), nil
}

func opponentRosterID(matches []clashBracketMatch, rosterID int64) int64 {
	var chosen *clashBracketMatch
	for index := range matches {
		match := &matches[index]
		if match.RosterID1 != rosterID && match.RosterID2 != rosterID {
			continue
		}
		if strings.EqualFold(match.Status, "COMPLETED") {
			continue
		}
		if chosen == nil || match.Round > chosen.Round {
			chosen = match
		}
	}
	if chosen == nil {
		return 0
	}
	other := chosen.RosterID2
	if chosen.RosterID2 == rosterID {
		other = chosen.RosterID1
	}
	if other <= 0 {
		return 0
	}
	return other
}

func errJSON(name string) error {
	return &clashDecodeError{name: name}
}

type clashDecodeError struct{ name string }

func (err *clashDecodeError) Error() string {
	return "League returned an unreadable Clash " + err.name
}
