package riotapi

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DDragonVersions caches the Data Dragon version list.
var (
	ddVersions        []string
	ddVersionsMu      sync.Mutex
	ddVersionsTime    time.Time
	ddChampions       *ChampionList
	ddChampionsVer    string
	ddProfileIcons    *ProfileIconList
	ddProfileIconsVer string
	ddragonClient     = &http.Client{Timeout: 15 * time.Second}
	ddragonCDN        = "https://ddragon.leagueoflegends.com"
	cdragonCDN        = "https://raw.communitydragon.org"
)

const (
	maxDDragonResponseBytes = 32 << 20
)

func ddragonGet(url string) (*http.Response, error) {
	var last error
	for attempt := 0; attempt < 2; attempt++ {
		response, err := ddragonClient.Get(url)
		if err == nil {
			return response, nil
		}
		last = err
		if attempt == 0 {
			time.Sleep(400 * time.Millisecond)
		}
	}
	return nil, last
}

func decodeDDragonResponse(response *http.Response, destination any) error {
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("data dragon returned %s", response.Status)
	}
	limited := io.LimitReader(response.Body, maxDDragonResponseBytes+1)
	body, err := io.ReadAll(limited)
	if err != nil {
		return err
	}
	if len(body) > maxDDragonResponseBytes {
		return fmt.Errorf("data dragon response exceeded %d bytes", maxDDragonResponseBytes)
	}
	return json.Unmarshal(body, destination)
}

// GetLatestDDragonVersion fetches the latest Data Dragon version (cached in memory and on disk).
func GetLatestDDragonVersion() (string, error) {
	ddVersionsMu.Lock()
	defer ddVersionsMu.Unlock()

	if len(ddVersions) > 0 && time.Since(ddVersionsTime) < time.Hour {
		return ddVersions[0], nil
	}

	var versionsCachePath string
	if root, err := resolveCacheRoot(); err == nil {
		versionsCachePath = filepath.Join(root, "ddragon", "versions.json")
		if cachedBytes, ok := readFreshCacheFile(versionsCachePath, versionsDiskTTL); ok {
			var diskVersions []string
			if json.Unmarshal(cachedBytes, &diskVersions) == nil && len(diskVersions) > 0 {
				ddVersions = diskVersions
				ddVersionsTime = time.Now()
				return ddVersions[0], nil
			}
		}
	}

	url := ddragonCDN + "/api/versions.json"
	resp, err := ddragonGet(url)
	if err != nil {
		if len(ddVersions) > 0 {
			slog.Debug("ddragon: using cached version after versions.json failed", "error", err)
			return ddVersions[0], nil
		}
		if versionsCachePath != "" {
			if staleBytes, ok := readFreshCacheFile(versionsCachePath, 0); ok {
				var diskVersions []string
				if json.Unmarshal(staleBytes, &diskVersions) == nil && len(diskVersions) > 0 {
					ddVersions = diskVersions
					ddVersionsTime = time.Now()
					return ddVersions[0], nil
				}
			}
		}
		return "", fmt.Errorf("ddragon versions: %w", err)
	}
	defer resp.Body.Close()

	if err := decodeDDragonResponse(resp, &ddVersions); err != nil {
		return "", err
	}

	ddVersionsTime = time.Now()
	if len(ddVersions) == 0 {
		return "", fmt.Errorf("no ddragon versions found")
	}
	if versionsCachePath != "" {
		if encoded, err := json.Marshal(ddVersions); err == nil {
			_ = writeCacheFile(versionsCachePath, encoded)
		}
	}

	slog.Debug("ddragon: latest version", "version", ddVersions[0])
	return ddVersions[0], nil
}

// ChampionList represents the Data Dragon champion list response.
type ChampionList struct {
	Data map[string]ChampionData `json:"data"`
}

type ChampionData struct {
	ID      string   `json:"id"`
	Key     string   `json:"key"`
	Name    string   `json:"name"`
	Title   string   `json:"title"`
	Blurb   string   `json:"blurb"`
	Tags    []string `json:"tags"`
	Partype string   `json:"partype"`
	Image   struct {
		Full   string `json:"full"`
		Sprite string `json:"sprite"`
		Group  string `json:"group"`
	} `json:"image"`
}

