package playflow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/HassanSalah120/RiftOps/internal/qol"
	"sort"
	"strconv"
	"strings"
	"time"
)

func fetchDraftAvailability(ctx context.Context, client Client, kind QueueKind, actionType string) ([]int, error) {
	requestCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
	defer cancel()
	var body []byte
	var err error
	if kind == QueueArena || kind == QueueARAM {
		body, err = client.FetchChampSelectSubset(requestCtx)
		if err == nil {
			if ids := parseChampionIDs(body); len(ids) > 0 {
				return ids, nil
			}
		}
		if kind == QueueARAM {
			return nil, err
		}
	}
	if actionType == "ban" {
		body, err = client.FetchChampSelectBannable(requestCtx)
	} else {
		body, err = client.FetchChampSelectPickable(requestCtx)
	}
	if err != nil {
		return nil, err
	}
	return parseChampionIDs(body), nil
}

func parseChampionIDs(body []byte) []int {
	var raw any
	if json.Unmarshal(body, &raw) != nil {
		return nil
	}
	seen := map[int]bool{}
	ids := make([]int, 0)
	var visit func(any)
	visit = func(value any) {
		switch typed := value.(type) {
		case float64:
			id := int(typed)
			if id > 0 && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		case []any:
			for _, item := range typed {
				visit(item)
			}
		case map[string]any:
			for _, key := range []string{"championId", "championID", "id"} {
				if candidate, ok := typed[key]; ok {
					visit(candidate)
					return
				}
			}
		}
	}
	visit(raw)
	return ids
}

func plannedHighlightBeforeOwnHover(kind QueueKind, actionType string, runtime *draftRuntime, prefs qol.PlayFlowPreferences) bool {
	if runtime.attempt.hoverConfirmed {
		return false
	}
	if actionType != "pick" {
		return false
	}
	if kind == QueueArena {
		return arenaPickConfigured(kind, prefs)
	}
	return kind == QueueARAM && aramPickConfigured(prefs)
}

func (runtime *draftRuntime) noteSkip(phase string, action *champAction, actionType, reason string) (string, int64, error) {
	if runtime.attempt.blockedReason == reason {
		return reason, 0, nil
	}
	runtime.attempt.blockedReason = reason
	actionID := 0
	if action != nil && action.ID != nil {
		actionID = *action.ID
	}
	runtime.addEvent(DraftEvent{
		Phase:      phase,
		Type:       EventFailedOrBlocked,
		ActionID:   actionID,
		ActionType: actionType,
		Outcome:    "blocked",
		Reason:     reason,
	})
	return reason, 0, nil
}

func arenaPickConfigured(kind QueueKind, prefs qol.PlayFlowPreferences) bool {
	if kind != QueueArena {
		return false
	}
	for _, item := range prefs.ArenaPickPriority {
		if item.Type == "bravery" || (item.Type == "champion" && item.ChampionID > 0) {
			return true
		}
	}
	return false
}

func aramPickConfigured(prefs qol.PlayFlowPreferences) bool {
	return len(prefs.ARAMChampionPriority) > 0
}

