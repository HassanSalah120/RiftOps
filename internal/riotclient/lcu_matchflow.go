package riotclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

func (lf *Lockfile) FetchLCUMatchHistory(ctx context.Context, begIdx, endIdx int) ([]byte, error) {
	if begIdx < 0 {
		begIdx = 0
	}
	if endIdx <= begIdx {
		endIdx = begIdx + 30
	}
	if endIdx-begIdx > 50 {
		endIdx = begIdx + 50
	}

	summoner, err := lf.FetchLCUSummoner(ctx)
	if err == nil && summoner != nil && summoner.PUUID != "" {
		path := fmt.Sprintf("/lol-match-history/v1/products/lol/%s/matches?begIndex=%d&endIndex=%d", url.PathEscape(strings.TrimSpace(summoner.PUUID)), begIdx, endIdx)
		body, err := lf.DoRequest(ctx, "GET", path)
		if err == nil && len(body) > 2 {
			return body, nil
		}
	}

	// Fallback to current-summoner endpoint
	path := fmt.Sprintf("/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=%d&endIndex=%d", begIdx, endIdx)
	return lf.DoRequest(ctx, "GET", path)
}

// FetchLCUGameDetail returns full game details (all 10 participants, perks, etc.) by gameId.
func (lf *Lockfile) FetchLCUGameDetail(ctx context.Context, gameID int64) ([]byte, error) {
	if gameID <= 0 {
		return nil, fmt.Errorf("game ID must be positive")
	}
	path := fmt.Sprintf("/lol-match-history/v1/games/%d", gameID)
	return lf.DoRequest(ctx, "GET", path)
}

// FetchLCUSkins returns champion and skin inventory JSON for the local player.
//
// Do not fall back to /lol-game-data/assets/v1/skins.json here. That endpoint
// is a public catalogue and has no account ownership state, so returning it as
// an inventory makes every skin look unowned in the UI. The UI can still use
// the catalogue separately to enrich the inventory response with metadata.

func (lf *Lockfile) AcceptReadyCheck(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-matchmaking/v1/ready-check/accept")
	return err
}

// DeclineReadyCheck declines an active match ready check. The LCU owns the
// timeout/penalty rules; RiftOps only forwards the explicit user action.
func (lf *Lockfile) DeclineReadyCheck(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-matchmaking/v1/ready-check/decline")
	if err == nil {
		return nil
	}
	if !isRetryableLCURouteError(err) {
		return err
	}
	// Older client builds route the same action through the lobby-team-builder
	// service. Keep the primary endpoint first and only fall back on failure.
	_, fallbackErr := lf.DoRequest(ctx, "POST", "/lol-lobby-team-builder/v1/ready-check/decline")
	if fallbackErr == nil {
		return nil
	}
	return err
}

// AutoRequeue starts searching for a match again in the current lobby.
func (lf *Lockfile) AutoRequeue(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-lobby/v2/lobby/matchmaking/search")
	return err
}

// lobbyQueueInfo is the compact queue description served to the UI.
type lobbyQueueInfo struct {
	ID       int    `json:"id"`
	Name     string `json:"name"`
	GameMode string `json:"gameMode,omitempty"`
	Category string `json:"category,omitempty"`
	MapID    int    `json:"mapId,omitempty"`
}

// FetchAvailableQueues returns every game-mode queue the client currently
// allows. Modern clients expose the catalogue with availability flags on
// /lol-game-queues; older builds only offer the lobby available-queues list.
func (lf *Lockfile) FetchAvailableQueues(ctx context.Context) ([]byte, error) {
	if body, err := lf.DoRequest(ctx, "GET", "/lol-game-queues/v1/queues"); err == nil {
		var raw []struct {
			ID           int    `json:"id"`
			Description  string `json:"description"`
			GameMode     string `json:"gameMode"`
			Category     string `json:"category"`
			MapID        int    `json:"mapId"`
			Availability string `json:"queueAvailability"`
		}
		if json.Unmarshal(body, &raw) == nil {
			out := make([]lobbyQueueInfo, 0, len(raw))
			for _, queue := range raw {
				if queue.ID <= 0 || !strings.EqualFold(queue.Availability, "Available") {
					continue
				}
				name := queue.Description
				if name == "" {
					name = queue.GameMode
				}
				out = append(out, lobbyQueueInfo{ID: queue.ID, Name: name, GameMode: queue.GameMode, Category: queue.Category, MapID: queue.MapID})
			}
			if len(out) > 0 {
				return json.Marshal(out)
			}
		}
	}
	if body, err := lf.DoRequest(ctx, "GET", "/lol-lobby/v2/lobby/available-queues"); err == nil {
		return body, nil
	}
	return lf.DoRequest(ctx, "GET", "/lol-lobby/v1/lobby/available-queues")
}

