package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"fyne.io/systray"
	"github.com/HassanSalah120/RiftOps/internal/buildinfo"
	"github.com/HassanSalah120/RiftOps/internal/diagnostics"
	"github.com/HassanSalah120/RiftOps/internal/engine"
	"github.com/HassanSalah120/RiftOps/internal/featurestore"
	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/platform"
	"github.com/HassanSalah120/RiftOps/internal/qol"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/settings"
	"github.com/HassanSalah120/RiftOps/internal/singleinstance"
)

//go:embed frontend/dist
var frontendFS embed.FS

//go:embed app.ico
var appIco []byte

//go:embed app.png
var appPng []byte

var (
	backendEngine    *engine.Engine
	qolManager       *qol.Manager
	qolPreferencesMu sync.Mutex
	featureData      *featurestore.Store
	preferredPort    = 24080
	port             = preferredPort
	clientURL        = fmt.Sprintf("http://127.0.0.1:%d", port)
	portFileName     = "ui-port"

	httpServer *http.Server

	// dashboardMux keeps the loopback route table reachable from handlers that
	// must attach it to the optional phone listener.
	dashboardMux atomic.Value

	mOnline  *systray.MenuItem
	mOffline *systray.MenuItem
	mMobile  *systray.MenuItem
	mMasking *systray.MenuItem
	mStop    *systray.MenuItem
)

// broker manages SSE event distribution
type sseBroker struct {
	snapshots  chan WebSnapshot
	newClients chan chan WebSnapshot
	defClients chan chan WebSnapshot
	once       sync.Once
}

var broker = &sseBroker{
	snapshots:  make(chan WebSnapshot, 16),
	newClients: make(chan chan WebSnapshot),
	defClients: make(chan chan WebSnapshot),
}

func (b *sseBroker) Start() {
	b.once.Do(func() {
		go func() {
			clients := map[chan WebSnapshot]struct{}{}
			for {
				select {
				case c := <-b.newClients:
					clients[c] = struct{}{}
				case c := <-b.defClients:
					delete(clients, c)
					close(c)
				case snap := <-b.snapshots:
					for c := range clients {
						select {
						case c <- snap:
						default:
						}
					}
				}
			}
		}()
	})
}

type WebSnapshot struct {
	Version         string            `json:"Version"`
	Platform        string            `json:"Platform"`
	Phase           string            `json:"Phase"`
	Detail          string            `json:"Detail"`
	Game            string            `json:"Game"`
	Status          string            `json:"Status"`
	Enabled         bool              `json:"Enabled"`
	ChatPort        int               `json:"ChatPort"`
	StartedAt       string            `json:"StartedAt"`
	ActiveProfileID string            `json:"ActiveProfileID"`
	GameStatuses    map[string]string `json:"GameStatuses"`
}

func snapshotToWeb(snap engine.Snapshot) WebSnapshot {
	stgs := backendEngine.Settings()
	profile := stgs.ActiveProfile()
	gs := make(map[string]string, len(profile.GameStatuses))
	for game, status := range profile.GameStatuses {
		gs[string(game)] = string(status)
	}
	return WebSnapshot{
		Version:         buildinfo.Version,
		Platform:        runtime.GOOS,
		Phase:           string(snap.Phase),
		Detail:          snap.Detail,
		Game:            string(snap.Game),
		Status:          string(snap.Status),
		Enabled:         snap.Enabled,
		ChatPort:        snap.ChatPort,
		StartedAt:       snap.StartedAt.Format(time.RFC3339),
		ActiveProfileID: stgs.ActiveProfileID,
		GameStatuses:    gs,
	}
}

func requireMethod(w http.ResponseWriter, r *http.Request, method string) bool {
	if r.Method != method {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return false
	}
	return true
}

func originCheck(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			// Every local mutation is bounded, not only phone requests. This keeps
			// malformed imports or JSON payloads from consuming unbounded memory.
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		}
		if strings.EqualFold(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")), "cross-site") {
			httpError(w, "forbidden", http.StatusForbidden)
			return
		}
		if remoteRequest(r) {
			// Paired phones may only call the API from pages served by this
			// listener; any other web origin (including loopback origins
			// reached through the LAN listener) is rejected.
			origin := r.Header.Get("Origin")
			if origin != "" && !isSameOrigin(origin, r.Host) {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions && origin == "" {
				http.Error(w, "origin required", http.StatusForbidden)
				return
			}
			next(w, r)
			return
		}
		origin := r.Header.Get("Origin")
		if origin != "" && !isLocalOrigin(origin, r.Host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next(w, r)
	}
}

