package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func writeSafeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(value)
}

// summarizeFieldResults keeps mutation responses honest. A request may have
// applied some fields and skipped or deferred others; callers must not infer
// full success from an unconditional {"ok":true} envelope.
func summarizeFieldResults(results map[string]string) (ok, partial bool) {
	hasIssue, hasSuccess := false, false
	for _, status := range results {
		value := strings.ToLower(strings.TrimSpace(status))
		switch {
		case strings.HasPrefix(value, "failed"), strings.HasPrefix(value, "skipped"), strings.HasPrefix(value, "unavailable"), strings.HasPrefix(value, "waiting"):
			hasIssue = true
		case strings.HasPrefix(value, "applied"), strings.HasPrefix(value, "created"):
			hasSuccess = true
		}
	}
	return !hasIssue, hasIssue && hasSuccess
}

func safeLCU(w http.ResponseWriter) *riotclient.Lockfile {
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "League Client is not connected", http.StatusServiceUnavailable)
	}
	return lf
}

func currentAccountKey(ctx context.Context, lf *riotclient.Lockfile) (string, error) {
	summoner, err := lf.FetchLCUSummoner(ctx)
	if err != nil || summoner == nil || strings.TrimSpace(summoner.PUUID) == "" {
		if err == nil {
			err = fmt.Errorf("current account PUUID is unavailable")
		}
		return "", err
	}
	return featurestore.AccountKey(summoner.PUUID), nil
}

func requireFeatureStore(w http.ResponseWriter) *featurestore.Store {
	if featureData == nil {
		httpError(w, "RiftOps feature storage is unavailable", http.StatusServiceUnavailable)
	}
	return featureData
}

type safeSocialResponse struct {
	Friends        json.RawMessage `json:"friends"`
	FriendRequests json.RawMessage `json:"friendRequests"`
	FriendGroups   json.RawMessage `json:"friendGroups"`
	Lobby          json.RawMessage `json:"lobby,omitempty"`
	ClientRegion   string          `json:"clientRegion,omitempty"`
	ChatConnected  *bool           `json:"chatConnected,omitempty"`
	Warnings       []string        `json:"warnings,omitempty"`
	FetchedAt      time.Time       `json:"fetchedAt"`
}

func lcuSocialHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	friends, err := lf.FetchLCUFriends(ctx)
	friends = bytesTrimSpace(friends)
	if err != nil || !isJSONObjectOrArray(friends) {
		httpError(w, "Could not load League friends", http.StatusServiceUnavailable)
		return
	}
	result := safeSocialResponse{Friends: friends, FetchedAt: time.Now().UTC()}
	if sessionBody, sessionErr := lf.FetchChatSession(ctx); sessionErr == nil {
		var session struct {
			SessionState string `json:"sessionState"`
		}
		if json.Unmarshal(sessionBody, &session) == nil && strings.TrimSpace(session.SessionState) != "" {
			connected := strings.EqualFold(strings.TrimSpace(session.SessionState), "connected")
			result.ChatConnected = &connected
		}
	}
	if regionBody, regionErr := lf.DoRequest(ctx, http.MethodGet, "/riotclient/region-locale"); regionErr == nil {
		var locale struct {
			Region string `json:"region"`
		}
		if json.Unmarshal(regionBody, &locale) == nil {
			result.ClientRegion = riotclient.NormalizeLeagueRegion(locale.Region)
		}
	}
	if requests, requestErr := lf.FetchFriendRequests(ctx); requestErr == nil && isJSONObjectOrArray(requests) {
		result.FriendRequests = requests
	} else {
		// Keep an unavailable endpoint distinct from an empty list. Returning []
		// here would make an offline chat session look like "no pending requests".
		if result.ChatConnected != nil && !*result.ChatConnected {
			result.Warnings = append(result.Warnings, "Friend requests are unavailable while League chat is disconnected")
		} else {
			result.Warnings = append(result.Warnings, "Friend requests could not be loaded right now")
		}
	}
	if groups, groupsErr := lf.FetchFriendGroups(ctx); groupsErr == nil && isJSONObjectOrArray(groups) {
		result.FriendGroups = groups
	} else {
		var lcuErr *riotclient.LCUError
		if errors.As(groupsErr, &lcuErr) && (lcuErr.StatusCode == http.StatusNotFound || lcuErr.StatusCode == http.StatusServiceUnavailable) {
			result.FriendGroups = json.RawMessage(`[]`)
		} else {
			result.Warnings = append(result.Warnings, "Friend folders are unavailable right now")
		}
	}
	if lobby, lobbyErr := lf.FetchCurrentLobby(ctx); lobbyErr == nil && isJSONObjectOrArray(lobby) {
		result.Lobby = lobby
	} else {
		var lcuErr *riotclient.LCUError
		// A 404 or 503 from the lobby endpoint when idle or initializing is
		// normal, not a capability failure. Keep the membership set empty cleanly.
		if errors.As(lobbyErr, &lcuErr) && (lcuErr.StatusCode == http.StatusNotFound || lcuErr.StatusCode == http.StatusServiceUnavailable) {
			result.Lobby = json.RawMessage(`{}`)
		} else {
			result.Warnings = append(result.Warnings, "Lobby membership is unavailable right now")
		}
	}
	writeSafeJSON(w, result)
}

