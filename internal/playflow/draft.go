package playflow

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/HassanSalah120/RiftOps/internal/qol"
	"log/slog"
	"strings"
	"sync"
	"time"
)

const (
	arenaBraveryChampionID         = -3
	pendingLockConfirmationTimeout = 5 * time.Second
)

type champAction struct {
	ID           *int   `json:"id"`
	ActorCellID  int    `json:"actorCellId"`
	ChampionID   int    `json:"championId"`
	Completed    bool   `json:"completed"`
	IsInProgress *bool  `json:"isInProgress"`
	Type         string `json:"type"`
}

type champMember struct {
	CellID             int    `json:"cellId"`
	PickTurn           int    `json:"pickTurn"`
	ChampionID         int    `json:"championId"`
	ChampionPickIntent int    `json:"championPickIntent"`
	AssignedPosition   string `json:"assignedPosition"`
	AssignedRole       string `json:"assignedRole"`
	Position           string `json:"position"`
	Role               string `json:"role"`
}

type champSession struct {
	ID                any             `json:"id"`
	GameID            any             `json:"gameId"`
	QueueID           int             `json:"queueId"`
	GameMode          string          `json:"gameMode"`
	GameType          string          `json:"gameType"`
	MapID             int             `json:"mapId"`
	LocalPlayerCellID int             `json:"localPlayerCellId"`
	Actions           [][]champAction `json:"actions"`
	MyTeam            []champMember   `json:"myTeam"`
	BenchChampions    []struct {
		ChampionID int `json:"championId"`
	} `json:"benchChampions"`
	Timer struct {
		Phase                   string  `json:"phase"`
		TimeLeftInPhase         float64 `json:"timeLeftInPhase"`
		TimeLeft                float64 `json:"timeLeft"`
		AdjustedTimeLeftInPhase float64 `json:"adjustedTimeLeftInPhase"`
		InternalNowInEpochMS    float64 `json:"internalNowInEpochMs"`
		TotalTimeInPhase        float64 `json:"totalTimeInPhase"`
		IsInfinite              bool    `json:"isInfinite"`
	} `json:"timer"`
}

type draftAttempt struct {
	key             string
	actionID        int
	actionType      string
	championID      int
	firstSeen       time.Time
	ownHoverID      int
	preHoverID      int
	hoverConfirmed  bool
	blockedReason   string
	mutationBlocked bool
	runeAttempted   bool
	runeWarning     bool
	lockSubmitted   bool
	lockSubmittedAt time.Time
}

type EventType string

const (
	EventActionDetected      EventType = "action-detected"
	EventCandidateSelected   EventType = "candidate-selected"
	EventHoverAttempt        EventType = "hover-attempt"
	EventHoverConfirmed      EventType = "hover-confirmed"
	EventLockAttempt         EventType = "lock-attempt"
	EventLockConfirmed       EventType = "lock-confirmed"
	EventFailedOrBlocked     EventType = "failed-or-blocked"
	EventManualIntervention  EventType = "manual-intervention"
	EventConfirmationTimeout EventType = "confirmation-timeout"
)

type DraftEvent struct {
	SessionID        string    `json:"sessionId,omitempty"`
	Timestamp        time.Time `json:"timestamp"`
	Phase            string    `json:"phase,omitempty"`
	Type             EventType `json:"type"`
	ActionID         int       `json:"actionId,omitempty"`
	ActionType       string    `json:"actionType,omitempty"`
	ChampionID       int       `json:"championId,omitempty"`
	TimerRemainingMS int64     `json:"timerRemainingMs,omitempty"`
	DurationMS       int64     `json:"durationMs,omitempty"`
	Outcome          string    `json:"outcome"`
	Reason           string    `json:"reason,omitempty"`
}

type DraftEventsSnapshot struct {
	SessionKey      string       `json:"sessionKey,omitempty"`
	Events          []DraftEvent `json:"events"`
	ArchivedEvents  []DraftEvent `json:"archivedEvents,omitempty"`
	LastConfirmedAt *time.Time   `json:"lastConfirmedAt,omitempty"`
}