// isSameOrigin reports whether an Origin header matches the HTTPS LAN host that
// served the request. Remote mutations must never fall back to plaintext HTTP.
func isSameOrigin(origin, host string) bool {
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" {
		return false
	}
	return strings.EqualFold(parsed.Host, host)
}

// isLocalOrigin accepts a browser Origin only when it is the HTTP dashboard
// that received the request. Another localhost port is a different site.
func isLocalOrigin(origin, host string) bool {
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme != "http" || parsed.Hostname() == "" || host == "" {
		return false
	}
	switch strings.ToLower(parsed.Hostname()) {
	case "localhost", "127.0.0.1", "::1":
	default:
		return false
	}
	return strings.EqualFold(parsed.Host, host)
}

// httpError writes a user-safe error response and logs the original error.
// This avoids leaking internal details (file paths, URLs, stack traces) to the frontend.
func httpError(w http.ResponseWriter, msg string, code int) {
	http.Error(w, msg, code)
}

func launchBrowserApp(url string) error {
	switch runtime.GOOS {
	case "windows":
		paths := []string{
			os.Getenv("LocalAppData") + `\Google\Chrome\Application\chrome.exe`,
			os.Getenv("ProgramFiles") + `\Microsoft\Edge\Application\msedge.exe`,
			os.Getenv("ProgramFiles(x86)") + `\Microsoft\Edge\Application\msedge.exe`,
		}
		for _, path := range paths {
			if _, err := os.Stat(path); err == nil {
				cmd := exec.Command(path, fmt.Sprintf("--app=%s", url))
				return cmd.Start()
			}
		}
		cmd := exec.Command("cmd", "/c", "start", url)
		riotclient.HideWindow(cmd)
		return cmd.Start()
	case "darwin":
		cmd := exec.Command("open", "-a", "Google Chrome", "--args", fmt.Sprintf("--app=%s", url))
		if err := cmd.Run(); err == nil {
			return nil
		}
		cmd = exec.Command("open", url)
		return cmd.Start()
	default:
		cmd := exec.Command("xdg-open", url)
		return cmd.Start()
	}
}

func logFatalStartup(title, message string) {
	slog.Error("Startup Error", "title", title, "message", message)
	platform.ShowStartupError(title, message)
}

// listenDashboard keeps 24080 as the stable/default port, but a stale process,
// another local development service, or a Windows excluded-port policy should
// not prevent RiftOps from opening. The final :0 fallback asks the OS for a
// free loopback port instead of guessing through a reserved range.
func listenDashboard() (net.Listener, int, error) {
	var lastErr error
	for candidate := preferredPort; candidate <= preferredPort+9; candidate++ {
		listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", candidate))
		if err == nil {
			return listener, candidate, nil
		}
		lastErr = err
	}
	if listener, err := net.Listen("tcp4", "127.0.0.1:0"); err == nil {
		selectedPort, ok := listener.Addr().(*net.TCPAddr)
		if ok && selectedPort.Port > 0 {
			return listener, selectedPort.Port, nil
		}
		_ = listener.Close()
		lastErr = fmt.Errorf("OS returned an invalid loopback port")
	} else {
		lastErr = fmt.Errorf("fixed ports and OS-assigned loopback port failed: %w", err)
	}
	return nil, 0, fmt.Errorf("dashboard ports %d-%d and OS-assigned loopback port are unavailable: %w", preferredPort, preferredPort+9, lastErr)
}

func dashboardPortPath(dataDir string) string {
	return filepath.Join(dataDir, portFileName)
}

func writeDashboardPort(dataDir string, selectedPort int) error {
	if selectedPort < 1 || selectedPort > 65535 {
		return fmt.Errorf("invalid dashboard port %d", selectedPort)
	}
	return os.WriteFile(dashboardPortPath(dataDir), []byte(strconv.Itoa(selectedPort)+"\n"), 0o600)
}

func readDashboardPort(dataDir string) int {
	raw, err := os.ReadFile(dashboardPortPath(dataDir))
	if err != nil || len(raw) > 32 {
		return preferredPort
	}
	selectedPort, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || selectedPort < 1 || selectedPort > 65535 {
		return preferredPort
	}
	return selectedPort
}

func shutdownHTTPServer() {
	remoteAccess.shutdown()
	if httpServer != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
	}
}

var instancePingClient = &http.Client{Timeout: 1200 * time.Millisecond}