// FetchCurrentLobby returns the active lobby state, including its queue ID.
func (lf *Lockfile) FetchCurrentLobby(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-lobby/v2/lobby")
}

// CreateQueueLobby replaces the current lobby with one for the given queue ID.
// If the client already hosts a lobby, it is removed first so LCU can recreate
// it for the requested mode instead of returning 400.
func (lf *Lockfile) CreateQueueLobby(ctx context.Context, queueID int) error {
	if queueID <= 0 {
		return fmt.Errorf("queue ID must be positive")
	}
	payload := map[string]any{"queueId": queueID}
	if _, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload); err == nil {
		return nil
	} else if !isLobbyExistsError(err) {
		return err
	}
	// Only an explicit "already in lobby" response authorizes replacing the
	// current lobby. Invalid payloads and route errors must never delete it.
	_, _ = lf.DoRequest(ctx, "DELETE", "/lol-lobby/v2/lobby")
	// Small grace period for gameflow to return to None.
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(600 * time.Millisecond):
	}
	_, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload)
	return err
}

// isLobbyExistsError reports whether LCU rejected creation because a lobby
// already exists (400 with "lobby already exists" or similar).
func isLobbyExistsError(err error) bool {
	if err == nil {
		return false
	}
	var lcuErr *LCUError
	if !errors.As(err, &lcuErr) || (lcuErr.StatusCode != http.StatusBadRequest && lcuErr.StatusCode != http.StatusConflict) {
		return false
	}
	msg := strings.ToLower(lcuErr.Detail)
	return strings.Contains(msg, "lobby") &&
		(strings.Contains(msg, "already exists") || strings.Contains(msg, "lobby exists") || strings.Contains(msg, "already in lobby") || strings.Contains(msg, "already in a lobby") || strings.Contains(msg, "already have a lobby"))
}

// CreateCustomLobby creates a custom game lobby for modes whose category is
// "Custom" (e.g. SR Draft Pick Custom, Howling Abyss custom). These queues
// are not matchmade — LCU expects isCustom+customGameLobby instead of queueId.
func (lf *Lockfile) CreateCustomLobby(ctx context.Context, queueID int, gameMode, queueName string, mapID int) error {
	if queueID <= 0 {
		return fmt.Errorf("queue ID must be positive")
	}
	// Preserve the queue catalogue's mode and map. Riot can add event customs
	// whose map/mode cannot be inferred from CLASSIC versus ARAM.
	normalizedMode := strings.ToUpper(strings.TrimSpace(gameMode))
	if normalizedMode == "" {
		normalizedMode = "CLASSIC"
	}
	if mapID <= 0 {
		mapID = 11
		if normalizedMode == "ARAM" || strings.HasPrefix(normalizedMode, "KIWI") {
			mapID = 12
		}
	}
	lobbyName := strings.TrimSpace(queueName)
	if lobbyName == "" {
		lobbyName = fmt.Sprintf("RiftOps Custom %d", queueID)
	}
	if len(lobbyName) > 30 {
		lobbyName = lobbyName[:30]
	}
	payload := map[string]any{
		"customGameLobby": map[string]any{
			"configuration": map[string]any{
				"gameMode":              normalizedMode,
				"gameMutator":           "",
				"gameServerRegion":      "",
				"gameTypeConfig":        map[string]int{"id": 1},
				"mapId":                 mapID,
				"maxPlayerCount":        0,
				"mutators":              map[string]int{"id": 1},
				"spectatorDelayEnabled": false,
				"spectatorPolicy":       "AllAllowed",
				"teamSize":              5,
			},
			"lobbyName":     lobbyName,
			"lobbyPassword": "",
		},
		"isCustom": true,
		"queueId":  queueID,
	}
	if _, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload); err == nil {
		return nil
	} else if !isLobbyExistsError(err) {
		return err
	}
	_, _ = lf.DoRequest(ctx, "DELETE", "/lol-lobby/v2/lobby")
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(600 * time.Millisecond):
	}
	_, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload)
	return err
}

// PracticeToolQueueID is the custom-game queue id modern clients use for the
// Practice Tool ("Multiplayer Practice Tool Custom").
const PracticeToolQueueID = 3140