type draftRuntime struct {
	sessionKey          string
	attempt             draftAttempt
	manualActions       map[string]bool
	braveryRejected     map[string]bool
	pickOrderHandledKey string
	aramLastChampion    int
	aramRequested       int
	aramManual          bool
	banSubmitted        bool
	aramSwapAttempted   map[int]bool
	events              []DraftEvent
	onEvent             func(DraftEvent)
	mu                  sync.Mutex
	logger              *slog.Logger
}

func (runtime *draftRuntime) reset() {
	l := runtime.logger
	h := runtime.onEvent
	*runtime = draftRuntime{logger: l, onEvent: h}
}

func (runtime *draftRuntime) addEvent(event DraftEvent) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if event.Timestamp.IsZero() {
		event.Timestamp = time.Now().UTC()
	}
	if event.SessionID == "" {
		event.SessionID = runtime.sessionKey
	}
	runtime.events = append(runtime.events, event)
	if len(runtime.events) > 100 {
		runtime.events = runtime.events[1:]
	}
	if runtime.onEvent != nil {
		runtime.onEvent(event)
	}
}

func (runtime *draftRuntime) ensureMaps() {
	if runtime.manualActions == nil {
		runtime.manualActions = map[string]bool{}
	}
	if runtime.braveryRejected == nil {
		runtime.braveryRejected = map[string]bool{}
	}
	if runtime.aramSwapAttempted == nil {
		runtime.aramSwapAttempted = map[int]bool{}
	}
}

