package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/riotapi"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

// ─────────────────────────────────────────────────────────────────────────────
// LCU (local client) Handlers
// ─────────────────────────────────────────────────────────────────────────────

type lcuOverviewResponse struct {
	Status struct {
		Connected   bool   `json:"connected"`
		LeagueReady bool   `json:"leagueReady"`
		AuthSource  string `json:"authSource"`
		Detail      string `json:"detail,omitempty"`
	} `json:"status"`
	Health struct {
		Connected  bool    `json:"connected"`
		LatencyMS  int64   `json:"latencyMs"`
		Uptime     int64   `json:"uptime"`
		MemoryMB   int64   `json:"memoryMB"`
		CPUPercent float64 `json:"cpuPercent"`
	} `json:"health"`
	QoL *riotclient.QoLState `json:"qol,omitempty"`
	// Session is the raw LCU gameflow session when League is loading or in a
	// match. It is deliberately kept optional: the endpoint is not available
	// in every phase, and the UI must never invent live-game details.
	Session          json.RawMessage `json:"gameflowSession,omitempty"`
	SessionAvailable *bool           `json:"gameflowSessionAvailable,omitempty"`
	// ActiveGame is sourced from the documented read-only Game Client Data API
	// when League is loading or in a match. It is optional because that API is
	// only listening after the game client has started.
	ActiveGame          *riotclient.GameClientData `json:"activeGame,omitempty"`
	ActiveGameAvailable *bool                      `json:"activeGameAvailable,omitempty"`
}

// lcuOverviewHandler serves the frequently refreshed client state in one
// request. This replaces three overlapping frontend polls and reuses the same
// lockfile/phase read for status, health, and QoL.
func lcuOverviewHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	response := lcuOverviewResponse{}
	response.Status.AuthSource = "none"

	lf := riotclient.GetLCULockfile()
	if lf == nil {
		response.Status.Detail = "Open Riot Client and sign in to connect RiftOps."
		_ = json.NewEncoder(w).Encode(response)
		return
	}

	response.Status.Connected = true
	if lf.Source == "league" {
		response.Status.AuthSource = "lcu"
	} else {
		response.Status.AuthSource = "riot-client"
	}

	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	started := time.Now()
	phase, err := lf.GetGameflowPhase(ctx)
	response.Health.LatencyMS = time.Since(started).Milliseconds()
	if err != nil {
		response.Health.LatencyMS = 0
		response.Status.Detail = "Riot Client is open; waiting for the League home screen."
		_ = json.NewEncoder(w).Encode(response)
		return
	}

	response.Status.LeagueReady = true
	response.Health.Connected = true
	state := lf.FetchQoLStateWithPhase(ctx, phase)
	response.QoL = &state
	if phase == "Matchmaking" || phase == "ReadyCheck" || phase == "ChampSelect" || phase == "GameStart" || phase == "Loading" || phase == "InProgress" || phase == "Reconnect" || phase == "PreEndOfGame" || phase == "WaitingForStats" || phase == "EndOfGame" {
		available := false
		if sessionBody, sessionErr := lf.DoRequest(ctx, http.MethodGet, "/lol-gameflow/v1/session"); sessionErr == nil && json.Valid(sessionBody) {
			available = true
			response.Session = json.RawMessage(sessionBody)
			applyGameflowQueue(&state, sessionBody)
		}
		response.SessionAvailable = &available
	}
	if phase == "GameStart" || phase == "Loading" || phase == "InProgress" || phase == "Reconnect" {
		activeGameAvailable := false
		if activeGame, activeGameErr := riotclient.FetchActiveGame(ctx); activeGameErr == nil && activeGame != nil && activeGame.Available {
			activeGameAvailable = true
			response.ActiveGame = activeGame
		}
		response.ActiveGameAvailable = &activeGameAvailable
	}
	process := riotclient.GetLeagueProcessInfo()
	response.Health.Uptime = process.UptimeSec
	response.Health.MemoryMB = process.MemoryMB
	response.Health.CPUPercent = process.CPUPercent
	_ = json.NewEncoder(w).Encode(response)
}

