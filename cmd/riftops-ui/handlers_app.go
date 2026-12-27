package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"fyne.io/systray"
	"github.com/HassanSalah120/RiftOps/internal/buildinfo"
	"github.com/HassanSalah120/RiftOps/internal/engine"
	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/platform"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/sessionvault"
	"github.com/HassanSalah120/RiftOps/internal/settings"
	"github.com/HassanSalah120/RiftOps/internal/update"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

func savePreferences(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct {
		Game          string `json:"game"`
		StartupStatus string `json:"startupStatus"`
		ConnectToMUC  bool   `json:"connectToMUC"`
		CheckUpdates  bool   `json:"checkUpdates"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("savePreferences decode", "error", err)
		return
	}
	game := model.Game(strings.ToLower(strings.ReplaceAll(body.Game, " ", "")))
	if game == "leagueoflegends" {
		game = model.GameLeague
	} else if game == "riotclient" {
		game = model.GameRiotClient
	}
	var startup settings.StartupStatus
	switch body.StartupStatus {
	case "online", "chat":
		startup = "chat"
	case "offline":
		startup = "offline"
	case "mobile":
		startup = "mobile"
	default:
		startup = settings.StartupLast
	}
	if err := backendEngine.SavePreferences(game, startup, body.ConnectToMUC, body.CheckUpdates); err != nil {
		httpError(w, "Failed to save preferences", http.StatusInternalServerError)
		slog.Error("savePreferences", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func getPreferences(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	prefs := backendEngine.Settings()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"game":           prefs.DefaultGame,
		"startupStatus":  prefs.StartupStatus,
		"connectToMUC":   prefs.ConnectToMUC,
		"checkUpdates":   prefs.CheckUpdates,
		"riotClientPath": prefs.RiotClientPath,
	})
}

// diagnosticsReportsHandler lists saved crash/hang reports, newest first.
func diagnosticsReportsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	type reportFile struct {
		Name     string `json:"name"`
		Size     int64  `json:"size"`
		Modified string `json:"modified"`
	}
	entries, err := os.ReadDir(reportDir)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]reportFile{})
		return
	}
	reports := make([]reportFile, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".txt" {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		reports = append(reports, reportFile{Name: entry.Name(), Size: info.Size(), Modified: info.ModTime().UTC().Format(time.RFC3339)})
	}
	sort.Slice(reports, func(i, j int) bool { return reports[i].Name > reports[j].Name })
	if len(reports) > maxSavedReports {
		reports = reports[:maxSavedReports]
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(reports)
}

func writeRiotClientLocation(w http.ResponseWriter, path, source string) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"path":   path,
		"source": source,
	})
}

func riotClientLocationHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		configured := backendEngine.Settings().RiotClientPath
		if configured != "" {
			writeRiotClientLocation(w, configured, "configured")
			return
		}
		executable, err := backendEngine.ResolveRiotClientExecutable()
		if err != nil {
			writeRiotClientLocation(w, "", "not-found")
			return
		}
		writeRiotClientLocation(w, executable, "detected")
	case http.MethodPost:
		var body struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			httpError(w, "Enter a valid Riot Client or League application location", http.StatusBadRequest)
			return
		}
		candidate := strings.TrimSpace(body.Path)
		if strings.Contains(candidate, "\x00") || strings.Contains(candidate, "..") {
			httpError(w, "Invalid path: directory traversal is not permitted", http.StatusBadRequest)
			return
		}
		resolved, err := backendEngine.SaveRiotClientPath(candidate)
		if err != nil {
			httpError(w, "No launchable Riot Client was found at that location", http.StatusUnprocessableEntity)
			slog.Info("manual Riot Client location rejected", "error", err)
			return
		}
		writeRiotClientLocation(w, resolved, "configured")
	case http.MethodDelete:
		if _, err := backendEngine.SaveRiotClientPath(""); err != nil {
			httpError(w, "Could not clear the saved Riot Client location", http.StatusInternalServerError)
			return
		}
		writeRiotClientLocation(w, "", "automatic")
	default:
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func detectRiotClientLocation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	executable, err := platform.New().DiscoverRiotClient()
	if err != nil {
		httpError(w, "Riot Client was not found automatically. Use Browse or enter the application path.", http.StatusNotFound)
		return
	}
	resolved, err := backendEngine.SaveRiotClientPath(executable)
	if err != nil {
		httpError(w, "The detected Riot Client location could not be saved", http.StatusInternalServerError)
		return
	}
	writeRiotClientLocation(w, resolved, "detected")
}

func browseRiotClientLocation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if runtime.GOOS != "darwin" {
		httpError(w, "Native application browsing is currently available on macOS", http.StatusNotImplemented)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	script := `POSIX path of (choose file with prompt "Select Riot Client or League of Legends" of type {"com.apple.application-bundle"})`
	output, err := exec.CommandContext(ctx, "osascript", "-e", script).CombinedOutput()
	if err != nil {
		if strings.Contains(string(output), "-128") {
			httpError(w, "Selection cancelled", http.StatusConflict)
			return
		}
		httpError(w, "The macOS application picker could not select Riot Client", http.StatusInternalServerError)
		slog.Info("macOS Riot Client picker failed", "error", err)
		return
	}
	resolved, err := backendEngine.SaveRiotClientPath(strings.TrimSpace(string(output)))
	if err != nil {
		httpError(w, "The selected application does not contain RiotClientServices or LeagueClient", http.StatusUnprocessableEntity)
		slog.Info("selected macOS Riot Client location rejected", "error", err)
		return
	}
	writeRiotClientLocation(w, resolved, "browse")
}

func setEnabled(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct{ Enabled bool }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("setEnabled decode", "error", err)
		return
	}
	if err := backendEngine.SetEnabled(r.Context(), body.Enabled); err != nil {
		httpError(w, "Failed to update masking status", http.StatusInternalServerError)
		slog.Error("setEnabled", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func setStatus(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct{ Status string }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("setStatus decode", "error", err)
		return
	}
	var stat model.Status
	switch body.Status {
	case "online":
		stat = model.StatusOnline
	case "mobile":
		stat = model.StatusMobile
	default:
		stat = model.StatusOffline
	}
	if err := backendEngine.SetStatus(r.Context(), stat); err != nil {
		httpError(w, "Failed to update status", http.StatusInternalServerError)
		slog.Error("setStatus", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func startEngine(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait before launching Riot.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var body struct {
		StopExisting bool   `json:"stopExisting"`
		Game         string `json:"game"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("startEngine decode", "error", err)
		return
	}
	profile := backendEngine.ActiveLaunchProfile()
	game := profile.DefaultGame
	if body.Game != "" {
		parsed, err := model.ParseGame(strings.ToLower(strings.TrimSpace(body.Game)))
		if err != nil || parsed == model.GameAuto || parsed == model.GamePrompt {
			httpError(w, "Select a supported game before launching", http.StatusBadRequest)
			return
		}
		game = parsed
	}
	if _, err := backendEngine.ResolveRiotClientExecutable(); err != nil {
		httpError(w, "Riot Client was not found. Open Settings, then locate Riot Client or League of Legends.", http.StatusUnprocessableEntity)
		slog.Info("launch preflight could not resolve Riot Client", "error", err)
		return
	}
	if body.StopExisting {
		// A signed-in or attached session keeps the engine running. Close that
		// session before the new launch, or Run reports "already running" and
		// the stuck Riot Client stays open.
		if err := backendEngine.Stop(); err != nil {
			httpError(w, "Could not close Riot and preserve the saved login. Close Riot normally, then retry.", http.StatusConflict)
			slog.Warn("restart could not close the running client", "error", err)
			return
		}
	}
	attachExisting := false
	if !body.StopExisting {
		adapter := platform.New()
		processes, err := adapter.KnownProcesses(r.Context())
		if err == nil && len(processes) > 0 {
			// Riot Client owns its native friends/chat connection once it is
			// already open. Reusing it keeps chat available instead of forcing a
			// destructive restart just to install RiftOps' optional presence proxy.
			// League can still be requested through the existing LCU product
			// launcher; other game launches require a clean start so their launch
			// product and profile arguments are not silently ignored.
			attachExisting = shouldAttachExistingClient(game, len(processes), body.StopExisting)
			if !attachExisting {
				httpError(w, "Riot Client is already running. Restart it with RiftOps to apply the launch profile.", http.StatusConflict)
				return
			}
		}
	}
	go func() {
		_ = backendEngine.Run(context.Background(), engine.RunOptions{
			Game:           game,
			Status:         profile.Status,
			Patchline:      profile.Patchline,
			StopExisting:   body.StopExisting,
			AttachExisting: attachExisting,
			RiotClientArgs: append([]string(nil), profile.RiotClientArgs...),
			GameArgs:       launchGameArgs(profile),
		})
	}()
	if attachExisting && game == model.GameLeague {
		go func() {
			if err := riotclient.LaunchLeague(context.Background()); err != nil {
				slog.Warn("could not launch League through the existing Riot Client", "error", err)
			}
		}()
	}
	w.WriteHeader(http.StatusOK)
}