func (runtime *draftRuntime) chooseCandidate(session champSession, prefs qol.PlayFlowPreferences, kind QueueKind, actionType, actionKey, role string, available []int, occupied map[int]bool) (int, int, string) {
	availableSet := map[int]bool{}
	for _, id := range available {
		availableSet[id] = true
	}
	allowed := func(id int) bool {
		return id > 0 && !occupied[id] && availableSet[id]
	}
	if actionType == "ban" {
		for _, id := range []int{prefs.BanChampionID, prefs.FallbackBanChampionID} {
			if allowed(id) {
				return id, 0, ""
			}
		}
		return 0, 0, "Neither configured ban is available. RiftOps left the turn open for a manual choice."
	}
	if kind == QueueArena {
		explicit := false
		for _, item := range prefs.ArenaPickPriority {
			if item.Type == "bravery" || (item.Type == "champion" && item.ChampionID > 0) {
				explicit = true
				break
			}
		}
		if !explicit {
			return 0, 0, "No Arena priority is configured. Add Bravery or champions before RiftOps locks a pick."
		}
		for _, item := range prefs.ArenaPickPriority {
			switch item.Type {
			case "bravery":
				if !runtime.braveryRejected[actionKey] {
					return arenaBraveryChampionID, 0, ""
				}
			case "champion":
				if allowed(item.ChampionID) {
					return item.ChampionID, 0, ""
				}
			case "firstAvailable":
				for _, id := range available {
					if allowed(id) {
						return id, 0, ""
					}
				}
			}
		}
		return 0, 0, "No Arena priority choice is currently available. RiftOps is waiting for League."
	}
	if kind == QueueARAM {
		if len(prefs.ARAMChampionPriority) == 0 {
			return 0, 0, "No ARAM priority is configured. RiftOps left League's champion in place."
		}
		for _, id := range prefs.ARAMChampionPriority {
			if allowed(id) {
				return id, 0, ""
			}
		}
		return 0, 0, "None of the preferred ARAM champions are in the current cards. RiftOps will not choose another card or reroll."
	}
	primary, fallback, primaryRune, fallbackRune := prefs.PickChampionID, prefs.FallbackPickChampionID, prefs.PickRunePageID, prefs.FallbackPickRunePageID
	if prefs.RoleAwarePicks && (kind == QueueRoleBased || kind == QueueCustom) {
		if role == "" {
			return 0, 0, "Waiting for League to assign a lane. RiftOps will not guess for Fill."
		}
		plan, ok := prefs.RolePickPlans[role]
		if ok && (plan.PickChampionID > 0 || plan.FallbackPickChampionID > 0) {
			primary, fallback, primaryRune, fallbackRune = plan.PickChampionID, plan.FallbackPickChampionID, plan.PickRunePageID, plan.FallbackPickRunePageID
		} else if prefs.PickChampionID <= 0 && prefs.FallbackPickChampionID <= 0 {
			return 0, 0, fmt.Sprintf("No %s pick plan is configured. RiftOps left the turn open for a manual choice.", role)
		}
	}
	if allowed(primary) {
		return primary, primaryRune, ""
	}
	if allowed(fallback) {
		if fallbackRune <= 0 {
			fallbackRune = primaryRune
		}
		return fallback, fallbackRune, ""
	}
	// A lane list can be taken or banned while the global pick is still open.
	// Use that saved pair before leaving the turn manual.
	if prefs.RoleAwarePicks && (kind == QueueRoleBased || kind == QueueCustom) && (prefs.PickChampionID != primary || prefs.FallbackPickChampionID != fallback) {
		if allowed(prefs.PickChampionID) {
			return prefs.PickChampionID, prefs.PickRunePageID, ""
		}
		globalFallbackRune := prefs.FallbackPickRunePageID
		if globalFallbackRune <= 0 {
			globalFallbackRune = prefs.PickRunePageID
		}
		if allowed(prefs.FallbackPickChampionID) {
			return prefs.FallbackPickChampionID, globalFallbackRune, ""
		}
	}
	return 0, 0, "Neither configured pick is available. RiftOps left the turn open for a manual choice."
}

func (runtime *draftRuntime) hoverAndConfirm(ctx context.Context, client Client, actionKey string, actionID int, actionType string, championID int, timerPhase string, inProgress bool) error {
	start := time.Now()
	runtime.addEvent(DraftEvent{
		Phase:      timerPhase,
		Type:       EventHoverAttempt,
		ActionID:   actionID,
		ActionType: actionType,
		ChampionID: championID,
		Outcome:    "attempting",
	})
	if runtime.logger != nil {
		runtime.logger.Debug("hover attempt", "actionID", actionID, "championID", championID)
	}
	actionCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
	err := client.UpdateChampSelectAction(actionCtx, actionID, championID, false)
	cancel()
	durationMS := time.Since(start).Milliseconds()
	session, readErr := fetchChampSession(ctx, client)
	if readErr == nil {
		if current := actionByID(session, actionID); current != nil && current.ChampionID == championID {
			runtime.attempt.ownHoverID = championID
			runtime.attempt.hoverConfirmed = true
			if runtime.logger != nil {
				runtime.logger.Debug("hover confirmed", "actionID", actionID, "championID", championID)
			}
			runtime.addEvent(DraftEvent{
				Phase:      timerPhase,
				Type:       EventHoverConfirmed,
				ActionID:   actionID,
				ActionType: actionType,
				ChampionID: championID,
				DurationMS: durationMS,
				Outcome:    "confirmed",
			})
			return nil
		}
	}
	if !inProgress {
		runtime.addEvent(DraftEvent{
			Phase:      timerPhase,
			Type:       EventFailedOrBlocked,
			ActionID:   actionID,
			ActionType: actionType,
			ChampionID: championID,
			DurationMS: durationMS,
			Outcome:    "waiting",
			Reason:     "League has not started this turn yet. The hover will be retried.",
		})
		return errors.New("waiting for League to start this turn before hovering again")
	}
	runtime.attempt.mutationBlocked = true
	reason := "League accepted the hover request but did not report the selection. RiftOps will not submit it again."
	if err != nil {
		reason = "League did not confirm the hover. RiftOps will not retry an ambiguous request."
	}
	runtime.addEvent(DraftEvent{
		Phase:      timerPhase,
		Type:       EventFailedOrBlocked,
		ActionID:   actionID,
		ActionType: actionType,
		ChampionID: championID,
		DurationMS: durationMS,
		Outcome:    "failed",
		Reason:     reason,
	})
	return errors.New(reason)
}

