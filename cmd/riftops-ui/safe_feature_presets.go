package main

import (
	"encoding/json"
	"fmt"
	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func preparationPresetsHandler(w http.ResponseWriter, r *http.Request) {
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
	if r.Method == http.MethodGet {
		writeSafeJSON(w, store.Snapshot().PreparationPresets[accountKey])
		return
	}
	if r.Method == http.MethodDelete {
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			httpError(w, "Preset id is required", http.StatusBadRequest)
			return
		}
		err := store.Update(func(data *featurestore.Data) error {
			presets := data.PreparationPresets[accountKey]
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
				return fmt.Errorf("preparation preset was not found")
			}
			data.PreparationPresets[accountKey] = filtered
			return nil
		})
		if err != nil {
			httpError(w, "Could not delete preparation preset", http.StatusNotFound)
			return
		}
		writeSafeJSON(w, map[string]bool{"ok": true})
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var preset featurestore.PreparationPreset
	if err := json.NewDecoder(r.Body).Decode(&preset); err != nil {
		httpError(w, "Invalid preparation preset", http.StatusBadRequest)
		return
	}
	preset.ID, preset.Name, preset.AccountKey = strings.TrimSpace(preset.ID), strings.TrimSpace(preset.Name), accountKey
	if preset.ID == "" {
		preset.ID = "prep-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	if len(preset.ID) > 80 || preset.Name == "" || len([]rune(preset.Name)) > 48 || len(preset.ItemIDs) > 6 {
		httpError(w, "Preset name, id, or item list is invalid", http.StatusBadRequest)
		return
	}
	for _, value := range []int{preset.ChampionID, preset.RunePageID, preset.FallbackRunePageID, preset.Spell1ID, preset.Spell2ID} {
		if value < 0 {
			httpError(w, "Preset identifiers must be positive", http.StatusBadRequest)
			return
		}
	}
	if err := store.Update(func(data *featurestore.Data) error {
		presets := data.PreparationPresets[accountKey]
		for index := range presets {
			if presets[index].ID == preset.ID {
				presets[index] = preset
				data.PreparationPresets[accountKey] = presets
				return nil
			}
		}
		data.PreparationPresets[accountKey] = append(presets, preset)
		return nil
	}); err != nil {
		httpError(w, "Could not save preparation preset", http.StatusInternalServerError)
		return
	}
	writeSafeJSON(w, preset)
}

func preparationPresetApplyHandler(w http.ResponseWriter, r *http.Request) {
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
	data := store.Snapshot()
	var selected *featurestore.PreparationPreset
	for _, preset := range data.PreparationPresets[accountKey] {
		if preset.ID == strings.TrimSpace(body.ID) {
			copy := preset
			selected = &copy
			break
		}
	}
	if selected == nil {
		httpError(w, "Preparation preset was not found", http.StatusNotFound)
		return
	}
	if !consumePresetPreview(strings.TrimSpace(body.PreviewID), "preparation", selected.ID, accountKey) {
		httpError(w, "Preview this preset again before applying it", http.StatusConflict)
		return
	}
	result := map[string]string{}
	if selected.RunePageID > 0 {
		if applyErr := lf.SetCurrentRunePage(r.Context(), selected.RunePageID); applyErr != nil {
			result["runePage"] = "failed"
		} else {
			result["runePage"] = "applied"
		}
	}
	if selected.FallbackRunePageID > 0 {
		result["fallbackRunePage"] = "available for fallback pick"
	}
	if selected.Spell1ID > 0 || selected.Spell2ID > 0 {
		if phase, phaseErr := lf.GetGameflowPhase(r.Context()); phaseErr == nil && phase == "ChampSelect" {
			if applyErr := lf.UpdateChampSelectSelection(r.Context(), selected.Spell1ID, selected.Spell2ID, 0); applyErr != nil {
				result["spells"] = "failed"
			} else {
				result["spells"] = "applied"
			}
		} else {
			result["spells"] = "waiting for champion select"
		}
	}
	if len(selected.ItemIDs) > 0 {
		result["items"] = "saved plan; item-set apply is explicit"
	}
	ok, partial := summarizeFieldResults(result)
	writeSafeJSON(w, map[string]any{"ok": ok, "partial": partial, "preset": selected, "results": result})
}

func preparationPresetPreviewHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	store := requireFeatureStore(w)
	lf := safeLCU(w)
	if store == nil || lf == nil {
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
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.ID) == "" {
		httpError(w, "Preset id is required", http.StatusBadRequest)
		return
	}
	var selected *featurestore.PreparationPreset
	for _, preset := range store.Snapshot().PreparationPresets[accountKey] {
		if preset.ID == strings.TrimSpace(body.ID) {
			copy := preset
			selected = &copy
			break
		}
	}
	if selected == nil {
		httpError(w, "Preparation preset was not found", http.StatusNotFound)
		return
	}
	phase, _ := lf.GetGameflowPhase(r.Context())
	grant := newPresetPreview("preparation", selected.ID, accountKey)
	writeSafeJSON(w, map[string]any{
		"previewId": grant.ID, "expiresAt": grant.ExpiresAt, "proposed": selected,
		"current": map[string]any{"gameflowPhase": phase}, "requiresConfirmation": true,
	})
}

