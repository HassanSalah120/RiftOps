package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/HassanSalah120/RiftOps/internal/riotapi"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func riotConfiguredHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	source := riotapi.AuthSource()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"configured": riotapi.IsConfigured(),
		"authSource": source,
	})
}

func riotAccountHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	gameName := r.URL.Query().Get("gameName")
	tagLine := r.URL.Query().Get("tagLine")
	if gameName == "" || tagLine == "" {
		httpError(w, "gameName and tagLine required", http.StatusBadRequest)
		return
	}
	account, err := riotapi.GetAccountByRiotID(region, gameName, tagLine)
	if err != nil {
		httpError(w, "Failed to fetch Riot account", http.StatusInternalServerError)
		slog.Error("riotAccountHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(account)
}

func riotSummonerHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	puuid := r.URL.Query().Get("puuid")
	if puuid == "" {
		httpError(w, "puuid required", http.StatusBadRequest)
		return
	}
	summoner, err := riotapi.GetSummonerByPUUID(region, puuid)
	if err != nil {
		httpError(w, "Failed to fetch summoner", http.StatusInternalServerError)
		slog.Error("riotSummonerHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(summoner)
}

func riotMasteryHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	puuid := r.URL.Query().Get("puuid")
	if puuid == "" {
		httpError(w, "puuid required", http.StatusBadRequest)
		return
	}
	count, _ := strconv.Atoi(r.URL.Query().Get("count"))
	if count <= 0 {
		count = 6
	}
	mastery, err := riotapi.GetChampionMastery(region, puuid, count)
	if err != nil {
		httpError(w, "Failed to fetch champion mastery", http.StatusInternalServerError)
		slog.Error("riotMasteryHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(mastery)
}

func riotLeagueHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	summonerID := r.URL.Query().Get("summonerId")
	if summonerID == "" {
		httpError(w, "summonerId required", http.StatusBadRequest)
		return
	}
	entries, err := riotapi.GetLeagueEntries(region, summonerID)
	if err != nil {
		httpError(w, "Failed to fetch league entries", http.StatusInternalServerError)
		slog.Error("riotLeagueHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(entries)
}

func riotCurrentGameHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	puuid := r.URL.Query().Get("puuid")
	if puuid == "" {
		httpError(w, "puuid required", http.StatusBadRequest)
		return
	}
	game, err := riotapi.GetCurrentGame(region, puuid)
	if err != nil {
		httpError(w, "Failed to fetch current game", http.StatusInternalServerError)
		slog.Error("riotCurrentGameHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(game)
}

func riotMatchIDsHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	puuid := strings.TrimSpace(r.URL.Query().Get("puuid"))
	if puuid == "" {
		httpError(w, "puuid required", http.StatusBadRequest)
		return
	}
	if remoteRequest(r) && !phoneMayReadSummoner(r, puuid) {
		httpError(w, "Match history is limited to the signed-in player", http.StatusForbidden)
		return
	}
	start, _ := strconv.Atoi(r.URL.Query().Get("start"))
	count, _ := strconv.Atoi(r.URL.Query().Get("count"))
	ids, err := riotapi.GetMatchIDs(region, puuid, start, count)
	if err != nil {
		httpError(w, "Failed to fetch Riot match IDs", http.StatusBadGateway)
		slog.Error("riotMatchIDsHandler", "error", err)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"source": "riot-api", "matchIds": ids, "start": max(0, start), "count": len(ids)})
}

func riotMatchHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	matchID := strings.TrimSpace(r.URL.Query().Get("matchId"))
	if matchID == "" {
		httpError(w, "matchId required", http.StatusBadRequest)
		return
	}
	match, err := riotapi.GetMatch(region, matchID)
	if err != nil {
		httpError(w, "Failed to fetch Riot match", http.StatusBadGateway)
		slog.Error("riotMatchHandler", "error", err)
		return
	}
	if remoteRequest(r) {
		signedIn, ok := connectedSummonerPUUID(r.Context())
		if !ok || !riotMatchIncludesSummoner(match, signedIn) {
			httpError(w, "Match history is limited to the signed-in player", http.StatusForbidden)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(match)
}

func phoneMayReadSummoner(r *http.Request, puuid string) bool {
	signedIn, ok := connectedSummonerPUUID(r.Context())
	return ok && strings.EqualFold(signedIn, strings.TrimSpace(puuid))
}

func connectedSummonerPUUID(ctx context.Context) (string, bool) {
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		return "", false
	}
	summoner, err := lf.FetchLCUSummoner(ctx)
	if err != nil || summoner == nil {
		return "", false
	}
	puuid := strings.TrimSpace(summoner.PUUID)
	if puuid == "" {
		return "", false
	}
	return puuid, true
}

func riotMatchIncludesSummoner(body []byte, puuid string) bool {
	puuid = strings.TrimSpace(puuid)
	if puuid == "" {
		return false
	}
	var payload struct {
		Metadata struct {
			Participants []string `json:"participants"`
		} `json:"metadata"`
		Info struct {
			Participants []struct {
				PUUID string `json:"puuid"`
			} `json:"participants"`
		} `json:"info"`
	}
	if json.Unmarshal(body, &payload) != nil {
		return false
	}
	for _, id := range payload.Metadata.Participants {
		if strings.EqualFold(strings.TrimSpace(id), puuid) {
			return true
		}
	}
	for _, participant := range payload.Info.Participants {
		if strings.EqualFold(strings.TrimSpace(participant.PUUID), puuid) {
			return true
		}
	}
	return false
}

func riotMatchTimelineHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	matchID := strings.TrimSpace(r.URL.Query().Get("matchId"))
	if matchID == "" {
		httpError(w, "matchId required", http.StatusBadRequest)
		return
	}
	timeline, err := riotapi.GetMatchTimeline(region, matchID)
	if err != nil {
		httpError(w, "Failed to fetch Riot match timeline", http.StatusBadGateway)
		slog.Error("riotMatchTimelineHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(timeline)
}

func riotStatusHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	region := r.URL.Query().Get("region")
	if region == "" {
		region = "EUW"
	}
	status, err := riotapi.GetRegionStatus(region)
	if err != nil {
		httpError(w, "Failed to fetch region status", http.StatusInternalServerError)
		slog.Error("riotStatusHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(status)
}

// ---------------------------------------------------------------------------
// Data Dragon Handlers
// ---------------------------------------------------------------------------

func ddragonVersionHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	ver, err := riotapi.GetLatestDDragonVersion()
	if err != nil {
		httpError(w, "Failed to fetch Data Dragon version", http.StatusInternalServerError)
		slog.Error("ddragonVersionHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=1800")
	_ = json.NewEncoder(w).Encode(map[string]string{"version": ver})
}

func ddragonChampionsHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	champions, err := riotapi.GetChampions()
	if err != nil {
		httpError(w, "Failed to fetch champions", http.StatusInternalServerError)
		slog.Error("ddragonChampionsHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_ = json.NewEncoder(w).Encode(champions)
}

func ddragonProfileIconsHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	icons, err := riotapi.GetProfileIcons()
	if err != nil {
		httpError(w, "Failed to fetch profile icons", http.StatusInternalServerError)
		slog.Error("ddragonProfileIconsHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_ = json.NewEncoder(w).Encode(icons)
}

func ddragonProfileIconHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	idText := strings.TrimSpace(r.URL.Query().Get("id"))
	id, err := strconv.Atoi(idText)
	if err != nil || id < 0 || id > 100_000_000 {
		httpError(w, "Invalid profile icon ID", http.StatusBadRequest)
		return
	}
	version := strings.TrimSpace(r.URL.Query().Get("version"))
	var lcuFetch func(path string) ([]byte, error)
	if lf := riotclient.GetLCULockfile(); lf != nil {
		lcuFetch = func(assetPath string) ([]byte, error) {
			return lf.DoRequest(r.Context(), http.MethodGet, assetPath)
		}
	}
	data, contentType, err := riotapi.GetProfileIconBytes(id, version, lcuFetch)
	if err != nil {
		httpError(w, "Profile icon unavailable", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400")
	_, _ = w.Write(data)
}