func shouldAttachExistingClient(game model.Game, processCount int, stopExisting bool) bool {
	return (game == model.GameRiotClient || game == model.GameLeague) && processCount > 0 && !stopExisting
}

// launchGameArgs appends only the validated, Riot-supported locale flag. The
// app never patches League files or accepts free-form locale arguments.
func launchGameArgs(profile settings.LaunchProfile) []string {
	// Keep the dedicated profile locale as the single source of truth. Older
	// profiles may still contain a free-form --locale argument in GameArgs;
	// remove both --locale=value and the two-token form before appending the
	// validated value below so Riot never receives conflicting locales.
	args := make([]string, 0, len(profile.GameArgs)+1)
	for index := 0; index < len(profile.GameArgs); index++ {
		argument := profile.GameArgs[index]
		lower := strings.ToLower(strings.TrimSpace(argument))
		if lower == "--locale" {
			if index+1 < len(profile.GameArgs) {
				index++
			}
			continue
		}
		if strings.HasPrefix(lower, "--locale=") {
			continue
		}
		args = append(args, argument)
	}
	if locale := strings.TrimSpace(profile.LeagueLocale); locale != "" && locale != settings.DefaultLeagueLocale {
		args = append(args, "--locale="+locale)
	}
	return args
}

func stopEngine(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is running. Wait before stopping Riot.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	if err := backendEngine.Stop(); err != nil {
		httpError(w, "Could not close Riot and preserve the saved login. Close Riot normally, then retry.", http.StatusConflict)
		return
	}
	w.WriteHeader(http.StatusOK)
}