// CreatePracticeToolLobby opens an offline Practice Tool session for testing.
// Modern clients reject the bare custom-game payload unless the practice queue
// ID accompanies it, so the queue rides along at the top level.
func (lf *Lockfile) CreatePracticeToolLobby(ctx context.Context) error {
	payload := map[string]any{
		"customGameLobby": map[string]any{
			"configuration": map[string]any{
				"gameMode":              "PRACTICETOOL",
				"gameMutator":           "",
				"gameServerRegion":      "",
				"gameTypeConfig":        map[string]int{"id": 1},
				"mapId":                 11,
				"maxPlayerCount":        0,
				"mutators":              map[string]int{"id": 1},
				"spectatorDelayEnabled": false,
				"spectatorPolicy":       "NotAllowed",
				"teamSize":              5,
			},
			"lobbyName":     "RiftOps Practice Tool",
			"lobbyPassword": "",
		},
		"isCustom": true,
		"queueId":  PracticeToolQueueID,
	}
	if _, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload); err == nil {
		return nil
	} else if !isLobbyExistsError(err) {
		return err
	}
	_, _ = lf.DoRequest(ctx, "DELETE", "/lol-lobby/v2/lobby")
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(600 * time.Millisecond):
	}
	_, err := lf.doJSON(ctx, "POST", "/lol-lobby/v2/lobby", payload)
	return err
}

// StopQueue cancels matchmaking for the current lobby.
func (lf *Lockfile) StopQueue(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "DELETE", "/lol-lobby/v2/lobby/matchmaking/search")
	return err
}

// StartCustomGame advances a custom lobby (including Practice Tool) into
// champion select. Custom lobbies use the v1 start-champ-select action rather
// than the v2 matchmaking/search route used by matchmade queues.
func (lf *Lockfile) StartCustomGame(ctx context.Context) error {
	body, err := lf.FetchCurrentLobby(ctx)
	if err != nil {
		return fmt.Errorf("custom lobby is unavailable: %w", err)
	}
	var lobby struct {
		CanStartActivity *bool `json:"canStartActivity"`
		GameConfig       struct {
			IsCustom bool   `json:"isCustom"`
			QueueID  int    `json:"queueId"`
			GameMode string `json:"gameMode"`
		} `json:"gameConfig"`
		IsCustom        bool            `json:"isCustom"`
		CustomGameLobby json.RawMessage `json:"customGameLobby"`
		LocalMember     struct {
			IsLeader             *bool `json:"isLeader"`
			AllowedStartActivity *bool `json:"allowedStartActivity"`
		} `json:"localMember"`
	}
	if err := json.Unmarshal(body, &lobby); err != nil {
		return fmt.Errorf("could not read custom lobby readiness: %w", err)
	}
	isCustom := lobby.IsCustom || lobby.GameConfig.IsCustom || (len(lobby.CustomGameLobby) > 0 && string(lobby.CustomGameLobby) != "null") || lobby.GameConfig.QueueID == PracticeToolQueueID || strings.EqualFold(lobby.GameConfig.GameMode, "PRACTICETOOL")
	if !isCustom {
		return fmt.Errorf("League is currently in a matchmade lobby; create the selected custom lobby first")
	}
	if lobby.LocalMember.IsLeader != nil && !*lobby.LocalMember.IsLeader {
		return fmt.Errorf("only the custom lobby leader can start champion select")
	}
	if lobby.LocalMember.AllowedStartActivity != nil && !*lobby.LocalMember.AllowedStartActivity {
		return fmt.Errorf("only the custom lobby leader can start champion select")
	}
	if lobby.CanStartActivity != nil && !*lobby.CanStartActivity {
		return fmt.Errorf("League reports that the custom lobby is not ready to start yet")
	}
	_, err = lf.DoRequest(ctx, http.MethodPost, "/lol-lobby/v1/lobby/custom/start-champ-select")
	return err
}

// AutoSetRoles sets the preferred primary and secondary roles in a lobby.
func (lf *Lockfile) AutoSetRoles(ctx context.Context, first, second string) error {
	first, second = strings.ToUpper(strings.TrimSpace(first)), strings.ToUpper(strings.TrimSpace(second))
	allowedRoles := map[string]bool{"TOP": true, "JUNGLE": true, "MIDDLE": true, "BOTTOM": true, "UTILITY": true, "FILL": true}
	if !allowedRoles[first] || !allowedRoles[second] {
		return fmt.Errorf("role preferences must be TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY, or FILL")
	}
	if first == second {
		return fmt.Errorf("primary and secondary roles must be different")
	}
	// Tests expect v1 nested first; real LCU v2 now requires flat — try nested
	// first for compatibility, then flat as fallback. Routes v1 then v2 as
	// historically expected by tests.
	payloads := []map[string]any{
		{"positionPreferences": map[string]string{"firstPreference": first, "secondPreference": second}},
		{"positionPreferences": map[string]string{"firstPositionPreference": first, "secondPositionPreference": second}},
		{"firstPreference": first, "secondPreference": second},
		{"firstPositionPreference": first, "secondPositionPreference": second},
	}
	routes := []string{
		"/lol-lobby/v1/lobby/members/localMember/position-preferences",
		"/lol-lobby/v2/lobby/members/localMember/position-preferences",
	}
	var lastErr error
	for _, payload := range payloads {
		for _, route := range routes {
			if _, err := lf.doJSON(ctx, "PUT", route, payload); err == nil {
				return nil
			} else if lastErr = err; !isRetryableLCURouteError(err) {
				return lastErr
			}
		}
	}
	return lastErr
}