func (runtime *draftRuntime) step(ctx context.Context, client Client, prefs qol.PlayFlowPreferences, fallbackKind QueueKind, fallbackQueueID int, now time.Time) (string, int64, error) {
	runtime.ensureMaps()
	session, err := fetchChampSession(ctx, client)
	if err != nil {
		return "Waiting for League's Champion Select session…", 0, nil
	}
	key := champSessionKey(session)
	if key != runtime.sessionKey {
		runtime.reset()
		runtime.ensureMaps()
		runtime.sessionKey = key
	}
	kind := classifyChampSession(session, fallbackKind, fallbackQueueID)
	if !runtime.banSubmitted && localBanAlreadyLocked(session) {
		runtime.banSubmitted = true
	}
	if runtime.attempt.lockSubmitted {
		return runtime.observeSubmittedLock(session, now), 0, nil
	}
	if prefs.AutoPickOrderToLast {
		runtime.maybeRequestPickOrderSwap(ctx, client, session, prefs.AutoPickOrderTarget)
	}
	if kind == QueueARAM && prefs.AutoPick {
		if message := runtime.maybeSwapARAMBench(ctx, client, session, prefs.ARAMChampionPriority); message != "" {
			return message, 0, nil
		}
	}

	action := currentLocalAction(session)
	if action == nil || action.ID == nil {
		if kind == QueueARAM {
			return "League assigned your ARAM champion. RiftOps will not spend rerolls; preferred bench swaps remain available.", 0, nil
		}
		return "Waiting for your Champion Select action…", 0, nil
	}
	actionType := normalizeActionType(action.Type)
	if actionType != "pick" && actionType != "ban" {
		return "Waiting for a supported pick or ban action…", 0, nil
	}
	// ARAM has no automatic ban phase. Custom ARAM queues can still expose a
	// placeholder ban action, so leave it untouched instead of applying the
	// global ban plan or making the runtime appear stuck.
	if kind == QueueARAM && actionType == "ban" {
		return "ARAM does not use automatic bans. RiftOps left League's placeholder action untouched.", 0, nil
	}
	// Primary and fallback are one ban choice. Clash publishes later ban slots
	// on the same cell after that ban locks; spending the fallback there leaves
	// the rest of the draft with no ban and looks like auto-ban turned off.
	if actionType == "ban" && runtime.banSubmitted {
		return "Your ban is already locked. Later ban slots stay manual.", 0, nil
	}
	// Custom Draft exposes the first ban as in-progress during PLANNING, but
	// Riot's team-builder service rejects updates until BAN_PICK while the
	// local LCU still reports HTTP 204. Do not create an attempt or submit a
	// ban until League's authoritative timer reaches the actionable phase.
	timerPhase := strings.ToUpper(strings.TrimSpace(session.Timer.Phase))
	if actionType == "ban" && timerPhase != "BAN_PICK" {
		return "Waiting for League's ban/pick phase before selecting a ban…", 0, nil
	}
	actionKey := fmt.Sprintf("%s:%d:%s", key, *action.ID, actionType)
	role := localAssignedRole(session)
	if role == "" && summonersRiftClash(session.QueueID, fallbackQueueID) {
		if source, ok := client.(interface {
			ClashRosterPosition(context.Context) (string, error)
		}); ok {
			if lane, err := source.ClashRosterPosition(ctx); err == nil {
				switch lane {
				case "TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY":
					role = lane
				}
			}
		}
	}
	if role == "" && summonersRiftClash(session.QueueID, fallbackQueueID) {
		switch prefs.PrimaryRole {
		case "TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY":
			role = prefs.PrimaryRole
		}
	}
	if kind == QueueCustom && role == "" {
		// Custom lobbies do not assign matchmaking lanes. The role selected in
		// Play & Queue is therefore the user's explicit draft context, unless it
		// is Fill (which must never guess a lane/profile).
		switch prefs.PrimaryRole {
		case "TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY":
			role = prefs.PrimaryRole
		}
	}
	contextRole := role
	if actionType == "ban" {
		// Bans are global. League may publish the assigned lane after RiftOps
		// has already hovered a ban, so lane changes must not erase ownership
		// of that hover and misclassify it as a manual choice.
		contextRole = ""
	}
	contextKey := actionKey + ":" + string(kind) + ":" + contextRole
	if runtime.attempt.key != contextKey {
		runtime.attempt = draftAttempt{key: contextKey, actionID: *action.ID, actionType: actionType, firstSeen: now}
		runtime.addEvent(DraftEvent{
			Phase:      timerPhase,
			Type:       EventActionDetected,
			ActionID:   *action.ID,
			ActionType: actionType,
			Outcome:    "detected",
			Reason:     fmt.Sprintf("%s turn detected", titleAction(actionType)),
		})
	}
	runtime.attempt.actionID = *action.ID
	runtime.attempt.actionType = actionType
	if actionType == "pick" && !prefs.AutoPick {
		return runtime.noteSkip(timerPhase, action, actionType, "Auto-pick is off. Choose a champion in League.")
	}
	if actionType == "ban" && prefs.BanChampionID <= 0 && prefs.FallbackBanChampionID <= 0 {
		return runtime.noteSkip(timerPhase, action, actionType, "No ban champion is saved. This ban stays manual.")
	}
	if runtime.manualActions[actionKey] {
		return "Manual champion choice detected. RiftOps is paused for this turn.", 0, nil
	}

	currentIntent := localPickIntent(session, *action.ID)
	if currentIntent > 0 && currentIntent != runtime.attempt.ownHoverID && configuredDraftChampion(prefs, actionType, currentIntent) {
		// The hovered champion is one of the saved choices. League or the
		// picker selected it before this attempt recorded the hover, so lock
		// it instead of treating the saved choice as a manual pause.
		runtime.attempt.ownHoverID = currentIntent
		runtime.attempt.championID = currentIntent
		runtime.attempt.hoverConfirmed = true
	} else if currentIntent > 0 && currentIntent != runtime.attempt.ownHoverID && runtime.attempt.preHoverID != currentIntent {
		if plannedHighlightBeforeOwnHover(kind, actionType, runtime, prefs) {
			runtime.attempt.preHoverID = currentIntent
		} else {
			runtime.manualActions[actionKey] = true
			runtime.addEvent(DraftEvent{
				Phase:      timerPhase,
				Type:       EventManualIntervention,
				ActionID:   *action.ID,
				ActionType: actionType,
				ChampionID: currentIntent,
				Outcome:    "manual_override",
				Reason:     "Manual champion choice detected. RiftOps is paused for this turn.",
			})
			return "Manual champion choice detected. RiftOps is paused for this turn.", 0, nil
		}
	}
	if runtime.attempt.mutationBlocked {
		return "League did not confirm the previous draft request. RiftOps will not retry it automatically.", 0, nil
	}

	if actionType == "ban" && !prefs.AutoBan {
		return runtime.noteSkip(timerPhase, action, actionType, "Auto-ban is off. Choose a ban in League.")
	}

	available, availableErr := fetchDraftAvailability(ctx, client, kind, actionType)
	if availableErr != nil {
		if kind == QueueARAM {
			return "League has not published ARAM cards for this action. RiftOps is waiting instead of guessing.", 0, nil
		}
		return "League's live champion choices are unavailable. RiftOps is waiting instead of guessing.", 0, nil
	}
	// Ranked and Flex often publish [-1] for the ban catalogue while still
	// accepting the player's ban. A list with no real champion id is that
	// sentinel, so the saved ban remains eligible instead of waiting forever.
	if actionType == "ban" && kind != QueueARAM && !hasPositiveChampionID(available) {
		available = configuredBanIDs(prefs)
	}
	if len(available) == 0 && kind == QueueARAM {
		return "League has not published ARAM cards for this action. RiftOps is waiting instead of guessing.", 0, nil
	}
	if len(available) == 0 && kind != QueueArena {
		return "League's live champion choices are unavailable. RiftOps is waiting instead of guessing.", 0, nil
	}
	occupied := occupiedChampionIDs(session, *action.ID)
	candidate, runePageID, reason := runtime.chooseCandidate(session, prefs, kind, actionType, actionKey, role, available, occupied)
	if candidate == 0 {
		if runtime.attempt.blockedReason != reason {
			runtime.attempt.blockedReason = reason
			runtime.addEvent(DraftEvent{
				Phase:      timerPhase,
				Type:       EventFailedOrBlocked,
				ActionID:   *action.ID,
				ActionType: actionType,
				Outcome:    "blocked",
				Reason:     reason,
			})
		}
		return reason, 0, nil
	}
	runtime.attempt.blockedReason = ""
	if runtime.attempt.championID != candidate {
		runtime.attempt.championID = candidate
		runtime.attempt.ownHoverID = 0
		runtime.attempt.hoverConfirmed = false
		runtime.attempt.runeAttempted = false
		runtime.attempt.runeWarning = false
		runtime.attempt.lockSubmitted = false
		runtime.addEvent(DraftEvent{
			Phase:      timerPhase,
			Type:       EventCandidateSelected,
			ActionID:   *action.ID,
			ActionType: actionType,
			ChampionID: candidate,
			Outcome:    "selected",
			Reason:     fmt.Sprintf("%s candidate %d selected", titleAction(actionType), candidate),
		})
	}

	// Arena and ARAM picks lock through the special-pick path. Their ban actions
	// stay on the normal ban path so the lock is sent as a ban. Sending a ban
	// through the pick locker makes League's action type fail the lock check.
	if actionType == "pick" && (kind == QueueArena || kind == QueueARAM) {
		return runtime.executeSpecialPick(ctx, client, session, action, actionKey, candidate, kind, now)
	}

	if !runtime.attempt.hoverConfirmed {
		inProgress := action.IsInProgress != nil && *action.IsInProgress
		if err := runtime.hoverAndConfirm(ctx, client, actionKey, *action.ID, actionType, candidate, timerPhase, inProgress); err != nil {
			return err.Error(), 0, nil
		}
		return fmt.Sprintf("%s %d is hovered. RiftOps is waiting for the configured lock time.", titleAction(actionType), candidate), 0, nil
	}

	if actionType == "pick" && runePageID > 0 && !runtime.attempt.runeAttempted {
		runtime.attempt.runeAttempted = true
		actionCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
		err := client.SetCurrentRunePage(actionCtx, runePageID)
		cancel()
		if err != nil {
			runtime.attempt.runeWarning = true
		}
	}
	if timerPhase != "BAN_PICK" {
		return fmt.Sprintf("%s %d is hovered. Waiting for League's ban/pick phase before locking.", titleAction(actionType), candidate), 0, nil
	}

	mode, seconds := prefs.PickTimingMode, prefs.PickTimingSeconds
	if actionType == "ban" {
		mode, seconds = prefs.BanTimingMode, prefs.BanTimingSeconds
	}
	if actionType == "pick" && prefs.InstantLock {
		mode = "immediate"
	}
	ready, countdown, timerReason := lockReady(mode, seconds, session, runtime.attempt.firstSeen, now)
	if !ready {
		message := timerReason
		if message == "" {
			message = fmt.Sprintf("%s %d is hovered. Locking with about %d seconds remaining.", titleAction(actionType), candidate, seconds)
		}
		if runtime.attempt.runeWarning {
			message += " League kept the current rune page."
		}
		return message, countdown, nil
	}
	if action.IsInProgress == nil || !*action.IsInProgress {
		return "Waiting for League to mark this action in progress before locking…", 0, nil
	}
	message, err := runtime.lockAfterRefetch(ctx, client, session, actionKey, *action.ID, actionType, candidate, now)
	if err != nil {
		return "", 0, err
	}
	if runtime.attempt.runeWarning {
		message += " League kept the current rune page."
	}
	return message, 0, nil
}