func notifyExistingInstance(dataDir string) {
	ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer cancel()
	instanceURL := fmt.Sprintf("http://127.0.0.1:%d", readDashboardPort(dataDir))
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, instanceURL+"/api/show", nil)
	if err != nil {
		return
	}
	response, err := instancePingClient.Do(request)
	if err == nil {
		_ = response.Body.Close()
	}
}

func main() {
	dataDir := flag.String("data", "", "data directory for profiles, settings and logs")
	noAutostart := flag.Bool("no-autostart", false, "skip autostart registry sync")
	flag.Parse()

	path := *dataDir
	if path == "" {
		if runtime.GOOS == "windows" {
			home, _ := os.UserHomeDir()
			path = filepath.Join(home, "AppData", "Local", "riftops")
		} else if configDir, configErr := os.UserConfigDir(); configErr == nil {
			path = filepath.Join(configDir, "RiftOps")
		} else {
			home, _ := os.UserHomeDir()
			path = filepath.Join(home, ".riftops")
		}
	}
	if err := os.MkdirAll(path, 0o700); err != nil {
		logFatalStartup("RiftOps could not create data directory", err.Error())
		return
	}
	_ = os.Chmod(path, 0o700)
	initReports(filepath.Join(path, "reports"))
	defer func() {
		if rec := recover(); rec != nil {
			writeReport("crash", fmt.Sprintf("panic in main: %v\n\n%s", rec, debug.Stack()))
			panic(rec)
		}
		markCleanExit("main returned normally")
	}()
	instance, err := singleinstance.Acquire(filepath.Join(path, "lock"))
	if err != nil {
		if errors.Is(err, singleinstance.ErrAlreadyRunning) {
			notifyExistingInstance(path)
			return
		}
		logFatalStartup("RiftOps could not start", err.Error())
		return
	}
	appLockInstance = instance
	defer instance.Close()

	logPath := filepath.Join(path, "debug.log")
	logger, logFile, err := diagnostics.OpenLogger(logPath)
	if err == nil {
		slog.SetDefault(logger)
		defer logFile.Close()
	}
	initRunMarker(path)
	slog.Info("RiftOps initialized", "dataDir", path, "reportsDir", reportDir, "logFile", logPath)

	backend, err := engine.New(settings.Store{Path: filepath.Join(path, "settings.json")})
	if err != nil {
		logFatalStartup("RiftOps could not load settings", err.Error())
		return
	}
	backendEngine = backend
	qolManager, err = qol.NewManager(filepath.Join(path, "qol.json"))
	if err != nil {
		slog.Warn("Could not load QoL preferences; using safe defaults", "error", err)
	}
	initPlayFlowRuntime()
	go qolManager.Run(context.Background())
	go playFlowRuntime.WatchDraft(context.Background())
	featureData, err = featurestore.New(filepath.Join(path, "features.json"))
	if err != nil {
		logFatalStartup("RiftOps could not load feature data", err.Error())
		return
	}

	broker.Start()

	if !*noAutostart && platform.AutostartEnabled() {
		_ = platform.SetAutostartEnabled(true)
	}

	go func() {
		for snap := range backendEngine.Events() {
			webSnap := snapshotToWeb(snap)
			broker.snapshots <- webSnap
			updateTrayStatus(snap)
		}
	}()

	mux := http.NewServeMux()
	dashboardMux.Store(mux)
	registerDashboardRoutes(mux)

	distFS, err := fs.Sub(frontendFS, "frontend/dist")
	if err != nil {
		slog.Error("Failed to load embedded frontend files", "error", err)
	} else {
		mux.Handle("/", http.FileServer(http.FS(distFS)))
	}

	httpServer = &http.Server{
		Handler:           recoveryMiddleware(remoteSecurityHeaders(mux)),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       20 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    16 << 10,
		BaseContext: func(_ net.Listener) context.Context {
			return context.Background()
		},
	}
	listener, selectedPort, err := listenDashboard()
	if err != nil {
		logFatalStartup("RiftOps could not open its dashboard", err.Error())
		return
	}
	port = selectedPort
	clientURL = fmt.Sprintf("http://127.0.0.1:%d", port)
	if err := writeDashboardPort(path, port); err != nil {
		slog.Warn("Could not persist dashboard port", "error", err)
	} else {
		defer os.Remove(dashboardPortPath(path))
	}
	go func() {
		slog.Info("Starting Web UI Server", "url", clientURL, "preferredPort", preferredPort, "port", port)
		if err := httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("Failed to start web server", "error", err)
		}
	}()
	// Phone control is opt-in: the LAN listener only runs when the user has
	// enabled it, and it is started on demand from the dashboard afterwards.
	if backendEngine.Settings().PhoneAccess {
		startRemoteAccess(mux)
	}
	go startHangWatchdog()
	// The macOS host owns the native WebKit event loop so RiftOps appears as a
	// normal Dock application. Windows keeps its WebView2 window and tray flow.
	if runtime.GOOS == "darwin" {
		safeOpenDashboard(clientURL)
		markCleanExit("macOS window closed")
		return
	}

	safeOpenDashboard(clientURL)
	systray.Run(onTrayReady, onTrayExit)
}

