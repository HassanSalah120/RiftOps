package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func TestNormalizeMissionObjectiveReadsNestedProgress(t *testing.T) {
	raw := json.RawMessage(`{"description":"Win games","status":"PENDING","progress":{"currentProgress":3,"totalCount":8}}`)
	got := normalizeMissionObjective(raw, 0)
	if got["current"] != float64(3) || got["goal"] != float64(8) || got["label"] != "Win games" {
		t.Fatalf("objective = %#v", got)
	}
}

func TestNormalizeMissionRewardPreservesDescriptionAndSafeIcon(t *testing.T) {
	raw := json.RawMessage(`{
		"description":"750 BXP",
		"iconUrl":"/lol-game-data/assets/ASSETS/Missions/Season_BXP.png",
		"rewardType":"PROGRESSION",
		"quantity":750
	}`)
	got := normalizeMissionReward(raw, 0)
	if got["description"] != "750 BXP" || got["type"] != "PROGRESSION" || got["iconUrl"] != "/lol-game-data/assets/ASSETS/Missions/Season_BXP.png" {
		t.Fatalf("reward = %#v", got)
	}

	unsafeRaw := json.RawMessage(`{"description":"450 BE","iconUrl":"/fe/lol-loot/assets/loot_item_icons/currency_champion.png","rewardType":"BLUE_ESSENCE","quantity":450}`)
	unsafeGot := normalizeMissionReward(unsafeRaw, 0)
	if unsafeGot["iconUrl"] != "" {
		t.Fatalf("expected non-game-data path sanitized to empty, got %#v", unsafeGot["iconUrl"])
	}
}

func TestIsChatPrivacyUnavailableError(t *testing.T) {
	if !isChatPrivacyUnavailableError(&riotclient.LCUError{StatusCode: http.StatusServiceUnavailable, Path: "/lol-chat/v1/player-mutes"}) {
		t.Fatalf("expected LCU 503 to be treated as optional chat unavailable")
	}
	if !isChatPrivacyUnavailableError(errors.New("empty League response")) {
		t.Fatalf("expected empty League response to be treated as optional chat unavailable")
	}
	if isChatPrivacyUnavailableError(&riotclient.LCUError{StatusCode: http.StatusUnauthorized, Path: "/lol-chat/v1/player-mutes"}) {
		t.Fatalf("expected LCU 401 not to be suppressed")
	}
	if isChatPrivacyUnavailableError(context.Canceled) {
		t.Fatalf("expected context.Canceled not to be suppressed")
	}
}