// isRetryableLCURouteError reports whether an LCU failure may be resolved by
// trying another route or payload shape (missing route or unsupported schema).
func isRetryableLCURouteError(err error) bool {
	if err == nil {
		return false
	}
	var lcuErr *LCUError
	if !errors.As(err, &lcuErr) {
		return false
	}
	if lcuErr.StatusCode == http.StatusNotFound || lcuErr.StatusCode == http.StatusMethodNotAllowed || lcuErr.StatusCode == http.StatusUnsupportedMediaType {
		return true
	}
	// A few legacy role endpoints return an empty 400 for an unsupported
	// payload shape. Keep that narrow compatibility fallback without treating
	// every LCU 400 as a route mismatch.
	return lcuErr.StatusCode == http.StatusBadRequest && strings.Contains(lcuErr.Path, "position-preferences")
}

// FetchLCULoot returns raw loot inventory JSON for the player (skin shards, essences).

func (lf *Lockfile) GetGameflowPhase(ctx context.Context) (string, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/gameflow-phase")
	if err != nil {
		return "", err
	}
	// Response is a quoted JSON string, e.g. "ChampSelect"
	phase := strings.Trim(string(body), `"`)
	return phase, nil
}

// FetchGameflowSession returns the current gameflow metadata used to identify
// the live queue when lobby state is no longer available.
func (lf *Lockfile) FetchGameflowSession(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/session")
}

// DoDodge asks the current gameflow session to dodge champion select.
func (lf *Lockfile) DoDodge(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-gameflow/v1/session/dodge")
	return err
}

// IsCustomSession checks the current LCU payloads before exposing the
// destructive custom/practice quit action. Normal matchmade games must never
// be terminated through this route.
func (lf *Lockfile) IsCustomSession(ctx context.Context) (bool, error) {
	if lobbyBody, err := lf.FetchCurrentLobby(ctx); err == nil {
		var lobby struct {
			IsCustom   bool `json:"isCustom"`
			GameConfig struct {
				QueueID  int    `json:"queueId"`
				IsCustom bool   `json:"isCustom"`
				GameMode string `json:"gameMode"`
			} `json:"gameConfig"`
			CustomGameLobby json.RawMessage `json:"customGameLobby"`
		}
		if json.Unmarshal(lobbyBody, &lobby) == nil {
			if lobby.IsCustom || lobby.GameConfig.IsCustom || len(lobby.CustomGameLobby) > 0 || lobby.GameConfig.QueueID == PracticeToolQueueID || strings.EqualFold(lobby.GameConfig.GameMode, "PRACTICETOOL") {
				return true, nil
			}
			if lobby.GameConfig.QueueID > 0 {
				return false, nil
			}
		}
	}

	if sessionBody, err := lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/session"); err == nil && json.Valid(sessionBody) {
		queueID, gameMode, custom := GameflowQueueFromSession(sessionBody)
		return custom || queueID == PracticeToolQueueID || strings.EqualFold(gameMode, "PRACTICETOOL"), nil
	}
	return false, fmt.Errorf("could not verify a custom or practice session")
}

// QuitCustomSession leaves only a verified custom/practice session. The LCU
// uses different actions for custom Champion Select, an active custom game,
// and a custom lobby.
func (lf *Lockfile) QuitCustomSession(ctx context.Context, phase string) error {
	custom, err := lf.IsCustomSession(ctx)
	if err != nil {
		return err
	}
	if !custom {
		return fmt.Errorf("current session is not a custom or practice game")
	}
	switch phase {
	case "Lobby":
		_, err = lf.DoRequest(ctx, "DELETE", "/lol-lobby/v2/lobby")
	case "Matchmaking":
		err = lf.StopQueue(ctx)
	case "ChampSelect":
		_, err = lf.DoRequest(ctx, "POST", "/lol-lobby-team-builder/champ-select/v1/session/quit")
	case "GameStart", "Loading", "InProgress", "Reconnect":
		_, err = lf.DoRequest(ctx, "POST", "/lol-gameflow/v1/early-exit")
	default:
		return fmt.Errorf("custom/practice quit is not available during %s", phase)
	}
	return err
}

// SetAppearOffline sets the player's presence to offline (true) or online (false).

func (lf *Lockfile) GetHonorBallot(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-honor-v2/v1/ballot")
}

