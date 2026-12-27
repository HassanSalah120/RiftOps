package riotclient

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/diagnostics"
)

const (
	// Collection/catalogue endpoints can legitimately be several megabytes,
	// but no LCU response should be allowed to grow without a hard ceiling.
	maxLCUResponseBytes = 32 << 20
	maxLCUErrorBytes    = 8 << 10
)

// Lockfile holds the parsed contents of the Riot Client LCU lockfile.
type Lockfile struct {
	Name     string
	PID      int
	Port     int
	Password string
	Protocol string
	BaseURL  string
	// Source indicates which lockfile was found: "league" or "riot-client".
	Source string
	// allowInsecure is intentionally unexported so real lockfiles can never
	// opt into plain HTTP. Tests use an httptest HTTP server and set it inside
	// this package only.
	allowInsecure bool
}

// LCUError keeps the HTTP status separate from the redacted, user-facing
// message. Callers must use the status instead of matching broad fragments
// such as "400" because a 400 can mean an invalid payload, not a stale lobby
// or an unsupported route.
type LCUError struct {
	StatusCode int
	Method     string
	Path       string
	Detail     string
	RetryAfter time.Duration
}

func (e *LCUError) Error() string {
	if e == nil {
		return "lcu request failed"
	}
	detail := e.Detail
	if detail == "" {
		detail = http.StatusText(e.StatusCode)
	}
	return fmt.Sprintf("lcu %d on %s %s: %s", e.StatusCode, e.Method, safeLCUPath(e.Path), detail)
}

// RSOAccessToken is the response from /lol-rso-auth/v1/authorization/access-token.
type RSOAccessToken struct {
	// Modern League clients return the JWT under "token"; older builds used
	// "accessToken". Both are accepted and coalesced.
	AccessToken string   `json:"accessToken"`
	Token       string   `json:"token"`
	Expiry      int64    `json:"expiry"`
	Scopes      []string `json:"scopes"`
	Sub         string   `json:"sub"`
	TokenType   string   `json:"tokenType"`
}

// Value returns the usable bearer token regardless of which field carried it.
func (t RSOAccessToken) Value() string {
	if t.AccessToken != "" {
		return t.AccessToken
	}
	return t.Token
}

var (
	lockfilePaths = []string{
		// League Client lockfile checked first — it has summoner/league/mastery endpoints.
		// Falls back to Riot Client lockfile (RSO auth only) when League isn't running.
		// The direct `lockfile` form is used when Riot's install metadata points at
		// the League folder itself (including custom drives and folders).
		`lockfile`,
		`League of Legends\lockfile`,
		`Config\lockfile`,
		`Riot Games\Riot Client\Config\lockfile`,
	}

	// Additional base paths to search for lockfiles beyond AppData/UserProfile.
	// The League lockfile lives at the game install dir, which is often D:\Riot Games\League of Legends\.
	extraBases = []string{
		`C:\Riot Games`,
		`D:\Riot Games`,
		`E:\Riot Games`,
		`C:\Program Files\Riot Games`,
		`D:\Program Files\Riot Games`,
	}

	// LCU uses a local self-signed cert on 127.0.0.1 — no MITM risk since it's loopback-only.
	httpClient = &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true, ServerName: "127.0.0.1"},
		},
	}

	cachedToken    string
	cachedTokenExp time.Time
	tokenMu        sync.Mutex

	lockfileBasesOnce sync.Once
	lockfileBases     []string
	lockfileCacheMu   sync.Mutex
	lockfileCached    *Lockfile
	lockfileCheckedAt time.Time
	lockfileScanning  bool
)

// LockfileSearchBases returns the list of base directories searched for lockfiles.
func LockfileSearchBases() []string {
	lockfileBasesOnce.Do(func() {
		if runtime.GOOS == "darwin" {
			home, _ := os.UserHomeDir()
			lockfileBases = uniquePaths([]string{
				"/Applications",
				filepath.Join(home, "Applications"),
				filepath.Join(home, "Library", "Application Support"),
				"/Library/Application Support",
			})
			return
		}

		localAppData := os.Getenv("LOCALAPPDATA")
		if localAppData == "" {
			localAppData = filepath.Join(os.Getenv("USERPROFILE"), "AppData", "Local")
		}
		bases := []string{localAppData, os.Getenv("USERPROFILE")}
		bases = append(bases, extraBases...)
		bases = append(bases, riotInstallBases()...)
		lockfileBases = uniquePaths(bases)
	})
	out := make([]string, len(lockfileBases))
	copy(out, lockfileBases)
	return out
}