func (runtime *draftRuntime) lockAfterRefetch(ctx context.Context, client Client, previous champSession, actionKey string, actionID int, actionType string, championID int, now time.Time) (string, error) {
	latest, err := fetchChampSession(ctx, client)
	if err != nil {
		return "Waiting for League to confirm the current action…", nil
	}
	current := currentLocalAction(latest)
	if current == nil || current.ID == nil || *current.ID != actionID || normalizeActionType(current.Type) != actionType {
		return "League advanced the draft action. The stale lock was cancelled.", nil
	}
	if current.IsInProgress == nil || !*current.IsInProgress {
		return "Waiting for League to mark this action in progress before locking…", nil
	}
	intent := localPickIntent(latest, actionID)
	if intent != 0 && intent != championID {
		runtime.manualActions[actionKey] = true
		runtime.addEvent(DraftEvent{
			Phase:      "BAN_PICK",
			Type:       EventManualIntervention,
			ActionID:   actionID,
			ActionType: actionType,
			ChampionID: intent,
			Outcome:    "manual_override",
			Reason:     "Manual champion choice detected before lock.",
		})
		return "Manual champion choice detected. RiftOps is paused for this turn.", nil
	}
	if current.ChampionID != 0 && current.ChampionID != championID {
		runtime.manualActions[actionKey] = true
		runtime.addEvent(DraftEvent{
			Phase:      "BAN_PICK",
			Type:       EventManualIntervention,
			ActionID:   actionID,
			ActionType: actionType,
			ChampionID: current.ChampionID,
			Outcome:    "manual_override",
			Reason:     "Manual champion choice detected before lock.",
		})
		return "Manual champion choice detected. RiftOps is paused for this turn.", nil
	}

	remainingDur, _ := correctedTimerRemaining(latest, now)
	remainingMS := remainingDur.Milliseconds()

	runtime.attempt.lockSubmitted = true
	runtime.attempt.lockSubmittedAt = now
	start := time.Now()
	runtime.addEvent(DraftEvent{
		Phase:            "BAN_PICK",
		Type:             EventLockAttempt,
		ActionID:         actionID,
		ActionType:       actionType,
		ChampionID:       championID,
		TimerRemainingMS: remainingMS,
		Outcome:          "attempting",
	})

	actionCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
	err = client.UpdateChampSelectAction(actionCtx, actionID, championID, true)
	cancel()
	durationMS := time.Since(start).Milliseconds()

	confirmed, readErr := fetchChampSession(ctx, client)
	if readErr == nil {
		if action := actionByID(confirmed, actionID); action == nil || action.Completed {
			runtime.addEvent(DraftEvent{
				Phase:            "BAN_PICK",
				Type:             EventLockConfirmed,
				ActionID:         actionID,
				ActionType:       actionType,
				ChampionID:       championID,
				DurationMS:       durationMS,
				TimerRemainingMS: remainingMS,
				Outcome:          "confirmed",
			})
			return titleAction(actionType) + " locked.", nil
		}
	}
	if err != nil {
		runtime.attempt.lockSubmitted = false
		runtime.attempt.mutationBlocked = true
		runtime.addEvent(DraftEvent{
			Phase:            "BAN_PICK",
			Type:             EventFailedOrBlocked,
			ActionID:         actionID,
			ActionType:       actionType,
			ChampionID:       championID,
			DurationMS:       durationMS,
			TimerRemainingMS: remainingMS,
			Outcome:          "failed",
			Reason:           err.Error(),
		})
		return "League did not confirm the lock. RiftOps will not retry an ambiguous request.", nil
	}
	return "Lock submitted. Waiting for League confirmation…", nil
}