// Saved Riot login profile endpoints.
func captureSession(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait for it to finish before saving.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	var body struct {
		CloseClient bool `json:"closeClient"`
	}
	if r.ContentLength != 0 {
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			httpError(w, "Invalid save request", http.StatusBadRequest)
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	var captureErr error
	if body.CloseClient {
		captureErr = backendEngine.CaptureAndCloseSavedLogin(ctx, 30*24*time.Hour)
	} else {
		captureErr = backendEngine.CaptureSavedLogin(ctx, 30*24*time.Hour)
	}
	if err := captureErr; err != nil {
		message := "Could not save this Riot session. Keep Riot Client open with Stay signed in enabled, then try again."
		statusCode := http.StatusInternalServerError
		switch {
		case errors.Is(err, sessionvault.ErrNotRemembered):
			w.Header().Set("X-RiftOps-Error-Code", "login-not-persisted")
			message, statusCode = "Cannot save 1-click login: 'Stay signed in' was not checked in Riot Client when signing in. Please sign out of Riot Client, sign back in with 'Stay signed in' checked under the password field, then save.", http.StatusConflict
		case errors.Is(err, engine.ErrRiotIDRequired):
			message, statusCode = "Set this profile's Riot ID to the connected Name#Tag before saving its login.", http.StatusConflict
		case errors.Is(err, engine.ErrRiotAccountMismatch):
			message, statusCode = "The signed-in Riot ID did not match this profile, or the account changed while saving. Verify the account and try again.", http.StatusConflict
		case errors.Is(err, sessionvault.ErrIdentityMismatch):
			message, statusCode = "Riot's saved files do not match the signed-in account. Finish signing in to the intended account, then retry.", http.StatusConflict
		case errors.Is(err, engine.ErrRiotAccountUnverified):
			message, statusCode = "Riot Client is not signed in with a verifiable account. Sign in and try again.", http.StatusConflict
		}
		httpError(w, message, statusCode)
		slog.Error("captureSession", "error", err)
		return
	}
	profile := backendEngine.ActiveLaunchProfile()
	slog.Info("saved Riot remembered login", "profile", profile.Name, "profileID", profile.ID)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"profileId": profile.ID, "profileName": profile.Name})
}