// HonorPlayer submits one post-game honor vote.
func (lf *Lockfile) HonorPlayer(ctx context.Context, summonerID uint64, puuid, honorType string, gameID uint64) error {
	puuid = strings.TrimSpace(puuid)
	honorType = strings.ToUpper(strings.TrimSpace(honorType))
	if summonerID == 0 || gameID == 0 || puuid == "" {
		return fmt.Errorf("honor player details are incomplete")
	}
	if honorType != "HEART" && honorType != "HONORABLE" && honorType != "SHOTCALLER" && honorType != "GREAT" {
		return fmt.Errorf("honor type is invalid")
	}
	_, err := lf.doJSON(ctx, "POST", "/lol-honor-v2/v1/honor-player", map[string]any{
		"summonerId": summonerID, "puuid": puuid, "gameId": gameID, "honorType": honorType,
	})
	return err
}

// PlayAgain skips the end-of-game screen and returns to the lobby.
func (lf *Lockfile) PlayAgain(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-lobby/v2/play-again")
	return err
}

// GetChampSelectSession returns the current champion select session data.
func (lf *Lockfile) GetChampSelectSession(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-champ-select/v1/session")
}

// ArenaBraveryChampionID is the LCU sentinel used by Arena's Bravery choice.
// It is a special pick only; it is not a valid champion or ban ID.
const ArenaBraveryChampionID = -3

// FetchChampSelectPickable returns the champion ids that the current player
// may pick in the active champion-select session.
func (lf *Lockfile) FetchChampSelectPickable(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-champ-select/v1/pickable-champion-ids")
}

// FetchChampSelectBannable returns the champion ids that may be banned in the
// active champion-select session. Ranked/team-builder sessions have exposed
// this catalogue under several plugins across client patches. Some live Solo
// Queue sessions return only [-1] from the current routes even while League
// allows a real ban, so that sentinel is not a usable catalogue.
func (lf *Lockfile) FetchChampSelectBannable(ctx context.Context) ([]byte, error) {
	var lastErr error
	var sentinel []byte
	for _, route := range []string{
		"/lol-champ-select/v1/bannable-champion-ids",
		"/lol-lobby-team-builder/champ-select/v1/bannable-champion-ids",
		"/lol-champ-select-legacy/v1/bannable-champion-ids",
	} {
		body, err := lf.DoRequest(ctx, "GET", route)
		if err == nil {
			var ids []int
			if json.Unmarshal(body, &ids) == nil && len(ids) == 1 && ids[0] == -1 {
				sentinel = body
				continue
			}
			return body, nil
		}
		lastErr = err
		if !isRetryableLCURouteError(err) {
			break
		}
	}
	if sentinel != nil && (lastErr == nil || isRetryableLCURouteError(lastErr)) {
		return sentinel, nil
	}
	return nil, lastErr
}

// FetchChampSelectSubset returns the live card/subset pool used by Arena and
// rotating ARAM variants. It is intentionally read-only and capability-safe.
func (lf *Lockfile) FetchChampSelectSubset(ctx context.Context) ([]byte, error) {
	var lastErr error
	for _, path := range []string{
		"/lol-lobby-team-builder/champ-select/v1/subset-champion-list",
		"/lol-champ-select/v1/subset-champion-list",
	} {
		body, err := lf.DoRequest(ctx, http.MethodGet, path)
		if err == nil {
			return body, nil
		}
		lastErr = err
		if !isRetryableLCURouteError(err) {
			break
		}
	}
	return nil, lastErr
}

// FetchChampSelectPickOrderSwaps returns the pick-order swap offers and
// requests currently exposed by League for this champion-select session.
func (lf *Lockfile) FetchChampSelectPickOrderSwaps(ctx context.Context) ([]byte, error) {
	return lf.fetchChampSelectSwapList(ctx, "pick-order-swaps")
}

// FetchChampSelectPositionSwaps returns the role/position swap offers and
// requests currently exposed by League for this champion-select session.
func (lf *Lockfile) FetchChampSelectPositionSwaps(ctx context.Context) ([]byte, error) {
	return lf.fetchChampSelectSwapList(ctx, "position-swaps")
}

func champSelectSwapRoutePrefixes() []string {
	return []string{
		"/lol-champ-select/v1/session/",
		"/lol-lobby-team-builder/champ-select/v1/session/",
	}
}

func (lf *Lockfile) fetchChampSelectSwapList(ctx context.Context, routeKind string) ([]byte, error) {
	var lastErr error
	for _, prefix := range champSelectSwapRoutePrefixes() {
		body, err := lf.DoRequest(ctx, "GET", prefix+routeKind)
		if err == nil {
			return body, nil
		}
		lastErr = err
		if !isRetryableLCURouteError(err) {
			break
		}
	}
	return nil, lastErr
}

