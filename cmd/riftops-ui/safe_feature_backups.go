package main

import (
	"encoding/json"
	"fmt"
	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"net/http"
	"net/url"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
)

func lcuItemSetsHandler(w http.ResponseWriter, r *http.Request) {
	lf := safeLCU(w)
	if lf == nil {
		return
	}
	summoner, err := lf.FetchLCUSummoner(r.Context())
	if err != nil || summoner == nil {
		httpError(w, "League account is unavailable", http.StatusServiceUnavailable)
		return
	}
	if r.Method == http.MethodGet {
		if r.URL.Query().Get("snapshots") == "1" {
			store := requireFeatureStore(w)
			if store == nil {
				return
			}
			key, keyErr := currentAccountKey(r.Context(), lf)
			if keyErr != nil {
				httpError(w, "The signed-in account is unavailable", http.StatusServiceUnavailable)
				return
			}
			snapshots := store.Snapshot().ItemSetSnapshots[key]
			for index := range snapshots {
				snapshots[index].Payload = nil
			}
			writeSafeJSON(w, snapshots)
			return
		}
		body, fetchErr := lf.FetchItemSets(r.Context(), summoner.SummonerID)
		if fetchErr != nil {
			httpError(w, "League item sets are unavailable", http.StatusBadGateway)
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
	var request struct {
		RollbackID  string                `json:"rollbackId"`
		Name        string                `json:"name"`
		ChampionIDs []string              `json:"championIds"`
		Mode        string                `json:"mode"`
		Map         string                `json:"map"`
		Blocks      []managedItemSetBlock `json:"blocks"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		httpError(w, "Invalid item-set request", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(request.RollbackID) != "" {
		store := requireFeatureStore(w)
		if store == nil {
			return
		}
		key := featurestore.AccountKey(summoner.PUUID)
		var snapshot *featurestore.ItemSetSnapshot
		for _, candidate := range store.Snapshot().ItemSetSnapshots[key] {
			if candidate.ID == strings.TrimSpace(request.RollbackID) {
				copy := candidate
				snapshot = &copy
				break
			}
		}
		if snapshot == nil || !json.Valid(snapshot.Payload) {
			httpError(w, "Item-set rollback snapshot was not found", http.StatusNotFound)
			return
		}
		if err := lf.UpdateItemSets(r.Context(), summoner.SummonerID, snapshot.Payload); err != nil {
			httpError(w, "League rejected the item-set rollback", http.StatusBadGateway)
			return
		}
		writeSafeJSON(w, map[string]any{"ok": true, "rollbackId": snapshot.ID})
		return
	}
	current, err := lf.FetchItemSets(r.Context(), summoner.SummonerID)
	if err != nil {
		httpError(w, "League item sets are unavailable", http.StatusBadGateway)
		return
	}
	encoded, managed, mergeErr := mergeManagedItemSet(current, managedItemSetSpec{Name: request.Name, ChampionIDs: request.ChampionIDs, Mode: request.Mode, Map: request.Map, Blocks: request.Blocks})
	if mergeErr != nil {
		httpError(w, mergeErr.Error(), http.StatusBadRequest)
		return
	}
	// Keep a bounded recovery point before every managed write. The snapshot is
	// local-only and can be used by a future explicit rollback action.
	store := requireFeatureStore(w)
	if store == nil {
		return
	}
	if err := store.Update(func(data *featurestore.Data) error {
		items := append([]featurestore.ItemSetSnapshot{{
			ID: "itemset-" + strconv.FormatInt(time.Now().UnixNano(), 36), AccountKey: featurestore.AccountKey(summoner.PUUID), CreatedAt: time.Now().UTC(), Payload: append(json.RawMessage(nil), current...),
		}}, data.ItemSetSnapshots[featurestore.AccountKey(summoner.PUUID)]...)
		if len(items) > 10 {
			items = items[:10]
		}
		data.ItemSetSnapshots[featurestore.AccountKey(summoner.PUUID)] = items
		return nil
	}); err != nil {
		httpError(w, "Could not create an item-set recovery snapshot; no changes were made", http.StatusInternalServerError)
		return
	}
	if err := lf.UpdateItemSets(r.Context(), summoner.SummonerID, encoded); err != nil {
		httpError(w, "League rejected the managed item set", http.StatusBadGateway)
		return
	}
	writeSafeJSON(w, map[string]any{"ok": true, "itemSet": managed})
}

type settingsBackupPayload struct {
	General json.RawMessage `json:"general"`
	Input   json.RawMessage `json:"input"`
}

func clientSettingsBackupsHandler(w http.ResponseWriter, r *http.Request) {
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
		backups := store.Snapshot().SettingsBackups[accountKey]
		result := make([]featurestore.ClientSettingsBackup, len(backups))
		copy(result, backups)
		for index := range result {
			result[index].Payload = nil
		}
		writeSafeJSON(w, result)
		return
	}
	if r.Method == http.MethodDelete {
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			httpError(w, "Backup id is required", http.StatusBadRequest)
			return
		}
		if err := store.Update(func(data *featurestore.Data) error {
			filtered := data.SettingsBackups[accountKey][:0]
			found := false
			for _, backup := range data.SettingsBackups[accountKey] {
				if backup.ID == id {
					found = true
					continue
				}
				filtered = append(filtered, backup)
			}
			if !found {
				return fmt.Errorf("backup was not found")
			}
			data.SettingsBackups[accountKey] = filtered
			return nil
		}); err != nil {
			httpError(w, "Could not delete settings backup", http.StatusNotFound)
			return
		}
		writeSafeJSON(w, map[string]bool{"ok": true})
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid backup request", http.StatusBadRequest)
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	if body.Name == "" || len([]rune(body.Name)) > 48 {
		httpError(w, "Backup name is invalid", http.StatusBadRequest)
		return
	}
	general, generalErr := lf.FetchGameSettings(r.Context())
	input, inputErr := lf.FetchInputSettings(r.Context())
	if generalErr != nil || inputErr != nil {
		httpError(w, "League settings are unavailable", http.StatusBadGateway)
		return
	}
	backup := featurestore.ClientSettingsBackup{ID: "backup-" + strconv.FormatInt(time.Now().UnixNano(), 36), Name: body.Name, AccountKey: accountKey, CreatedAt: time.Now().UTC(), Payload: mustJSON(settingsBackupPayload{General: general, Input: input})}
	if err := store.Update(func(data *featurestore.Data) error {
		backups := append(data.SettingsBackups[accountKey], backup)
		if len(backups) > 10 {
			backups = backups[len(backups)-10:]
		}
		data.SettingsBackups[accountKey] = backups
		return nil
	}); err != nil {
		httpError(w, "Could not save settings backup", http.StatusInternalServerError)
		return
	}
	backup.Payload = nil
	writeSafeJSON(w, backup)
}

func clientSettingsBackupPreviewHandler(w http.ResponseWriter, r *http.Request) {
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
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Backup id is required", http.StatusBadRequest)
		return
	}
	var backup *featurestore.ClientSettingsBackup
	for _, candidate := range store.Snapshot().SettingsBackups[accountKey] {
		if candidate.ID == strings.TrimSpace(body.ID) {
			copy := candidate
			backup = &copy
			break
		}
	}
	if backup == nil {
		httpError(w, "Settings backup was not found", http.StatusNotFound)
		return
	}
	currentGeneral, generalErr := lf.FetchGameSettings(r.Context())
	currentInput, inputErr := lf.FetchInputSettings(r.Context())
	if generalErr != nil || inputErr != nil {
		httpError(w, "Current League settings are unavailable", http.StatusBadGateway)
		return
	}
	var proposed settingsBackupPayload
	if json.Unmarshal(backup.Payload, &proposed) != nil {
		httpError(w, "Settings backup is invalid", http.StatusBadGateway)
		return
	}
	changes := append(settingsDiffPaths("game", currentGeneral, proposed.General), settingsDiffPaths("input", currentInput, proposed.Input)...)
	sort.Strings(changes)
	changeCount := len(changes)
	if len(changes) > 200 {
		changes = changes[:200]
	}
	redactedBackup := *backup
	redactedBackup.Payload = nil
	writeSafeJSON(w, map[string]any{"backup": redactedBackup, "changes": changes, "changeCount": changeCount, "restoreConfirmation": "RESTORE SETTINGS"})
}

func settingsDiffPaths(prefix string, currentBody, proposedBody []byte) []string {
	var current, proposed any
	if json.Unmarshal(currentBody, &current) != nil || json.Unmarshal(proposedBody, &proposed) != nil {
		return []string{prefix}
	}
	result := make([]string, 0)
	var compare func(string, any, any)
	compare = func(path string, left, right any) {
		leftMap, leftOK := left.(map[string]any)
		rightMap, rightOK := right.(map[string]any)
		if leftOK && rightOK {
			keys := make(map[string]struct{})
			for key := range leftMap {
				keys[key] = struct{}{}
			}
			for key := range rightMap {
				keys[key] = struct{}{}
			}
			for key := range keys {
				next := key
				if path != "" {
					next = path + "." + key
				}
				compare(next, leftMap[key], rightMap[key])
			}
			return
		}
		if !reflect.DeepEqual(left, right) {
			result = append(result, path)
		}
	}
	compare(prefix, current, proposed)
	return result
}

func clientSettingsBackupRestoreHandler(w http.ResponseWriter, r *http.Request) {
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
		ID           string `json:"id"`
		Confirmation string `json:"confirmation"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid restore request", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(body.Confirmation) != "RESTORE SETTINGS" {
		httpError(w, "Type RESTORE SETTINGS to confirm", http.StatusBadRequest)
		return
	}
	var backup *featurestore.ClientSettingsBackup
	for _, candidate := range store.Snapshot().SettingsBackups[accountKey] {
		if candidate.ID == strings.TrimSpace(body.ID) {
			copy := candidate
			backup = &copy
			break
		}
	}
	if backup == nil {
		httpError(w, "Settings backup was not found", http.StatusNotFound)
		return
	}
	currentGeneral, generalErr := lf.FetchGameSettings(r.Context())
	currentInput, inputErr := lf.FetchInputSettings(r.Context())
	if generalErr != nil || inputErr != nil {
		httpError(w, "Current League settings are unavailable", http.StatusBadGateway)
		return
	}
	var payload settingsBackupPayload
	if err := json.Unmarshal(backup.Payload, &payload); err != nil {
		httpError(w, "Settings backup is invalid", http.StatusBadGateway)
		return
	}
	// Keep an automatic recovery point before any restore mutation. If the
	// snapshot cannot be persisted, stop before touching League settings.
	preRestoreName := "Before restoring " + backup.Name
	if runes := []rune(preRestoreName); len(runes) > 48 {
		preRestoreName = string(runes[:48])
	}
	preRestore := featurestore.ClientSettingsBackup{
		ID:         "backup-pre-restore-" + strconv.FormatInt(time.Now().UnixNano(), 36),
		Name:       preRestoreName,
		AccountKey: accountKey,
		CreatedAt:  time.Now().UTC(),
		Payload:    mustJSON(settingsBackupPayload{General: currentGeneral, Input: currentInput}),
	}
	if err := store.Update(func(data *featurestore.Data) error {
		backups := append(data.SettingsBackups[accountKey], preRestore)
		if len(backups) > 10 {
			backups = backups[len(backups)-10:]
		}
		data.SettingsBackups[accountKey] = backups
		return nil
	}); err != nil {
		httpError(w, "Could not create the pre-restore snapshot; no settings were changed", http.StatusInternalServerError)
		return
	}
	rollback := func() error {
		if rollbackErr := lf.PatchGameSettings(r.Context(), currentGeneral); rollbackErr != nil {
			return rollbackErr
		}
		return lf.PatchInputSettings(r.Context(), currentInput)
	}
	if err := lf.PatchGameSettings(r.Context(), payload.General); err != nil {
		if rollbackErr := rollback(); rollbackErr != nil {
			httpError(w, "Could not restore general League settings; the previous settings could not be confirmed", http.StatusBadGateway)
		} else {
			httpError(w, "Could not restore general League settings; previous settings were restored", http.StatusBadGateway)
		}
		return
	}
	if err := lf.PatchInputSettings(r.Context(), payload.Input); err != nil {
		if rollbackErr := rollback(); rollbackErr != nil {
			httpError(w, "Could not restore input settings; the previous settings could not be confirmed", http.StatusBadGateway)
		} else {
			httpError(w, "Could not restore input settings; previous settings were restored", http.StatusBadGateway)
		}
		return
	}
	if err := lf.SaveGameSettings(r.Context()); err != nil {
		if rollbackErr := rollback(); rollbackErr != nil {
			httpError(w, "Could not save restored settings; the previous settings could not be confirmed", http.StatusBadGateway)
		} else {
			httpError(w, "Could not save restored settings; previous settings were restored", http.StatusBadGateway)
		}
		return
	}
	writeSafeJSON(w, map[string]bool{"ok": true})
}

func mustJSON(value any) json.RawMessage { encoded, _ := json.Marshal(value); return encoded }

func containsInt(values []int, wanted int) bool {
	for _, value := range values {
		if value == wanted {
			return true
		}
	}
	return false
}

// openExternalProfileURL is kept server-side so the frontend can only receive
// links for an explicitly entered Riot ID and an allowlisted provider.
func openExternalProfileURL(provider, region, gameName, tagLine string) (string, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	if provider != "opgg" && provider != "u.gg" && provider != "poro" && provider != "aramgg" {
		return "", fmt.Errorf("unsupported profile provider")
	}
	if strings.TrimSpace(gameName) == "" || strings.TrimSpace(tagLine) == "" || strings.TrimSpace(region) == "" {
		return "", fmt.Errorf("region and Riot ID are required")
	}
	name := url.PathEscape(strings.TrimSpace(gameName))
	tag := url.PathEscape(strings.TrimSpace(tagLine))
	switch provider {
	case "opgg":
		return "https://op.gg/lol/summoners/" + url.PathEscape(strings.ToLower(region)) + "/" + name + "-" + tag, nil
	case "u.gg":
		return "https://u.gg/lol/profile/" + url.PathEscape(strings.ToLower(region)) + "/" + name + "-" + tag, nil
	case "poro":
		return "https://poro.gg/summoner/" + url.PathEscape(strings.ToLower(region)) + "/" + name + "-" + tag, nil
	default:
		return "https://www.aramgg.com/summoner/" + url.PathEscape(strings.ToLower(region)) + "/" + name + "-" + tag, nil
	}
}