func (runtime *draftRuntime) executeSpecialPick(ctx context.Context, client Client, session champSession, action *champAction, actionKey string, championID int, kind QueueKind, now time.Time) (string, int64, error) {
	if action.IsInProgress == nil || !*action.IsInProgress {
		return "Waiting for League to activate the special-mode pick…", 0, nil
	}
	lockedType := normalizeActionType(action.Type)
	if lockedType == "" {
		lockedType = "pick"
	}
	if !runtime.attempt.hoverConfirmed {
		err := runtime.hoverAndConfirm(ctx, client, actionKey, *action.ID, lockedType, championID, "SPECIAL_PICK", true)
		if err != nil {
			if kind == QueueArena && championID == arenaBraveryChampionID {
				runtime.braveryRejected[actionKey] = true
				runtime.attempt = draftAttempt{key: runtime.attempt.key, firstSeen: runtime.attempt.firstSeen}
				return "League rejected Bravery. Trying the next Arena priority…", 0, nil
			}
			return err.Error(), 0, nil
		}
	}
	latest, err := fetchChampSession(ctx, client)
	if err != nil {
		return "Waiting for League to confirm the special-mode selection…", 0, nil
	}
	current := currentLocalAction(latest)
	if current == nil || current.ID == nil || *current.ID != *action.ID {
		return "League advanced the special-mode selection.", 0, nil
	}
	if current.ChampionID != championID && localPickIntent(latest, *action.ID) != championID {
		if kind == QueueArena && championID == arenaBraveryChampionID {
			runtime.braveryRejected[actionKey] = true
			runtime.attempt = draftAttempt{key: runtime.attempt.key, firstSeen: runtime.attempt.firstSeen}
			return "League rejected Bravery. Trying the next Arena priority…", 0, nil
		}
		runtime.attempt.mutationBlocked = true
		return "League did not confirm the special-mode selection. RiftOps will not retry it.", 0, nil
	}
	message, lockErr := runtime.lockAfterRefetch(ctx, client, session, actionKey, *action.ID, lockedType, championID, now)
	return message, 0, lockErr
}

func actionByID(session champSession, actionID int) *champAction {
	for turnIndex := range session.Actions {
		for actionIndex := range session.Actions[turnIndex] {
			action := &session.Actions[turnIndex][actionIndex]
			if action.ID != nil && *action.ID == actionID {
				return action
			}
		}
	}
	return nil
}

func lockReady(mode string, seconds int, session champSession, firstSeen, now time.Time) (bool, int64, string) {
	seconds = max(1, min(60, seconds))
	switch mode {
	case "immediate":
		return true, 0, ""
	case "after":
		remaining := time.Duration(seconds)*time.Second - now.Sub(firstSeen)
		if remaining <= 0 {
			return true, 0, ""
		}
		return false, remaining.Milliseconds(), fmt.Sprintf("Waiting %d seconds after this action began before locking.", seconds)
	case "last-second":
		remaining, ok := correctedTimerRemaining(session, now)
		if !ok {
			return false, 0, "League's draft timer is unavailable. RiftOps will not guess the lock time."
		}
		threshold := time.Duration(seconds) * time.Second
		// The 350 ms window absorbs normal LCU polling jitter. If remaining time
		// has reached the threshold (or passed it during a lag spike down to 0),
		// attempting the lock is safer than refusing to lock and causing an AFK dodge.
		if remaining <= threshold+350*time.Millisecond {
			return true, 0, ""
		}
		return false, (remaining - threshold).Milliseconds(), ""
	default:
		return false, 0, "The configured draft timing is invalid."
	}
}

func correctedTimerRemaining(session champSession, now time.Time) (time.Duration, bool) {
	timer := session.Timer
	if timer.IsInfinite {
		return 24 * time.Hour, true
	}
	if timer.Phase == "" && timer.TotalTimeInPhase <= 0 && timer.InternalNowInEpochMS <= 0 &&
		timer.AdjustedTimeLeftInPhase <= 0 && timer.TimeLeftInPhase <= 0 && timer.TimeLeft <= 0 {
		return 0, false
	}
	remainingMS := timer.AdjustedTimeLeftInPhase
	if remainingMS <= 0 {
		remainingMS = timer.TimeLeftInPhase
	}
	if remainingMS <= 0 {
		remainingMS = timer.TimeLeft
	}
	if timer.TotalTimeInPhase > 0 && remainingMS > timer.TotalTimeInPhase {
		remainingMS = timer.TotalTimeInPhase
	}
	if timer.InternalNowInEpochMS > 0 {
		elapsed := float64(now.UnixMilli()) - timer.InternalNowInEpochMS
		if elapsed > 0 {
			remainingMS -= elapsed
		}
	}
	if remainingMS < 0 {
		remainingMS = 0
	}
	return time.Duration(remainingMS * float64(time.Millisecond)), true
}

