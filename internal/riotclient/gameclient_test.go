package riotclient

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGameClientFetchActiveGameNormalizesAllGameData(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/liveclientdata/allgamedata" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
  "activePlayer": {"summonerName":"RiftOps","championName":"Ahri","level":12,"currentGold":845,"championStats":{"attackDamage":93,"magicResist":44}},
  "allPlayers": [{"summonerName":"RiftOps","championName":"Ahri","team":"ORDER","position":"MIDDLE","level":12,"scores":{"kills":4,"deaths":1,"assists":7,"creepScore":112},"items":[{"itemID":3089,"count":1,"slot":0,"displayName":"Rabadon's Deathcap"}]}],
  "events": {"Events": [{"EventID":3,"EventName":"DragonKill","EventTime":421.5}]},
  "arena": {"round": 2, "fame": 42},
  "gameData": {"gameId":123,"gameTime":421.5,"queueId":420,"gameMode":"CLASSIC","mapName":"Summoner's Rift","mapNumber":11,"mode":"MOBA","platformId":"EUW1"}
}`))
	}))
	defer server.Close()

	client := NewGameClient(server.URL, server.Client())
	data, err := client.FetchActiveGame(context.Background())
	if err != nil {
		t.Fatalf("FetchActiveGame() error = %v", err)
	}
	if !data.Available || data.GameData.GameID != "123" || data.GameData.QueueID != 420 || data.GameData.MapNumber != 11 {
		t.Fatalf("unexpected game data: %+v", data)
	}
	if data.ActivePlayer == nil || data.ActivePlayer.ChampionName != "Ahri" || data.ActivePlayer.CurrentGold != 845 || data.ActivePlayer.ChampionStats.MagicResist != 44 {
		t.Fatalf("unexpected active player: %+v", data.ActivePlayer)
	}
	if len(data.Players) != 1 || data.Players[0].Scores.CreepScore != 112 || len(data.Players[0].Items) != 1 || data.Players[0].Items[0].Slot == nil || *data.Players[0].Items[0].Slot != 0 {
		t.Fatalf("unexpected players: %+v", data.Players)
	}
	if len(data.Events) != 1 || data.Events[0].EventName != "DragonKill" {
		t.Fatalf("unexpected events: %+v", data.Events)
	}
	if data.Arena["round"] != float64(2) || data.Arena["fame"] != float64(42) {
		t.Fatalf("unexpected arena data: %+v", data.Arena)
	}
}

func TestGameClientAcceptsCurrentArenaPayloadShape(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
  "activePlayer": {
    "summonerName":"RiftOps",
    "championName":"Darius",
    "level":11,
    "currentGold":640,
    "championStats":{"attackDamage":140,"spellBlock":48,"resourceType":"Mana"},
    "fullRunes":{},
    "abilities":{"Q":{"displayName":"Decimate","abilityLevel":3}}
  },
  "allPlayers": [
    {
      "summonerName":"RiftOps",
      "championName":"Darius",
      "team":"ORDER",
      "position":"NONE",
      "level":11,
      "scores":{"kills":2,"deaths":1,"assists":4,"creepScore":30,"wardScore":0},
      "summonerSpells":{"summonerSpellTwo":{"displayName":"Flash"},"summonerSpellOne":{"displayName":"Ignite"}},
      "items":[{"itemID":1054,"count":1,"displayName":"Doran's Shield","consumable":false}]
    },
    {"summonerName":"Partner","championName":"Lux","team":"ORDER","position":"NONE","level":10,"scores":{"kills":1,"deaths":0,"assists":5,"creepScore":12}}
  ],
  "events":{"Events":[{"EventID":1,"EventName":"GameStart","EventTime":0},{"EventID":8,"EventName":"ChampionKill","EventTime":188.4}]},
  "gameData":{"gameId":4031298220,"gameTime":582.9,"gameMode":"CHERRY","mapName":"Map30","mapNumber":30}
}`))
	}))
	defer server.Close()

	client := NewGameClient(server.URL, server.Client())
	data, err := client.FetchActiveGame(context.Background())
	if err != nil {
		t.Fatalf("FetchActiveGame() error = %v", err)
	}
	if data.GameData.GameMode != "CHERRY" || data.GameData.MapNumber != 30 || data.GameData.GameID != "4031298220" {
		t.Fatalf("game data = %+v", data.GameData)
	}
	if len(data.Players) != 2 || data.Players[0].ChampionName != "Darius" || len(data.Players[0].SummonerSpells) != 2 || data.Players[0].SummonerSpells[0].DisplayName != "Ignite" {
		t.Fatalf("players = %+v", data.Players)
	}
	if data.ActivePlayer == nil || data.ActivePlayer.ChampionName != "Darius" || data.ActivePlayer.FullRunes != nil {
		t.Fatalf("active player = %+v", data.ActivePlayer)
	}
	if len(data.Events) != 2 || data.Events[1].EventName != "ChampionKill" {
		t.Fatalf("events = %+v", data.Events)
	}
}

func TestGameClientAcceptsDecimalAndStringScores(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
  "activePlayer":{"summonerName":"RiftOps","championName":"Ahri","level":"12","currentGold":10.5,"fullRunes":{}},
  "allPlayers":[{
    "summonerName":"RiftOps","championName":"Ahri","team":"ORDER","level":12.0,
    "scores":{"kills":4.0,"deaths":1,"assists":"7","creepScore":112.8},
    "items":[{"itemID":"3089","count":1,"displayName":"Rabadon's Deathcap","price":3600.0}]
  }],
  "events":{"Events":[{"EventID":"3","EventName":"ChampionKill","EventTime":12.5}]},
  "gameData":{"gameId":"99","gameTime":12.5,"queueId":"1750","gameMode":"CHERRY","mapNumber":"30"}
}`))
	}))
	defer server.Close()

	client := NewGameClient(server.URL, server.Client())
	data, err := client.FetchActiveGame(context.Background())
	if err != nil {
		t.Fatalf("FetchActiveGame() error = %v", err)
	}
	if data.GameData.QueueID != 1750 || data.GameData.MapNumber != 30 || data.Players[0].Scores.Kills != 4 || data.Players[0].Scores.CreepScore != 112 {
		t.Fatalf("parsed data = %+v player=%+v", data.GameData, data.Players[0])
	}
	if len(data.Players[0].Items) != 1 || data.Players[0].Items[0].ID != 3089 || data.Events[0].EventID != 3 {
		t.Fatalf("items=%+v events=%+v", data.Players[0].Items, data.Events)
	}
}

func TestGameClientFetchActiveGameRejectsNonSuccess(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "not in a game", 404)
	}))
	defer server.Close()

	client := NewGameClient(server.URL, server.Client())
	if _, err := client.FetchActiveGame(context.Background()); err == nil || !strings.Contains(err.Error(), "HTTP 404") {
		t.Fatalf("expected HTTP error, got %v", err)
	}
}

func TestDefaultGameClientUsesLoopbackTLS(t *testing.T) {
	if defaultGameClient.BaseURL != gameClientDefaultURL {
		t.Fatalf("default BaseURL = %q", defaultGameClient.BaseURL)
	}
	transport, ok := defaultGameClient.HTTPClient.Transport.(*http.Transport)
	if !ok || transport.TLSClientConfig == nil || !transport.TLSClientConfig.InsecureSkipVerify {
		t.Fatal("default game client must trust the local self-signed certificate")
	}
}
