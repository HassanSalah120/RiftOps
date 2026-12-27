package riotapi

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/atomicfile"
)

const (
	maxCachedImageBytes = 8 << 20
	versionsDiskTTL     = 6 * time.Hour
)

var (
	cacheDirMu       sync.RWMutex
	cacheDirOverride string

	inflightMu    sync.Mutex
	inflightCalls = make(map[string]*inflightResult)
)

type inflightResult struct {
	done        chan struct{}
	data        []byte
	contentType string
	err         error
}

// SetCacheDir overrides the root directory used for persisted Data Dragon and
// icon caches. Passing an empty string restores os.UserCacheDir/RiftOps.
func SetCacheDir(dir string) {
	cacheDirMu.Lock()
	cacheDirOverride = strings.TrimSpace(dir)
	cacheDirMu.Unlock()
}

// ResetMemoryCacheForTest clears in-memory Data Dragon metadata caches.
func ResetMemoryCacheForTest() {
	ddVersionsMu.Lock()
	ddVersions = nil
	ddVersionsTime = time.Time{}
	ddChampions = nil
	ddChampionsVer = ""
	ddProfileIcons = nil
	ddProfileIconsVer = ""
	ddVersionsMu.Unlock()
}

func resolveCacheRoot() (string, error) {
	cacheDirMu.RLock()
	override := cacheDirOverride
	cacheDirMu.RUnlock()
	if override != "" {
		return override, nil
	}
	base, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "RiftOps"), nil
}

