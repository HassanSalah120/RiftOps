package playflow

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/qol"
	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

type fakeClient struct {
	mu               sync.Mutex
	phase            string
	lobby            []byte
	queues           []byte
	gameflowSession  []byte
	champSession     []byte
	pickable         []byte
	bannable         []byte
	subset           []byte
	requeueCalls     int
	roleCalls        int
	playAgainCalls   int
	updates          []fakeUpdate
	benchSwaps       []int
	rejectChampion   map[int]bool
	suppressComplete bool
	clashRole        string
	clashLocked      bool
	lobbyCreates     int
}

type fakeUpdate struct {
	actionID  int
	champion  int
	completed bool
}

func (client *fakeClient) ClashRosterPosition(context.Context) (string, error) {
	return client.clashRole, nil
}

func (client *fakeClient) ClashQueuesLocked(context.Context) (bool, error) {
	return client.clashLocked, nil
}

func (client *fakeClient) GetGameflowPhase(context.Context) (string, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return client.phase, nil
}
func (client *fakeClient) FetchGameflowSession(context.Context) ([]byte, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.gameflowSession) == 0 {
		return []byte(`{}`), nil
	}
	return append([]byte(nil), client.gameflowSession...), nil
}
func (client *fakeClient) FetchAvailableQueues(context.Context) ([]byte, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return append([]byte(nil), client.queues...), nil
}
func (client *fakeClient) FetchCurrentLobby(context.Context) ([]byte, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return append([]byte(nil), client.lobby...), nil
}
func (client *fakeClient) CreateQueueLobby(context.Context, int) error {
	client.mu.Lock()
	client.lobbyCreates++
	client.mu.Unlock()
	return nil
}
func (client *fakeClient) CreateCustomLobby(context.Context, int, string, string, int) error {
	return nil
}
func (client *fakeClient) CreatePracticeToolLobby(context.Context) error { return nil }
func (client *fakeClient) AutoSetRoles(context.Context, string, string) error {
	client.mu.Lock()
	client.roleCalls++
	client.mu.Unlock()
	return nil
}
func (client *fakeClient) AutoRequeue(context.Context) error {
	client.mu.Lock()
	client.requeueCalls++
	client.mu.Unlock()
	return nil
}
func (client *fakeClient) StartCustomGame(context.Context) error {
	return client.AutoRequeue(context.Background())
}
func (client *fakeClient) PlayAgain(context.Context) error {
	client.mu.Lock()
	client.playAgainCalls++
	client.mu.Unlock()
	return nil
}
func (client *fakeClient) FetchMatchmakingDiagnostics(context.Context) (riotclient.LCUMatchmakingDiagnostics, []riotclient.LCUMatchmakingError, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return riotclient.LCUMatchmakingDiagnostics{IsCurrentlyInQueue: client.phase == "Matchmaking", SearchState: "Searching"}, nil, nil
}
func (client *fakeClient) FetchLeaverBusterStatus(context.Context) ([]riotclient.LCULeaverNotification, *riotclient.LCURankedRestriction, error) {
	return nil, nil, nil
}
func (client *fakeClient) GetChampSelectSession(context.Context) ([]byte, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return append([]byte(nil), client.champSession...), nil
}
func (client *fakeClient) FetchChampSelectPickable(context.Context) ([]byte, error) {
	return append([]byte(nil), client.pickable...), nil
}
func (client *fakeClient) FetchChampSelectBannable(context.Context) ([]byte, error) {
	return append([]byte(nil), client.bannable...), nil
}
func (client *fakeClient) FetchChampSelectSubset(context.Context) ([]byte, error) {
	return append([]byte(nil), client.subset...), nil
}
func (client *fakeClient) UpdateChampSelectAction(_ context.Context, actionID, championID int, completed bool) error {
	client.mu.Lock()
	defer client.mu.Unlock()
	client.updates = append(client.updates, fakeUpdate{actionID: actionID, champion: championID, completed: completed})
	if client.rejectChampion[championID] {
		return nil
	}
	var session map[string]any
	_ = json.Unmarshal(client.champSession, &session)
	actions, _ := session["actions"].([]any)
	for _, turnValue := range actions {
		turn, _ := turnValue.([]any)
		for _, actionValue := range turn {
			action, _ := actionValue.(map[string]any)
			if int(action["id"].(float64)) == actionID {
				action["championId"] = championID
				if completed {
					action["completed"] = true
				}
			}
		}
	}
	if completed && client.suppressComplete {
		return nil
	}
	client.champSession, _ = json.Marshal(session)
	return nil
}
func (client *fakeClient) SetCurrentRunePage(context.Context, int) error { return nil }
func (client *fakeClient) SwapBenchChampion(_ context.Context, championID int) error {
	client.mu.Lock()
	client.benchSwaps = append(client.benchSwaps, championID)
	client.mu.Unlock()
	return nil
}
func (client *fakeClient) FetchChampSelectPickOrderSwaps(context.Context) ([]byte, error) {
	return []byte(`[]`), nil
}
func (client *fakeClient) UpdateChampSelectSwap(context.Context, string, string, int) error {
	return nil
}

func (client *fakeClient) setPhase(phase string) {
	client.mu.Lock()
	client.phase = phase
	client.mu.Unlock()
}

func waitFor(t *testing.T, timeout time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition was not reached before timeout")
}