// UpdateChampSelectSwap performs one of the LCU's explicit swap transitions.
// These endpoints are undocumented by Riot and are only available when the
// current queue and draft phase support the requested swap.
func (lf *Lockfile) UpdateChampSelectSwap(ctx context.Context, kind, action string, id int) error {
	if id < 0 {
		return fmt.Errorf("champion-select swap ID must not be negative")
	}
	var routeKind string
	switch kind {
	case "pick-order":
		routeKind = "pick-order-swaps"
	case "position":
		routeKind = "position-swaps"
	default:
		return fmt.Errorf("unsupported champion-select swap kind")
	}
	switch action {
	case "request", "accept", "cancel", "decline":
	default:
		return fmt.Errorf("unsupported champion-select swap action")
	}
	var lastErr error
	for _, prefix := range champSelectSwapRoutePrefixes() {
		_, err := lf.DoRequest(ctx, "POST", fmt.Sprintf("%s%s/%d/%s", prefix, routeKind, id, action))
		if err == nil {
			return nil
		}
		lastErr = err
		if !isRetryableLCURouteError(err) {
			break
		}
	}
	return lastErr
}

// UpdateChampSelectAction selects or locks a champion-select action. Current
// League clients finalize through PATCH with completed=true. Some older
// clients expose POST /complete instead, so a route-only fallback preserves
// compatibility without retrying a mutation that reached a supported route.
// Arena's Bravery choice is the one supported non-positive sentinel.
func (lf *Lockfile) UpdateChampSelectAction(ctx context.Context, actionID, championID int, completed bool) error {
	// Action IDs start at 0 — the very first pick of a draft is a valid,
	// common target, so only reject clearly impossible negatives.
	if actionID < 0 {
		return fmt.Errorf("champion-select action ID must not be negative")
	}
	if championID <= 0 && championID != ArenaBraveryChampionID {
		return fmt.Errorf("champion ID must be positive or Arena Bravery (-3)")
	}
	payload := map[string]any{"championId": championID}
	if completed {
		payload["completed"] = true
	}
	_, err := lf.doJSON(ctx, "PATCH", fmt.Sprintf("/lol-champ-select/v1/session/actions/%d", actionID), payload)
	if err == nil || !completed || !isRetryableLCURouteError(err) {
		return err
	}
	_, err = lf.DoRequest(ctx, "POST", fmt.Sprintf("/lol-champ-select/v1/session/actions/%d/complete", actionID))
	return err
}

// UpdateChampSelectSelection changes the local player's loadout during the
// finalization phase. Zero values are ignored so callers can update one field
// without accidentally clearing another.
func (lf *Lockfile) UpdateChampSelectSelection(ctx context.Context, spell1ID, spell2ID, skinID int) error {
	payload := make(map[string]any, 3)
	if spell1ID > 0 {
		payload["spell1Id"] = spell1ID
	}
	if spell2ID > 0 {
		payload["spell2Id"] = spell2ID
	}
	if skinID > 0 {
		payload["selectedSkinId"] = skinID
	}
	if len(payload) == 0 {
		return fmt.Errorf("champion-select selection is empty")
	}
	_, err := lf.doJSON(ctx, "PATCH", "/lol-champ-select/v1/session/my-selection", payload)
	return err
}

// FetchChampSelectSkins returns the local player's skin list used by the
// champion-select skin picker. The summoner id is read from the active session
// instead of trusting a client-provided path parameter.
func (lf *Lockfile) FetchChampSelectSkins(ctx context.Context) ([]byte, error) {
	body, err := lf.GetChampSelectSession(ctx)
	if err != nil {
		return nil, err
	}
	var session struct {
		MyTeam []struct {
			CellID     int `json:"cellId"`
			SummonerID int `json:"summonerId"`
		} `json:"myTeam"`
		LocalPlayerCellID int `json:"localPlayerCellId"`
	}
	if err := json.Unmarshal(body, &session); err != nil {
		return nil, fmt.Errorf("parse champion-select session: %w", err)
	}
	for _, member := range session.MyTeam {
		if member.CellID == session.LocalPlayerCellID && member.SummonerID > 0 {
			return lf.DoRequest(ctx, "GET", fmt.Sprintf("/lol-champions/v1/inventories/%d/skins-minimal", member.SummonerID))
		}
	}
	return nil, fmt.Errorf("local champion-select summoner is not ready")
}

// RerollChampSelect consumes an ARAM reroll when the queue supports it.
func (lf *Lockfile) RerollChampSelect(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, "POST", "/lol-champ-select/v1/session/my-selection/reroll")
	return err
}