// lcuCapabilitiesHandler is deliberately a small, redacted diagnostic. It
// reports route availability only; it never returns lockfile credentials or
// accepts arbitrary route/method input.
func lcuCapabilitiesHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	patch := fetchGameVersionLabel(ctx, lf)
	statuses := make([]map[string]string, 0, 12)
	appendStatus := func(id, status, detail string) {
		entry := map[string]string{"id": id, "status": status, "patch": patch}
		if detail != "" {
			entry["detail"] = detail
		}
		statuses = append(statuses, entry)
	}
	if _, err := lf.GetGameflowPhase(ctx); err == nil {
		appendStatus("gameflow", "supported", "")
	} else {
		appendStatus("gameflow", "unavailable", "Unavailable for this League patch")
	}
	probes := []struct {
		id    string
		shape byte
		probe func(context.Context) ([]byte, error)
	}{
		{id: "social", shape: '[', probe: lf.FetchLCUFriends},
		{id: "profile-icons", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-game-data/assets/v1/summoner-icons.json")
		}},
		{id: "profile-regalia", shape: '{', probe: lf.FetchProfileRegalia},
		{id: "challenge-profile", shape: '{', probe: lf.FetchChallengeSummary},
		{id: "available-queues", shape: '[', probe: lf.FetchAvailableQueues},
		{id: "custom-bots", shape: 0, probe: lf.FetchCustomBots},
		{id: "arena-augments", shape: '[', probe: lf.FetchArenaAugments},
		{id: "game-settings", shape: '{', probe: lf.FetchGameSettings},
		{id: "input-settings", shape: '{', probe: lf.FetchInputSettings},
		{id: "pending-rewards", shape: 0, probe: lf.FetchPendingRewards},
		{id: "champion-swaps", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-champ-select/v1/session/champion-swaps")
		}},
		{id: "ongoing-swaps", shape: '{', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-champ-select/v1/ongoing-champion-swap")
		}},
		{id: "matchmaking-diagnostics", shape: '{', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-matchmaking/v1/search")
		}},
		{id: "leaver-buster", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-leaver-buster/v1/notifications")
		}},
		{id: "spectator", shape: '{', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-spectator/v1/spectate/config")
		}},
		{id: "custom-games", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-lobby/v1/custom-games")
		}},
		{id: "chat-privacy", shape: 0, probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-chat/v1/player-mutes")
		}},
		{id: "missions", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-missions/v1/missions")
		}},
		{id: "rewards", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-rewards/v1/grants")
		}},
		{id: "mastery", shape: '[', probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-champion-mastery/v1/local-player/champion-mastery")
		}},
		{id: "loadouts-v4", shape: 0, probe: func(ctx context.Context) ([]byte, error) {
			return lf.DoRequest(ctx, http.MethodGet, "/lol-loadouts/v1/loadouts-ready")
		}},
	}
	for _, capability := range probes {
		raw, err := capability.probe(ctx)
		if err != nil {
			var lcuErr *riotclient.LCUError
			detail := "Unavailable for this League patch"
			if errors.As(err, &lcuErr) && lcuErr.StatusCode != http.StatusNotFound && lcuErr.StatusCode != http.StatusMethodNotAllowed {
				detail = "League Client did not make this capability available"
			}
			appendStatus(capability.id, "unavailable", detail)
			continue
		}
		trimmed := bytesTrimSpace(raw)
		if len(trimmed) == 0 || !json.Valid(trimmed) || (capability.shape != 0 && trimmed[0] != capability.shape) {
			appendStatus(capability.id, "changed", "League returned an unexpected response shape")
			continue
		}
		appendStatus(capability.id, "supported", "")
	}
	writeSafeJSON(w, statuses)
}