func onTrayReady() {
	if len(appIco) > 0 {
		systray.SetIcon(appIco)
	} else if len(appPng) > 0 {
		systray.SetIcon(appPng)
	}
	systray.SetTitle("RiftOps")
	systray.SetTooltip("RiftOps Private Riot Client")

	mOpen := systray.AddMenuItem("Open RiftOps Dashboard", "Open client dashboard window")
	systray.AddSeparator()

	mPresence := systray.AddMenuItem("Presence Shield", "Change current presence")
	mOnline = mPresence.AddSubMenuItem("Online", "Appear online")
	mOffline = mPresence.AddSubMenuItem("Offline", "Appear offline")
	mMobile = mPresence.AddSubMenuItem("Mobile", "Appear mobile")

	mMasking = systray.AddMenuItem("Disable Masking", "Toggle masking status")
	mStop = systray.AddMenuItem("Stop RiftOps", "Shut down local tunnels and Riot clients")
	mStop.Disable()

	systray.AddSeparator()
	mQuit := systray.AddMenuItem("Quit RiftOps", "Terminate server and close app")

	snap := backendEngine.Snapshot()
	updateTrayStatus(snap)

	go func() {
		for {
			select {
			case <-mOpen.ClickedCh:
				showWebViewWindow()
			case <-mOnline.ClickedCh:
				_ = backendEngine.SetStatus(context.Background(), model.StatusOnline)
			case <-mOffline.ClickedCh:
				_ = backendEngine.SetStatus(context.Background(), model.StatusOffline)
			case <-mMobile.ClickedCh:
				_ = backendEngine.SetStatus(context.Background(), model.StatusMobile)
			case <-mMasking.ClickedCh:
				currentSnap := backendEngine.Snapshot()
				_ = backendEngine.SetEnabled(context.Background(), !currentSnap.Enabled)
			case <-mStop.ClickedCh:
				backendEngine.Stop()
			case <-mQuit.ClickedCh:
				markCleanExit("Quit selected from the system tray")
				backendEngine.Stop()
				destroyWebView()
				shutdownHTTPServer()
				systray.Quit()
			}
		}
	}()
}

func onTrayExit() {
	if !gracefulExit.Load() {
		writeReport("unexpected-exit", "the system tray event loop exited without an explicit RiftOps quit request")
		clearRunMarker()
	}
	shutdownHTTPServer()
	os.Exit(0)
}

func updateTrayStatus(snap engine.Snapshot) {
	if mOnline == nil {
		return
	}
	if snap.Status == model.StatusOnline {
		mOnline.Check()
	} else {
		mOnline.Uncheck()
	}
	if snap.Status == model.StatusOffline || snap.Status == "" {
		mOffline.Check()
	} else {
		mOffline.Uncheck()
	}
	if snap.Status == model.StatusMobile {
		mMobile.Check()
	} else {
		mMobile.Uncheck()
	}
	if snap.Enabled {
		mMasking.Check()
		mMasking.SetTitle("Disable Masking")
	} else {
		mMasking.Uncheck()
		mMasking.SetTitle("Enable Masking")
	}
	if snap.Phase == engine.PhaseIdle || snap.Phase == engine.PhaseError {
		mStop.Disable()
	} else {
		mStop.Enable()
	}
}

func getSnapshot(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	snap := backendEngine.Snapshot()
	webSnap := snapshotToWeb(snap)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(webSnap)
}

func sseHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "SSE unsupported", http.StatusInternalServerError)
		return
	}

	messageChan := make(chan WebSnapshot)
	broker.newClients <- messageChan

	initData, _ := json.Marshal(snapshotToWeb(backendEngine.Snapshot()))
	_, _ = fmt.Fprintf(w, "data: %s\n\n", string(initData))
	flusher.Flush()

	defer func() { broker.defClients <- messageChan }()

	for {
		select {
		case <-r.Context().Done():
			return
		case snap := <-messageChan:
			data, _ := json.Marshal(snap)
			_, _ = fmt.Fprintf(w, "data: %s\n\n", string(data))
			flusher.Flush()
		}
	}
}