func forgetSession(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	if !profileSessionMu.TryLock() {
		httpError(w, "Another account operation is still running. Wait for it to finish before forgetting the login.", http.StatusConflict)
		return
	}
	defer profileSessionMu.Unlock()
	if err := backendEngine.ForgetSavedLogin(); err != nil {
		httpError(w, "Failed to forget saved login", http.StatusInternalServerError)
		slog.Error("forgetSession", "error", err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func getSessionStatus(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	active, activeErr := backendEngine.RiotSessionActive(ctx)
	cancel()

	status, err := backendEngine.SavedLoginStatus()
	profile := backendEngine.ActiveLaunchProfile()
	saved := err == nil
	var expires string
	var capturedAt string
	if saved {
		expires = time.Until(status.ExpiresAt).Round(time.Hour).String()
		capturedAt = status.CapturedAt.Format(time.RFC3339)
	}
	var errMsg string
	if err != nil && !errors.Is(err, sessionvault.ErrNotFound) && !errors.Is(err, sessionvault.ErrExpired) {
		errMsg = err.Error()
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"active":          activeErr == nil && active,
		"saved":           saved,
		"expiresIn":       expires,
		"capturedAt":      capturedAt,
		"activeProfileId": profile.ID,
		"profileName":     profile.Name,
		"error":           errMsg,
	})
}

var (
	updateCacheMu     sync.Mutex
	cachedRelease     update.Release
	cachedReleaseTime time.Time
)

func checkUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	manual := r.URL.Query().Get("manual") == "1" || r.URL.Query().Get("manual") == "true"
	prefs := backendEngine.Settings()
	if !manual && !prefs.CheckUpdates {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"available": false})
		return
	}

	updateCacheMu.Lock()
	release := cachedRelease
	useCache := !manual && !cachedReleaseTime.IsZero() && time.Since(cachedReleaseTime) < 5*time.Minute
	updateCacheMu.Unlock()

	var err error
	if !useCache {
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		release, err = (update.Checker{}).Latest(ctx)
		if err == nil {
			updateCacheMu.Lock()
			cachedRelease = release
			cachedReleaseTime = time.Now()
			updateCacheMu.Unlock()
		}
	}

	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		if manual {
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"available": false,
				"error":     "Could not connect to GitHub release service",
			})
		} else {
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"available": false})
		}
		return
	}

	// For automated checks, do not prompt if the user previously chose to skip this specific version
	if !manual && release.Version == prefs.PromptedUpdate {
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"available":      false,
			"skipped":        true,
			"currentVersion": buildinfo.Version,
			"latestVersion":  release.Version,
		})
		return
	}

	newer, err := update.IsNewer(buildinfo.Version, release.Version)
	if err != nil || !newer {
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"available":      false,
			"currentVersion": buildinfo.Version,
			"latestVersion":  release.Version,
		})
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"available":      true,
		"currentVersion": buildinfo.Version,
		"release": map[string]interface{}{
			"version":            release.Version,
			"url":                release.URL,
			"name":               release.Name,
			"notes":              release.Notes,
			"checksumAvailable":  release.ChecksumAvailable,
			"signatureStatus":    release.SignatureStatus,
			"downloadAssetNames": release.DownloadAssetNames,
		},
	})
}

func skipUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Version string `json:"version"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid update version", http.StatusBadRequest)
		return
	}
	body.Version = strings.TrimSpace(body.Version)
	newer, err := update.IsNewer(buildinfo.Version, body.Version)
	if err != nil || !newer {
		httpError(w, "Invalid update version", http.StatusBadRequest)
		return
	}
	if err := backendEngine.MarkUpdatePrompted(body.Version); err != nil {
		httpError(w, "Could not save skipped version", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func showApp(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	showWebViewWindow()
	w.WriteHeader(http.StatusNoContent)
}

func quitApp(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	w.WriteHeader(http.StatusAccepted)
	go func() {
		time.Sleep(50 * time.Millisecond)
		markCleanExit("Quit requested from the app")
		backendEngine.Stop()
		destroyWebView()
		shutdownHTTPServer()
		systray.Quit()
	}()
}

func windowMinimizeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	windowMinimize()
	w.WriteHeader(http.StatusNoContent)
}

func windowMaximizeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	windowToggleMaximize()
	w.WriteHeader(http.StatusNoContent)
}

func windowCloseHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	windowClose()
	w.WriteHeader(http.StatusNoContent)
}

func windowResizeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	edge := r.URL.Query().Get("edge")
	if edge == "" {
		var body struct {
			Edge string `json:"edge"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		edge = body.Edge
	}
	if edge == "" {
		httpError(w, "edge parameter required", http.StatusBadRequest)
		return
	}
	windowStartResize(edge)
	w.WriteHeader(http.StatusNoContent)
}

func windowStateHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{
		"maximized": windowIsMaximized(),
	})
}

func setAutostart(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct{ Enabled bool }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httpError(w, "Invalid request body", http.StatusBadRequest)
		slog.Debug("setAutostart decode", "error", err)
		return
	}
	if err := platform.SetAutostartEnabled(body.Enabled); err != nil {
		httpError(w, "Failed to set autostart", http.StatusInternalServerError)
		slog.Error("setAutostart", "error", err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"enabled": body.Enabled})
}

func validateExternalURL(raw string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	if !strings.EqualFold(parsed.Scheme, "https") || parsed.Host == "" {
		return "", fmt.Errorf("blocked external URL scheme %q", parsed.Scheme)
	}
	return parsed.String(), nil
}

func getAutostart(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"enabled": platform.AutostartEnabled()})
}

// ---------------------------------------------------------------------------
// Riot Dev API Handlers
// ---------------------------------------------------------------------------