func (runtime *draftRuntime) maybeSwapARAMBench(ctx context.Context, client Client, session champSession, priority []int) string {
	member := localMember(session)
	if member == nil || member.ChampionID <= 0 {
		return ""
	}
	current := member.ChampionID
	if runtime.aramLastChampion > 0 && current != runtime.aramLastChampion {
		if runtime.aramRequested == current {
			runtime.aramRequested = 0
		} else {
			runtime.aramManual = true
		}
	}
	runtime.aramLastChampion = current
	if runtime.aramManual {
		return "Manual ARAM swap detected. RiftOps stopped bench automation for this session."
	}
	bench := map[int]bool{}
	for _, champion := range session.BenchChampions {
		if champion.ChampionID > 0 {
			bench[champion.ChampionID] = true
		}
	}
	if len(bench) == 0 || len(priority) == 0 {
		return ""
	}
	rank := func(championID int) int {
		for index, id := range priority {
			if id == championID {
				return index
			}
		}
		return len(priority) + 1
	}
	currentRank := rank(current)
	target := 0
	for _, championID := range priority {
		if bench[championID] && rank(championID) < currentRank {
			target = championID
			break
		}
	}
	if target == 0 || runtime.aramSwapAttempted[target] {
		return ""
	}
	runtime.aramSwapAttempted[target] = true
	actionCtx, cancel := context.WithTimeout(ctx, 1800*time.Millisecond)
	err := client.SwapBenchChampion(actionCtx, target)
	cancel()
	if err != nil {
		return "League rejected the preferred ARAM bench swap. RiftOps will not retry it."
	}
	runtime.aramRequested = target
	return fmt.Sprintf("Swapping to preferred ARAM champion %d. Rerolls remain manual.", target)
}

type pickOrderSwap struct {
	ID              int    `json:"id"`
	CellID          int    `json:"cellId"`
	TargetCellID    int    `json:"targetCellId"`
	OtherCellID     int    `json:"otherCellId"`
	RequesterCellID int    `json:"requesterCellId"`
	State           string `json:"state"`
}

func (runtime *draftRuntime) maybeRequestPickOrderSwap(ctx context.Context, client Client, session champSession, targetSetting string) {
	key := champSessionKey(session) + ":" + targetSetting
	if runtime.pickOrderHandledKey == key {
		return
	}
	members := append([]champMember(nil), session.MyTeam...)
	sort.Slice(members, func(i, j int) bool { return members[i].PickTurn < members[j].PickTurn })
	targetCell := -1
	if targetSetting == "latest" {
		for _, member := range members {
			if member.CellID != session.LocalPlayerCellID && member.PickTurn >= 0 {
				targetCell = member.CellID
			}
		}
	} else if strings.HasPrefix(targetSetting, "pick-") {
		turn, _ := strconv.Atoi(strings.TrimPrefix(targetSetting, "pick-"))
		for _, member := range members {
			if member.CellID != session.LocalPlayerCellID && member.PickTurn == turn {
				targetCell = member.CellID
				break
			}
		}
	}
	if targetCell < 0 {
		runtime.pickOrderHandledKey = key
		return
	}
	requestCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	body, err := client.FetchChampSelectPickOrderSwaps(requestCtx)
	cancel()
	if err != nil {
		return
	}
	var swaps []pickOrderSwap
	if json.Unmarshal(body, &swaps) != nil {
		return
	}
	for _, swap := range swaps {
		state := strings.ToUpper(swap.State)
		if strings.Contains(state, "DECLIN") || strings.Contains(state, "CANCEL") || strings.Contains(state, "ACCEPT") {
			continue
		}
		other := swap.TargetCellID
		if other == 0 {
			other = swap.OtherCellID
		}
		if other == 0 && swap.CellID != session.LocalPlayerCellID {
			other = swap.CellID
		}
		if other != targetCell {
			continue
		}
		actionCtx, actionCancel := context.WithTimeout(ctx, 1500*time.Millisecond)
		err = client.UpdateChampSelectSwap(actionCtx, "pick-order", "request", swap.ID)
		actionCancel()
		if err == nil {
			runtime.pickOrderHandledKey = key
		}
		return
	}
}

func titleAction(actionType string) string {
	if actionType == "ban" {
		return "Ban"
	}
	return "Pick"
}
