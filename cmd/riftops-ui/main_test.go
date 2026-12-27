package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"sync"
	"testing"

	"github.com/HassanSalah120/RiftOps/internal/engine"
	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/playflow"
	"github.com/HassanSalah120/RiftOps/internal/qol"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
	"github.com/HassanSalah120/RiftOps/internal/settings"
)

func TestProfileVerificationRequiresExpectedAuthorizedAccount(t *testing.T) {
	for _, test := range []struct {
		expected string
		account  riotclient.RiotAccountSession
		want     string
	}{
		{"puuid-a", riotclient.RiotAccountSession{PUUID: "puuid-a", Authorized: true}, "verified"},
		{"puuid-a", riotclient.RiotAccountSession{PUUID: "puuid-b", Authorized: true}, "wrong-account"},
		{"puuid-a", riotclient.RiotAccountSession{PUUID: "puuid-b"}, ""},
		{"", riotclient.RiotAccountSession{PUUID: "puuid-b", Authorized: true}, ""},
	} {
		if got := profileVerification(test.expected, test.account); got != test.want {
			t.Fatalf("profileVerification() = %q, want %q", got, test.want)
		}
	}
}

func TestAccountHandlersRejectOverlappingOperations(t *testing.T) {
	profileSessionMu.Lock()
	defer profileSessionMu.Unlock()
	for _, handler := range []http.HandlerFunc{switchProfile, selectProfile, captureSession, forgetSession, saveProfile, deleteProfile, importProfiles, startEngine} {
		recorder := httptest.NewRecorder()
		handler(recorder, httptest.NewRequest(http.MethodPost, "/", nil))
		if recorder.Code != http.StatusConflict {
			t.Fatalf("overlapping account operation returned %d", recorder.Code)
		}
	}
}

func TestConnectedServerOnlyMatchesSameAuthorizedRiotAccount(t *testing.T) {
	league := riotclient.ConnectedLeagueAccount{PUUID: "account-a", Region: "EUW1"}
	if !connectedAccountMatches(league, riotclient.RiotAccountSession{PUUID: "account-a", Authorized: true}) {
		t.Fatal("matching connected account was rejected")
	}
	if connectedAccountMatches(league, riotclient.RiotAccountSession{PUUID: "account-b", Authorized: true}) ||
		connectedAccountMatches(league, riotclient.RiotAccountSession{PUUID: "account-a"}) {
		t.Fatal("server detection crossed an account boundary")
	}
}

func TestMergeQoLPreferencesPreservesUnchangedFields(t *testing.T) {
	current := qol.Preferences{
		AutoAccept:     true,
		AutoStartQueue: true,
		AutoHonor:      true,
		RolePresets:    map[string]qol.RolePreset{"ranked": {First: "TOP", Second: "FILL"}},
	}
	patch := map[string]json.RawMessage{"autoAccept": json.RawMessage("false")}
	merged, err := mergeQoLPreferences(current, patch)
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.AutoAccept || !merged.AutoStartQueue || !merged.AutoHonor {
		t.Fatalf("mergeQoLPreferences() reset unchanged fields: %#v", merged)
	}
	if got := merged.RolePresets["ranked"]; got.First != "TOP" || got.Second != "FILL" {
		t.Fatalf("mergeQoLPreferences() reset role presets: %#v", merged.RolePresets)
	}
}

func TestMergeQoLPreferencesRejectsInvalidPatchField(t *testing.T) {
	_, err := mergeQoLPreferences(qol.Preferences{}, map[string]json.RawMessage{"autoAccept": json.RawMessage(`"yes"`)})
	if err == nil {
		t.Fatal("mergeQoLPreferences() accepted a non-boolean autoAccept value")
	}
}

func TestMergeQoLPreferencesClampsAutoAcceptDelay(t *testing.T) {
	merged, err := mergeQoLPreferences(qol.Preferences{}, map[string]json.RawMessage{
		"autoAcceptDelaySeconds": json.RawMessage(`99`),
	})
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.AutoAcceptDelaySeconds != qol.MaxAutoAcceptDelaySeconds {
		t.Fatalf("delay = %d, want %d", merged.AutoAcceptDelaySeconds, qol.MaxAutoAcceptDelaySeconds)
	}

	merged, err = mergeQoLPreferences(qol.Preferences{}, map[string]json.RawMessage{
		"autoAcceptDelaySeconds": json.RawMessage(`-5`),
	})
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.AutoAcceptDelaySeconds != 0 {
		t.Fatalf("negative delay = %d, want 0", merged.AutoAcceptDelaySeconds)
	}
}