// GetChampions fetches the champion list from Data Dragon (cached in memory and on disk).
func GetChampions() (*ChampionList, error) {
	ver, err := GetLatestDDragonVersion()
	if err != nil {
		if cached := cachedChampions(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	if cached := cachedChampions(ver); cached != nil {
		return cached, nil
	}
	var diskPath string
	if root, rootErr := resolveCacheRoot(); rootErr == nil && isSafeVersionToken(ver) {
		diskPath = filepath.Join(root, "ddragon", ver, "champion.json")
		if cachedBytes, ok := readFreshCacheFile(diskPath, 0); ok {
			var cl ChampionList
			if json.Unmarshal(cachedBytes, &cl) == nil && len(cl.Data) > 0 {
				ddVersionsMu.Lock()
				ddChampions = &cl
				ddChampionsVer = ver
				ddVersionsMu.Unlock()
				return &cl, nil
			}
		}
	}
	url := fmt.Sprintf("%s/cdn/%s/data/en_US/champion.json", ddragonCDN, ver)
	resp, err := ddragonGet(url)
	if err != nil {
		if cached := cachedChampions(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	defer resp.Body.Close()

	var cl ChampionList
	if err := decodeDDragonResponse(resp, &cl); err != nil {
		if cached := cachedChampions(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	if diskPath != "" {
		if encoded, encErr := json.Marshal(&cl); encErr == nil {
			_ = writeCacheFile(diskPath, encoded)
		}
	}
	ddVersionsMu.Lock()
	ddChampions = &cl
	ddChampionsVer = ver
	ddVersionsMu.Unlock()
	return &cl, nil
}

func cachedChampions(version string) *ChampionList {
	ddVersionsMu.Lock()
	defer ddVersionsMu.Unlock()
	if ddChampions == nil {
		return nil
	}
	if version != "" && ddChampionsVer != version {
		return nil
	}
	return ddChampions
}

// ProfileIconList from Data Dragon
type ProfileIconList struct {
	Data map[string]ProfileIconData `json:"data"`
}

// FlexibleInt accepts the mixed ID formats used by Data Dragon. Older
// profile-icon entries use JSON numbers while newer entries are sometimes
// serialized as quoted strings.
type FlexibleInt int

func (id *FlexibleInt) UnmarshalJSON(data []byte) error {
	var number int
	if err := json.Unmarshal(data, &number); err == nil {
		*id = FlexibleInt(number)
		return nil
	}

	var text string
	if err := json.Unmarshal(data, &text); err != nil {
		return fmt.Errorf("profile icon id must be a number or string: %w", err)
	}
	parsed, err := strconv.Atoi(strings.TrimSpace(text))
	if err != nil {
		return fmt.Errorf("parse profile icon id %q: %w", text, err)
	}
	*id = FlexibleInt(parsed)
	return nil
}

type ProfileIconData struct {
	ID    FlexibleInt `json:"id"`
	Image struct {
		Full   string `json:"full"`
		Sprite string `json:"sprite"`
		Group  string `json:"group"`
	} `json:"image"`
	Name string `json:"name"`
}

func cachedProfileIcons(version string) *ProfileIconList {
	ddVersionsMu.Lock()
	defer ddVersionsMu.Unlock()
	if ddProfileIcons == nil {
		return nil
	}
	if version != "" && ddProfileIconsVer != version {
		return nil
	}
	return ddProfileIcons
}

// GetProfileIcons fetches all profile icons from Data Dragon (cached in memory and on disk).
func GetProfileIcons() (*ProfileIconList, error) {
	ver, err := GetLatestDDragonVersion()
	if err != nil {
		if cached := cachedProfileIcons(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	if cached := cachedProfileIcons(ver); cached != nil {
		return cached, nil
	}

	var diskPath string
	if root, rootErr := resolveCacheRoot(); rootErr == nil && isSafeVersionToken(ver) {
		diskPath = filepath.Join(root, "ddragon", ver, "profileicon.json")
		if cachedBytes, ok := readFreshCacheFile(diskPath, 0); ok {
			var pil ProfileIconList
			if json.Unmarshal(cachedBytes, &pil) == nil && len(pil.Data) > 0 {
				ddVersionsMu.Lock()
				ddProfileIcons = &pil
				ddProfileIconsVer = ver
				ddVersionsMu.Unlock()
				return &pil, nil
			}
		}
	}

	url := fmt.Sprintf("%s/cdn/%s/data/en_US/profileicon.json", ddragonCDN, ver)
	resp, err := ddragonGet(url)
	if err != nil {
		if cached := cachedProfileIcons(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	defer resp.Body.Close()

	var pil ProfileIconList
	if err := decodeDDragonResponse(resp, &pil); err != nil {
		if cached := cachedProfileIcons(""); cached != nil {
			return cached, nil
		}
		return nil, err
	}
	if diskPath != "" {
		if encoded, encErr := json.Marshal(&pil); encErr == nil {
			_ = writeCacheFile(diskPath, encoded)
		}
	}
	ddVersionsMu.Lock()
	ddProfileIcons = &pil
	ddProfileIconsVer = ver
	ddVersionsMu.Unlock()
	return &pil, nil
}

// ---------------------------------------------------------------------------
// URL builders for frontend
// ---------------------------------------------------------------------------

// ChampionIconURL returns the CDN URL for a champion's square icon.
func ChampionIconURL(version, championID string) string {
	return fmt.Sprintf("%s/cdn/%s/img/champion/%s.png", ddragonCDN, version, championID)
}

// ChampionSplashURL returns the CDN URL for a champion's splash art.
func ChampionSplashURL(championID string) string {
	return fmt.Sprintf("%s/cdn/img/champion/splash/%s_0.jpg", ddragonCDN, championID)
}

// ProfileIconURL returns the CDN URL for a profile icon by ID.
func ProfileIconURL(version string, iconID int) string {
	return fmt.Sprintf("%s/cdn/%s/img/profileicon/%d.png", ddragonCDN, version, iconID)
}