func riotInstallBases() []string {
	if runtime.GOOS != "windows" {
		return nil
	}
	programData := os.Getenv("ProgramData")
	if programData == "" {
		programData = `C:\ProgramData`
	}
	data, err := os.ReadFile(filepath.Join(programData, "Riot Games", "RiotClientInstalls.json"))
	if err != nil {
		return nil
	}
	return installBasesFromMetadata(data)
}

// installBasesFromMetadata extracts absolute install paths from Riot's
// RiotClientInstalls.json. Riot has used a few different schemas over time
// (flat product->path maps and nested objects/arrays), so walk the JSON tree
// instead of relying on one key name. Include both the path itself and its
// parent: metadata may point at either an executable or an install folder.
func installBasesFromMetadata(data []byte) []string {
	var root any
	if json.Unmarshal(data, &root) != nil {
		return nil
	}
	var bases []string
	var visit func(any)
	visit = func(value any) {
		switch item := value.(type) {
		case string:
			path := strings.Trim(strings.TrimSpace(item), "\"'")
			if path == "" || !filepath.IsAbs(path) {
				return
			}
			path = filepath.Clean(filepath.FromSlash(path))
			if strings.EqualFold(filepath.Ext(path), ".exe") {
				path = filepath.Dir(path)
			}
			bases = append(bases, path)
			if parent := filepath.Dir(path); parent != path {
				bases = append(bases, parent)
			}
		case []any:
			for _, child := range item {
				visit(child)
			}
		case map[string]any:
			for key, child := range item {
				// The current Riot schema stores League install folders as
				// object keys under `associated_client` and the shared Riot
				// executable as the value. Visit both sides of the map.
				visit(key)
				visit(child)
			}
		}
	}
	visit(root)
	return uniquePaths(bases)
}

func uniquePaths(paths []string) []string {
	seen := make(map[string]struct{}, len(paths))
	result := make([]string, 0, len(paths))
	for _, path := range paths {
		path = filepath.Clean(strings.TrimSpace(path))
		if path == "." || path == "" {
			continue
		}
		key := strings.ToLower(path)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, path)
	}
	return result
}

// LockfileSearchPaths returns the relative lockfile paths searched under each base.
func LockfileSearchPaths() []string {
	out := make([]string, len(lockfilePaths))
	copy(out, lockfilePaths)
	return out
}

// ReadLockfile finds and parses the Riot Client LCU lockfile.
// It searches for League of Legends lockfiles first across all bases,
// and falls back to Riot Client lockfiles if League is not running.
func ReadLockfile() (*Lockfile, error) {
	bases := LockfileSearchBases()

	// Pass 1: Search specifically for League of Legends lockfiles first
	for _, path := range leagueLockfileCandidates(bases) {
		data, err := os.ReadFile(path)
		if err == nil {
			lf, err := parseLockfile(strings.TrimSpace(string(data)))
			if err == nil {
				lf.Source = "league"
				if lockfileResponds(lf) {
					slog.Debug("lcu: found live League lockfile", "path", path, "port", lf.Port)
					return lf, nil
				}
				slog.Debug("lcu: ignoring stale League lockfile", "path", path, "pid", lf.PID, "port", lf.Port)
			}
		}
	}

	// Pass 2: Prefer a live LeagueClientUx process over a Riot Client lockfile.
	// A stale League lockfile can remain after a previous League client exits.
	if lf, err := readLockfileFromProcess(); err == nil && lf.Source == "league" {
		slog.Debug("lcu: obtained League credentials from running process args", "port", lf.Port)
		return lf, nil
	}

	// Pass 3: Search for Riot Client lockfiles.
	for _, path := range riotClientLockfileCandidates(bases) {
		data, err := os.ReadFile(path)
		if err == nil {
			lf, err := parseLockfile(strings.TrimSpace(string(data)))
			if err == nil {
				lf.Source = "riot-client"
				slog.Debug("lcu: found Riot Client lockfile", "path", path, "port", lf.Port)
				return lf, nil
			}
		}
	}

	// Pass 4: Process inspection fallback: check running process command line arguments.
	if lf, err := readLockfileFromProcess(); err == nil {
		slog.Debug("lcu: obtained credentials from running process args", "port", lf.Port, "source", lf.Source)
		return lf, nil
	}

	return nil, fmt.Errorf("LCU lockfile not found — Riot Client may not be running")
}

