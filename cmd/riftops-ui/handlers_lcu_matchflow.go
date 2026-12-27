package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func requireLCUPhase(w http.ResponseWriter, r *http.Request, lf *riotclient.Lockfile, allowed ...string) bool {
	phase, err := lf.GetGameflowPhase(r.Context())
	if err != nil {
		httpError(w, "Could not determine the current League client phase", http.StatusServiceUnavailable)
		return false
	}
	for _, expected := range allowed {
		if phase == expected {
			return true
		}
	}
	httpError(w, "This action is only available during: "+strings.Join(allowed, ", ")+" (current phase: "+phase+")", http.StatusConflict)
	return false
}

func lcuAutoAcceptHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "ReadyCheck") {
		return
	}
	if err := lf.AcceptReadyCheck(r.Context()); err != nil {
		httpError(w, "Failed to accept ready check", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"accepted": true})
}

func lcuDeclineReadyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "ReadyCheck") {
		return
	}
	if err := lf.DeclineReadyCheck(r.Context()); err != nil {
		httpError(w, "Failed to decline ready check", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"declined": true})
}

func lcuAutoRequeueHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "Lobby") {
		return
	}
	if err := lf.AutoRequeue(r.Context()); err != nil {
		httpError(w, "Failed to start matchmaking", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"requeued": true})
}

func lcuStopQueueHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "Matchmaking") {
		return
	}
	if err := lf.StopQueue(r.Context()); err != nil {
		httpError(w, "Failed to stop matchmaking", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"stopped": true})
}

func lcuQuitCustomHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	phase, err := lf.GetGameflowPhase(r.Context())
	if err != nil {
		httpError(w, "Could not determine the current League phase", http.StatusServiceUnavailable)
		return
	}
	if phase != "Lobby" && phase != "Matchmaking" && phase != "ChampSelect" && phase != "GameStart" && phase != "Loading" && phase != "InProgress" && phase != "Reconnect" {
		httpError(w, "Quit is only available for an active custom or practice session", http.StatusConflict)
		return
	}
	if err := lf.QuitCustomSession(r.Context(), phase); err != nil {
		httpError(w, "Failed to leave the custom or practice session", http.StatusBadGateway)
		slog.Info("custom session quit failed", "phase", phase, "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"quit": true})
}

func lcuAvailableQueuesHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchAvailableQueues(r.Context())
	if err != nil {
		httpError(w, "Game modes are unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

// lcuCreateLobbyHandler opens a lobby for a game-mode queue, or a Practice
// Tool session when practiceTool is set. Practice Tool is intended for safe
// testing of the pick/ban automation without touching real matchmaking.
func lcuCreateLobbyHandler(w http.ResponseWriter, r *http.Request) {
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
		QueueID      int    `json:"queueId"`
		PracticeTool bool   `json:"practiceTool"`
		Category     string `json:"category"`
		GameMode     string `json:"gameMode"`
		QueueName    string `json:"queueName"`
		MapID        int    `json:"mapId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid lobby request", http.StatusBadRequest)
		return
	}
	if !body.PracticeTool && body.QueueID <= 0 {
		httpError(w, "A valid game mode is required", http.StatusBadRequest)
		return
	}
	if locked, lockErr := lf.ClashQueuesLocked(r.Context()); lockErr == nil && locked {
		httpError(w, "Clash has this client locked. Other queues wait until the cup releases it.", http.StatusConflict)
		return
	}
	if !requireLCUPhase(w, r, lf, "None", "Lobby") {
		return
	}
	var err error
	if body.PracticeTool {
		err = lf.CreatePracticeToolLobby(r.Context())
	} else if strings.EqualFold(strings.TrimSpace(body.Category), "Custom") {
		err = lf.CreateCustomLobby(r.Context(), body.QueueID, body.GameMode, body.QueueName, body.MapID)
	} else {
		err = lf.CreateQueueLobby(r.Context(), body.QueueID)
	}
	if err != nil {
		// Surface the LCU's own message so UI can tell "already in lobby" from "queue unavailable".
		msg := strings.TrimSpace(err.Error())
		if msg == "" {
			msg = "That game mode is not available right now. Riot enables queues server-side, so only modes currently open can be created."
		} else if len(msg) > 300 {
			msg = msg[:300]
		}
		httpError(w, msg, http.StatusBadGateway)
		slog.Info("create lobby failed", "queueId", body.QueueID, "practice", body.PracticeTool, "category", body.Category, "gameMode", body.GameMode, "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuCurrentLobbyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.FetchCurrentLobby(r.Context())
	if err != nil {
		var lcuErr *riotclient.LCUError
		if errors.As(err, &lcuErr) && lcuErr.StatusCode == http.StatusNotFound {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte("null"))
			return
		}
		httpError(w, "Lobby is unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuAutoRolesHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		First  string `json:"first"`
		Second string `json:"second"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid body", http.StatusBadRequest)
		return
	}
	allowedRoles := map[string]bool{"TOP": true, "JUNGLE": true, "MIDDLE": true, "BOTTOM": true, "UTILITY": true, "FILL": true}
	body.First = strings.ToUpper(strings.TrimSpace(body.First))
	body.Second = strings.ToUpper(strings.TrimSpace(body.Second))
	if !allowedRoles[body.First] || !allowedRoles[body.Second] {
		httpError(w, "Roles must be TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY, or FILL", http.StatusBadRequest)
		return
	}
	if body.First == body.Second {
		httpError(w, "Primary and secondary roles must be different", http.StatusBadRequest)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "Lobby") {
		return
	}
	if err := lf.AutoSetRoles(r.Context(), body.First, body.Second); err != nil {
		msg := strings.TrimSpace(err.Error())
		if len(msg) > 300 {
			msg = msg[:300]
		}
		if msg == "" {
			msg = "Failed to set position preferences"
		}
		httpError(w, msg, http.StatusInternalServerError)
		slog.Info("auto roles failed", "first", body.First, "second", body.Second, "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuCustomStartHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "Lobby") {
		return
	}
	if err := lf.StartCustomGame(r.Context()); err != nil {
		msg := strings.TrimSpace(err.Error())
		if len(msg) > 300 {
			msg = msg[:300]
		}
		if msg == "" {
			msg = "Failed to start custom game"
		}
		httpError(w, msg, http.StatusBadGateway)
		slog.Info("custom start failed", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuHonorBallotHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.GetHonorBallot(r.Context())
	if err != nil {
		httpError(w, "Failed to get honor ballot", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuHonorPlayerHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "EndOfGame", "PreEndOfGame", "WaitingForStats") {
		return
	}
	var body struct {
		SummonerID uint64 `json:"summonerId"`
		PUUID      string `json:"puuid"`
		GameID     uint64 `json:"gameId"`
		HonorType  string `json:"honorType"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	body.PUUID = strings.TrimSpace(body.PUUID)
	body.HonorType = strings.ToUpper(strings.TrimSpace(body.HonorType))
	if body.SummonerID == 0 || body.GameID == 0 || body.PUUID == "" || body.HonorType == "" {
		httpError(w, "Honor player details are incomplete", http.StatusBadRequest)
		return
	}
	if body.HonorType != "HEART" && body.HonorType != "HONORABLE" && body.HonorType != "SHOTCALLER" && body.HonorType != "GREAT" {
		httpError(w, "Honor type is invalid", http.StatusBadRequest)
		return
	}
	if err := lf.HonorPlayer(r.Context(), body.SummonerID, body.PUUID, body.HonorType, body.GameID); err != nil {
		httpError(w, "Failed to honor player", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuPlayAgainHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	if !requireLCUPhase(w, r, lf, "EndOfGame") {
		return
	}
	if err := lf.PlayAgain(r.Context()); err != nil {
		httpError(w, "Failed to play again", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuClaimEventRewardsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	count, err := lf.ClaimEventRewards(r.Context())
	if err != nil {
		httpError(w, "Failed to claim event rewards", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]int{"claimed": count})
}

func lcuGameflowPhaseHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	phase, err := lf.GetGameflowPhase(r.Context())
	if err != nil {
		httpError(w, "Failed to get gameflow phase", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"phase": phase})
}

func lcuChampSelectHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := lf.GetChampSelectSession(r.Context())
	if err != nil {
		httpError(w, "No active champ select session", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuChampSelectReadHandler(w http.ResponseWriter, r *http.Request, message string, fetch func(*riotclient.Lockfile, context.Context) ([]byte, error)) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	body, err := fetch(lf, r.Context())
	if err != nil {
		httpError(w, message, http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}

func lcuChampSelectPickableHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Pickable champions are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchChampSelectPickable(ctx)
	})
}

func lcuChampSelectBannableHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Bannable champions are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchChampSelectBannable(ctx)
	})
}

func lcuChampSelectSkinsHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Champion-select skins are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchChampSelectSkins(ctx)
	})
}

func lcuChampSelectPickOrderSwapsHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Pick-order swaps are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchChampSelectPickOrderSwaps(ctx)
	})
}

func lcuChampSelectPositionSwapsHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Role swaps are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchChampSelectPositionSwaps(ctx)
	})
}

func champSelectLockfile(w http.ResponseWriter, r *http.Request) *riotclient.Lockfile {
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return nil
	}
	if !requireLCUPhase(w, r, lf, "ChampSelect") {
		return nil
	}
	return lf
}

// validateChampSelectActionPayload catches stale phone/desktop requests before
// they reach the LCU mutation. League's action IDs are the authority; this
// guard only rejects an ID that disappeared/completed or a champion that is
// already occupied by another pick/ban. If an older client returns an unknown
// session shape, the LCU remains the final authority.
func validateChampSelectActionPayload(payload []byte, actionID, championID int) error {
	var session struct {
		QueueID  int    `json:"queueId"`
		GameMode string `json:"gameMode"`
		GameType string `json:"gameType"`
		MapID    int    `json:"mapId"`
		Actions  [][]struct {
			ID         *int   `json:"id"`
			ChampionID int    `json:"championId"`
			Completed  bool   `json:"completed"`
			Type       string `json:"type"`
		} `json:"actions"`
	}
	if err := json.Unmarshal(payload, &session); err != nil {
		return nil
	}
	if len(session.Actions) == 0 {
		return nil
	}
	found := false
	hasArenaMetadata := session.QueueID != 0 || session.MapID != 0 || strings.TrimSpace(session.GameMode) != "" || strings.TrimSpace(session.GameType) != ""
	isArena := session.QueueID == 1700 || session.QueueID == 1710 || session.QueueID == 1750 || session.MapID == 30 ||
		strings.EqualFold(strings.TrimSpace(session.GameMode), "ARENA") || strings.EqualFold(strings.TrimSpace(session.GameMode), "CHERRY") ||
		strings.EqualFold(strings.TrimSpace(session.GameType), "ARENA") || strings.EqualFold(strings.TrimSpace(session.GameType), "CHERRY")
	for _, turn := range session.Actions {
		for _, action := range turn {
			if action.ID == nil {
				continue
			}
			if *action.ID == actionID {
				found = true
				actionType := strings.ToLower(strings.TrimSpace(action.Type))
				if actionType == "champion_pick" || actionType == "championpick" {
					actionType = "pick"
				} else if actionType == "champion_ban" || actionType == "championban" {
					actionType = "ban"
				}
				if actionType != "pick" && actionType != "ban" {
					return fmt.Errorf("champion-select action %d has an unsupported type", actionID)
				}
				if championID == riotclient.ArenaBraveryChampionID && actionType != "pick" {
					return fmt.Errorf("Arena Bravery is only valid for a pick action")
				}
				if championID == riotclient.ArenaBraveryChampionID && hasArenaMetadata && !isArena {
					return fmt.Errorf("Arena Bravery is only valid in an Arena champion-select session")
				}
				if action.Completed {
					return fmt.Errorf("champion-select action %d is already complete", actionID)
				}
				continue
			}
			actionType := strings.ToLower(strings.TrimSpace(action.Type))
			if actionType == "champion_pick" || actionType == "championpick" {
				actionType = "pick"
			} else if actionType == "champion_ban" || actionType == "championban" {
				actionType = "ban"
			}
			if championID > 0 && action.ChampionID == championID && !action.Completed && (actionType == "pick" || actionType == "ban") {
				return fmt.Errorf("champion %d is already occupied by the draft", championID)
			}
		}
	}
	if !found {
		return fmt.Errorf("champion-select action %d is no longer available", actionID)
	}
	return nil
}

func lcuChampSelectActionHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := champSelectLockfile(w, r)
	if lf == nil {
		return
	}
	var body struct {
		ActionID   *int `json:"actionId"`
		ChampionID *int `json:"championId"`
		Completed  bool `json:"completed"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid champion-select action", http.StatusBadRequest)
		return
	}
	if body.ActionID == nil || body.ChampionID == nil {
		httpError(w, "Champion-select actionId and championId are required", http.StatusBadRequest)
		return
	}
	if current, currentErr := lf.GetChampSelectSession(r.Context()); currentErr == nil {
		if validationErr := validateChampSelectActionPayload(current, *body.ActionID, *body.ChampionID); validationErr != nil {
			httpError(w, validationErr.Error(), http.StatusConflict)
			return
		}
	}
	if err := lf.UpdateChampSelectAction(r.Context(), *body.ActionID, *body.ChampionID, body.Completed); err != nil {
		slog.Warn("League rejected champion-select action", "actionID", *body.ActionID, "championID", *body.ChampionID, "completed", body.Completed, "error", err)
		if body.Completed {
			httpError(w, "League did not apply the lock. The turn may have ended or the champion is unavailable.", http.StatusBadGateway)
		} else {
			httpError(w, "League did not apply the hover. The turn may not be open or the champion is unavailable.", http.StatusBadGateway)
		}
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true, "completed": body.Completed})
}

func lcuChampSelectSelectionHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch && r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := champSelectLockfile(w, r)
	if lf == nil {
		return
	}
	var body struct {
		Spell1ID       int `json:"spell1Id"`
		Spell2ID       int `json:"spell2Id"`
		SelectedSkinID int `json:"selectedSkinId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid champion-select selection", http.StatusBadRequest)
		return
	}
	if err := lf.UpdateChampSelectSelection(r.Context(), body.Spell1ID, body.Spell2ID, body.SelectedSkinID); err != nil {
		httpError(w, "League rejected the champion-select loadout", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuChampSelectRerollHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := champSelectLockfile(w, r)
	if lf == nil {
		return
	}
	if err := lf.RerollChampSelect(r.Context()); err != nil {
		httpError(w, "League rejected the reroll", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuChampSelectBenchSwapHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := champSelectLockfile(w, r)
	if lf == nil {
		return
	}
	var body struct {
		ChampionID int `json:"championId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid bench champion", http.StatusBadRequest)
		return
	}
	if err := lf.SwapBenchChampion(r.Context(), body.ChampionID); err != nil {
		httpError(w, "League rejected the bench swap", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuChampSelectSwapHandler(w http.ResponseWriter, r *http.Request, kind string) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := champSelectLockfile(w, r)
	if lf == nil {
		return
	}
	var body struct {
		ID     *int   `json:"id"`
		Action string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid champion-select swap", http.StatusBadRequest)
		return
	}
	if body.ID == nil {
		httpError(w, "Champion-select swap id is required", http.StatusBadRequest)
		return
	}
	if err := lf.UpdateChampSelectSwap(r.Context(), kind, strings.ToLower(strings.TrimSpace(body.Action)), *body.ID); err != nil {
		slog.Warn("League rejected champion-select swap", "kind", kind, "id", *body.ID, "action", body.Action, "error", err)
		httpError(w, "League rejected the swap. It may be unavailable in this queue or the request may have expired.", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuChampSelectPickOrderSwapHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectSwapHandler(w, r, "pick-order")
}

func lcuChampSelectPositionSwapHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectSwapHandler(w, r, "position")
}

func lcuChampSelectRunesHandler(w http.ResponseWriter, r *http.Request) {
	lcuChampSelectReadHandler(w, r, "Rune pages are unavailable", func(lf *riotclient.Lockfile, ctx context.Context) ([]byte, error) {
		return lf.FetchRunePages(ctx)
	})
}

func lcuChampSelectRuneCatalogHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	perks, err := lf.FetchRunePerks(r.Context())
	if err != nil {
		slog.Warn("load rune perk catalogue", "error", err)
		httpError(w, "Rune catalogue is unavailable", http.StatusBadGateway)
		return
	}
	styles, err := lf.FetchRuneStyles(r.Context())
	if err != nil {
		slog.Warn("load rune style catalogue", "error", err)
		httpError(w, "Rune style catalogue is unavailable", http.StatusBadGateway)
		return
	}
	if !json.Valid(perks) || !json.Valid(styles) {
		httpError(w, "League returned an invalid rune catalogue", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]json.RawMessage{
		"perks":  perks,
		"styles": styles,
	})
}

func lcuChampSelectRuneSelectHandler(w http.ResponseWriter, r *http.Request) {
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
		PageID int `json:"pageId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid rune page", http.StatusBadRequest)
		return
	}
	if err := lf.SetCurrentRunePage(r.Context(), body.PageID); err != nil {
		httpError(w, "League rejected the rune page", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func lcuChampSelectRunePageHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodPut && r.Method != http.MethodDelete {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	var payload map[string]any
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httpError(w, "Invalid rune page", http.StatusBadRequest)
		return
	}
	pageID, _ := payload["id"].(float64)
	pageIDInt := int(pageID)
	switch r.Method {
	case http.MethodPost:
		clean, err := validatedRunePagePayload(payload)
		if err != nil {
			httpError(w, err.Error(), http.StatusBadRequest)
			return
		}
		body, err := lf.CreateRunePage(r.Context(), clean)
		if err != nil {
			slog.Warn("create rune page", "error", err)
			httpError(w, "Could not create rune page", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	case http.MethodPut:
		if pageIDInt <= 0 {
			httpError(w, "Rune page ID must be positive", http.StatusBadRequest)
			return
		}
		clean, err := validatedRunePagePayload(payload)
		if err != nil {
			httpError(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err := lf.UpdateRunePage(r.Context(), pageIDInt, clean); err != nil {
			slog.Warn("update rune page", "page_id", pageIDInt, "error", err)
			httpError(w, "Could not save rune page", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
	case http.MethodDelete:
		if pageIDInt <= 0 {
			httpError(w, "Rune page ID must be positive", http.StatusBadRequest)
			return
		}
		if err := lf.DeleteRunePage(r.Context(), pageIDInt); err != nil {
			slog.Warn("delete rune page", "page_id", pageIDInt, "error", err)
			httpError(w, "Could not delete rune page", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
	}
}

func validatedRunePagePayload(payload map[string]any) (map[string]any, error) {
	name, _ := payload["name"].(string)
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 25 {
		return nil, fmt.Errorf("Rune page name must be between 1 and 25 characters")
	}
	primaryStyleID, primaryOK := payload["primaryStyleId"].(float64)
	subStyleID, subOK := payload["subStyleId"].(float64)
	if !primaryOK || !subOK || primaryStyleID <= 0 || subStyleID <= 0 || primaryStyleID == subStyleID {
		return nil, fmt.Errorf("Choose valid primary and secondary rune styles")
	}
	rawPerks, ok := payload["selectedPerkIds"].([]any)
	if !ok || len(rawPerks) != 9 {
		return nil, fmt.Errorf("A rune page must contain exactly 9 perks")
	}
	perkIDs := make([]int, 0, len(rawPerks))
	for _, raw := range rawPerks {
		value, ok := raw.(float64)
		if !ok || value <= 0 || value != float64(int(value)) {
			return nil, fmt.Errorf("Rune page contains an invalid perk")
		}
		perkIDs = append(perkIDs, int(value))
	}
	clean := map[string]any{
		"name":            name,
		"primaryStyleId":  int(primaryStyleID),
		"subStyleId":      int(subStyleID),
		"selectedPerkIds": perkIDs,
	}
	if temporary, ok := payload["isTemporary"].(bool); ok {
		clean["isTemporary"] = temporary
	}
	return clean, nil
}
