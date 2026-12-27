package main

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/qol"
	"github.com/HassanSalah120/RiftOps/internal/riotapi"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func mergeQoLPreferences(current qol.Preferences, patch map[string]json.RawMessage) (qol.Preferences, error) {
	decode := func(key string, target any) error {
		raw, ok := patch[key]
		if !ok {
			return nil
		}
		return json.Unmarshal(raw, target)
	}
	if err := decode("autoAccept", &current.AutoAccept); err != nil {
		return current, err
	}
	if err := decode("autoAcceptDelaySeconds", &current.AutoAcceptDelaySeconds); err != nil {
		return current, err
	}
	if err := decode("autoAcceptRandomDelay", &current.AutoAcceptRandomDelay); err != nil {
		return current, err
	}
	if err := decode("autoPlayAgain", &current.AutoPlayAgain); err != nil {
		return current, err
	}
	if err := decode("autoHonor", &current.AutoHonor); err != nil {
		return current, err
	}
	if err := decode("autoStartQueue", &current.AutoStartQueue); err != nil {
		return current, err
	}
	if err := decode("autoClaimRewards", &current.AutoClaimRewards); err != nil {
		return current, err
	}
	if err := decode("grindMode", &current.GrindMode); err != nil {
		return current, err
	}
	if err := decode("rolePresets", &current.RolePresets); err != nil {
		return current, err
	}
	if raw, ok := patch["playFlow"]; ok {
		if err := mergePlayFlowPreferences(&current, raw); err != nil {
			return current, err
		}
	}
	if current.AutoAcceptDelaySeconds < 0 {
		current.AutoAcceptDelaySeconds = 0
	} else if current.AutoAcceptDelaySeconds > qol.MaxAutoAcceptDelaySeconds {
		current.AutoAcceptDelaySeconds = qol.MaxAutoAcceptDelaySeconds
	}
	if current.PlayFlow != nil {
		// Root QoL controls remain the background worker's source of truth. Keep
		// the mirrored Play & Queue view in sync when QoLPanel updates one of
		// those fields without sending a playFlow patch.
		if _, hasPlayFlow := patch["playFlow"]; !hasPlayFlow {
			flow := *current.PlayFlow
			flow.AutoAccept = current.AutoAccept
			flow.AutoAcceptDelaySeconds = current.AutoAcceptDelaySeconds
			flow.AutoAcceptRandomDelay = current.AutoAcceptRandomDelay
			flow.AutoQueue = current.AutoStartQueue
			normalized, err := qol.NormalizePlayFlowPreferences(flow)
			if err != nil {
				return current, err
			}
			current.PlayFlow = &normalized
		} else {
			// A Play & Queue update also feeds the background worker's shared
			// fields so there is only one visible editor for match-flow behavior.
			flow := *current.PlayFlow
			var flowPatch map[string]json.RawMessage
			_ = json.Unmarshal(patch["playFlow"], &flowPatch)
			if _, present := flowPatch["autoAccept"]; !present {
				flow.AutoAccept = current.AutoAccept
			}
			if _, present := flowPatch["autoAcceptDelaySeconds"]; !present {
				flow.AutoAcceptDelaySeconds = current.AutoAcceptDelaySeconds
			}
			if _, present := flowPatch["autoAcceptRandomDelay"]; !present {
				flow.AutoAcceptRandomDelay = current.AutoAcceptRandomDelay
			}
			if _, present := flowPatch["autoQueue"]; !present {
				flow.AutoQueue = current.AutoStartQueue
			}
			normalized, err := qol.NormalizePlayFlowPreferences(flow)
			if err != nil {
				return current, err
			}
			current.PlayFlow = &normalized
			flow = normalized
			current.AutoAccept = flow.AutoAccept
			current.AutoAcceptDelaySeconds = flow.AutoAcceptDelaySeconds
			current.AutoAcceptRandomDelay = flow.AutoAcceptRandomDelay
			current.AutoStartQueue = flow.AutoQueue
		}
	}
	return current, nil
}

