package riotclient

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBuildClashViewKeepsTheCupAndDropsSummonerIDs(t *testing.T) {
	reward := json.RawMessage(`{"rewardTypes":[{"rewardType":"VP"},{"rewardType":"TROPHY"}]}`)
	view := BuildClashView(ClashParts{
		Phase:      "CheckedIntoTournament",
		Restricted: true,
		Ready:      true,
		SummonerID: 42,
		Summary:    []clashSummary{{BracketID: 9, RosterID: 5, State: "SCOUTING", TournamentID: 3}},
		Tournament: clashTournament{BracketSize: 16, QueueID: 700, ScoutingDurationMs: 300000, RankRestricted: true, SmsRestricted: true, RewardConfig: reward},
		Roster: clashRoster{
			Tier: 4, Wins: 1, Losses: 0, Points: 3,
			Members: []clashMember{
				{BuyinType: "BASIC", Position: "BOTTOM", State: "READY", SummonerID: 42},
				{BuyinType: "BASIC", Position: "TOP", State: "READY", SummonerID: 7},
				{BuyinType: "PREMIUM", Position: "JUNGLE", State: "PENDING", SummonerID: 8},
				{BuyinType: "BASIC", Position: "MIDDLE", State: "READY", SummonerID: 9},
				{BuyinType: "BASIC", Position: "UTILITY", State: "READY", SummonerID: 10},
			},
		},
		Bracket: clashBracket{
			Size: 16,
			Rosters: []clashBracketRoster{
				{RosterID: 5, ShortName: "HOME"},
				{RosterID: 6, ShortName: "AWAY"},
			},
			Matches: []clashBracketMatch{
				{HighestPossiblePosition: 1, LowestPossiblePosition: 16, RosterID1: 5, RosterID2: 11, Round: 1, Status: "COMPLETED", WinnerID: 5, GameID: 100},
				{HighestPossiblePosition: 1, LowestPossiblePosition: 8, RosterID1: 5, RosterID2: 6, Round: 2, Status: "UPCOMING"},
			},
		},
		OpponentRoster: clashRoster{
			ShortName: "AWAY",
			Members: []clashMember{
				{Position: "TOP", SummonerID: 21},
				{Position: "BOTTOM", SummonerID: 22},
			},
		},
		OpponentStats: clashStats{PeriodStats: []struct {
			MatchStats []struct {
				Round             int            `json:"round"`
				PlayerChampionIDs map[string]int `json:"playerChampionIds"`
			} `json:"matchStats"`
		}{{MatchStats: []struct {
			Round             int            `json:"round"`
			PlayerChampionIDs map[string]int `json:"playerChampionIds"`
		}{{Round: 1, PlayerChampionIDs: map[string]int{"21": 86, "22": 145, "99": 1}}}}}},
		Rewards: clashRewardPayload{SeasonVP: 800, ThemeVP: []struct {
			VP int `json:"vp"`
		}{{VP: 200}, {VP: 50}}},
		History: []clashHistory{{
			EndTimeMs: 1692579600000, Tier: 4, RosterShortName: "OLD",
			PeriodStats: []struct {
				MatchStats []struct {
					Win bool `json:"win"`
				} `json:"matchStats"`
			}{{MatchStats: []struct {
				Win bool `json:"win"`
			}{{Win: true}, {Win: false}, {Win: true}}}},
		}},
	})

	if !view.Active || view.State != "SCOUTING" || view.YourPosition != "BOTTOM" || view.QueueID != 700 {
		t.Fatalf("view = %+v", view)
	}
	if len(view.Roster) != 5 || view.Roster[0].Position != "TOP" || !view.Roster[3].Yours {
		t.Fatalf("roster = %+v", view.Roster)
	}
	if view.Roster[1].State != "PENDING" || view.Roster[1].Ticket != "PREMIUM" {
		t.Fatalf("jungle seat = %+v", view.Roster[1])
	}
	if view.Current == nil || view.Current.Round != 2 || !view.Current.OpponentAssigned || view.Current.OpponentTag != "AWAY" || view.Current.GameStarted {
		t.Fatalf("current = %+v", view.Current)
	}
	if len(view.Completed) != 1 || view.Completed[0].Win == nil || !*view.Completed[0].Win {
		t.Fatalf("completed = %+v", view.Completed)
	}
	if view.Opponent == nil || len(view.Opponent.Champions) != 2 || view.Opponent.Champions[0].ChampionID != 86 || view.Opponent.Champions[1].Position != "BOTTOM" {
		t.Fatalf("opponent = %+v", view.Opponent)
	}
	open := BuildClashView(ClashParts{
		Summary: []clashSummary{{RosterID: 5, State: "SCOUTING"}},
		Bracket: clashBracket{Matches: []clashBracketMatch{{RosterID1: 5, RosterID2: 6, Round: 2, Status: "UPCOMING"}}},
		OpponentRoster: clashRoster{Members: []clashMember{
			{Position: "FILL", SummonerID: 21},
			{Position: "FILL", SummonerID: 22},
		}},
		OpponentStats: clashStats{PeriodStats: []struct {
			MatchStats []struct {
				Round             int            `json:"round"`
				PlayerChampionIDs map[string]int `json:"playerChampionIds"`
			} `json:"matchStats"`
		}{{MatchStats: []struct {
			Round             int            `json:"round"`
			PlayerChampionIDs map[string]int `json:"playerChampionIds"`
		}{{Round: 1, PlayerChampionIDs: map[string]int{"21": 86, "22": 145, "99": 1}}}}}},
	})
	if open.Opponent == nil || len(open.Opponent.Champions) != 2 || open.Opponent.Champions[0].Position != "" {
		t.Fatalf("open lanes = %+v", open.Opponent)
	}
	if view.Rewards.SeasonVP != 800 || view.Rewards.ThemeVP != 250 || len(view.Rewards.Kinds) != 2 || view.Rewards.Kinds[0] != "TROPHY" {
		t.Fatalf("rewards = %+v", view.Rewards)
	}
	if len(view.History) != 1 || view.History[0].Wins != 2 || view.History[0].Games != 3 || view.History[0].Tag != "OLD" {
		t.Fatalf("history = %+v", view.History)
	}
	encoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "summonerId") || strings.Contains(string(encoded), "\"42\"") {
		t.Fatalf("identity leaked: %s", encoded)
	}
}

func TestClashRosterIDAcceptsTheStringForm(t *testing.T) {
	var summary []clashSummary
	if err := json.Unmarshal([]byte(`[{"bracketId":9,"rosterId":"5","state":"SCOUTING","tournamentId":3}]`), &summary); err != nil {
		t.Fatal(err)
	}
	view := BuildClashView(ClashParts{
		Summary: summary,
		Bracket: clashBracket{Matches: []clashBracketMatch{{
			RosterID1: 5, RosterID2: 6, Round: 2, Status: "UPCOMING",
			HighestPossiblePosition: 1, LowestPossiblePosition: 8,
		}}},
	})
	if !view.Active || view.Current == nil || view.Current.Round != 2 || !view.Current.OpponentAssigned {
		t.Fatalf("view = %+v current = %+v", view, view.Current)
	}
}

func TestBuildClashViewStaysQuietWithoutACup(t *testing.T) {
	view := BuildClashView(ClashParts{Phase: "None"})
	if view.Active || view.Restricted {
		t.Fatalf("view = %+v", view)
	}
	locked := BuildClashView(ClashParts{Phase: "CheckedIntoTournament", Restricted: true})
	if !locked.Active || !locked.Restricted {
		t.Fatalf("locked = %+v", locked)
	}
}