// lcuActiveGameHandler exposes the same normalized read-only game snapshot as
// the overview endpoint for clients that need a direct refresh (for example a
// phone opening the Live Session page after a backgrounded tab resumes).
func lcuActiveGameHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	ctx, cancel := context.WithTimeout(r.Context(), 1200*time.Millisecond)
	defer cancel()
	activeGame, err := riotclient.FetchActiveGame(ctx)
	if err != nil || activeGame == nil {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"available": false,
			"detail":    "The League game client is not serving live data yet.",
		})
		return
	}
	_ = json.NewEncoder(w).Encode(activeGame)
}

func lcuStatusHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	lf := riotclient.GetLCULockfile()
	connected := lf != nil
	source := "none"
	detail := ""
	leagueReady := false

	if connected {
		if lf.Source == "league" {
			source = "lcu"
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			_, err := lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/gameflow-phase")
			leagueReady = err == nil
			if !leagueReady {
				detail = "League lockfile was found but its API is not responding yet."
			}
		} else {
			source = "riot-client"
			// Check if League LCU endpoints respond anyway
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			_, err := lf.DoRequest(ctx, "GET", "/lol-summoner/v1/current-summoner")
			if err == nil {
				leagueReady = true
			}
		}
	} else {
		detail = checkLcuPaths()
	}

	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"connected":   connected,
		"leagueReady": leagueReady,
		"authSource":  source,
		"detail":      detail,
	})
}

// checkLcuPaths examines known lockfile locations and returns diagnostic info.
func checkLcuPaths() string {
	bases := riotclient.LockfileSearchBases()
	rels := riotclient.LockfileSearchPaths()
	var found []string
	var missing []string
	for _, base := range bases {
		if base == "" {
			continue
		}
		for _, rel := range rels {
			path := filepath.Join(base, rel)
			if _, err := os.Stat(path); err == nil {
				found = append(found, path)
			} else {
				missing = append(missing, path)
			}
		}
	}
	if len(found) > 0 {
		return fmt.Sprintf("Found lockfile at %s but parse failed", strings.Join(found, ", "))
	}
	return fmt.Sprintf("No lockfile found. Checked: %s", strings.Join(missing, ", "))
}

func lcuProfileHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected — launch Riot Client first", http.StatusServiceUnavailable)
		return
	}
	profile, err := lf.FetchLCUProfile(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch LCU profile", http.StatusInternalServerError)
		slog.Error("lcuProfileHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(profile)
}

func lcuLaunchLeagueHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if err := riotclient.LaunchLeague(r.Context()); err != nil {
		httpError(w, "Failed to launch League of Legends", http.StatusInternalServerError)
		slog.Error("lcuLaunchLeagueHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"launched": true})
}

func lcuMatchHistoryHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected — launch League of Legends first", http.StatusServiceUnavailable)
		return
	}
	begin, err := strconv.Atoi(r.URL.Query().Get("begin"))
	if err != nil || begin < 0 {
		begin = 0
	}
	end, err := strconv.Atoi(r.URL.Query().Get("end"))
	if err != nil || end <= begin {
		end = begin + 50
	}
	if end-begin > 50 {
		end = begin + 50
	}
	body, err := lf.FetchLCUMatchHistory(r.Context(), begin, end)
	if err != nil {
		httpError(w, "Failed to fetch match history", http.StatusInternalServerError)
		slog.Error("lcuMatchHistoryHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuGameDetailHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	gameIDStr := r.URL.Query().Get("gameId")
	if gameIDStr == "" {
		httpError(w, "missing gameId param", http.StatusBadRequest)
		return
	}
	gameID, err := strconv.ParseInt(strings.TrimSpace(gameIDStr), 10, 64)
	if err != nil || gameID <= 0 {
		httpError(w, "invalid gameId", http.StatusBadRequest)
		return
	}
	body, err := lf.FetchLCUGameDetail(r.Context(), gameID)
	if err != nil {
		httpError(w, "Failed to fetch game detail", http.StatusInternalServerError)
		slog.Error("lcuGameDetailHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuSkinsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected — launch League of Legends first", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchLCUSkins(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch skin inventory", http.StatusInternalServerError)
		slog.Error("lcuSkinsHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuBackgroundChampionsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected — launch League of Legends first", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchLCUChampions(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch champion catalogue", http.StatusInternalServerError)
		slog.Error("lcuBackgroundChampionsHandler", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuBackgroundSkinsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	championID, err := strconv.Atoi(r.URL.Query().Get("championId"))
	if err != nil || championID <= 0 {
		httpError(w, "championId must be a positive integer", http.StatusBadRequest)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected — launch League of Legends first", http.StatusServiceUnavailable)
		return
	}
	inventory, err := lf.FetchLCUChampionSkins(r.Context(), championID)
	if err != nil {
		httpError(w, "Failed to fetch champion skins", http.StatusInternalServerError)
		slog.Error("lcuBackgroundSkinsHandler", "championID", championID, "error", err)
		return
	}
	catalogue, _, catalogueErr := riotapi.CacheOrFetchLCUAsset("/lol-game-data/assets/v1/skins.json", func() ([]byte, error) {
		return lf.DoRequest(r.Context(), http.MethodGet, "/lol-game-data/assets/v1/skins.json")
	})
	if catalogueErr != nil {
		// Inventory metadata can still contain real asset paths. Never guess a
		// filename when the static catalogue is unavailable.
		slog.Debug("skin asset catalogue unavailable", "error", catalogueErr)
		catalogue = nil
	}
	skins, err := buildProfileBackgroundSkins(inventory, catalogue)
	if err != nil {
		httpError(w, "Failed to read champion skin metadata", http.StatusInternalServerError)
		slog.Error("lcuBackgroundSkinsHandler metadata", "championID", championID, "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(skins)
}

func lcuLootHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchLCULoot(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch loot", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuWalletHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchLCUWallet(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch League wallet", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuHonorHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	honor, err := lf.FetchLCUHonor(r.Context())
	if err != nil {
		httpError(w, "Failed to fetch honor status", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(honor)
}

func lcuApexCutoffsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	queueType := r.URL.Query().Get("queue")
	if queueType == "" {
		queueType = "RANKED_SOLO_5x5"
	}
	cutoffs, err := lf.FetchApexCutoffs(r.Context(), queueType)
	if err != nil {
		httpError(w, "Failed to fetch apex cutoffs", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(cutoffs)
}

func lcuLootRecipesHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchLCULootRecipes(r.Context(), r.URL.Query().Get("lootId"))
	if err != nil {
		httpError(w, strings.TrimSpace(err.Error()), http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuLootCraftHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	var request struct {
		RecipeName string   `json:"recipeName"`
		LootIDs    []string `json:"lootIds"`
		Repeat     int      `json:"repeat"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if request.Repeat == 0 {
		request.Repeat = 1
	}
	body, err := lf.CraftLCULootRecipe(r.Context(), request.RecipeName, request.LootIDs, request.Repeat)
	if err != nil {
		httpError(w, strings.TrimSpace(err.Error()), http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if len(body) == 0 {
		_ = json.NewEncoder(w).Encode(map[string]bool{"crafted": true})
		return
	}
	_, _ = w.Write(body)
}

func lcuDodgeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "ChampSelect") {
		return
	}
	if err := lf.DoDodge(r.Context()); err != nil {
		httpError(w, "Failed to dodge", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"dodged": true})
}

func lcuAppearOfflineHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil || lf.Source != "league" {
		httpError(w, "League chat is not connected", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Offline bool `json:"offline"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if err := lf.SetAppearOffline(r.Context(), body.Offline); err != nil {
		httpError(w, "Failed to set offline status", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuAvailabilityHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil || lf.Source != "league" {
		httpError(w, "League chat is not connected", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Availability string `json:"availability"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	body.Availability = strings.ToLower(strings.TrimSpace(body.Availability))
	allowed := map[string]bool{"chat": true, "away": true, "mobile": true, "offline": true}
	if !allowed[body.Availability] {
		httpError(w, "Availability must be chat, away, mobile, or offline", http.StatusBadRequest)
		return
	}
	if err := lf.SetAvailability(r.Context(), body.Availability); err != nil {
		httpError(w, "Failed to update presence", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuStatusMessageHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if len([]rune(body.Message)) > 255 {
		httpError(w, "Status message must be 255 characters or fewer", http.StatusBadRequest)
		return
	}
	if err := lf.SetStatusMessage(r.Context(), body.Message); err != nil {
		httpError(w, "Failed to set status message", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuProfileBackgroundHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	switch r.Method {
	case http.MethodGet:
		skinID, err := lf.FetchProfileBackground(r.Context())
		if err != nil {
			httpError(w, "Failed to fetch background skin", http.StatusBadGateway)
			return
		}
		resp := map[string]any{"backgroundSkinId": skinID}
		if skinID > 0 {
			champID := skinID / 1000
			if champID <= 0 {
				champID = skinID
			}
			if champBody, assetErr := lf.DoRequest(r.Context(), "GET", fmt.Sprintf("/lol-game-data/assets/v1/champions/%d.json", champID)); assetErr == nil {
				if meta, ok := resolveSkinMetadataByID(champBody, skinID); ok {
					if meta.Name != "" {
						resp["name"] = meta.Name
					}
					if meta.PreviewAssetPath != "" {
						resp["previewAssetPath"] = meta.PreviewAssetPath
					}
					if meta.SplashAssetPath != "" {
						resp["splashAssetPath"] = meta.SplashAssetPath
					}
				}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
		return
	case http.MethodPost:
		var body struct {
			SkinID int `json:"skinId"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			httpError(w, "Invalid request body", http.StatusBadRequest)
			return
		}
		if body.SkinID <= 0 {
			httpError(w, "Choose a valid skin", http.StatusBadRequest)
			return
		}
		if err := lf.SetProfileBackground(r.Context(), body.SkinID); err != nil {
			httpError(w, "Failed to set background", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		return
	}
}

func lcuProfileIconHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		IconID int `json:"iconId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if body.IconID <= 0 {
		httpError(w, "Choose a valid profile icon", http.StatusBadRequest)
		return
	}
	inventory, err := lf.FetchLCUProfileIconInventory(r.Context())
	if err != nil {
		slog.Warn("lcuProfileIconHandler inventory", "iconID", body.IconID, "error", err)
		httpError(w, "League icon ownership could not be verified. Keep League open and refresh the icon library.", http.StatusServiceUnavailable)
		return
	}
	owned := false
	for _, iconID := range inventory.IconIDs {
		if iconID == body.IconID {
			owned = true
			break
		}
	}
	if !owned {
		if inventory.Complete {
			httpError(w, "This profile icon is not owned by the signed-in Riot account.", http.StatusForbidden)
		} else {
			httpError(w, "League returned a limited icon inventory. Refresh after the client finishes signing in.", http.StatusServiceUnavailable)
		}
		return
	}
	if err := lf.SetProfileIcon(r.Context(), body.IconID); err != nil {
		slog.Warn("lcuProfileIconHandler", "iconID", body.IconID, "error", err)
		httpError(w, profileIconActionError(err), http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func profileIconActionError(err error) string {
	message := strings.ToLower(err.Error())
	if detail := lcuErrorDetail(err.Error()); detail != "" {
		return "League rejected this icon: " + detail
	}
	switch {
	case strings.Contains(message, "401"), strings.Contains(message, "403"), strings.Contains(message, "unauthor"):
		return "League rejected the profile icon because the client session is not ready. Keep League open and signed in, then retry."
	case strings.Contains(message, "400"), strings.Contains(message, "not owned"), strings.Contains(message, "unowned"), strings.Contains(message, "inventory"):
		return "League could not apply this icon. Refresh the library and retry while the League client is signed in."
	case strings.Contains(message, "404"), strings.Contains(message, "not found"):
		return "League could not find this profile icon. Refresh the library and try again."
	default:
		return "League rejected the profile icon. Keep League open and signed in, then retry."
	}
}

func lcuErrorDetail(raw string) string {
	start := strings.Index(raw, "{")
	if start < 0 {
		return ""
	}
	var payload struct {
		Message   string `json:"message"`
		ErrorCode string `json:"errorCode"`
	}
	if err := json.Unmarshal([]byte(raw[start:]), &payload); err != nil {
		return ""
	}
	detail := strings.TrimSpace(payload.Message)
	if detail == "" {
		detail = strings.TrimSpace(payload.ErrorCode)
	}
	if detail == "" {
		return ""
	}
	return strings.TrimSpace(strings.Trim(detail, "\\\""))
}

func lcuFriendsHandler(w http.ResponseWriter, r *http.Request) {
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	body, err := lf.FetchLCUFriends(r.Context())
	if err != nil {
		httpError(w, "Could not load League friends", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuAssetProxyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !remoteAssetPathAllowed(r.URL.Path) {
		httpError(w, "Asset path is not allowed", http.StatusNotFound)
		return
	}
	path := r.URL.Path
	lf := riotclient.GetLCULockfile()
	var fetcher func() ([]byte, error)
	if lf != nil {
		fetcher = func() ([]byte, error) {
			return lf.DoRequest(r.Context(), "GET", path)
		}
	}
	body, detectedType, err := riotapi.CacheOrFetchLCUAsset(path, fetcher)
	if err != nil {
		if lf == nil {
			http.Error(w, "LCU not connected", http.StatusServiceUnavailable)
			return
		}
		http.Error(w, "Asset not found", http.StatusNotFound)
		return
	}

	pLower := strings.ToLower(path)
	if detectedType != "" {
		w.Header().Set("Content-Type", detectedType)
	} else if strings.HasSuffix(pLower, ".jpg") || strings.HasSuffix(pLower, ".jpeg") {
		w.Header().Set("Content-Type", "image/jpeg")
	} else if strings.HasSuffix(pLower, ".png") {
		w.Header().Set("Content-Type", "image/png")
	} else if strings.HasSuffix(pLower, ".json") {
		w.Header().Set("Content-Type", "application/json")
	} else if strings.HasSuffix(pLower, ".svg") {
		w.Header().Set("Content-Type", "image/svg+xml")
	}

	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write(body)
}

// lcuProfileIconMetadataHandler exposes the LCU's current icon catalogue
// through the same-origin API. Keeping this behind /api avoids frontend dev
// servers and packaged builds taking different metadata paths.
func lcuProfileIconMetadataHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		http.Error(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, _, err := riotapi.CacheOrFetchLCUAsset("/lol-game-data/assets/v1/summoner-icons.json", func() ([]byte, error) {
		return lf.DoRequest(r.Context(), "GET", "/lol-game-data/assets/v1/summoner-icons.json")
	})
	if err != nil {
		slog.Warn("lcuProfileIconMetadataHandler", "error", err)
		http.Error(w, "Profile icon metadata unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=21600")
	_, _ = w.Write(body)
}

// lcuOwnedProfileIconsHandler returns only profile icons that League reports
// for the signed-in account. Catalogue metadata remains a separate discovery
// source and must never be treated as ownership proof.
func lcuOwnedProfileIconsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		http.Error(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	inventory, err := lf.FetchLCUProfileIconInventory(r.Context())
	if err != nil {
		slog.Warn("lcuOwnedProfileIconsHandler", "error", err)
		http.Error(w, "Profile icon ownership unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(inventory)
}