func leagueLockfileCandidates(bases []string) []string {
	paths := make([]string, 0, len(bases)*2)
	if runtime.GOOS == "darwin" {
		for _, base := range bases {
			if base == "" {
				continue
			}
			// League is distributed as an app bundle on macOS. The LCU lockfile
			// is normally inside Contents/LoL; older client revisions used
			// Contents directly, so retain that fallback.
			paths = append(paths,
				filepath.Join(base, "League of Legends.app", "Contents", "LoL", "lockfile"),
				filepath.Join(base, "League of Legends.app", "Contents", "lockfile"),
			)
		}
		return paths
	}
	for _, base := range bases {
		if base != "" {
			paths = append(paths,
				filepath.Join(base, "lockfile"),
				filepath.Join(base, "League of Legends", "lockfile"),
				filepath.Join(base, "Riot Games", "League of Legends", "lockfile"),
			)
		}
	}
	return uniquePaths(paths)
}

func riotClientLockfileCandidates(bases []string) []string {
	paths := make([]string, 0, len(bases))
	if runtime.GOOS == "darwin" {
		for _, base := range bases {
			if base == "" {
				continue
			}
			paths = append(paths, filepath.Join(base, "Riot Games", "Riot Client", "Config", "lockfile"))
		}
		return paths
	}
	for _, base := range bases {
		if base != "" {
			paths = append(paths,
				filepath.Join(base, "Config", "lockfile"),
				filepath.Join(base, "Riot Client", "Config", "lockfile"),
				filepath.Join(base, "Riot Games", "Riot Client", "Config", "lockfile"),
			)
		}
	}
	return uniquePaths(paths)
}

// lockfileResponds distinguishes a live League LCU from a stale lockfile left
// behind by a previous client instance. The endpoint is read-only and exists
// whenever the League UX API is ready.
func lockfileResponds(lf *Lockfile) bool {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err := lf.DoRequest(ctx, "GET", "/lol-gameflow/v1/gameflow-phase")
	return err == nil
}

func readLockfileFromProcess() (*Lockfile, error) {
	var (
		out []byte
		err error
	)
	switch runtime.GOOS {
	case "darwin":
		// The LCU starts with the same --app-port and
		// --remoting-auth-token arguments on macOS. Reading the process
		// command line also supports non-standard app installation paths.
		out, err = exec.Command("ps", "-axo", "pid=,command=").Output()
	case "windows":
		if !riotClientProcessRunning() {
			return nil, errors.New("no running client processes found")
		}
		// Only use CIM when a native process snapshot proves that a client is
		// running but its lockfile lives outside the discovered install paths.
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		ps := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('LeagueClientUx.exe', 'RiotClientServices.exe') } | Select-Object Name,ProcessId,CommandLine | ConvertTo-Json -Compress")
		hideCommandWindow(ps)
		out, err = ps.Output()
	default:
		return nil, errors.New("process inspection unavailable on this platform")
	}
	if err != nil || len(out) == 0 {
		return nil, errors.New("no running client processes found")
	}
	for _, process := range parseProcessSnapshots(out) {
		if lf, ok := lockfileFromProcess(process); ok {
			return lf, nil
		}
	}
	return nil, errors.New("command line args missing LCU port/token")
}

type processSnapshot struct {
	Name        string `json:"Name"`
	PID         int    `json:"ProcessId"`
	CommandLine string `json:"CommandLine"`
}

// parseProcessSnapshots preserves process boundaries. Searching the complete
// process listing for the first port and first token can accidentally combine
// Riot Client credentials with League credentials during startup.
func parseProcessSnapshots(raw []byte) []processSnapshot {
	text := strings.TrimSpace(string(raw))
	if text == "" {
		return nil
	}
	var windows []processSnapshot
	if strings.HasPrefix(text, "[") || strings.HasPrefix(text, "{") {
		if json.Unmarshal([]byte(text), &windows) == nil && len(windows) > 0 {
			return windows
		}
		var single processSnapshot
		if json.Unmarshal([]byte(text), &single) == nil && (single.Name != "" || single.CommandLine != "") {
			return []processSnapshot{single}
		}
	}

	// macOS ps output is `pid command`; retain the full command after the PID.
	var snapshots []processSnapshot
	for _, line := range strings.Split(text, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		pid, err := strconv.Atoi(fields[0])
		if err != nil {
			continue
		}
		command := strings.TrimSpace(line[len(fields[0]):])
		name := filepath.Base(strings.Fields(command)[0])
		snapshots = append(snapshots, processSnapshot{Name: name, PID: pid, CommandLine: command})
	}
	return snapshots
}