func TestMergeQoLPreferencesValidatesAndPersistsPlayFlowPolicy(t *testing.T) {
	current := qol.Preferences{AutoAccept: false, AutoStartQueue: false, AutoAcceptDelaySeconds: 1}
	merged, err := mergeQoLPreferences(current, map[string]json.RawMessage{
		"playFlow": json.RawMessage(`{"primaryRole":" middle ","secondaryRole":"top","pickTimingMode":"after","pickTimingSeconds":999,"autoAccept":true,"autoQueue":true,"autoAcceptDelaySeconds":99,"autoPickOrderToLast":true,"autoPickOrderTarget":"pick-3"}`),
	})
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.PlayFlow == nil {
		t.Fatal("Play & Queue policy was not stored")
	}
	flow := merged.PlayFlow
	if flow.PrimaryRole != "MIDDLE" || flow.SecondaryRole != "TOP" || flow.PickTimingSeconds != qol.MaxPlayFlowTimingSeconds {
		t.Fatalf("normalized policy = %#v", flow)
	}
	if !merged.AutoAccept || !merged.AutoStartQueue || merged.AutoAcceptDelaySeconds != qol.MaxAutoAcceptDelaySeconds {
		t.Fatalf("shared match-flow fields were not synchronized: %#v", merged)
	}
	if !flow.AutoPickOrderToLast {
		t.Fatal("auto pick-order-to-last preference was not persisted")
	}
	if flow.AutoPickOrderTarget != "pick-3" {
		t.Fatalf("auto pick-order target = %q, want pick-3", flow.AutoPickOrderTarget)
	}
}

func TestMergeQoLPreferencesPlayFlowPatchPreservesUnchangedFields(t *testing.T) {
	flow := qol.DefaultPlayFlowPreferences()
	flow.PickChampionID = 103
	current := qol.Preferences{AutoAccept: true, AutoStartQueue: true, AutoAcceptDelaySeconds: 4, PlayFlow: &flow}
	merged, err := mergeQoLPreferences(current, map[string]json.RawMessage{
		"playFlow": json.RawMessage(`{"autoPick":false}`),
	})
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.PlayFlow == nil || merged.PlayFlow.AutoPick || merged.PlayFlow.PickChampionID != 103 || !merged.AutoAccept || !merged.AutoStartQueue || merged.AutoAcceptDelaySeconds != 4 {
		t.Fatalf("partial Play & Queue patch reset fields: %#v", merged)
	}
}

func TestMergeQoLPreferencesPlayFlowRolePlanPatchPreservesOtherRoles(t *testing.T) {
	flow := qol.DefaultPlayFlowPreferences()
	flow.RoleAwarePicks = true
	flow.RolePickPlans = map[string]qol.RolePickPlan{
		"TOP": {PickChampionID: 86, FallbackPickChampionID: 54},
	}
	current := qol.Preferences{PlayFlow: &flow}
	merged, err := mergeQoLPreferences(current, map[string]json.RawMessage{
		"playFlow": json.RawMessage(`{"rolePickPlans":{"JUNGLE":{"pickChampionId":19,"fallbackPickChampionId":32}},"roleAwarePicks":true}`),
	})
	if err != nil {
		t.Fatalf("mergeQoLPreferences() error = %v", err)
	}
	if merged.PlayFlow == nil || !merged.PlayFlow.RoleAwarePicks {
		t.Fatal("role-aware picks were not enabled")
	}
	if merged.PlayFlow.RolePickPlans["TOP"].PickChampionID != 86 || merged.PlayFlow.RolePickPlans["JUNGLE"].FallbackPickChampionID != 32 {
		t.Fatalf("role plans were not merged safely: %#v", merged.PlayFlow.RolePickPlans)
	}
}