func lobbyPresetsHandler(w http.ResponseWriter, r *http.Request) {
	store := requireFeatureStore(w)
	if store == nil {
		return
	}
	if r.Method == http.MethodGet {
		writeSafeJSON(w, store.Snapshot().LobbyPresets)
		return
	}
	if r.Method == http.MethodDelete {
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			httpError(w, "Preset id is required", http.StatusBadRequest)
			return
		}
		if err := store.Update(func(data *featurestore.Data) error {
			filtered := data.LobbyPresets[:0]
			found := false
			for _, preset := range data.LobbyPresets {
				if preset.ID == id {
					found = true
					continue
				}
				filtered = append(filtered, preset)
			}
			if !found {
				return fmt.Errorf("lobby preset was not found")
			}
			data.LobbyPresets = filtered
			return nil
		}); err != nil {
			httpError(w, "Could not delete lobby preset", http.StatusNotFound)
			return
		}
		writeSafeJSON(w, map[string]bool{"ok": true})
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	var preset featurestore.LobbyPreset
	if err := json.NewDecoder(r.Body).Decode(&preset); err != nil {
		httpError(w, "Invalid lobby preset", http.StatusBadRequest)
		return
	}
	preset.ID, preset.Name = strings.TrimSpace(preset.ID), strings.TrimSpace(preset.Name)
	if preset.ID == "" {
		preset.ID = "lobby-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	if len(preset.ID) > 80 || preset.Name == "" || len([]rune(preset.Name)) > 48 || preset.QueueID <= 0 {
		httpError(w, "Lobby preset name, id, and queue are required", http.StatusBadRequest)
		return
	}
	queue, queueErr := findAvailableQueue(r.Context(), lf, preset.QueueID)
	if queueErr != nil {
		httpError(w, "That queue is unavailable for this League patch", http.StatusConflict)
		return
	}
	preset.QueueName, preset.GameMode, preset.MapID = queue.Name, queue.GameMode, queue.MapID
	if err := store.Update(func(data *featurestore.Data) error {
		for index := range data.LobbyPresets {
			if data.LobbyPresets[index].ID == preset.ID {
				data.LobbyPresets[index] = preset
				return nil
			}
		}
		data.LobbyPresets = append(data.LobbyPresets, preset)
		return nil
	}); err != nil {
		httpError(w, "Could not save lobby preset", http.StatusInternalServerError)
		return
	}
	writeSafeJSON(w, preset)
}

func lobbyPresetApplyHandler(w http.ResponseWriter, r *http.Request) {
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
	var body struct {
		ID        string `json:"id"`
		PreviewID string `json:"previewId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.ID) == "" {
		httpError(w, "Preset id is required", http.StatusBadRequest)
		return
	}
	var selected *featurestore.LobbyPreset
	for _, preset := range store.Snapshot().LobbyPresets {
		if preset.ID == strings.TrimSpace(body.ID) {
			copy := preset
			selected = &copy
			break
		}
	}
	if selected == nil {
		httpError(w, "Lobby preset was not found", http.StatusNotFound)
		return
	}
	if selected.QueueID <= 0 {
		httpError(w, "Lobby queue is invalid", http.StatusBadRequest)
		return
	}
	if !consumePresetPreview(strings.TrimSpace(body.PreviewID), "lobby", selected.ID, "") {
		httpError(w, "Preview this preset again before applying it", http.StatusConflict)
		return
	}
	queue, queueErr := findAvailableQueue(r.Context(), lf, selected.QueueID)
	if queueErr != nil {
		httpError(w, "That queue is unavailable for this League patch", http.StatusConflict)
		return
	}
	if err := createAvailableQueueLobby(r.Context(), lf, queue); err != nil {
		httpError(w, "League rejected the lobby preset", http.StatusBadGateway)
		return
	}
	results := map[string]string{"lobby": "created"}
	if selected.FirstRole != "" && selected.SecondRole != "" {
		if err := lf.AutoSetRoles(r.Context(), selected.FirstRole, selected.SecondRole); err != nil {
			results["rolePreferences"] = "unavailable for this queue or League patch"
		} else {
			results["rolePreferences"] = "applied"
		}
	}
	ok, partial := summarizeFieldResults(results)
	writeSafeJSON(w, map[string]any{"ok": ok, "partial": partial, "preset": selected, "results": results})
}

func lobbyPresetPreviewHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	store := requireFeatureStore(w)
	lf := safeLCU(w)
	if store == nil || lf == nil {
		return
	}
	var body struct {
		ID string `json:"id"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.ID) == "" {
		httpError(w, "Preset id is required", http.StatusBadRequest)
		return
	}
	var selected *featurestore.LobbyPreset
	for _, preset := range store.Snapshot().LobbyPresets {
		if preset.ID == strings.TrimSpace(body.ID) {
			copy := preset
			selected = &copy
			break
		}
	}
	if selected == nil {
		httpError(w, "Lobby preset was not found", http.StatusNotFound)
		return
	}
	queue, err := findAvailableQueue(r.Context(), lf, selected.QueueID)
	if err != nil {
		httpError(w, "That queue is unavailable for this League patch", http.StatusConflict)
		return
	}
	current := json.RawMessage(`null`)
	if lobby, lobbyErr := lf.FetchCurrentLobby(r.Context()); lobbyErr == nil && json.Valid(lobby) {
		current = lobby
	}
	proposed := *selected
	proposed.QueueName, proposed.GameMode, proposed.MapID = queue.Name, queue.GameMode, queue.MapID
	grant := newPresetPreview("lobby", selected.ID, "")
	writeSafeJSON(w, map[string]any{"previewId": grant.ID, "expiresAt": grant.ExpiresAt, "current": current, "proposed": proposed, "requiresConfirmation": true})
}
