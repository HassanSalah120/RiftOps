package riotapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

var minimalPNG = []byte{
	0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
	0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
	0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
	0x42, 0x60, 0x82,
}

func TestProfileIconListAcceptsNumericAndStringIDs(t *testing.T) {
	var icons ProfileIconList
	if err := json.Unmarshal([]byte(`{"data":{"numeric":{"id":0},"string":{"id":"50"}}}`), &icons); err != nil {
		t.Fatalf("decode mixed profile icon IDs: %v", err)
	}
	if got := int(icons.Data["numeric"].ID); got != 0 {
		t.Fatalf("numeric ID = %d, want 0", got)
	}
	if got := int(icons.Data["string"].ID); got != 50 {
		t.Fatalf("string ID = %d, want 50", got)
	}
}

func TestProfileIconListRejectsInvalidStringID(t *testing.T) {
	var icons ProfileIconList
	if err := json.Unmarshal([]byte(`{"data":{"invalid":{"id":"not-a-number"}}}`), &icons); err == nil {
		t.Fatal("expected invalid profile icon ID to fail decoding")
	}
}

func TestGetProfileIconsAndIconBytesPersistAcrossMemoryReset(t *testing.T) {
	cacheDir := t.TempDir()
	SetCacheDir(cacheDir)
	ResetMemoryCacheForTest()
	prevDD, prevCD := ddragonCDN, cdragonCDN
	t.Cleanup(func() {
		SetCacheDir("")
		ResetMemoryCacheForTest()
		ddragonCDN = prevDD
		cdragonCDN = prevCD
	})

	var versionsCalls, profileJSONCalls, iconCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/versions.json":
			versionsCalls.Add(1)
			_, _ = w.Write([]byte(`["15.9.1"]`))
		case "/cdn/15.9.1/data/en_US/profileicon.json":
			profileJSONCalls.Add(1)
			_, _ = w.Write([]byte(`{"data":{"29":{"id":29,"name":"Blue Minion","image":{"full":"29.png","sprite":"profileicon0.png","group":"profileicon"}}}}`))
		case "/cdn/15.9.1/img/profileicon/29.png":
			iconCalls.Add(1)
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(minimalPNG)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	ddragonCDN = srv.URL
	cdragonCDN = srv.URL

	icons, err := GetProfileIcons()
	if err != nil {
		t.Fatalf("GetProfileIcons first call failed: %v", err)
	}
	if len(icons.Data) != 1 || icons.Data["29"].Name != "Blue Minion" {
		t.Fatalf("unexpected profile icons payload: %#v", icons)
	}

	img, ct, err := GetProfileIconBytes(29, "", nil)
	if err != nil {
		t.Fatalf("GetProfileIconBytes first call failed: %v", err)
	}
	if ct != "image/png" || !bytes.Equal(img, minimalPNG) {
		t.Fatalf("unexpected image result: ct=%q len=%d", ct, len(img))
	}

	// Simulate app restart by clearing all in-memory caches and verifying disk cache avoids HTTP hits.
	ResetMemoryCacheForTest()

	icons2, err := GetProfileIcons()
	if err != nil || icons2.Data["29"].Name != "Blue Minion" {
		t.Fatalf("GetProfileIcons second call after reset failed: err=%v icons=%#v", err, icons2)
	}
	img2, ct2, err := GetProfileIconBytes(29, "", nil)
	if err != nil || ct2 != "image/png" || !bytes.Equal(img2, minimalPNG) {
		t.Fatalf("GetProfileIconBytes second call after reset failed: err=%v ct=%q", err, ct2)
	}

	if versionsCalls.Load() != 1 || profileJSONCalls.Load() != 1 || iconCalls.Load() != 1 {
		t.Fatalf("expected 1 upstream fetch each, got versions=%d json=%d icon=%d",
			versionsCalls.Load(), profileJSONCalls.Load(), iconCalls.Load())
	}
}

func TestGetProfileIconBytesRejectsInvalidHTMLPayload(t *testing.T) {
	cacheDir := t.TempDir()
	SetCacheDir(cacheDir)
	ResetMemoryCacheForTest()
	prevDD, prevCD := ddragonCDN, cdragonCDN
	t.Cleanup(func() {
		SetCacheDir("")
		ResetMemoryCacheForTest()
		ddragonCDN = prevDD
		cdragonCDN = prevCD
	})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>not an image</html>"))
	}))
	defer srv.Close()
	ddragonCDN = srv.URL
	cdragonCDN = srv.URL

	if _, _, err := GetProfileIconBytes(999999, "15.9.1", nil); err == nil {
		t.Fatal("expected HTML error body to be rejected")
	}
}