func readFreshCacheFile(path string, maxAge time.Duration) ([]byte, bool) {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() == 0 {
		return nil, false
	}
	if maxAge > 0 && time.Since(info.ModTime()) > maxAge {
		return nil, false
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	return data, true
}

func writeCacheFile(path string, data []byte) error {
	if len(data) == 0 {
		return nil
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(dir, "cache-*.tmp")
	if err != nil {
		return err
	}
	tempPath := temp.Name()
	defer os.Remove(tempPath)
	if _, err := temp.Write(data); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return atomicfile.Replace(tempPath, path)
}

func detectCachedImageType(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	contentType := http.DetectContentType(data)
	switch contentType {
	case "image/png", "image/jpeg", "image/webp", "image/gif":
		return contentType
	default:
		return ""
	}
}

func isSafeVersionToken(version string) bool {
	if version == "" || len(version) > 32 {
		return false
	}
	for _, r := range version {
		if (r < '0' || r > '9') && r != '.' && r != '_' {
			return false
		}
	}
	return !strings.Contains(version, "..")
}

func doSingleflightBytes(key string, fn func() ([]byte, string, error)) ([]byte, string, error) {
	inflightMu.Lock()
	if call, ok := inflightCalls[key]; ok {
		inflightMu.Unlock()
		<-call.done
		return call.data, call.contentType, call.err
	}
	call := &inflightResult{done: make(chan struct{})}
	inflightCalls[key] = call
	inflightMu.Unlock()

	defer func() {
		close(call.done)
		inflightMu.Lock()
		delete(inflightCalls, key)
		inflightMu.Unlock()
	}()

	call.data, call.contentType, call.err = fn()
	return call.data, call.contentType, call.err
}

func fetchImageBytes(url string) ([]byte, string, error) {
	resp, err := ddragonGet(url)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("image server returned %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxCachedImageBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(body) > maxCachedImageBytes {
		return nil, "", fmt.Errorf("image exceeded %d bytes", maxCachedImageBytes)
	}
	contentType := detectCachedImageType(body)
	if contentType == "" {
		return nil, "", fmt.Errorf("response from %s was not a valid image", url)
	}
	return body, contentType, nil
}

// GetProfileIconBytes resolves a League profile icon image from RiftOps'
// persistent local disk cache first, fetching once from the local LCU,
// Data Dragon, or CommunityDragon and saving valid image bytes for reuse.
func GetProfileIconBytes(id int, version string, lcuFetch func(path string) ([]byte, error)) ([]byte, string, error) {
	if id < 0 || id > 100_000_000 {
		return nil, "", fmt.Errorf("invalid profile icon id %d", id)
	}

	var diskPath string
	if root, err := resolveCacheRoot(); err == nil {
		diskPath = filepath.Join(root, "profile-icons", fmt.Sprintf("%d.img", id))
		if cached, ok := readFreshCacheFile(diskPath, 0); ok {
			if ct := detectCachedImageType(cached); ct != "" {
				return cached, ct, nil
			}
		}
	}

	return doSingleflightBytes(fmt.Sprintf("profile-icon:%d", id), func() ([]byte, string, error) {
		if diskPath != "" {
			if cached, ok := readFreshCacheFile(diskPath, 0); ok {
				if ct := detectCachedImageType(cached); ct != "" {
					return cached, ct, nil
				}
			}
		}

		var data []byte
		var contentType string

		if lcuFetch != nil {
			if lcuBytes, err := lcuFetch(fmt.Sprintf("/lol-game-data/assets/v1/profile-icons/%d.jpg", id)); err == nil {
				if ct := detectCachedImageType(lcuBytes); ct != "" {
					data = lcuBytes
					contentType = ct
				}
			}
		}

		if len(data) == 0 {
			ver := strings.TrimSpace(version)
			if !isSafeVersionToken(ver) {
				ver, _ = GetLatestDDragonVersion()
			}
			if isSafeVersionToken(ver) {
				if imgBytes, ct, err := fetchImageBytes(fmt.Sprintf("%s/cdn/%s/img/profileicon/%d.png", ddragonCDN, ver, id)); err == nil {
					data = imgBytes
					contentType = ct
				}
			}
		}

		if len(data) == 0 {
			if imgBytes, ct, err := fetchImageBytes(fmt.Sprintf("%s/latest/plugins/rcp-be-lol-game-data/global/default/v1/profile-icons/%d.jpg", cdragonCDN, id)); err == nil {
				data = imgBytes
				contentType = ct
			}
		}

		if len(data) == 0 || contentType == "" {
			return nil, "", fmt.Errorf("profile icon %d unavailable", id)
		}
		if diskPath != "" {
			_ = writeCacheFile(diskPath, data)
		}
		return data, contentType, nil
	})
}

func lcuIconCacheRelPath(assetPath string) (string, bool) {
	cleaned := strings.TrimSpace(strings.ReplaceAll(assetPath, `\`, "/"))
	if strings.Contains(cleaned, "..") || strings.ContainsAny(cleaned, "?#") {
		return "", false
	}
	for _, prefix := range []string{"/lol-game-data/assets/v1/profile-icons/", "/lol-game-data/assets/v1/champion-icons/"} {
		if strings.HasPrefix(cleaned, prefix) {
			rest := strings.TrimPrefix(cleaned, "/lol-game-data/assets/v1/")
			ext := strings.ToLower(filepath.Ext(rest))
			if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp") && len(rest) <= 128 {
				return filepath.FromSlash(rest), true
			}
		}
	}
	return "", false
}

// CacheOrFetchLCUAsset serves cached LCU profile/champion icon bytes from disk
// when available and persists newly fetched image bytes atomically.
func CacheOrFetchLCUAsset(assetPath string, fetch func() ([]byte, error)) ([]byte, string, error) {
	rel, cacheable := lcuIconCacheRelPath(assetPath)
	var diskPath string
	if cacheable {
		if root, err := resolveCacheRoot(); err == nil {
			diskPath = filepath.Join(root, "lcu-assets", rel)
			if cached, ok := readFreshCacheFile(diskPath, 0); ok {
				if ct := detectCachedImageType(cached); ct != "" {
					return cached, ct, nil
				}
			}
		}
	}

	if !cacheable || diskPath == "" {
		if fetch == nil {
			return nil, "", fmt.Errorf("asset fetcher unavailable")
		}
		data, err := fetch()
		if err != nil {
			return nil, "", err
		}
		return data, detectCachedImageType(data), nil
	}

	return doSingleflightBytes("lcu:"+rel, func() ([]byte, string, error) {
		if cached, ok := readFreshCacheFile(diskPath, 0); ok {
			if ct := detectCachedImageType(cached); ct != "" {
				return cached, ct, nil
			}
		}
		if fetch == nil {
			return nil, "", fmt.Errorf("asset fetcher unavailable")
		}
		data, err := fetch()
		if err != nil {
			return nil, "", err
		}
		ct := detectCachedImageType(data)
		if ct != "" {
			_ = writeCacheFile(diskPath, data)
		}
		return data, ct, nil
	})
}
