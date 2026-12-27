package engine

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sync"
	"testing"

	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/settings"
)

func newTestEngine(t *testing.T) (*Engine, settings.Store) {
	t.Helper()
	store := settings.Store{Path: filepath.Join(t.TempDir(), "settings.json")}
	backend, err := New(store)
	if err != nil {
		t.Fatal(err)
	}
	return backend, store
}

func TestRiotIDMatchRequiresBothNamesAndTags(t *testing.T) {
	for _, test := range []struct {
		a, b string
		want bool
	}{
		{" Player#NA1 ", "player#na1", true},
		{"Player#NA1", "Player#EUW", false},
		{"Player#NA1", "Other#NA1", false},
		{"Player#NA1", "", false},
	} {
		if got := sameRiotID(test.a, test.b); got != test.want {
			t.Fatalf("sameRiotID(%q, %q) = %v, want %v", test.a, test.b, got, test.want)
		}
	}
}

func TestProfileExpectedRiotIDIgnoresLegacyLoginUsername(t *testing.T) {
	for _, test := range []struct {
		value string
		want  string
	}{
		{value: "magdylvs9", want: ""},
		{value: "Dynamoo#2208", want: "Dynamoo#2208"},
		{value: "#2208", want: ""},
		{value: "Dynamoo#", want: ""},
	} {
		if got := profileExpectedRiotID(test.value); got != test.want {
			t.Errorf("profileExpectedRiotID(%q) = %q, want %q", test.value, got, test.want)
		}
	}
}

func TestFailPreservesDisabledState(t *testing.T) {
	backend, _ := newTestEngine(t)
	if err := backend.SetEnabled(context.Background(), false); err != nil {
		t.Fatal(err)
	}
	want := errors.New("preflight failed")
	if got := backend.fail(model.GameLeague, model.StatusOffline, want); !errors.Is(got, want) {
		t.Fatalf("fail() = %v, want %v", got, want)
	}
	if snapshot := backend.Snapshot(); snapshot.Enabled {
		t.Fatal("error snapshot re-enabled presence masking")
	}
}

func TestActiveProxyIsNotDowngradedByLaterChatEndpointRefresh(t *testing.T) {
	backend, _ := newTestEngine(t)
	backend.emit(Snapshot{
		Phase:   PhaseActive,
		Game:    model.GameLeague,
		Status:  model.StatusOffline,
		Enabled: true,
		Detail:  "League chat proxy connected",
	})
	backend.emit(Snapshot{
		Phase:   PhaseWaiting,
		Game:    model.GameLeague,
		Status:  model.StatusOffline,
		Enabled: true,
		Detail:  "Riot chat endpoint found; completing secure handshake",
	})

	snapshot := backend.Snapshot()
	if snapshot.Phase != PhaseActive || snapshot.Detail != "League chat proxy connected" {
		t.Fatalf("active proxy snapshot was downgraded: %+v", snapshot)
	}
}

func TestInvalidGameDoesNotLeaveEngineRunning(t *testing.T) {
	backend, _ := newTestEngine(t)
	for range 2 {
		err := backend.Run(context.Background(), RunOptions{Game: model.GamePrompt})
		if err == nil || err.Error() != "select a game before launching" {
			t.Fatalf("Run() error = %v", err)
		}
	}
}

func TestEnsureLoopbackEndpointAcceptsLoopbackIP(t *testing.T) {
	if err := ensureLoopbackEndpoint(context.Background(), "127.0.0.1"); err != nil {
		t.Fatalf("loopback endpoint rejected: %v", err)
	}
}

func TestEnsureLoopbackEndpointAcceptsLocalhostName(t *testing.T) {
	if err := ensureLoopbackEndpoint(context.Background(), "localhost"); err != nil {
		t.Fatalf("localhost endpoint rejected: %v", err)
	}
}

func TestEnsureLoopbackEndpointAcceptsConfiguredDomain(t *testing.T) {
	if err := ensureLoopbackEndpoint(context.Background(), LocalhostDomain); err != nil {
		t.Fatalf("%s endpoint rejected: %v", LocalhostDomain, err)
	}
}

func TestEnsureLoopbackEndpointRejectsNonLoopbackIP(t *testing.T) {
	if err := ensureLoopbackEndpoint(context.Background(), "192.0.2.1"); err == nil {
		t.Fatal("non-loopback endpoint was accepted")
	}
}

func TestNativeAvailabilityRejectsRiotClientLockfile(t *testing.T) {
	lockfile := &riotclient.Lockfile{Source: "riot-client"}
	if err := setNativeAvailabilityWithLockfile(context.Background(), lockfile, model.StatusOffline); err == nil {
		t.Fatal("Riot Client lockfile was accepted for a League chat endpoint")
	}
}

func TestNativeOfflineCannotReportMaskingSuccess(t *testing.T) {
	requests := 0
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		_, _ = w.Write([]byte(`{"availability":"chat"}`))
	}))
	defer server.Close()
	lf := &riotclient.Lockfile{Source: "league", BaseURL: server.URL, Password: "synthetic-password"}
	if err := setNativeAvailabilityWithLockfile(context.Background(), lf, model.StatusOffline); err == nil {
		t.Fatal("reported Offline success without a masking proxy")
	}
	if requests != 0 {
		t.Fatal("tried to implement masking with native availability")
	}
}

