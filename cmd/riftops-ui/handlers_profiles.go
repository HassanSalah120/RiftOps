package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/engine"
	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/sessionvault"
	"github.com/HassanSalah120/RiftOps/internal/settings"
)

func getProfiles(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	refreshAccountMetadata(ctx, riotclient.GetLCULockfile(), featureData, riotclient.CurrentRiotAccountSession)
	var ranks map[string]featurestore.AccountRank
	var currencies map[string]featurestore.AccountCurrencies
	var honors map[string]featurestore.AccountHonor
	if featureData != nil {
		snap := featureData.Snapshot()
		ranks = snap.AccountRanks
		currencies = snap.AccountCurrencies
		honors = snap.AccountHonor
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(profilesWithMetadata(backendEngine.LaunchProfiles(), ranks, currencies, honors))
}

func getProfileSessionStatuses(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	type profileSessionStatus struct {
		Saved          bool   `json:"saved"`
		Expired        bool   `json:"expired"`
		NeedsRecapture bool   `json:"needsRecapture"`
		Incomplete     bool   `json:"incomplete"`
		CapturedAt     string `json:"capturedAt,omitempty"`
		ExpiresAt      string `json:"expiresAt,omitempty"`
		Error          string `json:"error,omitempty"`
	}
	statuses := make(map[string]profileSessionStatus)
	for _, profile := range backendEngine.LaunchProfiles() {
		status, err := backendEngine.SavedLoginStatusForProfile(profile.ID)
		entry := profileSessionStatus{
			Saved:          err == nil,
			Expired:        errors.Is(err, sessionvault.ErrExpired),
			NeedsRecapture: errors.Is(err, sessionvault.ErrUnverified) || errors.Is(err, sessionvault.ErrIdentityMismatch) || errors.Is(err, sessionvault.ErrNotRemembered),
			Incomplete:     errors.Is(err, sessionvault.ErrNotRemembered),
		}
		if err == nil || errors.Is(err, sessionvault.ErrExpired) || errors.Is(err, sessionvault.ErrNotRemembered) {
			entry.CapturedAt = status.CapturedAt.Format(time.RFC3339)
			entry.ExpiresAt = status.ExpiresAt.Format(time.RFC3339)
		} else if err != nil && !errors.Is(err, sessionvault.ErrNotFound) && !entry.NeedsRecapture {
			entry.Error = "Saved login could not be checked"
		}
		statuses[profile.ID] = entry
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(statuses)
}

func getConnectedLeagueAccount(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	type response struct {
		Available     bool   `json:"available"`
		RiotID        string `json:"riotId,omitempty"`
		Region        string `json:"region,omitempty"`
		ProfileIconID int    `json:"profileIconId,omitempty"`
		Reason        string `json:"reason,omitempty"`
	}
	result := response{Reason: "Connect League and sign in to detect the current account's server."}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	lockfile, err := riotclient.ReadLockfile()
	if err == nil && lockfile.Source == "league" {
		league, leagueErr := lockfile.FetchConnectedLeagueAccount(ctx)
		if leagueErr == nil {
			riot, riotErr := riotclient.CurrentRiotAccountSession(ctx)
			if riotErr == nil && riot.Authorized {
				if connectedAccountMatches(league, riot) {
					result = response{
						Available:     true,
						RiotID:        riot.RiotID,
						Region:        league.Region,
						ProfileIconID: league.ProfileIconID,
					}
				} else {
					result.Reason = "League and Riot Client are signed in to different accounts. Finish switching before detecting a server."
				}
			} else {
				result.Reason = "League is connected, but Riot Client's signed-in account could not be verified."
			}
		} else {
			result.Reason = "League is connected, but its account or server is not ready yet."
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

func connectedAccountMatches(league riotclient.ConnectedLeagueAccount, riot riotclient.RiotAccountSession) bool {
	return riot.Authorized && league.PUUID != "" && league.PUUID == riot.PUUID
}

var profileSessionMu sync.Mutex

func selectProfile(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait for it to finish before retrying.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var body struct{ ID string }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("selectProfile decode", "error", err)
		return
	}
	if snap := backendEngine.Snapshot(); snap.Phase != engine.PhaseIdle && snap.Phase != engine.PhaseError {
		if err := backendEngine.Stop(); err != nil {
			httpError(w, "Riot could not be stopped safely. Close Riot Client, then retry selecting the profile.", http.StatusConflict)
			return
		}
	}
	if err := backendEngine.SelectLaunchProfile(body.ID); err != nil {
		httpError(w, "Failed to select profile", http.StatusInternalServerError)
		slog.Error("selectProfile", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func switchProfile(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait for it to finish before retrying.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var body struct {
		ID         string `json:"id"`
		ForceLogin bool   `json:"forceLogin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("switchProfile decode", "error", err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	result, err := backendEngine.SwitchLaunchProfile(ctx, body.ID)
	if err != nil {
		message := "Failed to switch profile"
		if errors.Is(err, engine.ErrRiotCloseFailed) {
			message = "Riot Client or League could not be closed. Close both apps manually, then retry the switch."
		}
		if errors.Is(err, engine.ErrSavedLoginRefresh) {
			message = err.Error()
		}
		httpError(w, message, http.StatusConflict)
		slog.Error("switchProfile", "error", err)
		return
	}
	profile := result.Profile
	game := profile.DefaultGame
	status := profile.Status
	if profile.GameStatuses != nil {
		if override, ok := profile.GameStatuses[game]; ok && override.Valid() {
			status = override
		}
	}
	freshLogin := !result.TargetSessionAvailable || body.ForceLogin
	runResult := make(chan error, 1)
	go func() {
		runResult <- backendEngine.Run(context.Background(), engine.RunOptions{
			Game:              game,
			Status:            status,
			Patchline:         profile.Patchline,
			StopExisting:      false,
			FreshLogin:        freshLogin,
			RestoreSavedLogin: !freshLogin,
			RiotClientArgs:    append([]string(nil), profile.RiotClientArgs...),
			GameArgs:          launchGameArgs(profile),
		})
	}()
	verification, verifyErr := waitForProfileLaunch(ctx, runResult, result.TargetPUUID, freshLogin)
	if verifyErr != nil {
		httpError(w, "Riot Client could not be launched for this profile. Check Riot Client and try again.", http.StatusConflict)
		slog.Error("switchProfile launch", "error", verifyErr)
		return
	}
	sessionRefreshed := false
	if verification == "verified" {
		refreshCtx, stop := context.WithTimeout(ctx, 5*time.Second)
		sessionRefreshed = backendEngine.RefreshSavedLogin(refreshCtx) == nil
		stop()
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"profile":                 profile,
		"targetSessionAvailable":  result.TargetSessionAvailable && !body.ForceLogin,
		"targetSessionExpired":    result.TargetSessionExpired,
		"targetSessionUnverified": result.TargetSessionUnverified,
		"verification":            verification,
		"sessionRefreshed":        sessionRefreshed,
	})
}

// A restored vault is not a successful switch until Riot authorizes the same
// PUUID. Launching and restoring files alone never prove the account in use.
func waitForProfileLaunch(ctx context.Context, runResult <-chan error, expectedPUUID string, freshLogin bool) (string, error) {
	verifyCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case err := <-runResult:
			if err == nil {
				err = errors.New("Riot Client exited before account verification")
			}
			return "", err
		default:
		}
		phase := backendEngine.Snapshot().Phase
		if phase == engine.PhaseWaiting || phase == engine.PhaseActive {
			if freshLogin {
				return "login-required", nil
			}
			checkCtx, stop := context.WithTimeout(verifyCtx, 2*time.Second)
			account, err := riotclient.CurrentRiotAccountSession(checkCtx)
			stop()
			if err == nil {
				if state := profileVerification(expectedPUUID, account); state != "" {
					return state, nil
				}
			}
		}
		select {
		case <-verifyCtx.Done():
			return "not-verified", nil
		case <-ticker.C:
		}
	}
}

func profileVerification(expectedPUUID string, account riotclient.RiotAccountSession) string {
	if !account.Authorized || expectedPUUID == "" {
		return ""
	}
	if account.PUUID != expectedPUUID {
		return "wrong-account"
	}
	return "verified"
}

func saveProfile(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait before editing accounts.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("saveProfile read", "error", err)
		return
	}
	var rawFields map[string]json.RawMessage
	if err := json.Unmarshal(rawBody, &rawFields); err != nil || rawFields == nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("saveProfile decode fields", "error", err)
		return
	}
	var profile settings.LaunchProfile
	if err := json.Unmarshal(rawBody, &profile); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("saveProfile decode", "error", err)
		return
	}
	_, hasConnectToMUC := rawFields["connectToMUC"]
	_, hasRiotClientArgs := rawFields["riotClientArgs"]
	_, hasGameArgs := rawFields["gameArgs"]
	_, hasGameStatuses := rawFields["gameStatuses"]
	_, hasStarred := rawFields["starred"]
	_, hasNotes := rawFields["notes"]
	isNew := profile.ID == ""
	if isNew {
		profile.ID = settings.NewProfileID()
	} else {
		for _, existing := range backendEngine.LaunchProfiles() {
			if existing.ID == profile.ID {
				if strings.TrimSpace(string(profile.StartupStatus)) == "" {
					profile.StartupStatus = existing.StartupStatus
				}
				if profile.Status == "" || !profile.Status.Valid() {
					profile.Status = existing.Status
				}
				if profile.DefaultGame == "" {
					profile.DefaultGame = existing.DefaultGame
				}
				if profile.Patchline == "" {
					profile.Patchline = existing.Patchline
				}
				if profile.LeagueLocale == "" {
					profile.LeagueLocale = existing.LeagueLocale
				}
				if !hasConnectToMUC {
					profile.ConnectToMUC = existing.ConnectToMUC
				}
				if !hasRiotClientArgs {
					profile.RiotClientArgs = existing.RiotClientArgs
				}
				if !hasGameArgs {
					profile.GameArgs = existing.GameArgs
				}
				if !hasGameStatuses {
					profile.GameStatuses = existing.GameStatuses
				}
				if !hasStarred {
					profile.Starred = existing.Starred
				}
				if !hasNotes {
					profile.Notes = existing.Notes
				}
				break
			}
		}
	}
	switch strings.ToLower(strings.TrimSpace(string(profile.StartupStatus))) {
	case "online", "chat":
		profile.StartupStatus = "chat"
	case "offline":
		profile.StartupStatus = "offline"
	case "mobile":
		profile.StartupStatus = "mobile"
	default:
		if profile.StartupStatus != settings.StartupLast {
			profile.StartupStatus = settings.StartupLast
		}
	}
	switch strings.ToLower(strings.TrimSpace(string(profile.Status))) {
	case "online", "chat":
		profile.Status = model.StatusOnline
	case "mobile":
		profile.Status = model.StatusMobile
	case "offline":
		profile.Status = model.StatusOffline
	}
	if !profile.Status.Valid() {
		profile.Status = model.StatusOffline
	}
	if profile.DefaultGame == "" {
		profile.DefaultGame = model.GameLeague
	}
	if profile.Patchline == "" {
		profile.Patchline = "live"
	}
	if profile.LeagueLocale == "" {
		profile.LeagueLocale = settings.DefaultLeagueLocale
	}
	if err := backendEngine.SaveLaunchProfileExact(profile); err != nil {
		httpError(w, err.Error(), http.StatusBadRequest)
		slog.Error("saveProfile", "error", err)
		return
	}
	saved := profile
	for _, existing := range backendEngine.LaunchProfiles() {
		if existing.ID == profile.ID {
			saved = existing
			break
		}
	}
	if isNew {
		if err := backendEngine.SelectLaunchProfile(profile.ID); err != nil {
			httpError(w, "Profile was saved but could not be activated", http.StatusInternalServerError)
			slog.Error("saveProfile select", "profile", profile.ID, "error", err)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(saved)
}

func deleteProfile(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait before deleting accounts.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var body struct{ ID string }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("deleteProfile decode", "error", err)
		return
	}
	if err := backendEngine.DeleteLaunchProfile(body.ID); err != nil {
		httpError(w, "Failed to delete profile", http.StatusInternalServerError)
		slog.Error("deleteProfile", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func exportProfiles(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(backendEngine.ExportProfiles())
}

func importProfiles(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait before importing accounts.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var profiles []settings.LaunchProfile
	if err := json.NewDecoder(r.Body).Decode(&profiles); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("importProfiles decode", "error", err)
		return
	}
	if len(profiles) == 0 {
		httpError(w, "No profiles to import", http.StatusBadRequest)
		return
	}
	if err := backendEngine.ImportProfiles(profiles); err != nil {
		httpError(w, "Failed to import profiles", http.StatusInternalServerError)
		slog.Error("importProfiles", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}