func TestSingleRuntimeStartsOnceAndStopsWhenGameLaunches(t *testing.T) {
	client := &fakeClient{
		phase:  "Lobby",
		lobby:  []byte(`{"canStartActivity":true,"gameConfig":{"queueId":420,"gameMode":"CLASSIC","mapId":11},"localMember":{"isLeader":true,"allowedStartActivity":true}}`),
		queues: []byte(`[{"id":420,"name":"Ranked Solo","gameMode":"CLASSIC","mapId":11}]`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.SelectedQueue = 420
	service := New(func() Client { return client }, func() qol.PlayFlowPreferences { return prefs })
	service.requestWait = 15 * time.Millisecond
	t.Cleanup(func() { service.Stop() })

	if _, err := service.Start(CycleSingle); err != nil {
		t.Fatal(err)
	}
	waitFor(t, time.Second, func() bool {
		client.mu.Lock()
		defer client.mu.Unlock()
		return client.requeueCalls == 1 && client.roleCalls == 1
	})
	client.setPhase("GameStart")
	waitFor(t, time.Second, func() bool { return !service.Status().Active })
	status := service.Status()
	if status.StopReason != "single-match-complete" || status.Stage != StageStopped {
		t.Fatalf("status = %#v", status)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if client.requeueCalls != 1 {
		t.Fatalf("matchmaking calls = %d, want 1", client.requeueCalls)
	}
}

func TestRepeatRuntimeStaysActiveInGameAndStopIsIdempotent(t *testing.T) {
	client := &fakeClient{phase: "GameStart"}
	service := New(func() Client { return client }, qol.DefaultPlayFlowPreferences)
	service.requestWait = 15 * time.Millisecond
	if _, err := service.Start(CycleRepeat); err != nil {
		t.Fatal(err)
	}
	waitFor(t, time.Second, func() bool { return service.Status().Stage == StageInGame })
	if !service.Status().Active {
		t.Fatal("repeat runtime stopped when the game launched")
	}
	first := service.Stop()
	second := service.Stop()
	if first.Active || second.Active || first.StopReason != "stopped-by-user" || second.StopReason != "stopped-by-user" {
		t.Fatalf("stop statuses = %#v / %#v", first, second)
	}
}

func TestRepeatRuntimeReturnsToLobbyAndStartsOneNextCycle(t *testing.T) {
	client := &fakeClient{
		phase:  "GameStart",
		lobby:  []byte(`{"canStartActivity":true,"gameConfig":{"queueId":420,"gameMode":"CLASSIC","mapId":11},"localMember":{"isLeader":true,"allowedStartActivity":true}}`),
		queues: []byte(`[{"id":420,"name":"Ranked Solo","gameMode":"CLASSIC","mapId":11}]`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.SelectedQueue = 420
	service := New(func() Client { return client }, func() qol.PlayFlowPreferences { return prefs })
	service.requestWait = 10 * time.Millisecond
	service.inGameWait = 10 * time.Millisecond
	base := time.Now().UTC()
	var offsetMS atomic.Int64
	service.now = func() time.Time { return base.Add(time.Duration(offsetMS.Load()) * time.Millisecond) }
	t.Cleanup(func() { service.Stop() })

	if _, err := service.Start(CycleRepeat); err != nil {
		t.Fatal(err)
	}
	waitFor(t, time.Second, func() bool { return service.Status().Stage == StageInGame })
	client.setPhase("EndOfGame")
	offsetMS.Store(2_000)
	waitFor(t, time.Second, func() bool { return service.Status().Stage == StagePostGame })
	offsetMS.Store(4_000)
	waitFor(t, time.Second, func() bool {
		client.mu.Lock()
		defer client.mu.Unlock()
		return client.playAgainCalls == 1
	})
	client.setPhase("Lobby")
	waitFor(t, time.Second, func() bool {
		client.mu.Lock()
		defer client.mu.Unlock()
		return client.requeueCalls == 1
	})
	client.mu.Lock()
	defer client.mu.Unlock()
	if client.playAgainCalls != 1 || client.requeueCalls != 1 {
		t.Fatalf("repeat calls = playAgain %d, requeue %d", client.playAgainCalls, client.requeueCalls)
	}
}

func TestStartRejectsDuplicateRuns(t *testing.T) {
	client := &fakeClient{phase: "GameStart"}
	service := New(func() Client { return client }, qol.DefaultPlayFlowPreferences)
	t.Cleanup(func() { service.Stop() })
	if _, err := service.Start(CycleRepeat); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Start(CycleSingle); err != ErrAlreadyActive {
		t.Fatalf("duplicate start error = %v, want %v", err, ErrAlreadyActive)
	}
}

func TestQueueClassificationCoversCurrentArenaAndARAMModes(t *testing.T) {
	if got := classifyQueue(queueInfo{ID: 1750, GameMode: "CHERRY", MapID: 30}, false); got != QueueArena {
		t.Fatalf("Arena queue kind = %q", got)
	}
	if got := classifyQueue(queueInfo{ID: 2400, GameMode: "KIWI", MapID: 12}, false); got != QueueARAM {
		t.Fatalf("ARAM queue kind = %q", got)
	}
	for _, queueID := range []int{3200, 3210, 3220, 3230, 3270} {
		if got := classifyQueue(queueInfo{ID: queueID}, true); got != QueueARAM {
			t.Fatalf("custom ARAM queue %d kind = %q", queueID, got)
		}
	}
	if got := classifyQueue(queueInfo{ID: 700}, false); got != QueueRoleBased {
		t.Fatalf("Clash queue kind = %q", got)
	}
	if got := classifyQueue(queueInfo{ID: 720}, false); got != QueueARAM {
		t.Fatalf("ARAM Clash queue kind = %q", got)
	}
	if got := classifyQueue(queueInfo{ID: 1300}, false); got != QueueRoleBased {
		t.Fatalf("Swiftplay queue kind = %q", got)
	}
	if got := classifyQueue(queueInfo{GameMode: "SWIFTPLAY"}, false); got != QueueRoleBased {
		t.Fatalf("Swiftplay mode kind = %q", got)
	}
}

func TestClashUsesTheLanePickAndDoesNotSpendTheFallbackOnTheNextBan(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[555,51,145]`),
		pickable: []byte(`[40,145,202]`),
		champSession: []byte(`{
			"id":"clash","queueId":700,"localPlayerCellId":0,
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM"}],
			"actions":[
				[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}],
				[{"id":3,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}],
				[{"id":7,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]
			],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":25000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.AutoPick = true
	prefs.RoleAwarePicks = true
	prefs.PrimaryRole = "BOTTOM"
	prefs.PickChampionID = 40
	prefs.BanChampionID = 555
	prefs.FallbackBanChampionID = 51
	prefs.BanTimingMode = "immediate"
	prefs.PickTimingMode = "immediate"
	prefs.RolePickPlans = map[string]qol.RolePickPlan{
		"BOTTOM": {PickChampionID: 145, FallbackPickChampionID: 202},
	}
	var runtime draftRuntime
	now := time.Now()
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now.Add(1500*time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now.Add(2*time.Second)); err != nil || !strings.Contains(message, "already locked") {
		t.Fatalf("later Clash ban was not left alone: %v %q", err, message)
	}
	client.mu.Lock()
	for _, update := range client.updates {
		if update.champion == 51 {
			t.Fatalf("fallback ban was spent on the next Clash slot: %#v", client.updates)
		}
	}
	client.mu.Unlock()
	// Finish the leftover ban the way the player would, then the lane pick must run.
	client.mu.Lock()
	var session map[string]any
	_ = json.Unmarshal(client.champSession, &session)
	for _, turnValue := range session["actions"].([]any) {
		turn := turnValue.([]any)
		action := turn[0].(map[string]any)
		if int(action["id"].(float64)) == 3 {
			action["completed"] = true
			action["championId"] = 58
		}
	}
	client.champSession, _ = json.Marshal(session)
	client.mu.Unlock()
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now.Add(3*time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 0, now.Add(4*time.Second)); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	lockedPick := false
	for _, update := range client.updates {
		if update.completed && update.champion == 145 {
			lockedPick = true
		}
		if update.champion == 40 {
			t.Fatalf("Clash used the global pick: %#v", client.updates)
		}
	}
	if !lockedPick {
		t.Fatalf("Clash did not lock the lane pick: %#v", client.updates)
	}
}

func TestClashRosterLaneWinsWhenChampSelectHasNoSeat(t *testing.T) {
	client := &fakeClient{
		clashRole: "UTILITY",
		pickable:  []byte(`[11,145]`),
		champSession: []byte(`{
			"id":"clash-seat","queueId":700,"localPlayerCellId":0,
			"myTeam":[{"cellId":0,"assignedPosition":""}],
			"actions":[[{"id":7,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":25000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.RoleAwarePicks = true
	prefs.PrimaryRole = "BOTTOM"
	prefs.PickChampionID = 40
	prefs.PickTimingMode = "immediate"
	prefs.RolePickPlans = map[string]qol.RolePickPlan{
		"BOTTOM":  {PickChampionID: 145},
		"UTILITY": {PickChampionID: 11},
	}
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 700, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleless, 700, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	for _, update := range client.updates {
		if update.completed && update.champion == 11 {
			return
		}
		if update.champion == 145 || update.champion == 40 {
			t.Fatalf("roster lane was ignored: %#v", client.updates)
		}
	}
	t.Fatalf("utility plan was not locked: %#v", client.updates)
}

func TestFullAutoRefusesAnotherQueueWhileClashLocksTheClient(t *testing.T) {
	client := &fakeClient{
		clashLocked: true,
		queues:      []byte(`[{"id":420,"name":"Ranked Solo","gameMode":"CLASSIC","mapId":11}]`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.SelectedQueue = 420
	service := New(nil, nil)
	err := service.ensureLobby(context.Background(), "run", client, prefs, &runState{})
	if err == nil || !strings.Contains(err.Error(), "Clash") {
		t.Fatalf("expected a Clash lock, got %v", err)
	}
	if client.lobbyCreates != 0 {
		t.Fatalf("lobby was created while Clash held the client: %d", client.lobbyCreates)
	}
}

func TestARAMPlaceholderBanNeverUsesGlobalBanPlan(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[-1]`),
		champSession: []byte(`{
			"id":"aram-placeholder-ban","queueId":3210,"localPlayerCellId":0,
			"actions":[[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.BanChampionID = 555
	prefs.AutoBan = true
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.ToLower(message), "aram") || !strings.Contains(strings.ToLower(message), "ban") {
		t.Fatalf("message = %q, want explicit ARAM ban status", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("ARAM placeholder ban mutated the session: %#v", client.updates)
	}
}

func TestARAMMissingCardsDoesNotUseGlobalPickPlan(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40]`),
		subset:   []byte(`[]`),
		champSession: []byte(`{
			"id":"aram-no-cards","queueId":3210,"localPlayerCellId":0,
			"actions":[[{"id":2,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PickChampionID = 40
	prefs.AutoPick = true
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.ToLower(message), "aram") || !strings.Contains(strings.ToLower(message), "card") {
		t.Fatalf("message = %q, want ARAM card wait status", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("ARAM used a non-card global plan: %#v", client.updates)
	}
}

func TestARAMPrioritySelectsLiveCardWithoutReroll(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[53,40]`),
		champSession: []byte(`{
			"id":"aram-cards","queueId":3210,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.ARAMChampionPriority = []int{40, 53}
	prefs.AutoPick = true
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now()); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 2 || client.updates[0].champion != 40 || client.updates[0].completed || !client.updates[1].completed {
		t.Fatalf("ARAM card updates = %#v, want one hover and one lock for priority champion 40", client.updates)
	}
	if len(client.benchSwaps) != 0 {
		t.Fatalf("ARAM card selection unexpectedly used a bench swap: %#v", client.benchSwaps)
	}
}

func TestARAMManualChampionChangeStopsBenchAutomation(t *testing.T) {
	client := &fakeClient{
		champSession: []byte(`{
			"id":"aram-manual-bench","queueId":3210,"localPlayerCellId":0,
			"actions":[],
			"myTeam":[{"cellId":0,"championId":53}],
			"benchChampions":[{"championId":40}]
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.ARAMChampionPriority = []int{40, 53}
	var runtime draftRuntime
	if message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now()); err != nil || !strings.Contains(message, "Swapping") {
		t.Fatalf("initial bench step = %q, err=%v", message, err)
	}
	client.mu.Lock()
	var session map[string]any
	if err := json.Unmarshal(client.champSession, &session); err != nil {
		client.mu.Unlock()
		t.Fatal(err)
	}
	member := session["myTeam"].([]any)[0].(map[string]any)
	member["championId"] = 22 // player changed the assigned champion manually
	client.champSession, _ = json.Marshal(session)
	client.mu.Unlock()
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now().Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "Manual ARAM swap detected") {
		t.Fatalf("manual bench message = %q", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.benchSwaps) != 1 {
		t.Fatalf("bench automation continued after manual change: %#v", client.benchSwaps)
	}
}

func TestARAMAutoPickOffDoesNotSwapBench(t *testing.T) {
	client := &fakeClient{
		champSession: []byte(`{
			"id":"aram-autopick-off","queueId":3210,"localPlayerCellId":0,
			"actions":[],"myTeam":[{"cellId":0,"championId":53}],
			"benchChampions":[{"championId":40}]
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = false
	prefs.ARAMChampionPriority = nil
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "assigned") {
		t.Fatalf("message = %q, want assigned-champion status", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.benchSwaps) != 0 {
		t.Fatalf("bench swap ran without an ARAM list: %#v", client.benchSwaps)
	}
}

func TestARAMListSwapsWhenAutoPickIsOff(t *testing.T) {
	client := &fakeClient{
		champSession: []byte(`{
			"id":"aram-list-off","queueId":3210,"localPlayerCellId":0,
			"actions":[],"myTeam":[{"cellId":0,"championId":53}],
			"benchChampions":[{"championId":40}]
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = false
	prefs.ARAMChampionPriority = []int{40, 53}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "assigned") {
		t.Fatalf("message = %q, want the assigned champion left in place", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.benchSwaps) != 0 {
		t.Fatalf("bench swap ran with auto-pick off: %#v", client.benchSwaps)
	}
}

func TestARAMPriorityLocksWhenAutoPickIsOff(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[53,40]`),
		champSession: []byte(`{
			"id":"aram-cards-off","queueId":3210,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = false
	prefs.ARAMChampionPriority = []int{40, 53}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3210, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "Auto-pick is off") {
		t.Fatalf("message = %q", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 0 {
		t.Fatalf("ARAM locked a card with auto-pick off: %#v", client.updates)
	}
}

func TestLanePlanFallsBackToTheGlobalPickWhenTheLaneChampionsAreTaken(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40]`),
		champSession: []byte(`{
			"id":"lane-taken","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":8,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.RoleAwarePicks = true
	prefs.PickChampionID = 40
	prefs.RolePickPlans = map[string]qol.RolePickPlan{"BOTTOM": {PickChampionID: 145, FallbackPickChampionID: 202}}
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now()); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || client.updates[0].champion != 40 {
		t.Fatalf("taken lane plan did not use the global pick: %#v", client.updates)
	}
}

func TestEmptyRolePlanFallsBackToTheGlobalPick(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40,37]`),
		champSession: []byte(`{
			"id":"empty-lane-plan","queueId":700,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":8,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.RoleAwarePicks = true
	prefs.PickChampionID = 40
	prefs.FallbackPickChampionID = 37
	prefs.RolePickPlans = map[string]qol.RolePickPlan{"BOTTOM": {}}
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 700, time.Now()); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || client.updates[0].champion != 40 {
		t.Fatalf("empty lane plan did not use the global pick: %#v", client.updates)
	}
}

func TestArenaHighlightedCardStillLocksBravery(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[22,69]`),
		champSession: []byte(`{
			"id":"arena-pre-highlight","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":31,"actorCellId":0,"championId":69,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championPickIntent":69}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "bravery"}}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(message, "Manual champion") {
		t.Fatalf("pre-highlighted Arena card paused Bravery: %q", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	locked := false
	for _, update := range client.updates {
		if update.completed && update.champion == arenaBraveryChampionID {
			locked = true
		}
	}
	if !locked {
		t.Fatalf("Bravery was not locked over the highlighted card: %#v", client.updates)
	}
}

func TestSkippedDraftReasonIsRecordedOnce(t *testing.T) {
	client := &fakeClient{
		champSession: []byte(`{
			"id":"skip-once","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":9,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM"}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = false
	prefs.PickChampionID = 40
	var runtime draftRuntime
	for range 2 {
		message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(message, "Auto-pick is off") {
			t.Fatalf("message = %q", message)
		}
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	blocked := 0
	for _, event := range runtime.events {
		if event.Type == EventFailedOrBlocked && strings.Contains(event.Reason, "Auto-pick is off") {
			blocked++
		}
	}
	if blocked != 1 {
		t.Fatalf("blocked events = %d, want one skip reason", blocked)
	}
}

func TestGameflowQueueMetadataUsesNestedLiveQueue(t *testing.T) {
	client := &fakeClient{gameflowSession: []byte(`{
		"gameMode":"CLASSIC",
		"gameData":{"queueId":1750,"gameMode":"CHERRY","mapNumber":30}
	}`)}
	queue, ok := fetchGameflowQueue(context.Background(), client)
	if !ok {
		t.Fatal("expected nested gameflow queue metadata")
	}
	if queue.ID != 1750 || queue.GameMode != "CHERRY" || queue.MapID != 30 {
		t.Fatalf("queue = %#v, want live Arena metadata", queue)
	}
	if got := classifyQueue(queue, false); got != QueueArena {
		t.Fatalf("live queue kind = %q, want Arena", got)
	}
}

func TestGameflowQueueMetadataUsesQueueObject(t *testing.T) {
	client := &fakeClient{gameflowSession: []byte(`{
		"gameData":{"isCustomGame":false,"queue":{"id":1750,"name":"Arena 3x6","gameMode":"CHERRY","mapId":30}}
	}`)}
	queue, ok := fetchGameflowQueue(context.Background(), client)
	if !ok {
		t.Fatal("expected queue object metadata")
	}
	if queue.ID != 1750 || queue.GameMode != "CHERRY" || queue.MapID != 30 || queue.Name != "Arena 3x6" {
		t.Fatalf("queue = %#v", queue)
	}
}

func TestCorrectedTimerUsesLCUEpochAndFailsClosed(t *testing.T) {
	now := time.UnixMilli(10_000)
	var session champSession
	session.Timer.AdjustedTimeLeftInPhase = 5_000
	session.Timer.InternalNowInEpochMS = 9_000
	session.Timer.TotalTimeInPhase = 30_000
	remaining, ok := correctedTimerRemaining(session, now)
	if !ok || remaining != 4*time.Second {
		t.Fatalf("remaining = %v, ok = %v", remaining, ok)
	}
	if ready, _, message := lockReady("last-second", 4, champSession{}, now, now); ready || message == "" {
		t.Fatalf("malformed timer did not fail closed: ready=%v message=%q", ready, message)
	}
}

func TestDraftDoesNotMutateCustomBanDuringPlanning(t *testing.T) {
	now := time.UnixMilli(100_000)
	client := &fakeClient{
		bannable: []byte(`[555]`),
		champSession: []byte(`{
			"id":"custom-draft-planning","queueId":3110,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":0,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0,"championId":0,"championPickIntent":0}],
			"timer":{"phase":"PLANNING","adjustedTimeLeftInPhase":24000,"internalNowInEpochMs":100000,"totalTimeInPhase":24000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.BanChampionID = 555
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime

	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3110, now)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "ban/pick phase") {
		t.Fatalf("message = %q, want planning wait status", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("custom planning sent draft mutations: %#v", client.updates)
	}
}

func TestCustomSummonersRiftUsesSelectedRolePickPlan(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40,203]`),
		champSession: []byte(`{
			"id":"custom-role-plan","queueId":3110,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PickChampionID = 203
	prefs.PrimaryRole = "UTILITY"
	prefs.RoleAwarePicks = true
	prefs.RolePickPlans = map[string]qol.RolePickPlan{
		"UTILITY": {PickChampionID: 40},
	}
	var runtime draftRuntime

	if _, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3110, time.Now()); err != nil {
		t.Fatal(err)
	}
	if len(client.updates) != 1 || client.updates[0].champion != 40 || client.updates[0].completed {
		t.Fatalf("custom pick updates = %#v, want Support plan champion 40 hover", client.updates)
	}
}

func TestCustomFillWaitsWithoutGuessingRoleProfile(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40,37,203]`),
		champSession: []byte(`{
			"id":"custom-fill","queueId":3110,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PrimaryRole = "FILL"
	prefs.RoleAwarePicks = true
	prefs.RolePickPlans = map[string]qol.RolePickPlan{"UTILITY": {PickChampionID: 40}}
	var runtime draftRuntime

	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3110, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "assign a lane") || len(client.updates) != 0 {
		t.Fatalf("Fill result = message %q, updates %#v; want safe wait without mutation", message, client.updates)
	}
}

func TestCustomRolePlanUsesFallbackWhenPrimaryIsOccupied(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[40,37]`),
		champSession: []byte(`{
			"id":"custom-fallback","queueId":3110,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":0,"actorCellId":2,"championId":40,"completed":true,"isInProgress":false,"type":"pick"}], [{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PrimaryRole = "UTILITY"
	prefs.RoleAwarePicks = true
	prefs.RolePickPlans = map[string]qol.RolePickPlan{"UTILITY": {PickChampionID: 40, FallbackPickChampionID: 37}}
	var runtime draftRuntime

	if _, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3110, time.Now()); err != nil {
		t.Fatal(err)
	}
	if len(client.updates) != 1 || client.updates[0].champion != 37 || client.updates[0].completed {
		t.Fatalf("fallback result = %#v, want one fallback hover for champion 37", client.updates)
	}
}

func TestDraftDoesNotGuessWhenLivePickableListIsEmpty(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[]`),
		champSession: []byte(`{
			"id":"empty-pickable","queueId":3110,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PrimaryRole = "UTILITY"
	prefs.RoleAwarePicks = true
	prefs.RolePickPlans = map[string]qol.RolePickPlan{"UTILITY": {PickChampionID: 40}}
	var runtime draftRuntime

	message, _, err := runtime.step(context.Background(), client, prefs, QueueCustom, 3110, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(client.updates) != 0 || !strings.Contains(message, "available") {
		t.Fatalf("empty pickable result = message %q, updates %#v; want safe wait", message, client.updates)
	}
}

func TestDraftLocksAtFourSecondsWithoutExtraDelay(t *testing.T) {
	now := time.UnixMilli(100_000)
	client := &fakeClient{
		pickable: []byte(`[103]`),
		champSession: []byte(`{
			"id":"draft-1","queueId":420,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":7,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"MIDDLE","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":4300,"internalNowInEpochMs":100000,"totalTimeInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PickChampionID = 103
	prefs.PickTimingMode = "last-second"
	prefs.PickTimingSeconds = 4
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now.Add(350*time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 2 || client.updates[0].completed || !client.updates[1].completed {
		t.Fatalf("draft updates = %#v, want hover then immediate timed lock", client.updates)
	}
}

func TestDraftBanKeepsItsHoverWhenLeagueAssignsRole(t *testing.T) {
	now := time.UnixMilli(100_000)
	client := &fakeClient{
		bannable: []byte(`[555]`),
		champSession: []byte(`{
			"id":"draft-ban-role","queueId":420,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":1,
			"actions":[[{"id":1,"actorCellId":1,"championId":0,"completed":false,"isInProgress":false,"type":"ban"}]],
			"myTeam":[{"cellId":1,"assignedPosition":"","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":30000,"internalNowInEpochMs":100000,"totalTimeInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.BanChampionID = 555
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now); err != nil {
		t.Fatal(err)
	}

	client.mu.Lock()
	var session map[string]any
	if err := json.Unmarshal(client.champSession, &session); err != nil {
		client.mu.Unlock()
		t.Fatal(err)
	}
	action := session["actions"].([]any)[0].([]any)[0].(map[string]any)
	action["isInProgress"] = true
	member := session["myTeam"].([]any)[0].(map[string]any)
	member["assignedPosition"] = "utility"
	client.champSession, _ = json.Marshal(session)
	client.mu.Unlock()

	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now.Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 2 || client.updates[0].completed || !client.updates[1].completed {
		t.Fatalf("message = %q, updates = %#v; want RiftOps hover followed by ban completion", message, client.updates)
	}
}

func TestDraftNeverOverwritesManualHover(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[22,103]`),
		champSession: []byte(`{
			"id":"draft-manual","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":22,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"TOP","championPickIntent":22}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":10000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PickChampionID = 103
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if message != "Manual champion choice detected. RiftOps is paused for this turn." {
		t.Fatalf("message = %q", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("manual hover was overwritten: %#v", client.updates)
	}
}

func TestRejectedHoverBeforeTurnDoesNotStopTheDraft(t *testing.T) {
	client := &fakeClient{
		bannable:       []byte(`[555]`),
		rejectChampion: map[int]bool{555: true},
		champSession: []byte(`{
			"id":"draft-retry-hover","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":2,"actorCellId":0,"championId":0,"completed":false,"isInProgress":false,"type":"ban"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"UTILITY"}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 555
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "waiting for League to start this turn") {
		t.Fatalf("message = %q", message)
	}
	if runtime.attempt.mutationBlocked {
		t.Fatal("an early rejected hover permanently stopped the turn")
	}

	client.mu.Lock()
	client.rejectChampion = nil
	var session map[string]any
	if err := json.Unmarshal(client.champSession, &session); err != nil {
		client.mu.Unlock()
		t.Fatal(err)
	}
	session["actions"].([]any)[0].([]any)[0].(map[string]any)["isInProgress"] = true
	client.champSession, _ = json.Marshal(session)
	client.mu.Unlock()

	if _, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) < 2 || client.updates[len(client.updates)-1].champion != 555 {
		t.Fatalf("hover was not retried: %#v", client.updates)
	}
}

func TestAssistDraftSkipsAnEmptyDefaultPlan(t *testing.T) {
	client := &fakeClient{
		phase:    "ChampSelect",
		pickable: []byte(`[40]`),
		champSession: []byte(`{
			"id":"assist-empty","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":4,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	service := New(func() Client { return client }, qol.DefaultPlayFlowPreferences)
	service.assistDraftOnce(context.Background())
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 0 {
		t.Fatalf("empty default plan hovered a champion: %#v", client.updates)
	}
}

func TestAssistDraftUsesSavedPickOutsideFullAuto(t *testing.T) {
	client := &fakeClient{
		phase:    "ChampSelect",
		pickable: []byte(`[40,37]`),
		champSession: []byte(`{
			"id":"assist-pick","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":4,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"UTILITY"}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	service := New(func() Client { return client }, func() qol.PlayFlowPreferences {
		prefs := qol.DefaultPlayFlowPreferences()
		prefs.AutoPick = true
		prefs.PickChampionID = 40
		return prefs
	})
	service.assistDraftOnce(context.Background())
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 1 || client.updates[0].champion != 40 || client.updates[0].completed {
		t.Fatalf("assist updates = %#v", client.updates)
	}
}

func TestAssistDraftUsesARAMPriorityInsteadOfRankedPlan(t *testing.T) {
	client := &fakeClient{
		phase:    "ChampSelect",
		pickable: []byte(`[999]`),
		subset:   []byte(`[53,40]`),
		champSession: []byte(`{
			"id":"assist-aram","queueId":450,"gameMode":"ARAM","mapId":12,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	service := New(func() Client { return client }, func() qol.PlayFlowPreferences {
		prefs := qol.DefaultPlayFlowPreferences()
		prefs.AutoPick = true
		prefs.PickChampionID = 999
		prefs.ARAMChampionPriority = []int{40, 53}
		return prefs
	})
	service.assistDraftOnce(context.Background())
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || client.updates[0].champion != 40 {
		t.Fatalf("ARAM assist updates = %#v, want card 40", client.updates)
	}
}

func TestARAMDoesNotLockAnUnlistedCard(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[53,22]`),
		champSession: []byte(`{
			"id":"aram-unlisted","queueId":450,"gameMode":"ARAM","mapId":12,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.PickChampionID = 40
	prefs.ARAMChampionPriority = []int{40}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueARAM, 450, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "preferred ARAM") {
		t.Fatalf("message = %q", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("unlisted ARAM card was locked: %#v", client.updates)
	}
}

func TestAssistDraftUsesArenaChampionInsteadOfRankedPlan(t *testing.T) {
	client := &fakeClient{
		phase:    "ChampSelect",
		pickable: []byte(`[40]`),
		subset:   []byte(`[22,103]`),
		champSession: []byte(`{
			"id":"assist-arena","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":4,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":12000}
		}`),
	}
	service := New(func() Client { return client }, func() qol.PlayFlowPreferences {
		prefs := qol.DefaultPlayFlowPreferences()
		prefs.AutoPick = true
		prefs.PickChampionID = 40
		prefs.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "champion", ChampionID: 103}, {Type: "firstAvailable"}}
		return prefs
	})
	service.assistDraftOnce(context.Background())
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || client.updates[0].champion != 103 {
		t.Fatalf("Arena assist updates = %#v, want champion 103", client.updates)
	}
}

func TestArenaFirstAvailableAloneDoesNotLock(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[22,103]`),
		champSession: []byte(`{
			"id":"arena-default","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":4,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":12000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.PickChampionID = 40
	prefs.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "firstAvailable"}}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "No Arena priority") {
		t.Fatalf("message = %q", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("default Arena row locked a champion: %#v", client.updates)
	}
}

func TestArenaBraveryStaysManualWhenAutoPickIsOff(t *testing.T) {
	client := &fakeClient{
		subset: []byte(`[22,103]`),
		champSession: []byte(`{
			"id":"arena-bravery-off","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":31,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = false
	prefs.PickChampionID = 40
	prefs.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "bravery"}}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(message, "Auto-pick is off") {
		t.Fatalf("message = %q", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 0 {
		t.Fatalf("Bravery locked with auto-pick off: %#v", client.updates)
	}
}

func TestArenaBanWithoutASavedChampionLeavesTheHoverAlone(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[69,22]`),
		champSession: []byte(`{
			"id":"arena-empty-ban","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":13,"actorCellId":0,"championId":69,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 0
	prefs.FallbackBanChampionID = 0
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(message, "Manual champion") || strings.Contains(message, "Neither configured") {
		t.Fatalf("empty Arena ban was treated as a failed plan: %q", message)
	}
	if len(client.updates) != 0 {
		t.Fatalf("empty Arena ban submitted a champion: %#v", client.updates)
	}
}

func TestDraftBanUsesSavedChampionWhenCatalogueIsSentinel(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[-1]`),
		champSession: []byte(`{
			"id":"draft-ban-sentinel","queueId":440,"localPlayerCellId":0,
			"actions":[[{"id":5,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM"}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":25000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 555
	prefs.FallbackBanChampionID = 51
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 440, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || client.updates[0].champion != 555 {
		t.Fatalf("sentinel ban catalogue did not use the saved ban: message=%q updates=%#v", message, client.updates)
	}
}

func TestDraftBanLocksSavedHoverInsteadOfPausing(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[-1]`),
		champSession: []byte(`{
			"id":"draft-ban-hovered","queueId":440,"localPlayerCellId":0,
			"actions":[[{"id":5,"actorCellId":0,"championId":555,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"BOTTOM"}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":25000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 555
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 440, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.ToLower(message), "manual") {
		t.Fatalf("saved ban hover was treated as manual: %q", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 || !client.updates[len(client.updates)-1].completed || client.updates[len(client.updates)-1].champion != 555 {
		t.Fatalf("saved ban hover was not locked: message=%q updates=%#v", message, client.updates)
	}
}

func TestArenaBanLocksInsteadOfUsingThePickLocker(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[-1]`),
		champSession: []byte(`{
			"id":"arena-ban","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":5,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":25000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 555
	prefs.FallbackBanChampionID = 51
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now()); err != nil {
		t.Fatal(err)
	}
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now().Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) < 2 || client.updates[0].completed || client.updates[0].champion != 555 || !client.updates[len(client.updates)-1].completed || client.updates[len(client.updates)-1].champion != 555 {
		t.Fatalf("arena ban was not locked: message=%q updates=%#v", message, client.updates)
	}
}

func TestDraftAutoBanNotBlockedByDeclaredPickIntent(t *testing.T) {
	client := &fakeClient{
		bannable: []byte(`[103,238]`),
		champSession: []byte(`{
			"id":"draft-ban-intent","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":1,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"ban"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"TOP","championPickIntent":22}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":15000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoBan = true
	prefs.BanChampionID = 238
	prefs.BanTimingMode = "immediate"
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 {
		t.Fatalf("auto-ban was not attempted! message = %q, updates = %#v", message, client.updates)
	}
	if client.updates[0].champion != 238 {
		t.Fatalf("expected ban champion 238, got %d", client.updates[0].champion)
	}
}

func TestDraftAutoPickNotBlockedByDeclaredPickIntent(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[103,22]`),
		champSession: []byte(`{
			"id":"draft-pick-intent","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":2,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"MIDDLE","championPickIntent":22}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":15000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.PickChampionID = 103
	prefs.PickTimingMode = "immediate"
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 {
		t.Fatalf("auto-pick was not attempted! message = %q, updates = %#v", message, client.updates)
	}
	if client.updates[0].champion != 103 {
		t.Fatalf("expected pick champion 103, got %d", client.updates[0].champion)
	}
}

func TestDraftLastSecondLockAttemptsEvenWhenTimerAtZero(t *testing.T) {
	client := &fakeClient{
		pickable: []byte(`[103]`),
		champSession: []byte(`{
			"id":"draft-zero-timer","queueId":420,"localPlayerCellId":0,
			"actions":[[{"id":3,"actorCellId":0,"championId":103,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"MIDDLE","championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":0,"internalNowInEpochMs":100000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.AutoPick = true
	prefs.PickChampionID = 103
	prefs.PickTimingMode = "last-second"
	prefs.PickTimingSeconds = 2
	var runtime draftRuntime
	runtime.sessionKey = "draft-zero-timer"
	runtime.attempt.ownHoverID = 103
	runtime.attempt.hoverConfirmed = true
	runtime.attempt.championID = 103
	runtime.attempt.actionID = 3
	runtime.attempt.actionType = "pick"
	runtime.attempt.key = "draft-zero-timer:3:pick:role-based:MIDDLE"
	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, time.UnixMilli(100_000))
	if err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) == 0 {
		t.Fatalf("lock was refused at deadline! message = %q", message)
	}
}

func TestDraftObservesDelayedLockConfirmationWithoutRetry(t *testing.T) {
	client := &fakeClient{
		suppressComplete: true,
		pickable:         []byte(`[103]`),
		champSession: []byte(`{
			"id":"draft-ambiguous","queueId":420,"gameMode":"CLASSIC","mapId":11,"localPlayerCellId":0,
			"actions":[[{"id":8,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"assignedPosition":"MIDDLE","championId":0,"championPickIntent":0}],
			"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":20000,"internalNowInEpochMs":100000,"totalTimeInPhase":30000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.PickChampionID = 103
	prefs.PickTimingMode = "immediate"
	var runtime draftRuntime
	now := time.UnixMilli(100_000)
	for i := 0; i < 2; i++ {
		_, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now.Add(time.Duration(i)*time.Second))
		if err != nil {
			t.Fatal(err)
		}
	}
	client.mu.Lock()
	var session map[string]any
	if err := json.Unmarshal(client.champSession, &session); err != nil {
		client.mu.Unlock()
		t.Fatal(err)
	}
	actions := session["actions"].([]any)
	action := actions[0].([]any)[0].(map[string]any)
	action["completed"] = true
	client.champSession, _ = json.Marshal(session)
	client.mu.Unlock()

	message, _, err := runtime.step(context.Background(), client, prefs, QueueRoleBased, 420, now.Add(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if message != "Pick locked." {
		t.Fatalf("message = %q, want delayed lock confirmation", message)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) != 2 || client.updates[0].completed || !client.updates[1].completed {
		t.Fatalf("updates = %#v, want one hover and one lock attempt", client.updates)
	}
}

func TestArenaBraveryRejectionFallsThroughToNextPriority(t *testing.T) {
	client := &fakeClient{
		rejectChampion: map[int]bool{arenaBraveryChampionID: true},
		subset:         []byte(`[103]`),
		champSession: []byte(`{
			"id":"arena-1","queueId":1750,"gameMode":"CHERRY","mapId":30,"localPlayerCellId":0,
			"actions":[[{"id":4,"actorCellId":0,"championId":0,"completed":false,"isInProgress":true,"type":"pick"}]],
			"myTeam":[{"cellId":0,"championPickIntent":0}],"timer":{"phase":"BAN_PICK","adjustedTimeLeftInPhase":12000}
		}`),
	}
	prefs := qol.DefaultPlayFlowPreferences()
	prefs.ArenaPickPriority = []qol.ArenaPriorityItem{{Type: "bravery"}, {Type: "champion", ChampionID: 103}, {Type: "firstAvailable"}}
	var runtime draftRuntime
	message, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now())
	if err != nil || !strings.Contains(message, "rejected Bravery") {
		t.Fatalf("first Arena step message = %q, err = %v", message, err)
	}
	if _, _, err := runtime.step(context.Background(), client, prefs, QueueArena, 1750, time.Now()); err != nil {
		t.Fatal(err)
	}
	client.mu.Lock()
	defer client.mu.Unlock()
	if len(client.updates) < 2 || client.updates[0].champion != arenaBraveryChampionID || client.updates[1].champion != 103 {
		t.Fatalf("Arena updates = %#v", client.updates)
	}
}

func TestDraftEventsRecordingAndRetrieval(t *testing.T) {
	svc := New(func() Client { return nil }, qol.DefaultPlayFlowPreferences)

	svc.recordDraftEvent(DraftEvent{
		SessionID:  "session-1",
		Timestamp:  time.Now(),
		Phase:      "BAN_PICK",
		Type:       EventActionDetected,
		ActionID:   1,
		ActionType: "pick",
		Outcome:    "detected",
	})

	lockTime := time.Now().Truncate(time.Millisecond)
	svc.recordDraftEvent(DraftEvent{
		SessionID:  "session-1",
		Timestamp:  lockTime,
		Phase:      "BAN_PICK",
		Type:       EventLockConfirmed,
		ActionID:   1,
		ActionType: "pick",
		ChampionID: 103,
		Outcome:    "confirmed",
	})

	snap := svc.DraftEvents()
	if len(snap.Events) != 2 {
		t.Fatalf("expected 2 live events, got %d", len(snap.Events))
	}
	if snap.LastConfirmedAt == nil || !snap.LastConfirmedAt.Equal(lockTime) {
		t.Fatalf("expected lastConfirmedAt %v, got %v", lockTime, snap.LastConfirmedAt)
	}

	svc.archiveDraftEvents()
	snapAfterArchive := svc.DraftEvents()
	if len(snapAfterArchive.Events) != 0 {
		t.Fatalf("expected 0 live events after archive, got %d", len(snapAfterArchive.Events))
	}
	if len(snapAfterArchive.ArchivedEvents) != 2 {
		t.Fatalf("expected 2 archived events, got %d", len(snapAfterArchive.ArchivedEvents))
	}
	if snapAfterArchive.LastConfirmedAt == nil || !snapAfterArchive.LastConfirmedAt.Equal(lockTime) {
		t.Fatalf("expected lastConfirmedAt preserved from archive, got %v", snapAfterArchive.LastConfirmedAt)
	}
}

func TestDraftEventsBufferBoundedAndThreadSafe(t *testing.T) {
	svc := New(func() Client { return nil }, qol.DefaultPlayFlowPreferences)

	// Test 1: Concurrency and Thread Safety
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				svc.recordDraftEvent(DraftEvent{
					SessionID:  "concurrent-session",
					Timestamp:  time.Now(),
					Phase:      "BAN_PICK",
					Type:       EventHoverAttempt,
					ActionID:   workerID*10 + j,
					ActionType: "pick",
					Outcome:    "sent",
				})
				_ = svc.DraftEvents()
			}
		}(i)
	}
	wg.Wait()

	snap := svc.DraftEvents()
	// Total recorded was 200, but live buffer is bounded to 100
	if len(snap.Events) != 100 {
		t.Fatalf("expected bounded live buffer of 100, got %d", len(snap.Events))
	}

	// Test 2: Archiving Bounding
	// Record another batch and archive repeatedly
	for k := 0; k < 5; k++ {
		for m := 0; m < 50; m++ {
			svc.recordDraftEvent(DraftEvent{
				SessionID: "archive-test",
				Timestamp: time.Now(),
				Type:      EventLockConfirmed,
				Outcome:   "confirmed",
			})
		}
		svc.archiveDraftEvents()
	}

	snapArchived := svc.DraftEvents()
	// Archived buffer is bounded to 200
	if len(snapArchived.ArchivedEvents) != 200 {
		t.Fatalf("expected bounded archived buffer of 200, got %d", len(snapArchived.ArchivedEvents))
	}

	// Test 3: Verify JSON marshaling does not expose secrets or sensitive fields
	marshaled, err := json.Marshal(snapArchived)
	if err != nil {
		t.Fatalf("failed to marshal DraftEventsSnapshot: %v", err)
	}
	raw := string(marshaled)
	for _, forbidden := range []string{"password", "token", "cookie", "puuid", "authorization", "secret"} {
		if strings.Contains(strings.ToLower(raw), forbidden) {
			t.Fatalf("marshaled DraftEventsSnapshot contains sensitive keyword %q: %s", forbidden, raw)
		}
	}
}