// SwapBenchChampion swaps an ARAM bench champion into the local selection.
func (lf *Lockfile) SwapBenchChampion(ctx context.Context, championID int) error {
	if championID <= 0 {
		return fmt.Errorf("champion ID must be positive")
	}
	_, err := lf.DoRequest(ctx, "POST", fmt.Sprintf("/lol-champ-select/v1/session/bench/swap/%d", championID))
	return err
}

// FetchRunePages returns the player's editable rune pages.
func (lf *Lockfile) FetchRunePages(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-perks/v1/pages")
}

// FetchRunePerks returns the live perk catalogue, including display metadata
// and slot types used to build a valid editable rune page.
func (lf *Lockfile) FetchRunePerks(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-perks/v1/perks")
}

// FetchRuneStyles returns the live style and slot layout. Keeping this sourced
// from LCU means the editor follows the installed League patch automatically.
func (lf *Lockfile) FetchRuneStyles(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-game-data/assets/v1/perkstyles.json")
}

// CreateRunePage creates a new editable rune page.
func (lf *Lockfile) CreateRunePage(ctx context.Context, payload map[string]any) ([]byte, error) {
	return lf.doJSON(ctx, "POST", "/lol-perks/v1/pages", payload)
}

// UpdateRunePage replaces an editable rune page.
func (lf *Lockfile) UpdateRunePage(ctx context.Context, pageID int, payload map[string]any) error {
	if pageID <= 0 {
		return fmt.Errorf("rune page ID must be positive")
	}
	_, err := lf.doJSON(ctx, "PUT", fmt.Sprintf("/lol-perks/v1/pages/%d", pageID), payload)
	return err
}

// DeleteRunePage removes an editable rune page.
func (lf *Lockfile) DeleteRunePage(ctx context.Context, pageID int) error {
	if pageID <= 0 {
		return fmt.Errorf("rune page ID must be positive")
	}
	_, err := lf.DoRequest(ctx, "DELETE", fmt.Sprintf("/lol-perks/v1/pages/%d", pageID))
	return err
}

// SetCurrentRunePage activates a rune page for the next game.
func (lf *Lockfile) SetCurrentRunePage(ctx context.Context, pageID int) error {
	if pageID <= 0 {
		return fmt.Errorf("rune page ID must be positive")
	}
	payload, err := json.Marshal(pageID)
	if err != nil {
		return err
	}
	_, err = lf.doRequest(ctx, "PUT", "/lol-perks/v1/currentpage", bytes.NewReader(payload))
	return err
}

// FetchLCUFriends returns the League chat friend list. The payload is kept raw
// because Riot adds fields to friend records between client releases.
func (lf *Lockfile) FetchLCUFriends(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, "GET", "/lol-chat/v1/friends")
}

// ClaimEventRewards claims every currently available event-pass reward. Mission
// completion rewards themselves are granted by Riot automatically; the old
// POST /lol-missions/v1/missions/{id} route is not part of current LCU builds.
func (lf *Lockfile) ClaimEventRewards(ctx context.Context) (int, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-event-hub/v1/events")
	if err != nil {
		return 0, err
	}
	var events []struct {
		EventID string `json:"eventId"`
	}
	if err := json.Unmarshal(body, &events); err != nil {
		return 0, fmt.Errorf("decode active events: %w", err)
	}
	claimed := 0
	var firstErr error
	for _, event := range events {
		if event.EventID == "" {
			continue
		}
		eventPath := "/lol-event-hub/v1/events/" + url.PathEscape(event.EventID) + "/reward-track"
		unclaimedBody, err := lf.DoRequest(ctx, "GET", eventPath+"/unclaimed-rewards")
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		var unclaimed struct {
			RewardsCount int `json:"rewardsCount"`
		}
		if err := json.Unmarshal(unclaimedBody, &unclaimed); err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("decode unclaimed rewards for %s: %w", event.EventID, err)
			}
			continue
		}
		if unclaimed.RewardsCount <= 0 {
			continue
		}
		if _, err := lf.DoRequest(ctx, "POST", eventPath+"/claim-all"); err == nil {
			claimed += unclaimed.RewardsCount
		} else if firstErr == nil {
			firstErr = err
		}
	}
	return claimed, firstErr
}

type QoLState struct {
	Phase          string          `json:"phase"`
	Availability   string          `json:"availability"`
	StatusMessage  string          `json:"statusMessage"`
	ProfileIconID  int             `json:"profileIconId"`
	QueueState     string          `json:"queueState"`
	FirstRole      string          `json:"firstRole"`
	SecondRole     string          `json:"secondRole"`
	BackgroundSkin int             `json:"backgroundSkinId"`
	ReadyCheck     json.RawMessage `json:"readyCheck,omitempty"`
	QueueID        int             `json:"queueId,omitempty"`
	IsCustom       bool            `json:"isCustom,omitempty"`
}

