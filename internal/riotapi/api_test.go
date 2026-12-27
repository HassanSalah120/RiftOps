package riotapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRiotAPIKeyUsesOfficialHeader(t *testing.T) {
	t.Setenv("RIOT_API_KEY", "test-key")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("X-Riot-Token"); got != "test-key" {
			t.Fatalf("X-Riot-Token = %q", got)
		}
		if got := r.Header.Get("Authorization"); got != "" {
			t.Fatalf("unexpected bearer header = %q", got)
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()

	previousClient := client
	client = server.Client()
	defer func() { client = previousClient }()

	body, err := doRequest(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != `{"ok":true}` {
		t.Fatalf("body = %s", body)
	}
	if AuthSource() != "api-key" || IsUsingLCU() {
		t.Fatalf("auth source = %q, using LCU = %v", AuthSource(), IsUsingLCU())
	}
}

func TestMatchV5EndpointUsesRegionRoutingAndEscapesPath(t *testing.T) {
	got := matchV5Endpoint("EUW", "matches/by-puuid/player/id/ids?start=0&count=20")
	if got != "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/player/id/ids?start=0&count=20" {
		t.Fatalf("endpoint = %q", got)
	}
	if got := matchV5Endpoint("unknown", "/matches/abc"); got != "https://americas.api.riotgames.com/lol/match/v5/matches/abc" {
		t.Fatalf("unknown-region endpoint = %q", got)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestRiotAPIEscapesPathParameters(t *testing.T) {
	t.Setenv("RIOT_API_KEY", "test-key")
	var paths []string
	previousClient := client
	client = &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			paths = append(paths, req.URL.EscapedPath())
			body := `{}`
			switch {
			case strings.Contains(req.URL.Path, "/champion-mastery/"):
				body = `[{"championId":103,"championLevel":7}]`
			case strings.Contains(req.URL.Path, "/league/v4/"):
				body = `[{"queueType":"RANKED_SOLO_5x5","tier":"GOLD"}]`
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(body)),
				Header:     make(http.Header),
			}, nil
		}),
	}
	defer func() { client = previousClient }()

	if _, err := GetAccountByRiotID("EUW", "My Name?", "EU#1"); err != nil {
		t.Fatalf("GetAccountByRiotID error: %v", err)
	}
	if _, err := GetSummonerByPUUID("EUW", "puuid/with space"); err != nil {
		t.Fatalf("GetSummonerByPUUID error: %v", err)
	}
	if _, err := GetChampionMastery("EUW", "puuid?x=1", 5); err != nil {
		t.Fatalf("GetChampionMastery error: %v", err)
	}
	if _, err := GetLeagueEntries("EUW", "sum/id"); err != nil {
		t.Fatalf("GetLeagueEntries error: %v", err)
	}
	if _, err := GetCurrentGame("EUW", "puuid#tag"); err != nil {
		t.Fatalf("GetCurrentGame error: %v", err)
	}

	want := []string{
		"/riot/account/v1/accounts/by-riot-id/My%20Name%3F/EU%231",
		"/lol/summoner/v4/summoners/by-puuid/puuid%2Fwith%20space",
		"/lol/champion-mastery/v4/champion-masteries/by-puuid/puuid%3Fx=1/top",
		"/lol/league/v4/entries/by-summoner/sum%2Fid",
		"/lol/spectator/v5/active-games/by-summoner/puuid%23tag",
	}
	if len(paths) != len(want) {
		t.Fatalf("captured %d paths, want %d: %v", len(paths), len(want), paths)
	}
	for i := range want {
		if paths[i] != want[i] {
			t.Errorf("path[%d] = %q, want %q", i, paths[i], want[i])
		}
	}
}