func (runtime *draftRuntime) observeSubmittedLock(session champSession, now time.Time) string {
	action := actionByID(session, runtime.attempt.actionID)
	if action == nil {
		actionType := runtime.attempt.actionType
		if actionType == "ban" {
			runtime.banSubmitted = true
		}
		runtime.addEvent(DraftEvent{
			Phase:      "BAN_PICK",
			Type:       EventLockConfirmed,
			ActionID:   runtime.attempt.actionID,
			ActionType: actionType,
			ChampionID: runtime.attempt.championID,
			Outcome:    "confirmed",
			Reason:     "Action completed and advanced in session.",
		})
		runtime.attempt = draftAttempt{}
		return titleAction(actionType) + " completed. League advanced the draft."
	}
	if action.Completed {
		actionType := runtime.attempt.actionType
		if actionType == "ban" {
			runtime.banSubmitted = true
		}
		runtime.addEvent(DraftEvent{
			Phase:      "BAN_PICK",
			Type:       EventLockConfirmed,
			ActionID:   runtime.attempt.actionID,
			ActionType: actionType,
			ChampionID: runtime.attempt.championID,
			Outcome:    "confirmed",
			Reason:     "Action marked completed by League.",
		})
		runtime.attempt = draftAttempt{}
		return titleAction(actionType) + " locked."
	}
	if runtime.attempt.lockSubmittedAt.IsZero() || now.Sub(runtime.attempt.lockSubmittedAt) < pendingLockConfirmationTimeout {
		return "Lock submitted. Waiting for League confirmation…"
	}
	runtime.attempt.lockSubmitted = false
	runtime.attempt.mutationBlocked = true
	runtime.addEvent(DraftEvent{
		Phase:      "BAN_PICK",
		Type:       EventConfirmationTimeout,
		ActionID:   runtime.attempt.actionID,
		ActionType: runtime.attempt.actionType,
		ChampionID: runtime.attempt.championID,
		Outcome:    "timeout",
		Reason:     "League did not confirm the lock before the confirmation window ended.",
	})
	return "League did not confirm the lock before the confirmation window ended. RiftOps will not submit it twice."
}