func TestMergeQoLPreferencesPreservesModePrioritiesOnPartialPatch(t *testing.T) {
	flow := qol.DefaultPlayFlowPreferences()
	flow.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "bravery"}, {Type: "champion", ChampionID: 103}, {Type: "firstAvailable"}}
	flow.ARAMChampionPriority = []int{22, 103}
	current := qol.Preferences{PlayFlow: &flow}
	merged, err := mergeQoLPreferences(current, map[string]json.RawMessage{
		"playFlow": json.RawMessage(`{"autoPick":false}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	if merged.PlayFlow == nil || !reflect.DeepEqual(merged.PlayFlow.ArenaPickPriority, flow.ArenaPickPriority) || !reflect.DeepEqual(merged.PlayFlow.ARAMChampionPriority, flow.ARAMChampionPriority) {
		t.Fatalf("partial patch reset mode priorities: %#v", merged.PlayFlow)
	}
}

func TestPlayFlowRuntimeHandlersValidateMethodAndCycleMode(t *testing.T) {
	previous := playFlowRuntime
	t.Cleanup(func() {
		if playFlowRuntime != nil {
			playFlowRuntime.Stop()
		}
		playFlowRuntime = previous
	})
	playFlowRuntime = playflow.New(func() playflow.Client { return nil }, qol.DefaultPlayFlowPreferences)

	statusRecorder := httptest.NewRecorder()
	playFlowRuntimeStatusHandler(statusRecorder, httptest.NewRequest(http.MethodGet, "/api/play-flow/runtime", nil))
	if statusRecorder.Code != http.StatusOK {
		t.Fatalf("runtime status returned %d: %s", statusRecorder.Code, statusRecorder.Body.String())
	}

	startRecorder := httptest.NewRecorder()
	playFlowRuntimeStartHandler(startRecorder, httptest.NewRequest(http.MethodPost, "/api/play-flow/runtime/start", bytes.NewBufferString(`{"cycleMode":"forever"}`)))
	if startRecorder.Code != http.StatusBadRequest {
		t.Fatalf("invalid runtime start returned %d, want %d", startRecorder.Code, http.StatusBadRequest)
	}

	stopRecorder := httptest.NewRecorder()
	playFlowRuntimeStopHandler(stopRecorder, httptest.NewRequest(http.MethodGet, "/api/play-flow/runtime/stop", nil))
	if stopRecorder.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET runtime stop returned %d, want %d", stopRecorder.Code, http.StatusMethodNotAllowed)
	}

	remoteRecorder := httptest.NewRecorder()
	remoteRequest := httptest.NewRequest(http.MethodPost, "/api/play-flow/runtime/start", bytes.NewBufferString(`{"cycleMode":"single"}`))
	remoteRequest = remoteRequest.WithContext(context.WithValue(remoteRequest.Context(), remoteRequestKey{}, true))
	playFlowRuntimeStartHandler(remoteRecorder, remoteRequest)
	if remoteRecorder.Code != http.StatusForbidden {
		t.Fatalf("remote runtime start returned %d, want %d", remoteRecorder.Code, http.StatusForbidden)
	}

	eventsRecorder := httptest.NewRecorder()
	playFlowDraftEventsHandler(eventsRecorder, httptest.NewRequest(http.MethodGet, "/api/play-flow/draft/events", nil))
	if eventsRecorder.Code != http.StatusOK {
		t.Fatalf("draft events returned %d: %s", eventsRecorder.Code, eventsRecorder.Body.String())
	}

	remoteEventsRecorder := httptest.NewRecorder()
	remoteEventsReq := httptest.NewRequest(http.MethodGet, "/api/play-flow/draft/events", nil)
	remoteEventsReq = remoteEventsReq.WithContext(context.WithValue(remoteEventsReq.Context(), remoteRequestKey{}, true))
	playFlowDraftEventsHandler(remoteEventsRecorder, remoteEventsReq)
	if remoteEventsRecorder.Code != http.StatusForbidden {
		t.Fatalf("remote draft events returned %d, want %d", remoteEventsRecorder.Code, http.StatusForbidden)
	}
}

func TestMergeQoLPreferencesRejectsInvalidPlayFlowPolicy(t *testing.T) {
	_, err := mergeQoLPreferences(qol.Preferences{}, map[string]json.RawMessage{
		"playFlow": json.RawMessage(`{"pickTimingMode":"untrusted"}`),
	})
	if err == nil {
		t.Fatal("invalid Play & Queue policy was accepted")
	}
}

func TestQoLPreferencesHandlerClampsAutoAcceptDelay(t *testing.T) {
	previous := qolManager
	t.Cleanup(func() { qolManager = previous })
	manager, err := qol.NewManager(filepath.Join(t.TempDir(), "qol.json"))
	if err != nil {
		t.Fatalf("qol.NewManager() error = %v", err)
	}
	qolManager = manager

	recorder := httptest.NewRecorder()
	qolPreferencesHandler(recorder, httptest.NewRequest(http.MethodPost, "/api/qol/preferences", bytes.NewBufferString(`{"autoAcceptDelaySeconds":99}`)))
	if recorder.Code != http.StatusOK {
		t.Fatalf("delay POST returned %d: %s", recorder.Code, recorder.Body.String())
	}
	var response qol.Preferences
	if err := json.NewDecoder(recorder.Body).Decode(&response); err != nil {
		t.Fatalf("decode delay POST response: %v", err)
	}
	if response.AutoAcceptDelaySeconds != qol.MaxAutoAcceptDelaySeconds {
		t.Fatalf("response delay = %d, want %d", response.AutoAcceptDelaySeconds, qol.MaxAutoAcceptDelaySeconds)
	}
	if got := manager.Preferences().AutoAcceptDelaySeconds; got != qol.MaxAutoAcceptDelaySeconds {
		t.Fatalf("stored delay = %d, want %d", got, qol.MaxAutoAcceptDelaySeconds)
	}
}

func TestQoLPreferencesHandlerMergesPartialPost(t *testing.T) {
	previous := qolManager
	t.Cleanup(func() { qolManager = previous })
	manager, err := qol.NewManager(filepath.Join(t.TempDir(), "qol.json"))
	if err != nil {
		t.Fatalf("qol.NewManager() error = %v", err)
	}
	if err := manager.Update(qol.Preferences{AutoAccept: true, AutoStartQueue: true, AutoAcceptDelaySeconds: 3, AutoAcceptRandomDelay: true}); err != nil {
		t.Fatalf("manager.Update() error = %v", err)
	}
	qolManager = manager

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/qol/preferences", bytes.NewBufferString(`{"autoAccept":false}`))
	qolPreferencesHandler(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("partial QoL POST returned %d: %s", recorder.Code, recorder.Body.String())
	}
	got := manager.Preferences()
	if got.AutoAccept || !got.AutoStartQueue || got.AutoAcceptDelaySeconds != 3 || !got.AutoAcceptRandomDelay {
		t.Fatalf("partial QoL POST reset unchanged fields: %#v", got)
	}
}

func TestQoLPreferencesHandlerMergesConcurrentPartialPosts(t *testing.T) {
	previous := qolManager
	t.Cleanup(func() { qolManager = previous })
	manager, err := qol.NewManager(filepath.Join(t.TempDir(), "qol.json"))
	if err != nil {
		t.Fatalf("qol.NewManager() error = %v", err)
	}
	qolManager = manager

	var group sync.WaitGroup
	for range 12 {
		group.Add(2)
		go func() {
			defer group.Done()
			recorder := httptest.NewRecorder()
			qolPreferencesHandler(recorder, httptest.NewRequest(http.MethodPost, "/api/qol/preferences", bytes.NewBufferString(`{"autoAccept":true}`)))
			if recorder.Code != http.StatusOK {
				t.Errorf("autoAccept partial POST returned %d", recorder.Code)
			}
		}()
		go func() {
			defer group.Done()
			recorder := httptest.NewRecorder()
			qolPreferencesHandler(recorder, httptest.NewRequest(http.MethodPost, "/api/qol/preferences", bytes.NewBufferString(`{"autoStartQueue":true}`)))
			if recorder.Code != http.StatusOK {
				t.Errorf("autoStartQueue partial POST returned %d", recorder.Code)
			}
		}()
	}
	group.Wait()
	got := manager.Preferences()
	if !got.AutoAccept || !got.AutoStartQueue {
		t.Fatalf("concurrent partial POSTs lost a field: %#v", got)
	}
}

func TestLaunchGameArgsUsesValidatedProfileLocaleOnce(t *testing.T) {
	profile := settings.NewProfile("EUW")
	profile.DefaultGame = model.GameLeague
	profile.GameArgs = []string{"--fullscreen", "--locale=de_DE", "--locale", "fr_FR", "--no-splash"}
	profile.LeagueLocale = "en_US"
	got := launchGameArgs(profile)
	want := []string{"--fullscreen", "--no-splash", "--locale=en_US"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("launchGameArgs() = %#v, want %#v", got, want)
	}
}

func TestLaunchGameArgsKeepsGameArgsWhenLocaleIsAutomatic(t *testing.T) {
	profile := settings.NewProfile("EUW")
	profile.GameArgs = []string{"--fullscreen"}
	profile.LeagueLocale = settings.DefaultLeagueLocale
	if got, want := launchGameArgs(profile), profile.GameArgs; !reflect.DeepEqual(got, want) {
		t.Fatalf("launchGameArgs() = %#v, want %#v", got, want)
	}
}

func TestShouldAttachExistingClientForNativeChat(t *testing.T) {
	if !shouldAttachExistingClient(model.GameRiotClient, 1, false) {
		t.Fatal("expected an already-open Riot Client to use native chat")
	}
	if !shouldAttachExistingClient(model.GameLeague, 1, false) {
		t.Fatal("expected League to reuse the existing Riot Client and launch through LCU")
	}
	if shouldAttachExistingClient(model.GameRiotClient, 0, false) {
		t.Fatal("an absent Riot Client cannot be attached")
	}
	if shouldAttachExistingClient(model.GameRiotClient, 1, true) {
		t.Fatal("restart mode must take precedence over attachment")
	}
}

func TestCustomStartRejectsNonPostBeforeTouchingLCU(t *testing.T) {
	recorder := httptest.NewRecorder()
	lcuCustomStartHandler(recorder, httptest.NewRequest(http.MethodGet, "/api/lcu/custom-start", nil))
	if recorder.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET custom start returned %d, want %d", recorder.Code, http.StatusMethodNotAllowed)
	}
}

func TestAutomationHandlersRejectWrongMethodsBeforeTouchingLCU(t *testing.T) {
	tests := []struct {
		name    string
		handler http.HandlerFunc
		method  string
	}{
		{"auto accept", lcuAutoAcceptHandler, http.MethodGet},
		{"decline ready", lcuDeclineReadyHandler, http.MethodGet},
		{"auto requeue", lcuAutoRequeueHandler, http.MethodGet},
		{"stop queue", lcuStopQueueHandler, http.MethodGet},
		{"auto roles", lcuAutoRolesHandler, http.MethodGet},
		{"quit custom", lcuQuitCustomHandler, http.MethodGet},
		{"launch League", lcuLaunchLeagueHandler, http.MethodGet},
		{"dodge", lcuDodgeHandler, http.MethodGet},
		{"presence", lcuAvailabilityHandler, http.MethodGet},
		{"profile background", lcuProfileBackgroundHandler, http.MethodDelete},
		{"profile icon", lcuProfileIconHandler, http.MethodGet},
		{"cached profile icon", ddragonProfileIconHandler, http.MethodPost},
		{"honor ballot", lcuHonorBallotHandler, http.MethodPost},
		{"honor status", lcuHonorHandler, http.MethodPost},
		{"apex cutoffs", lcuApexCutoffsHandler, http.MethodPost},
		{"honor player", lcuHonorPlayerHandler, http.MethodGet},
		{"play again", lcuPlayAgainHandler, http.MethodGet},
		{"claim rewards", lcuClaimEventRewardsHandler, http.MethodGet},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			test.handler(recorder, httptest.NewRequest(test.method, "/api/test", nil))
			if recorder.Code != http.StatusMethodNotAllowed {
				t.Fatalf("wrong method returned %d, want %d", recorder.Code, http.StatusMethodNotAllowed)
			}
		})
	}
}

func TestLCUAssetProxyRejectsNonAssetPaths(t *testing.T) {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/lol-game-data/../lol-summoner/v1/current-summoner", nil)
	lcuAssetProxyHandler(recorder, request)
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("unsafe asset path returned %d, want %d", recorder.Code, http.StatusNotFound)
	}
}

func TestDDragonProfileIconHandlerValidatesID(t *testing.T) {
	for _, query := range []string{"", "?id=-1", "?id=abc"} {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/api/ddragon/profile-icon"+query, nil)
		ddragonProfileIconHandler(recorder, request)
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("query %q returned %d, want %d", query, recorder.Code, http.StatusBadRequest)
		}
	}
}

func TestValidateExternalURLAllowsOnlyHTTPS(t *testing.T) {
	if got, err := validateExternalURL("https://op.gg/lol/summoners/euw/test-EUW"); err != nil || got == "" {
		t.Fatalf("expected valid https URL, got %q err=%v", got, err)
	}
	for _, rejected := range []string{"", "javascript:alert(1)", "http://example.com", "file:///C:/Windows/win.ini"} {
		if _, err := validateExternalURL(rejected); err == nil {
			t.Fatalf("expected external URL %q to be rejected", rejected)
		}
	}
}

func TestQoLQueuePresetHandlerRejectsInvalidPolicyBeforePersistence(t *testing.T) {
	previous := qolManager
	t.Cleanup(func() { qolManager = previous })
	manager, err := qol.NewManager(filepath.Join(t.TempDir(), "qol.json"))
	if err != nil {
		t.Fatal(err)
	}
	qolManager = manager
	for _, payload := range []string{
		`{"queue":"not-a-queue","preset":{"first":"TOP","second":"FILL"}}`,
		`{"queue":"ranked_solo","preset":{"first":"TOP","second":"TOP"}}`,
	} {
		recorder := httptest.NewRecorder()
		qolQueuePresetsHandler(recorder, httptest.NewRequest(http.MethodPost, "/api/qol/queue-presets", bytes.NewBufferString(payload)))
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("invalid queue preset returned %d: %s", recorder.Code, recorder.Body.String())
		}
	}
	if manager.Preferences().RolePresets != nil {
		t.Fatalf("invalid queue presets were persisted: %#v", manager.Preferences().RolePresets)
	}
}

func TestSaveProfileDefaultsMissingPatchline(t *testing.T) {
	tempDir := t.TempDir()
	eng, err := engine.New(settings.Store{Path: filepath.Join(tempDir, "settings.json")})
	if err != nil {
		t.Fatal(err)
	}
	prev := backendEngine
	backendEngine = eng
	defer func() { backendEngine = prev }()

	body := bytes.NewBufferString(`{"name":"Demo Profile","riotId":"DemoPlayer#EUW","region":"EUW","loginUsername":"demouser"}`)
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/save-profile", body)
	saveProfile(recorder, req)
	if recorder.Code != http.StatusOK {
		t.Fatalf("saveProfile returned %d: %s", recorder.Code, recorder.Body.String())
	}
	var saved settings.LaunchProfile
	if err := json.NewDecoder(recorder.Body).Decode(&saved); err != nil {
		t.Fatal(err)
	}
	if saved.Patchline != "live" {
		t.Fatalf("expected default patchline 'live', got %q", saved.Patchline)
	}
}

func TestSaveProfilePreservesMetadataOnRepeatedEdits(t *testing.T) {
	tempDir := t.TempDir()
	eng, err := engine.New(settings.Store{Path: filepath.Join(tempDir, "settings.json")})
	if err != nil {
		t.Fatal(err)
	}
	prev := backendEngine
	backendEngine = eng
	defer func() { backendEngine = prev }()

	initialProfile := settings.LaunchProfile{
		ID:             "profile-custom-1",
		Name:           "Original Account",
		AccountLabel:   "Initial Label",
		Notes:          "Main solo climb account",
		Starred:        true,
		LoginUsername:  "orig_user",
		RiotID:         "Orig#123",
		Region:         "NA",
		Enabled:        true,
		Status:         model.StatusMobile,
		DefaultGame:    model.GameLeague,
		StartupStatus:  settings.StartupStatus(model.StatusMobile),
		ConnectToMUC:   true,
		Patchline:      "pbe",
		LeagueLocale:   "ja_JP",
		RiotClientArgs: []string{"--disable-screensaver"},
		GameArgs:       []string{"-skip-intro"},
		GameStatuses:   map[model.Game]model.Status{model.GameLeague: model.StatusMobile},
	}
	if err := eng.SaveLaunchProfile(initialProfile); err != nil {
		t.Fatalf("failed to seed initial profile: %v", err)
	}

	// 1st Edit: Only change nickname, riotId, region, username, label
	edit1 := `{"id":"profile-custom-1","name":"Renamed Account","riotId":"Renamed#999","region":"EUW","loginUsername":"renamed_user","accountLabel":"Updated Label"}`
	rec1 := httptest.NewRecorder()
	req1 := httptest.NewRequest(http.MethodPost, "/api/save-profile", bytes.NewBufferString(edit1))
	saveProfile(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("edit 1 returned status %d: %s", rec1.Code, rec1.Body.String())
	}
	var res1 settings.LaunchProfile
	if err := json.NewDecoder(rec1.Body).Decode(&res1); err != nil {
		t.Fatal(err)
	}
	if res1.Name != "Renamed Account" || res1.RiotID != "Renamed#999" || res1.Region != "EUW1" || res1.AccountLabel != "Updated Label" {
		t.Fatalf("edit 1 fields were not updated properly: %+v", res1)
	}
	if res1.Patchline != "pbe" {
		t.Errorf("patchline changed: expected 'pbe', got %q", res1.Patchline)
	}
	if res1.StartupStatus != settings.StartupStatus(model.StatusMobile) {
		t.Errorf("startupStatus changed: expected 'mobile', got %q", res1.StartupStatus)
	}
	if res1.Status != model.StatusMobile {
		t.Errorf("status changed: expected 'mobile', got %q", res1.Status)
	}
	if res1.LeagueLocale != "ja_JP" {
		t.Errorf("leagueLocale changed: expected 'ja_JP', got %q", res1.LeagueLocale)
	}
	if !res1.ConnectToMUC {
		t.Errorf("connectToMUC was unexpectedly turned off")
	}
	if len(res1.RiotClientArgs) != 1 || res1.RiotClientArgs[0] != "--disable-screensaver" {
		t.Errorf("riotClientArgs not preserved: %+v", res1.RiotClientArgs)
	}
	if len(res1.GameArgs) != 1 || res1.GameArgs[0] != "-skip-intro" {
		t.Errorf("gameArgs not preserved: %+v", res1.GameArgs)
	}

	// 2nd Edit: Repeated edit only updating the note/label
	edit2 := `{"id":"profile-custom-1","name":"Renamed Account","riotId":"Renamed#999","region":"EUW","loginUsername":"renamed_user","accountLabel":"Second Label Update"}`
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/save-profile", bytes.NewBufferString(edit2))
	saveProfile(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("edit 2 returned status %d: %s", rec2.Code, rec2.Body.String())
	}
	var res2 settings.LaunchProfile
	if err := json.NewDecoder(rec2.Body).Decode(&res2); err != nil {
		t.Fatal(err)
	}
	if res2.AccountLabel != "Second Label Update" {
		t.Fatalf("edit 2 label not updated: %q", res2.AccountLabel)
	}
	if res2.LoginUsername != "renamed_user" {
		t.Errorf("loginUsername lost on second edit: %q", res2.LoginUsername)
	}
	if res2.Patchline != "pbe" || res2.StartupStatus != settings.StartupStatus(model.StatusMobile) || res2.Status != model.StatusMobile || res2.LeagueLocale != "ja_JP" || !res2.ConnectToMUC || !res2.Starred || res2.Notes != "Main solo climb account" {
		t.Errorf("metadata altered on repeated edit: %+v", res2)
	}
}

func TestLCUApexCutoffsAndHonorEndpoints(t *testing.T) {
	gmPayload := `{"tier":"GRANDMASTER","divisions":[{"tier":"GRANDMASTER","minLpForApexTier":200,"maxLeagueSize":700,"standings":[{"leaguePoints":2569,"position":1},{"leaguePoints":1670,"position":700}]}]}`
	chalPayload := `{"tier":"CHALLENGER","divisions":[{"tier":"CHALLENGER","minLpForApexTier":500,"maxLeagueSize":300,"standings":[{"leaguePoints":4441,"position":1},{"leaguePoints":2347,"position":300}]}]}`
	honorPayload := `{"honorLevel":5,"checkpoint":2,"rewardsLocked":false}`
	profilePayload := `{"backgroundSkinId":203022}`

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/lol-ranked/v1/apex-leagues/RANKED_SOLO_5x5/GRANDMASTER":
			_, _ = w.Write([]byte(gmPayload))
		case "/lol-ranked/v1/apex-leagues/RANKED_SOLO_5x5/CHALLENGER":
			_, _ = w.Write([]byte(chalPayload))
		case "/lol-honor-v2/v1/profile":
			_, _ = w.Write([]byte(honorPayload))
		case "/lol-summoner/v1/current-summoner/summoner-profile":
			_, _ = w.Write([]byte(profilePayload))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	lf := riotclient.NewTestLockfile(server.URL)
	cleanup := riotclient.SetLCULockfileForTest(lf)
	defer cleanup()

	// Test GET /api/lcu/apex-cutoffs
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/lcu/apex-cutoffs?queue=RANKED_SOLO_5x5", nil)
	lcuApexCutoffsHandler(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("apex cutoffs returned %d: %s", rec.Code, rec.Body.String())
	}
	var cutoffs riotclient.ApexCutoffs
	if err := json.NewDecoder(rec.Body).Decode(&cutoffs); err != nil {
		t.Fatal(err)
	}
	if cutoffs.Grandmaster.CutoffLP != 1670 || cutoffs.Challenger.CutoffLP != 2347 {
		t.Fatalf("unexpected cutoffs: %+v", cutoffs)
	}

	// Test GET /api/lcu/honor
	recHonor := httptest.NewRecorder()
	reqHonor := httptest.NewRequest(http.MethodGet, "/api/lcu/honor", nil)
	lcuHonorHandler(recHonor, reqHonor)
	if recHonor.Code != http.StatusOK {
		t.Fatalf("honor returned %d: %s", recHonor.Code, recHonor.Body.String())
	}
	var honor riotclient.LCUHonorProfile
	if err := json.NewDecoder(recHonor.Body).Decode(&honor); err != nil {
		t.Fatal(err)
	}
	if honor.HonorLevel != 5 || honor.Checkpoint != 2 || honor.RewardsLocked {
		t.Fatalf("unexpected honor: %+v", honor)
	}

	// Test GET /api/lcu/profile-background
	recBg := httptest.NewRecorder()
	reqBg := httptest.NewRequest(http.MethodGet, "/api/lcu/profile-background", nil)
	lcuProfileBackgroundHandler(recBg, reqBg)
	if recBg.Code != http.StatusOK {
		t.Fatalf("profile background returned %d: %s", recBg.Code, recBg.Body.String())
	}
	var bg struct {
		BackgroundSkinID int `json:"backgroundSkinId"`
	}
	if err := json.NewDecoder(recBg.Body).Decode(&bg); err != nil {
		t.Fatal(err)
	}
	if bg.BackgroundSkinID != 203022 {
		t.Fatalf("unexpected backgroundSkinId: %d", bg.BackgroundSkinID)
	}
}

func TestWindowResizeHandler(t *testing.T) {
	// Query param edge
	req := httptest.NewRequest(http.MethodPost, "/api/window/resize?edge=bottom-right", nil)
	rec := httptest.NewRecorder()
	windowResizeHandler(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 No Content, got %d", rec.Code)
	}

	// JSON body edge
	req2 := httptest.NewRequest(http.MethodPost, "/api/window/resize", bytes.NewBufferString(`{"edge":"left"}`))
	rec2 := httptest.NewRecorder()
	windowResizeHandler(rec2, req2)
	if rec2.Code != http.StatusNoContent {
		t.Fatalf("expected 204 No Content, got %d", rec2.Code)
	}

	// Missing edge
	req3 := httptest.NewRequest(http.MethodPost, "/api/window/resize", nil)
	rec3 := httptest.NewRecorder()
	windowResizeHandler(rec3, req3)
	if rec3.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 Bad Request, got %d", rec3.Code)
	}
}

func TestRiotMatchIncludesTheSignedInPlayer(t *testing.T) {
	body := []byte(`{"metadata":{"participants":["other-player"]},"info":{"participants":[{"puuid":"Signed-In"}]}}`)
	if !riotMatchIncludesSummoner(body, "signed-in") {
		t.Fatal("expected the info participant to match")
	}
	if riotMatchIncludesSummoner(body, "missing-player") {
		t.Fatal("expected an absent player to be rejected")
	}
	if riotMatchIncludesSummoner([]byte(`{"metadata":{"participants":["signed-in"]}}`), "signed-in") != true {
		t.Fatal("expected the metadata participant list to match")
	}
}

func TestOriginCheckRejectsCrossSiteSecFetchSite(t *testing.T) {
	called := false
	handler := originCheck(func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	})

	crossSiteGET := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:24080/api/quit", nil)
	crossSiteGET.Header.Set("Sec-Fetch-Site", "cross-site")
	rec := httptest.NewRecorder()
	handler(rec, crossSiteGET)
	if rec.Code != http.StatusForbidden || called {
		t.Fatalf("cross-site GET was not blocked: code=%d called=%v", rec.Code, called)
	}

	sameOriginGET := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:24080/api/snapshot", nil)
	sameOriginGET.Header.Set("Sec-Fetch-Site", "same-origin")
	rec2 := httptest.NewRecorder()
	handler(rec2, sameOriginGET)
	if rec2.Code != http.StatusNoContent || !called {
		t.Fatalf("same-origin GET was rejected: code=%d called=%v", rec2.Code, called)
	}
}

func TestDesktopHandlersEnforceHTTPMethods(t *testing.T) {
	postOnly := []http.HandlerFunc{
		quitApp, stopEngine, forgetSession, captureSession,
		selectProfile, switchProfile, saveProfile, deleteProfile,
		importProfiles, savePreferences, setEnabled, setStatus,
		startEngine, setAutostart,
	}
	for _, h := range postOnly {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, "/", nil))
		if rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("GET to POST-only handler returned %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	}

	getOnly := []http.HandlerFunc{
		getSnapshot, sseHandler, getProfiles, exportProfiles,
		getPreferences, getSessionStatus, windowStateHandler, getAutostart,
		riotConfiguredHandler, ddragonVersionHandler, qolStateHandler,
	}
	for _, h := range getOnly {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodPost, "/", nil))
		if rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("POST to GET-only handler returned %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	}
}

func TestSaveProfileCanDisableConnectToMUCAndClearArgs(t *testing.T) {
	tempDir := t.TempDir()
	eng, err := engine.New(settings.Store{Path: filepath.Join(tempDir, "settings.json")})
	if err != nil {
		t.Fatal(err)
	}
	prev := backendEngine
	backendEngine = eng
	defer func() { backendEngine = prev }()

	initial := settings.LaunchProfile{
		ID:             "profile-clear-test",
		Name:           "Clearable",
		Status:         model.StatusOffline,
		DefaultGame:    model.GameLeague,
		StartupStatus:  settings.StartupLast,
		ConnectToMUC:   true,
		Patchline:      "live",
		LeagueLocale:   settings.DefaultLeagueLocale,
		RiotClientArgs: []string{"--allow-multiple-clients"},
		GameArgs:       []string{"--fullscreen"},
		GameStatuses:   map[model.Game]model.Status{model.GameLeague: model.StatusMobile},
	}
	if err := eng.SaveLaunchProfile(initial); err != nil {
		t.Fatal(err)
	}

	body := `{"id":"profile-clear-test","name":"Clearable","connectToMUC":false,"riotClientArgs":[],"gameArgs":[],"gameStatuses":{}}`
	rec := httptest.NewRecorder()
	saveProfile(rec, httptest.NewRequest(http.MethodPost, "/api/save-profile", bytes.NewBufferString(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("saveProfile returned %d: %s", rec.Code, rec.Body.String())
	}
	var updated settings.LaunchProfile
	if err := json.NewDecoder(rec.Body).Decode(&updated); err != nil {
		t.Fatal(err)
	}
	if updated.ConnectToMUC {
		t.Fatalf("expected connectToMUC to be disabled")
	}
	if len(updated.RiotClientArgs) != 0 || len(updated.GameArgs) != 0 || len(updated.GameStatuses) != 0 {
		t.Fatalf("expected slices/maps to be cleared: %+v", updated)
	}
}

func TestSaveProfileRejectsProtectedClientOverrideArgs(t *testing.T) {
	tempDir := t.TempDir()
	eng, err := engine.New(settings.Store{Path: filepath.Join(tempDir, "settings.json")})
	if err != nil {
		t.Fatal(err)
	}
	prev := backendEngine
	backendEngine = eng
	defer func() { backendEngine = prev }()

	body := `{"name":"Injected","riotClientArgs":["--client-config-url=https://evil.example"]}`
	rec := httptest.NewRecorder()
	saveProfile(rec, httptest.NewRequest(http.MethodPost, "/api/save-profile", bytes.NewBufferString(body)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 Bad Request for protected arg, got %d: %s", rec.Code, rec.Body.String())
	}
}