// FetchQoLState gathers the small pieces of client state needed to render the
// QoL dashboard accurately. Optional surfaces are allowed to be unavailable
// outside their relevant gameflow phases.
func (lf *Lockfile) FetchQoLState(ctx context.Context) (QoLState, error) {
	phase, err := lf.GetGameflowPhase(ctx)
	if err != nil {
		return QoLState{}, err
	}
	return lf.FetchQoLStateWithPhase(ctx, phase), nil
}

// FetchQoLStateWithPhase gathers optional state after the caller has already
// read gameflow. It avoids a duplicate phase request in consolidated status
// endpoints while preserving FetchQoLState for existing callers.
func (lf *Lockfile) FetchQoLStateWithPhase(ctx context.Context, phase string) QoLState {
	state := QoLState{Phase: phase}
	if phase == "ReadyCheck" {
		if readyBody, readyErr := lf.DoRequest(ctx, "GET", "/lol-matchmaking/v1/ready-check"); readyErr == nil && json.Valid(readyBody) {
			state.ReadyCheck = json.RawMessage(readyBody)
		}
	}

	// These surfaces are independent. Fetch them together so a slow optional
	// plugin cannot make the entire dashboard appear frozen.
	var chatBody, queueBody, lobbyBody, profileBody []byte
	var requests sync.WaitGroup
	fetch := func(path string, destination *[]byte) {
		defer requests.Done()
		body, requestErr := lf.DoRequest(ctx, "GET", path)
		if requestErr == nil {
			*destination = body
		}
	}
	for _, request := range []struct {
		path        string
		destination *[]byte
	}{
		{"/lol-chat/v1/me", &chatBody},
		{"/lol-lobby/v2/lobby/matchmaking/search-state", &queueBody},
		{"/lol-lobby/v2/lobby", &lobbyBody},
		{"/lol-summoner/v1/current-summoner/summoner-profile", &profileBody},
	} {
		requests.Add(1)
		go fetch(request.path, request.destination)
	}
	requests.Wait()

	if len(chatBody) > 0 {
		var chat struct {
			Availability  string `json:"availability"`
			StatusMessage string `json:"statusMessage"`
			Icon          int    `json:"icon"`
		}
		if json.Unmarshal(chatBody, &chat) == nil {
			state.Availability = chat.Availability
			state.StatusMessage = chat.StatusMessage
			state.ProfileIconID = chat.Icon
		}
	}
	if len(queueBody) > 0 {
		state.QueueState = decodeQueueState(queueBody)
	}
	if len(lobbyBody) > 0 {
		var lobby struct {
			IsCustom   bool `json:"isCustom"`
			GameConfig struct {
				QueueID  int    `json:"queueId"`
				IsCustom bool   `json:"isCustom"`
				GameMode string `json:"gameMode"`
			} `json:"gameConfig"`
			CustomGameLobby json.RawMessage `json:"customGameLobby"`
			LocalMember     struct {
				FirstPositionPreference  string `json:"firstPositionPreference"`
				SecondPositionPreference string `json:"secondPositionPreference"`
			} `json:"localMember"`
		}
		if json.Unmarshal(lobbyBody, &lobby) == nil {
			state.QueueID = lobby.GameConfig.QueueID
			state.IsCustom = lobby.IsCustom || lobby.GameConfig.IsCustom || len(lobby.CustomGameLobby) > 0 || state.QueueID == PracticeToolQueueID || strings.EqualFold(lobby.GameConfig.GameMode, "PRACTICETOOL")
			state.FirstRole = lobby.LocalMember.FirstPositionPreference
			state.SecondRole = lobby.LocalMember.SecondPositionPreference
		}
	}
	if len(profileBody) > 0 {
		var profile struct {
			BackgroundSkinID int `json:"backgroundSkinId"`
		}
		if json.Unmarshal(profileBody, &profile) == nil {
			state.BackgroundSkin = profile.BackgroundSkinID
		}
	}
	return state
}

// decodeQueueState keeps the UI useful across League client revisions. The
// search-state endpoint has returned both a JSON string and an object with a
// searchState/queueState field over time, so do not silently lose the value
// when the shape changes.
func decodeQueueState(body []byte) string {
	var text string
	if json.Unmarshal(body, &text) == nil {
		return strings.TrimSpace(text)
	}
	var payload struct {
		SearchState string `json:"searchState"`
		QueueState  string `json:"queueState"`
		State       string `json:"state"`
	}
	if json.Unmarshal(body, &payload) != nil {
		return ""
	}
	for _, value := range []string{payload.SearchState, payload.QueueState, payload.State} {
		if value = strings.TrimSpace(value); value != "" {
			return value
		}
	}
	return ""
}

// findLeagueClient searches known install paths for LeagueClientUx.exe.