func fetchChampSession(ctx context.Context, client Client) (champSession, error) {
	requestCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
	defer cancel()
	body, err := client.GetChampSelectSession(requestCtx)
	if err != nil {
		return champSession{}, err
	}
	var session champSession
	if err := json.Unmarshal(body, &session); err != nil {
		return champSession{}, err
	}
	return session, nil
}

func champSessionKey(session champSession) string {
	if session.GameID != nil {
		return fmt.Sprint(session.GameID)
	}
	if session.ID != nil {
		return fmt.Sprint(session.ID)
	}
	return fmt.Sprintf("q%d:c%d", session.QueueID, session.LocalPlayerCellID)
}

func classifyChampSession(session champSession, fallback QueueKind, fallbackQueueID int) QueueKind {
	queue := queueInfo{ID: session.QueueID, GameMode: session.GameMode, MapID: session.MapID}
	if queue.ID == 0 {
		queue.ID = fallbackQueueID
	}
	if strings.TrimSpace(queue.GameMode) == "" {
		queue.GameMode = session.GameType
	}
	kind := classifyQueue(queue, false)
	if fallback == QueueCustom && (kind == QueueRoleBased || kind == QueueRoleless) {
		// Champion Select omits the lobby's custom flag. Preserve the runtime's
		// verified custom origin while still allowing Arena/ARAM/Practice to win.
		return QueueCustom
	}
	if queue.ID == 0 && queue.MapID == 0 && strings.TrimSpace(queue.GameMode) == "" {
		return fallback
	}
	return kind
}