// fetchGameVersionLabel normalizes the two response shapes used by League's
// patch endpoint. Unknown object shapes stay explicitly unknown instead of
// leaking a serialized JSON object into the UI's patch badge.
func fetchGameVersionLabel(ctx context.Context, lf *riotclient.Lockfile) string {
	raw, err := lf.FetchGameVersion(ctx)
	if err != nil {
		return "unknown"
	}
	return normalizeGameVersionLabel(raw)
}

func normalizeGameVersionLabel(raw []byte) string {
	var value any
	if json.Unmarshal(raw, &value) == nil {
		switch typed := value.(type) {
		case string:
			if patch := strings.TrimSpace(typed); patch != "" {
				return patch
			}
		case map[string]any:
			for _, key := range []string{"gameVersion", "patchline", "version"} {
				if patch := strings.TrimSpace(fmt.Sprint(typed[key])); patch != "" && patch != "<nil>" {
					return patch
				}
			}
		}
	}
	return "unknown"
}

func bytesTrimSpace(value []byte) []byte {
	return []byte(strings.TrimSpace(string(value)))
}

func isJSONObjectOrArray(value []byte) bool {
	trimmed := bytesTrimSpace(value)
	return len(trimmed) > 0 && json.Valid(trimmed) && (trimmed[0] == '[' || trimmed[0] == '{')
}

func isJSONArray(value []byte) bool {
	trimmed := bytesTrimSpace(value)
	return len(trimmed) > 0 && json.Valid(trimmed) && trimmed[0] == '['
}

func lcuFriendRequestActionHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	var body struct {
		PID       string `json:"pid"`
		Action    string `json:"action"`
		Direction string `json:"direction"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid friend request action", http.StatusBadRequest)
		return
	}
	body.PID = strings.TrimSpace(body.PID)
	body.Action = strings.ToLower(strings.TrimSpace(body.Action))
	switch body.Action {
	case "accept":
		direction := body.Direction
		if direction == "" {
			direction = "both"
		}
		if err := lf.UpdateFriendRequest(r.Context(), body.PID, direction); err != nil {
			httpError(w, "League rejected the friend request", http.StatusBadGateway)
			return
		}
	case "decline", "delete", "remove":
		if err := lf.DeleteFriendRequest(r.Context(), body.PID); err != nil {
			httpError(w, "League rejected the friend request removal", http.StatusBadGateway)
			return
		}
	default:
		httpError(w, "Action must be accept, decline, or delete", http.StatusBadRequest)
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func lcuSocialInviteHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	var body struct {
		SummonerIDs []string `json:"summonerIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.SummonerIDs) == 0 {
		httpError(w, "Select at least one friend to invite", http.StatusBadRequest)
		return
	}
	maxTargets := 20
	if remoteRequest(r) {
		maxTargets = 1
	}
	if len(body.SummonerIDs) > maxTargets {
		httpError(w, fmt.Sprintf("You can invite at most %d friend(s) at a time", maxTargets), http.StatusBadRequest)
		return
	}
	clean := make([]string, 0, len(body.SummonerIDs))
	seen := make(map[string]struct{}, len(body.SummonerIDs))
	for _, id := range body.SummonerIDs {
		id = strings.TrimSpace(id)
		parsed, err := strconv.ParseInt(id, 10, 64)
		if err != nil || parsed <= 0 {
			httpError(w, "Summoner IDs must be numeric", http.StatusBadRequest)
			return
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		clean = append(clean, id)
	}
	for index, id := range clean {
		if index > 0 {
			select {
			case <-r.Context().Done():
				return
			case <-time.After(500 * time.Millisecond):
			}
		}
		if err := lf.InviteFriends(r.Context(), []string{id}); err != nil {
			httpError(w, "League rejected one or more lobby invitations", http.StatusBadGateway)
			return
		}
	}
	writeSafeJSON(w, map[string]any{"ok": true, "invited": len(clean)})
}