func lockfileFromProcess(process processSnapshot) (*Lockfile, bool) {
	command := process.CommandLine
	name := strings.ToLower(process.Name + " " + command)
	if !strings.Contains(name, "leagueclientux") && !strings.Contains(name, "riotclientservices") {
		return nil, false
	}
	portMatch := regexp.MustCompile(`(?:^|\s)--app-port=(\d+)`).FindStringSubmatch(command)
	tokenMatch := regexp.MustCompile(`(?:^|\s)--remoting-auth-token=([A-Za-z0-9._~-]+)`).FindStringSubmatch(command)
	if len(portMatch) < 2 || len(tokenMatch) < 2 {
		return nil, false
	}
	port, err := strconv.Atoi(portMatch[1])
	if err != nil || port < 1 || port > 65535 {
		return nil, false
	}
	source := "riot-client"
	if strings.Contains(name, "leagueclientux") {
		source = "league"
	}
	return &Lockfile{
		Name:     process.Name,
		PID:      process.PID,
		Port:     port,
		Password: tokenMatch[1],
		Protocol: "https",
		BaseURL:  fmt.Sprintf("https://127.0.0.1:%d", port),
		Source:   source,
	}, true
}

func parseLockfile(content string) (*Lockfile, error) {
	content = strings.TrimSpace(content)
	parts := strings.SplitN(content, ":", 4)
	if len(parts) != 4 {
		return nil, fmt.Errorf("invalid lockfile: expected 'name:pid:port:password:protocol', got %q", content)
	}
	name := strings.TrimSpace(parts[0])
	passwordAndProtocol := parts[3]
	separator := strings.LastIndexByte(passwordAndProtocol, ':')
	if separator <= 0 || separator == len(passwordAndProtocol)-1 {
		return nil, errors.New("invalid lockfile: password and protocol are required")
	}
	password := strings.TrimSpace(passwordAndProtocol[:separator])
	if name == "" || password == "" {
		return nil, errors.New("invalid lockfile: name and password are required")
	}
	pid, err := strconv.Atoi(strings.TrimSpace(parts[1]))
	if err != nil || pid < 0 {
		return nil, fmt.Errorf("invalid lockfile: bad process id %q", parts[1])
	}
	port, err := strconv.Atoi(strings.TrimSpace(parts[2]))
	if err != nil || port < 1 || port > 65535 {
		return nil, fmt.Errorf("invalid lockfile: bad port %q", parts[2])
	}
	protocol := strings.ToLower(strings.TrimSpace(passwordAndProtocol[separator+1:]))
	if protocol == "" {
		protocol = "https"
	}
	if protocol != "https" {
		return nil, fmt.Errorf("invalid lockfile: unsupported protocol %q", protocol)
	}

	return &Lockfile{
		Name:     name,
		PID:      pid,
		Port:     port,
		Password: password,
		Protocol: protocol,
		BaseURL:  fmt.Sprintf("%s://127.0.0.1:%d", protocol, port),
	}, nil
}

// BasicAuthHeader returns the HTTP Basic auth header value for this lockfile.
func (lf *Lockfile) BasicAuthHeader() string {
	auth := base64.StdEncoding.EncodeToString([]byte("riot:" + lf.Password))
	return "Basic " + auth
}

// DoRequest sends an HTTP request to the LCU API and returns the response body.
// The request is cancelled when ctx is done or the client timeout fires.
func (lf *Lockfile) DoRequest(ctx context.Context, method, path string) ([]byte, error) {
	return lf.doRequest(ctx, method, path, nil)
}