func normalizeActionType(value string) string {
	value = strings.ToUpper(strings.TrimSpace(value))
	value = strings.NewReplacer("-", "_", " ", "_").Replace(value)
	switch value {
	case "PICK", "CHAMPION_PICK", "CHAMPIONPICK":
		return "pick"
	case "BAN", "CHAMPION_BAN", "CHAMPIONBAN":
		return "ban"
	default:
		return ""
	}
}

func currentLocalAction(session champSession) *champAction {
	for turnIndex := range session.Actions {
		turn := session.Actions[turnIndex]
		unfinished := false
		for index := range turn {
			if !turn[index].Completed {
				unfinished = true
			}
		}
		if !unfinished {
			continue
		}
		for index := range turn {
			action := &turn[index]
			if !action.Completed && action.ActorCellID == session.LocalPlayerCellID {
				return action
			}
		}
		return nil
	}
	return nil
}

func localMember(session champSession) *champMember {
	for index := range session.MyTeam {
		if session.MyTeam[index].CellID == session.LocalPlayerCellID {
			return &session.MyTeam[index]
		}
	}
	if len(session.MyTeam) > 0 {
		return &session.MyTeam[0]
	}
	return nil
}

func localActionHover(session champSession, actionID int) int {
	if action := actionByID(session, actionID); action != nil && action.ChampionID > 0 {
		return action.ChampionID
	}
	return 0
}

func localPickIntent(session champSession, actionID int) int {
	return localActionHover(session, actionID)
}

func summonersRiftClash(queueIDs ...int) bool {
	for _, id := range queueIDs {
		if id == 700 {
			return true
		}
	}
	return false
}

func localBanAlreadyLocked(session champSession) bool {
	for _, turn := range session.Actions {
		for _, action := range turn {
			if normalizeActionType(action.Type) != "ban" || !action.Completed || action.ChampionID <= 0 {
				continue
			}
			if action.ActorCellID == session.LocalPlayerCellID {
				return true
			}
		}
	}
	return false
}

func localAssignedRole(session champSession) string {
	member := localMember(session)
	if member == nil {
		return ""
	}
	for _, raw := range []string{member.AssignedPosition, member.AssignedRole, member.Position, member.Role} {
		value := strings.ToUpper(strings.TrimSpace(raw))
		switch value {
		case "TOP":
			return "TOP"
		case "JUNGLE", "JG":
			return "JUNGLE"
		case "MIDDLE", "MID":
			return "MIDDLE"
		case "BOTTOM", "BOT", "ADC":
			return "BOTTOM"
		case "UTILITY", "SUPPORT", "SUP":
			return "UTILITY"
		}
	}
	return ""
}

func occupiedChampionIDs(session champSession, excludedActionID int) map[int]bool {
	occupied := map[int]bool{}
	for _, turn := range session.Actions {
		for _, action := range turn {
			if action.ID != nil && *action.ID == excludedActionID {
				continue
			}
			if action.ChampionID > 0 {
				occupied[action.ChampionID] = true
			}
		}
	}
	for _, member := range session.MyTeam {
		if member.CellID == session.LocalPlayerCellID {
			continue
		}
		if member.ChampionPickIntent > 0 {
			occupied[member.ChampionPickIntent] = true
		}
	}
	return occupied
}

func hasPositiveChampionID(ids []int) bool {
	for _, id := range ids {
		if id > 0 {
			return true
		}
	}
	return false
}

func configuredBanIDs(prefs qol.PlayFlowPreferences) []int {
	ids := make([]int, 0, 2)
	for _, id := range []int{prefs.BanChampionID, prefs.FallbackBanChampionID} {
		if id > 0 {
			ids = append(ids, id)
		}
	}
	return ids
}

func configuredDraftChampion(prefs qol.PlayFlowPreferences, actionType string, championID int) bool {
	if championID <= 0 {
		return false
	}
	if actionType == "ban" {
		return championID == prefs.BanChampionID || championID == prefs.FallbackBanChampionID
	}
	if championID == prefs.PickChampionID || championID == prefs.FallbackPickChampionID {
		return true
	}
	for _, plan := range prefs.RolePickPlans {
		if championID == plan.PickChampionID || championID == plan.FallbackPickChampionID {
			return true
		}
	}
	return false
}