func profilePresetsHandler(w http.ResponseWriter, r *http.Request) {
	store := requireFeatureStore(w)
	if store == nil {
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	accountKey, err := currentAccountKey(r.Context(), lf)
	if err != nil {
		httpError(w, "The signed-in account is unavailable", http.StatusServiceUnavailable)
		return
	}
	snapshot := store.Snapshot()
	if r.Method == http.MethodGet {
		writeSafeJSON(w, snapshot.ProfilePresets[accountKey])
		return
	}
	if r.Method == http.MethodDelete {
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			httpError(w, "Preset id is required", http.StatusBadRequest)
			return
		}
		if err := store.Update(func(data *featurestore.Data) error {
			presets := data.ProfilePresets[accountKey]
			filtered := presets[:0]
			found := false
			for _, preset := range presets {
				if preset.ID == id {
					found = true
					continue
				}
				filtered = append(filtered, preset)
			}
			if !found {
				return fmt.Errorf("profile preset was not found")
			}
			data.ProfilePresets[accountKey] = filtered
			return nil
		}); err != nil {
			httpError(w, "Could not delete profile preset", http.StatusNotFound)
			return
		}
		writeSafeJSON(w, map[string]bool{"ok": true})
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var preset featurestore.ProfilePreset
	if err := json.NewDecoder(r.Body).Decode(&preset); err != nil {
		httpError(w, "Invalid profile preset", http.StatusBadRequest)
		return
	}
	preset.ID = strings.TrimSpace(preset.ID)
	preset.Name = strings.TrimSpace(preset.Name)
	preset.AccountKey = accountKey
	if preset.ID == "" {
		preset.ID = "profile-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	if len(preset.ID) > 80 || preset.Name == "" || len([]rune(preset.Name)) > 48 || len([]rune(preset.StatusMessage)) > 255 {
		httpError(w, "Preset name, id, or status message is invalid", http.StatusBadRequest)
		return
	}
	if preset.IconID < 0 || preset.BackgroundSkinID < 0 || preset.TitleID < 0 || preset.BannerID < 0 || len(preset.TokenIDs) > 3 || preset.SelectedPrestigeCrest < 0 || len(preset.BannerAccent) > 80 || len(preset.PreferredBannerType) > 80 || len(preset.PreferredCrestType) > 80 {
		httpError(w, "Preset asset ids are invalid", http.StatusBadRequest)
		return
	}
	for _, tokenID := range preset.TokenIDs {
		if tokenID <= 0 {
			httpError(w, "Challenge token ids must be positive", http.StatusBadRequest)
			return
		}
	}
	if err := store.Update(func(data *featurestore.Data) error {
		presets := data.ProfilePresets[accountKey]
		for index := range presets {
			if presets[index].ID == preset.ID {
				presets[index] = preset
				data.ProfilePresets[accountKey] = presets
				return nil
			}
		}
		data.ProfilePresets[accountKey] = append(presets, preset)
		return nil
	}); err != nil {
		httpError(w, "Could not save profile preset", http.StatusInternalServerError)
		return
	}
	writeSafeJSON(w, preset)
}

func profilePresetApplyHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	store := requireFeatureStore(w)
	if store == nil {
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	accountKey, err := currentAccountKey(r.Context(), lf)
	if err != nil {
		httpError(w, "The signed-in account is unavailable", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		ID        string `json:"id"`
		PreviewID string `json:"previewId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.ID) == "" {
		httpError(w, "Preset id is required", http.StatusBadRequest)
		return
	}
	var selected *featurestore.ProfilePreset
	data := store.Snapshot()
	for index := range data.ProfilePresets[accountKey] {
		preset := data.ProfilePresets[accountKey][index]
		if preset.ID == strings.TrimSpace(body.ID) {
			selected = &preset
			break
		}
	}
	if selected == nil {
		httpError(w, "Profile preset was not found", http.StatusNotFound)
		return
	}
	if !consumePresetPreview(strings.TrimSpace(body.PreviewID), "profile", selected.ID, accountKey) {
		httpError(w, "Preview this preset again before applying it", http.StatusConflict)
		return
	}
	result := map[string]string{}
	if selected.IconID > 0 {
		inventory, inventoryErr := lf.FetchLCUProfileIconInventory(r.Context())
		if inventoryErr != nil || !containsInt(inventory.IconIDs, selected.IconID) {
			result["icon"] = "skipped: icon is not verified as owned"
		} else if applyErr := lf.SetProfileIcon(r.Context(), selected.IconID); applyErr != nil {
			result["icon"] = "failed"
		} else {
			result["icon"] = "applied"
		}
	}
	if selected.BackgroundSkinID > 0 {
		if applyErr := lf.SetProfileBackground(r.Context(), selected.BackgroundSkinID); applyErr != nil {
			result["background"] = "failed"
		} else {
			result["background"] = "applied"
		}
	}
	if selected.StatusMessage != "" {
		if applyErr := lf.SetStatusMessage(r.Context(), selected.StatusMessage); applyErr != nil {
			result["statusMessage"] = "failed"
		} else {
			result["statusMessage"] = "applied"
		}
	}
	for field, status := range applyOwnedProfileRegalia(r.Context(), lf, *selected) {
		result[field] = status
	}
	ok, partial := summarizeFieldResults(result)
	writeSafeJSON(w, map[string]any{"ok": ok, "partial": partial, "preset": selected, "results": result})
}

func safePresetPreviewHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	store := requireFeatureStore(w)
	if store == nil {
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	accountKey, err := currentAccountKey(r.Context(), lf)
	if err != nil {
		httpError(w, "The signed-in account is unavailable", http.StatusServiceUnavailable)
		return
	}
	var body struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.ID) == "" {
		httpError(w, "Invalid preview payload", http.StatusBadRequest)
		return
	}
	var proposed *featurestore.ProfilePreset
	for _, preset := range store.Snapshot().ProfilePresets[accountKey] {
		if preset.ID == strings.TrimSpace(body.ID) {
			copy := preset
			proposed = &copy
			break
		}
	}
	if proposed == nil {
		httpError(w, "Profile preset was not found", http.StatusNotFound)
		return
	}
	current, currentErr := lf.FetchLCUProfile(r.Context())
	if currentErr != nil || current == nil || current.Summoner == nil {
		httpError(w, "Current profile is unavailable for this League patch", http.StatusServiceUnavailable)
		return
	}
	currentView := map[string]any{"iconId": 0}
	currentView["iconId"] = current.Summoner.ProfileIconID
	if regalia, regaliaErr := loadProfileRegaliaInventory(r.Context(), lf); regaliaErr == nil {
		currentView["regalia"] = regalia.Current
	}
	grant := newPresetPreview("profile", proposed.ID, accountKey)
	writeSafeJSON(w, map[string]any{"previewId": grant.ID, "expiresAt": grant.ExpiresAt, "current": currentView, "proposed": proposed, "requiresConfirmation": true})
}

func lcuCustomBotsHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	if r.Method == http.MethodGet {
		body, err := lf.FetchCustomBots(r.Context())
		if err != nil {
			httpError(w, "Custom-game bots are unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// Bot mutations are valid only while the current custom lobby is open.
	// Requiring the phase here prevents a stale phone/desktop request from
	// reaching the LCU after the lobby has advanced or ended.
	if !requireLCUPhase(w, r, lf, "Lobby") {
		return
	}
	var body struct {
		ChampionID int    `json:"championId"`
		Difficulty string `json:"difficulty"`
		TeamID     string `json:"teamId"`
		Position   string `json:"position"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid bot payload", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(body.Position) == "" {
		body.Position = "NONE"
	}
	if err := lf.AddCustomBotAtPosition(r.Context(), body.ChampionID, body.Difficulty, body.TeamID, body.Position); err != nil {
		httpError(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func lcuCustomBotsAddHandler(w http.ResponseWriter, r *http.Request) { lcuCustomBotsHandler(w, r) }

func lcuProfileCustomizationHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	metadata, metadataErr := lf.DoRequest(r.Context(), http.MethodGet, "/lol-game-data/assets/v1/summoner-icons.json")
	inventory, inventoryErr := lf.FetchLCUProfileIconInventory(r.Context())
	if metadataErr != nil || inventoryErr != nil || !isJSONArray(metadata) {
		httpError(w, "Profile customization is unavailable for this League patch", http.StatusServiceUnavailable)
		return
	}
	writeSafeJSON(w, map[string]any{"icons": json.RawMessage(metadata), "ownedIconIds": inventory.IconIDs, "ownershipComplete": inventory.Complete})
}

func lcuProfileRegaliaHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	if r.Method == http.MethodGet {
		inventory, err := loadProfileRegaliaInventory(r.Context(), lf)
		if err != nil {
			httpError(w, "Profile regalia is unavailable for this League patch", http.StatusServiceUnavailable)
			return
		}
		writeSafeJSON(w, inventory)
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var request featurestore.ProfilePreset
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		httpError(w, "Invalid profile-regalia selection", http.StatusBadRequest)
		return
	}
	results := applyOwnedProfileRegalia(r.Context(), lf, request)
	if len(results) == 0 {
		httpError(w, "Select an owned title, token, banner, or crest", http.StatusBadRequest)
		return
	}
	ok, partial := summarizeFieldResults(results)
	writeSafeJSON(w, map[string]any{"ok": ok, "partial": partial, "results": results})
}

func lcuChampSelectMuteHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	if !requireLCUPhase(w, r, lf, "ChampSelect") {
		return
	}
	var body struct {
		PUUID string `json:"puuid"`
		Muted *bool  `json:"muted,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid mute payload", http.StatusBadRequest)
		return
	}
	payload := map[string]any{"puuid": strings.TrimSpace(body.PUUID)}
	if body.Muted != nil {
		payload["muted"] = *body.Muted
	}
	if err := lf.TogglePlayerMuted(r.Context(), payload); err != nil {
		httpError(w, "League rejected the mute action", http.StatusBadGateway)
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func lcuBalanceCatalogHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	augments, augmentErr := lf.FetchArenaAugments(r.Context())
	trimmedAugments := bytesTrimSpace(augments)
	if augmentErr != nil || len(trimmedAugments) == 0 || !json.Valid(trimmedAugments) || trimmedAugments[0] != '[' {
		httpError(w, "Arena augment catalogue is unavailable for this League patch", http.StatusServiceUnavailable)
		return
	}
	patch := fetchGameVersionLabel(r.Context(), lf)
	writeSafeJSON(w, map[string]any{
		"patch": patch, "arenaAugments": json.RawMessage(trimmedAugments),
		"arenaStatus": "supported", "aramBalance": []any{},
		"aramStatus": "unavailable", "aramDetail": "League does not expose an owned local ARAM balance catalogue on this patch",
	})
}

func lcuReplayHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	gameID := strings.TrimSpace(r.URL.Query().Get("gameId"))
	if gameID == "" {
		var body struct {
			GameID string `json:"gameId"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		gameID = strings.TrimSpace(body.GameID)
	}
	if parsed, err := strconv.ParseInt(gameID, 10, 64); err != nil || parsed <= 0 {
		httpError(w, "gameId must be a positive integer", http.StatusBadRequest)
		return
	}
	switch r.Method {
	case http.MethodGet:
		body, err := lf.FetchReplayMetadata(r.Context(), gameID)
		if err != nil {
			writeSafeJSON(w, replayStatusResponse{GameID: func() int64 { value, _ := strconv.ParseInt(gameID, 10, 64); return value }(), Status: "unavailable", Error: "Replay is unavailable or expired"})
			return
		}
		status, _ := normalizeReplayMetadata(gameID, body)
		writeSafeJSON(w, status)
	case http.MethodPost:
		action := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("action")))
		var err error
		if action == "download" {
			err = lf.DownloadReplay(r.Context(), gameID)
		} else if action == "watch" {
			if phase, phaseErr := lf.GetGameflowPhase(r.Context()); phaseErr != nil || phase != "None" && phase != "Lobby" {
				httpError(w, "Watch is only available while League is idle", http.StatusConflict)
				return
			}
			// Revalidate availability immediately before opening the replay. A
			// match can expire or be removed between the list refresh and this
			// action; never tell the client that Watch succeeded in that case.
			metadata, metadataErr := lf.FetchReplayMetadata(r.Context(), gameID)
			status, valid := normalizeReplayMetadata(gameID, metadata)
			if metadataErr != nil || !valid || status.Status != "ready" {
				httpError(w, "Replay is no longer available", http.StatusConflict)
				return
			}
			err = lf.WatchReplay(r.Context(), gameID)
		} else {
			httpError(w, "action must be download or watch", http.StatusBadRequest)
			return
		}
		if err != nil {
			httpError(w, "League rejected the replay action", http.StatusBadGateway)
			return
		}
		writeSafeJSON(w, map[string]any{"ok": true, "gameId": gameID, "action": action})
	default:
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func replayRouteAlias(w http.ResponseWriter, r *http.Request, action string) {
	query := r.URL.Query()
	query.Set("action", action)
	r.URL.RawQuery = query.Encode()
	lcuReplayHandler(w, r)
}

func lcuReplayStatusHandler(w http.ResponseWriter, r *http.Request) { replayRouteAlias(w, r, "") }
func lcuReplayDownloadHandler(w http.ResponseWriter, r *http.Request) {
	replayRouteAlias(w, r, "download")
}
func lcuReplayWatchHandler(w http.ResponseWriter, r *http.Request) { replayRouteAlias(w, r, "watch") }

func lcuGameSettingsHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	if r.Method == http.MethodGet {
		general, generalErr := lf.FetchGameSettings(r.Context())
		input, inputErr := lf.FetchInputSettings(r.Context())
		if generalErr != nil || inputErr != nil {
			httpError(w, "League settings are unavailable", http.StatusBadGateway)
			return
		}
		writeSafeJSON(w, map[string]json.RawMessage{"general": general, "input": input})
		return
	}
	if r.Method != http.MethodPatch {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		General json.RawMessage `json:"general"`
		Input   json.RawMessage `json:"input"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid settings backup", http.StatusBadRequest)
		return
	}
	if len(body.General) == 0 && len(body.Input) == 0 {
		httpError(w, "At least one settings section is required", http.StatusBadRequest)
		return
	}
	if len(body.General) > 0 {
		if err := lf.PatchGameSettings(r.Context(), body.General); err != nil {
			httpError(w, "Could not restore general League settings", http.StatusBadGateway)
			return
		}
	}
	if len(body.Input) > 0 {
		if err := lf.PatchInputSettings(r.Context(), body.Input); err != nil {
			httpError(w, "Could not restore League input settings", http.StatusBadGateway)
			return
		}
	}
	if err := lf.SaveGameSettings(r.Context()); err != nil {
		httpError(w, "Could not save restored League settings", http.StatusBadGateway)
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func lcuPendingRewardsHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	if r.Method == http.MethodGet {
		body, err := lf.FetchPendingRewards(r.Context())
		if err != nil {
			httpError(w, "Pending rewards are unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		GrantID       string   `json:"grantId"`
		RewardGroupID string   `json:"rewardGroupId"`
		Selections    []string `json:"selections"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid reward selection", http.StatusBadRequest)
		return
	}
	pending, pendingErr := lf.FetchPendingRewards(r.Context())
	if pendingErr != nil || !rewardSelectionPresent(pending, body.GrantID, body.RewardGroupID, body.Selections) {
		httpError(w, "Reward selection is no longer available", http.StatusConflict)
		return
	}
	if err := lf.SelectReward(r.Context(), body.GrantID, body.RewardGroupID, body.Selections); err != nil {
		httpError(w, "League rejected the reward selection", http.StatusBadGateway)
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func rewardSelectionPresent(body []byte, grantID, groupID string, selections []string) bool {
	grantID, groupID = strings.TrimSpace(grantID), strings.TrimSpace(groupID)
	if grantID == "" || groupID == "" || len(selections) == 0 || !json.Valid(body) {
		return false
	}
	wanted := make(map[string]bool, len(selections))
	for _, selection := range selections {
		selection = strings.TrimSpace(selection)
		if selection == "" {
			return false
		}
		wanted[selection] = false
	}
	var root any
	if json.Unmarshal(body, &root) != nil {
		return false
	}
	var visit func(any, string, string)
	visit = func(value any, inheritedGrant, inheritedGroup string) {
		switch current := value.(type) {
		case []any:
			for _, child := range current {
				visit(child, inheritedGrant, inheritedGroup)
			}
		case map[string]any:
			localGrant, localGroup := inheritedGrant, inheritedGroup
			for _, key := range []string{"grantId", "grantID"} {
				if candidate := strings.TrimSpace(fmt.Sprint(current[key])); candidate != "" && candidate != "<nil>" {
					localGrant = candidate
				}
			}
			for _, key := range []string{"rewardGroupId", "rewardGroupID", "groupId", "groupID"} {
				if candidate := strings.TrimSpace(fmt.Sprint(current[key])); candidate != "" && candidate != "<nil>" {
					localGroup = candidate
				}
			}
			if localGrant == "" {
				if _, hasGroups := current["rewardGroups"]; hasGroups {
					if candidate := strings.TrimSpace(fmt.Sprint(current["id"])); candidate != "" && candidate != "<nil>" {
						localGrant = candidate
					}
				}
			}
			if localGrant == grantID && localGroup == groupID {
				for _, key := range []string{"id", "rewardId", "rewardID", "itemId", "itemID"} {
					candidate := strings.TrimSpace(fmt.Sprint(current[key]))
					if _, ok := wanted[candidate]; ok {
						wanted[candidate] = true
					}
				}
			}
			for _, child := range current {
				visit(child, localGrant, localGroup)
			}
		}
	}
	visit(root, "", "")
	for _, found := range wanted {
		if !found {
			return false
		}
	}
	return true
}