func (lf *Lockfile) doRequest(ctx context.Context, method, path string, body io.Reader) ([]byte, error) {
	if path == "" || !strings.HasPrefix(path, "/") || strings.ContainsRune(path, '\x00') {
		return nil, errors.New("lcu request path is invalid")
	}
	if err := validateLCUBaseURL(lf.BaseURL); err != nil {
		return nil, err
	}
	parsedBase, _ := url.Parse(lf.BaseURL)
	if parsedBase.Scheme == "http" && !lf.allowInsecure {
		return nil, errors.New("lcu base URL must use HTTPS")
	}
	url := lf.BaseURL + path
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", lf.BasicAuthHeader())
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		invalidateLockfile(lf)
		return nil, fmt.Errorf("lcu %s %s: %w", method, safeLCUPath(path), err)
	}
	defer resp.Body.Close()

	limit := int64(maxLCUResponseBytes)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		limit = maxLCUErrorBytes
	}
	responseBody, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	truncated := int64(len(responseBody)) > limit
	if truncated {
		responseBody = responseBody[:limit]
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			invalidateLockfile(lf)
		}
		detail := strings.TrimSpace(diagnostics.Redact(string(responseBody)))
		if detail == "" {
			detail = http.StatusText(resp.StatusCode)
		}
		if truncated {
			detail += "… [truncated]"
		}
		return nil, &LCUError{
			StatusCode: resp.StatusCode,
			Method:     method,
			Path:       path,
			Detail:     detail,
			RetryAfter: parseRetryAfter(resp.Header.Get("Retry-After")),
		}
	}
	if truncated {
		return nil, fmt.Errorf("lcu response exceeded %d bytes on %s %s", maxLCUResponseBytes, method, safeLCUPath(path))
	}

	return responseBody, nil
}

func parseRetryAfter(value string) time.Duration {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0
	}
	seconds, err := strconv.Atoi(value)
	if err != nil || seconds < 0 || seconds > 300 {
		return 0
	}
	return time.Duration(seconds) * time.Second
}

func validateLCUBaseURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return errors.New("lcu base URL is invalid")
	}
	host := strings.TrimSpace(parsed.Hostname())
	if !strings.EqualFold(host, "localhost") {
		ip := net.ParseIP(host)
		if ip == nil || !ip.IsLoopback() {
			return errors.New("lcu base URL must use a loopback address")
		}
	}
	return nil
}

func safeLCUPath(path string) string {
	if index := strings.IndexByte(path, '?'); index >= 0 {
		return path[:index] + "?[REDACTED]"
	}
	return diagnostics.Redact(path)
}

func (lf *Lockfile) doJSON(ctx context.Context, method, path string, value any) ([]byte, error) {
	payload, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return lf.doRequest(ctx, method, path, bytes.NewReader(payload))
}

// FetchRSOAccessToken obtains the RSO access token from the LCU API.
func (lf *Lockfile) FetchRSOAccessToken(ctx context.Context) (*RSOAccessToken, error) {
	body, err := lf.DoRequest(ctx, "GET", "/lol-rso-auth/v1/authorization/access-token")
	if err != nil {
		return nil, err
	}

	var token RSOAccessToken
	if err := json.Unmarshal(body, &token); err != nil {
		return nil, fmt.Errorf("parse RSO token response: %w", err)
	}

	return &token, nil
}

// GetRSOAccessToken attempts to fetch an RSO access token from the LCU API.
// Returns the raw token string and whether the LCU was the source.
func GetRSOAccessToken() (string, bool) {
	tokenMu.Lock()
	if cachedToken != "" && time.Now().Before(cachedTokenExp.Add(-5*time.Minute)) {
		value := cachedToken
		tokenMu.Unlock()
		return value, true
	}
	tokenMu.Unlock()

	lf := GetLCULockfile()
	if lf == nil {
		slog.Debug("lcu: no lockfile, falling back to env key")
		return "", false
	}

	// Use a short timeout context for the token fetch.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	token, err := lf.FetchRSOAccessToken(ctx)
	if err != nil {
		slog.Debug("lcu: failed to fetch RSO token", "error", err)
		return "", false
	}

	value := token.Value()
	if value == "" {
		return "", false
	}

	// Riot reports expiry in Unix seconds; the ms multiplication landed in 1970.
	expiresAt := time.Now().Add(time.Hour)
	if token.Expiry > 0 {
		expiresAt = time.Unix(token.Expiry, 0)
	}
	tokenMu.Lock()
	// Another caller may have completed the same request while we were on the
	// network. Prefer its value so concurrent callers converge on one cache.
	if cachedToken != "" && time.Now().Before(cachedTokenExp.Add(-5*time.Minute)) {
		value = cachedToken
		expiresAt = cachedTokenExp
	} else {
		cachedToken = value
		cachedTokenExp = expiresAt
	}
	tokenMu.Unlock()

	slog.Debug("lcu: got RSO access token, expires " + expiresAt.Format(time.RFC3339))
	return value, true
}