func mergePlayFlowPreferences(current *qol.Preferences, raw json.RawMessage) error {
	if current == nil {
		return fmt.Errorf("playFlow preferences are unavailable")
	}
	var patch map[string]json.RawMessage
	if err := json.Unmarshal(raw, &patch); err != nil || patch == nil {
		return fmt.Errorf("playFlow preferences must be an object")
	}
	known := map[string]bool{
		"primaryRole": true, "secondaryRole": true,
		"pickChampionId": true, "fallbackPickChampionId": true,
		"banChampionId": true, "fallbackBanChampionId": true,
		"pickRunePageId": true, "fallbackPickRunePageId": true,
		"pickTimingMode": true, "pickTimingSeconds": true,
		"banTimingMode": true, "banTimingSeconds": true,
		"selectedQueue": true, "autoRoles": true, "autoQueue": true,
		"autoAccept": true, "autoAcceptDelaySeconds": true,
		"autoAcceptRandomDelay": true, "autoBan": true, "autoPick": true, "roleAwarePicks": true, "rolePickPlans": true, "autoPickOrderToLast": true, "autoPickOrderTarget": true,
		"instantLock": true, "autoRoleQuestLoadout": true, "arenaBraveryPick": true,
		"arenaPickPriority": true, "aramChampionPriority": true,
	}
	for key := range patch {
		if !known[key] {
			return fmt.Errorf("unsupported playFlow preference %q", key)
		}
	}
	flow := qol.DefaultPlayFlowPreferences()
	if current.PlayFlow != nil {
		flow = *current.PlayFlow
	}
	decode := func(key string, target any) error {
		value, ok := patch[key]
		if !ok {
			return nil
		}
		return json.Unmarshal(value, target)
	}
	fields := []struct {
		key    string
		target any
	}{
		{"primaryRole", &flow.PrimaryRole}, {"secondaryRole", &flow.SecondaryRole},
		{"pickChampionId", &flow.PickChampionID}, {"fallbackPickChampionId", &flow.FallbackPickChampionID},
		{"banChampionId", &flow.BanChampionID}, {"fallbackBanChampionId", &flow.FallbackBanChampionID},
		{"pickRunePageId", &flow.PickRunePageID}, {"fallbackPickRunePageId", &flow.FallbackPickRunePageID},
		{"pickTimingMode", &flow.PickTimingMode}, {"pickTimingSeconds", &flow.PickTimingSeconds},
		{"banTimingMode", &flow.BanTimingMode}, {"banTimingSeconds", &flow.BanTimingSeconds},
		{"selectedQueue", &flow.SelectedQueue}, {"autoRoles", &flow.AutoRoles}, {"autoQueue", &flow.AutoQueue},
		{"autoAccept", &flow.AutoAccept}, {"autoAcceptDelaySeconds", &flow.AutoAcceptDelaySeconds},
		{"autoAcceptRandomDelay", &flow.AutoAcceptRandomDelay}, {"autoBan", &flow.AutoBan}, {"autoPick", &flow.AutoPick}, {"roleAwarePicks", &flow.RoleAwarePicks}, {"autoPickOrderToLast", &flow.AutoPickOrderToLast}, {"autoPickOrderTarget", &flow.AutoPickOrderTarget},
		{"instantLock", &flow.InstantLock}, {"autoRoleQuestLoadout", &flow.AutoRoleQuestLoadout}, {"arenaBraveryPick", &flow.ArenaBraveryPick},
		{"arenaPickPriority", &flow.ArenaPickPriority}, {"aramChampionPriority", &flow.ARAMChampionPriority},
	}
	for _, field := range fields {
		if err := decode(field.key, field.target); err != nil {
			return fmt.Errorf("invalid playFlow preference %q: %w", field.key, err)
		}
	}
	// Old clients only know the ArenaBraveryPick switch. Rebuild the ordered
	// priority only when that legacy field is explicitly patched and the new
	// editor was not supplied in the same request.
	if _, legacyPatched := patch["arenaBraveryPick"]; legacyPatched {
		if _, orderedPatched := patch["arenaPickPriority"]; !orderedPatched {
			flow.ArenaPickPriority = nil
		}
	}
	if encodedPlans, ok := patch["rolePickPlans"]; ok {
		var planPatch map[string]json.RawMessage
		if err := json.Unmarshal(encodedPlans, &planPatch); err != nil || planPatch == nil {
			return fmt.Errorf("invalid playFlow preference %q: must be an object", "rolePickPlans")
		}
		plans := make(map[string]qol.RolePickPlan, len(flow.RolePickPlans)+len(planPatch))
		for role, plan := range flow.RolePickPlans {
			plans[role] = plan
		}
		for role, encodedPlan := range planPatch {
			var plan qol.RolePickPlan
			if err := json.Unmarshal(encodedPlan, &plan); err != nil {
				return fmt.Errorf("invalid role pick plan %q: %w", role, err)
			}
			plans[role] = plan
		}
		flow.RolePickPlans = plans
	}
	normalized, err := qol.NormalizePlayFlowPreferences(flow)
	if err != nil {
		return err
	}
	current.PlayFlow = &normalized
	return nil
}

func qolPreferencesHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		_ = json.NewEncoder(w).Encode(qolManager.Preferences())
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var patch map[string]json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		httpError(w, "Invalid QoL preferences", http.StatusBadRequest)
		return
	}
	// Merge and persist under one lock so two quick switch changes cannot read
	// the same old snapshot and overwrite each other's fields.
	qolPreferencesMu.Lock()
	defer qolPreferencesMu.Unlock()
	preferences, err := mergeQoLPreferences(qolManager.Preferences(), patch)
	if err != nil {
		httpError(w, "Invalid QoL preferences", http.StatusBadRequest)
		return
	}
	if err := qolManager.Update(preferences); err != nil {
		slog.Error("qolPreferencesHandler", "error", err)
		httpError(w, "Failed to save QoL preferences", http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(preferences)
}

func qolStateHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "League client is not connected", http.StatusServiceUnavailable)
		return
	}
	state, err := lf.FetchQoLState(r.Context())
	if err != nil {
		httpError(w, "League client is not ready", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(state)
}

func lcuHealthHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"connected": false, "latencyMs": 0, "uptime": 0, "memoryMB": 0, "cpuPercent": 0,
		})
		return
	}
	// Measure LCU latency
	start := time.Now()
	_, err := lf.DoRequest(r.Context(), "GET", "/lol-gameflow/v1/gameflow-phase")
	latency := time.Since(start).Milliseconds()
	if err != nil {
		latency = 0
	}
	// Get LeagueClient process info (uptime + memory)
	pinfo := riotclient.GetLeagueProcessInfo()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"connected":  true,
		"latencyMs":  latency,
		"uptime":     pinfo.UptimeSec,
		"memoryMB":   pinfo.MemoryMB,
		"cpuPercent": pinfo.CPUPercent,
	})
}

func lcuServerStatusHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	region := r.URL.Query().Get("region")
	if region == "" {
		region = "NA"
	}
	statuses, err := riotapi.GetRegionStatus(region)
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		slog.Warn("lcuServerStatusHandler unavailable", "region", region, "error", err)
		_, _ = w.Write([]byte("[]"))
		return
	}
	_ = json.NewEncoder(w).Encode(statuses)
}

func qolQueuePresetsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		prefs := qolManager.Preferences()
		if prefs.RolePresets == nil {
			prefs.RolePresets = make(map[string]qol.RolePreset)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"presets": prefs.RolePresets,
			"queues":  qol.QueueKeyLabels(),
		})
		return
	}
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Queue  string         `json:"queue"`
		Preset qol.RolePreset `json:"preset"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	body.Queue = strings.ToLower(strings.TrimSpace(body.Queue))
	if body.Queue == "" {
		httpError(w, "Queue is required", http.StatusBadRequest)
		return
	}
	if _, ok := qol.QueueKeyLabels()[body.Queue]; !ok {
		httpError(w, "That queue preset is not supported", http.StatusBadRequest)
		return
	}
	normalizedPreset, presetErr := qol.NormalizeRolePreset(body.Preset)
	if presetErr != nil {
		httpError(w, presetErr.Error(), http.StatusBadRequest)
		return
	}
	body.Preset = normalizedPreset
	prefs := qolManager.Preferences()
	if prefs.RolePresets == nil {
		prefs.RolePresets = make(map[string]qol.RolePreset)
	}
	prefs.RolePresets[body.Queue] = body.Preset
	if err := qolManager.Update(prefs); err != nil {
		httpError(w, "Failed to save role preset", http.StatusInternalServerError)
		return
	}
	_ = json.NewEncoder(w).Encode(prefs.RolePresets)
}