func TestConcurrentPreferenceWritesPersistLatestState(t *testing.T) {
	backend, store := newTestEngine(t)
	var group sync.WaitGroup
	for index := range 12 {
		group.Add(1)
		go func() {
			defer group.Done()
			if index%2 == 0 {
				_ = backend.SetStatus(context.Background(), model.StatusMobile)
				return
			}
			_ = backend.SetEnabled(context.Background(), index%3 == 0)
		}()
	}
	group.Wait()

	persisted, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	current := backend.Settings()
	if persisted.Status != current.Status || persisted.Enabled != current.Enabled {
		t.Fatalf("persisted status = %s/%t, current = %s/%t", persisted.Status, persisted.Enabled, current.Status, current.Enabled)
	}
}

func TestAllowMultipleClientArgument(t *testing.T) {
	if !hasAllowMultipleClients([]string{"--foo", "--allow-multiple-clients"}) {
		t.Fatal("expected allow-multiple-clients to be detected")
	}
	if hasAllowMultipleClients([]string{"--foo=allow-multiple-clients"}) {
		t.Fatal("argument value was mistaken for the option name")
	}
}

func TestInvalidPreferencesDoNotPoisonEngineState(t *testing.T) {
	backend, _ := newTestEngine(t)
	want := backend.Settings()
	if err := backend.SavePreferences("unknown", settings.StartupLast, true, true); err == nil {
		t.Fatal("invalid game was accepted")
	}
	if got := backend.Settings(); !reflect.DeepEqual(got, want) {
		t.Fatalf("settings changed after validation failure: got %+v, want %+v", got, want)
	}
}

func TestSaveRiotClientPathValidatesAndPersists(t *testing.T) {
	backend, store := newTestEngine(t)
	name := "RiotClientServices"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	executable := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(executable, []byte("test"), 0755); err != nil {
		t.Fatal(err)
	}
	resolved, err := backend.SaveRiotClientPath(executable)
	if err != nil {
		t.Fatal(err)
	}
	if resolved != executable {
		t.Fatalf("resolved path = %q, want %q", resolved, executable)
	}
	persisted, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if persisted.RiotClientPath != executable {
		t.Fatalf("persisted path = %q, want %q", persisted.RiotClientPath, executable)
	}
}

func TestLaunchProfileSelectionPersistsAndUpdatesSnapshot(t *testing.T) {
	backend, store := newTestEngine(t)
	profile := settings.NewProfile("League main")
	profile.LoginUsername = "magdylvs9"
	profile.RiotID = "Player#EUW"
	profile.Region = "EUW1"
	profile.DefaultGame = model.GameLeague
	profile.Status = model.StatusMobile
	if err := backend.SaveLaunchProfile(profile); err != nil {
		t.Fatal(err)
	}
	if err := backend.SelectLaunchProfile(profile.ID); err != nil {
		t.Fatal(err)
	}
	if got := backend.ActiveLaunchProfile(); got.ID != profile.ID || got.LoginUsername != profile.LoginUsername || got.RiotID != profile.RiotID {
		t.Fatalf("active profile = %+v", got)
	}
	if snapshot := backend.Snapshot(); snapshot.Game != model.GameLeague || snapshot.Status != model.StatusMobile {
		t.Fatalf("snapshot = %+v", snapshot)
	}
	persisted, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if persisted.ActiveProfileID != profile.ID || persisted.ActiveProfile().LoginUsername != profile.LoginUsername {
		t.Fatalf("persisted active profile = %+v, want login username %q", persisted.ActiveProfile(), profile.LoginUsername)
	}
}

func TestEnsureLoopbackHostOrDNSAllowsDNSFallbackWithoutAdmin(t *testing.T) {
	attempts := 0
	err := ensureLoopbackHostOrDNS(
		context.Background(),
		"riftops-test.duckdns.org",
		func(string) error { return errors.New("cannot update the Windows hosts file; run RiftOps as administrator") },
		func(context.Context, string) error {
			attempts++
			if attempts < 2 {
				return errors.New("temporary dns cache miss")
			}
			return nil
		},
	)
	if err != nil {
		t.Fatalf("expected DNS loopback fallback to succeed, got %v", err)
	}
	if attempts != 2 {
		t.Fatalf("resolve attempts = %d, want 2", attempts)
	}
}

func TestEnsureLoopbackHostOrDNSReturnsHostErrorWhenDNSFails(t *testing.T) {
	wantErr := errors.New("cannot update the Windows hosts file; run RiftOps as administrator")
	err := ensureLoopbackHostOrDNS(
		context.Background(),
		"riftops-test.duckdns.org",
		func(string) error { return wantErr },
		func(context.Context, string) error { return errors.New("no loopback") },
	)
	if !errors.Is(err, wantErr) {
		t.Fatalf("err = %v, want %v", err, wantErr)
	}
}