// ClearTokenCache clears the cached RSO token.
func ClearTokenCache() {
	tokenMu.Lock()
	cachedToken = ""
	cachedTokenExp = time.Time{}
	tokenMu.Unlock()
}

// GetLCULockfile returns the current lockfile if available.
// Returns nil if the Riot Client / League Client isn't running.
func GetLCULockfile() *Lockfile {
	now := time.Now()
	lockfileCacheMu.Lock()
	ttl := 8 * time.Second
	if lockfileCached != nil && lockfileCached.Source == "league" {
		ttl = 30 * time.Second
	} else if lockfileCached != nil {
		ttl = 5 * time.Second
	}
	if !lockfileCheckedAt.IsZero() && now.Sub(lockfileCheckedAt) < ttl {
		cached := lockfileCached
		lockfileCacheMu.Unlock()
		return cached
	}
	if lockfileScanning {
		cached := lockfileCached
		lockfileCacheMu.Unlock()
		return cached
	}
	lockfileScanning = true
	lockfileCacheMu.Unlock()

	lf, err := ReadLockfile()
	lockfileCacheMu.Lock()
	lockfileScanning = false
	// Start the cache TTL after discovery completes. A slow process scan must
	// not make the freshly discovered credentials expire immediately.
	lockfileCheckedAt = time.Now()
	if err != nil {
		lockfileCached = nil
		lockfileCacheMu.Unlock()
		slog.Debug("lcu: no lockfile", "error", err)
		return nil
	}
	lockfileCached = lf
	lockfileCacheMu.Unlock()
	return lf
}

func invalidateLockfile(lockfile *Lockfile) {
	if lockfile == nil {
		return
	}
	lockfileCacheMu.Lock()
	defer lockfileCacheMu.Unlock()
	if lockfileCached != nil && lockfileCached.Port == lockfile.Port && lockfileCached.Password == lockfile.Password {
		lockfileCached = nil
		lockfileCheckedAt = time.Time{}
	}
}

// NewTestLockfile creates an unauthenticated Lockfile pointing at a test server URL.
func NewTestLockfile(serverURL string) *Lockfile {
	return &Lockfile{
		Name:          "LeagueClientUx",
		PID:           1,
		Port:          80,
		Password:      "test",
		Protocol:      "http",
		BaseURL:       serverURL,
		Source:        "league",
		allowInsecure: true,
	}
}

// SetLCULockfileForTest overrides the cached lockfile for testing.
func SetLCULockfileForTest(lf *Lockfile) func() {
	lockfileCacheMu.Lock()
	prev := lockfileCached
	prevChecked := lockfileCheckedAt
	lockfileCached = lf
	if lf != nil {
		lockfileCheckedAt = time.Now().Add(time.Hour)
	} else {
		lockfileCheckedAt = time.Time{}
	}
	lockfileCacheMu.Unlock()
	return func() {
		lockfileCacheMu.Lock()
		lockfileCached = prev
		lockfileCheckedAt = prevChecked
		lockfileCacheMu.Unlock()
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// LCU Data — fetched directly from the local LCU API.
// ─────────────────────────────────────────────────────────────────────────────

func findLeagueClient() (string, error) {
	bases := LockfileSearchBases()
	candidates := []string{"LeagueClientUx.exe", "LeagueClient.exe"}
	for _, base := range bases {
		if base == "" {
			continue
		}
		for _, name := range candidates {
			path := filepath.Join(base, "League of Legends", name)
			if info, err := os.Stat(path); err == nil && !info.IsDir() {
				return path, nil
			}
		}
		// Also check directly under base (some installs put it at base root).
		for _, name := range candidates {
			path := filepath.Join(base, name)
			if info, err := os.Stat(path); err == nil && !info.IsDir() {
				return path, nil
			}
		}
	}
	return "", fmt.Errorf("League of Legends executable not found in known paths")
}

// FindLeagueClientPath returns the path to LeagueClientUx.exe if installed.
// Returns an empty string if not found (no error).
func FindLeagueClientPath() string {
	path, err := findLeagueClient()
	if err != nil {
		return ""
	}
	return path
}
