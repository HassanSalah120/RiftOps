package riotclient

import (
	"context"
	cryptorand "crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// The methods in this file are intentionally small, typed wrappers around
// known League client surfaces. They are not a general-purpose LCU proxy.

func isMissingRouteError(err error) bool {
	var lcuErr *LCUError
	return errors.As(err, &lcuErr) && (lcuErr.StatusCode == http.StatusNotFound || lcuErr.StatusCode == http.StatusMethodNotAllowed)
}

func (lf *Lockfile) FetchFriendRequests(ctx context.Context) ([]byte, error) {
	body, err := lf.DoRequest(ctx, http.MethodGet, "/lol-chat/v2/friend-requests")
	if err == nil || !isMissingRouteError(err) {
		return body, err
	}
	return lf.DoRequest(ctx, http.MethodGet, "/lol-chat/v1/friend-requests")
}

func (lf *Lockfile) FetchChatSession(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-chat/v1/session")
}

func (lf *Lockfile) FetchFriendGroups(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-chat/v1/friend-groups")
}

func isValidPUUID(value string) bool {
	if len(value) < 32 || len(value) > 64 {
		return false
	}
	hasHyphen := false
	for _, r := range value {
		switch {
		case r >= '0' && r <= '9', r >= 'a' && r <= 'f', r >= 'A' && r <= 'F':
		case r == '-':
			hasHyphen = true
		default:
			return false
		}
	}
	return hasHyphen || len(value) == 32
}

func validateFriendRequestTarget(value string) (string, bool, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", false, fmt.Errorf("friend request id is required")
	}
	if _, err := strconv.ParseInt(value, 10, 64); err == nil {
		id, numErr := validateNumericID(value, "friend request id")
		return strconv.FormatInt(id, 10), false, numErr
	}
	if isValidPUUID(value) {
		return value, true, nil
	}
	return "", false, fmt.Errorf("friend request id must be a positive integer or PUUID")
}

func validateNumericID(value string, label string) (int64, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, fmt.Errorf("%s is required", label)
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil || parsed <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", label)
	}
	return parsed, nil
}

func (lf *Lockfile) UpdateFriendRequest(ctx context.Context, pid, direction string) error {
	target, isUUID, err := validateFriendRequestTarget(pid)
	if err != nil {
		return err
	}
	direction = strings.ToLower(strings.TrimSpace(direction))
	if direction != "both" && direction != "in" && direction != "out" {
		return fmt.Errorf("friend request direction must be both, in, or out")
	}
	escaped := url.PathEscape(target)
	if isUUID {
		_, err = lf.doJSON(ctx, http.MethodPut, "/lol-chat/v2/friend-requests/"+escaped, map[string]string{"direction": direction})
		return err
	}
	_, err = lf.doJSON(ctx, http.MethodPut, "/lol-chat/v1/friend-requests/"+escaped, map[string]string{"direction": direction})
	return err
}

func (lf *Lockfile) DeleteFriendRequest(ctx context.Context, pid string) error {
	target, isUUID, err := validateFriendRequestTarget(pid)
	if err != nil {
		return err
	}
	escaped := url.PathEscape(target)
	if isUUID {
		_, err = lf.DoRequest(ctx, http.MethodDelete, "/lol-chat/v2/friend-requests/"+escaped)
		return err
	}
	_, err = lf.DoRequest(ctx, http.MethodDelete, "/lol-chat/v1/friend-requests/"+escaped)
	return err
}

func (lf *Lockfile) RemoveFriend(ctx context.Context, pid string) error {
	if _, err := validateNumericID(pid, "friend id"); err != nil {
		return err
	}
	_, err := lf.DoRequest(ctx, http.MethodDelete, "/lol-chat/v1/friends/"+url.PathEscape(strings.TrimSpace(pid)))
	return err
}

func (lf *Lockfile) InviteFriends(ctx context.Context, summonerIDs []string) error {
	if len(summonerIDs) == 0 || len(summonerIDs) > 20 {
		return fmt.Errorf("select between 1 and 20 friends to invite")
	}
	payload := make([]map[string]int64, 0, len(summonerIDs))
	for _, id := range summonerIDs {
		parsed, err := validateNumericID(id, "summoner id")
		if err != nil {
			return err
		}
		payload = append(payload, map[string]int64{"toSummonerId": parsed})
	}
	_, err := lf.doJSON(ctx, http.MethodPost, "/lol-lobby/v2/lobby/invitations", payload)
	return err
}

func (lf *Lockfile) FetchCustomBots(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-lobby/v2/lobby/custom/available-bots")
}

func newCustomBotUUID() (string, error) {
	var bytes [16]byte
	if _, err := cryptorand.Read(bytes[:]); err != nil {
		return "", fmt.Errorf("generate custom bot id: %w", err)
	}
	// RFC 4122 version 4 UUID. League only requires a unique botUuid, but a
	// real UUID keeps the request compatible with current and legacy patches.
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		bytes[0:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:16]), nil
}

func (lf *Lockfile) AddCustomBot(ctx context.Context, championID int, difficulty, teamID string) error {
	return lf.AddCustomBotAtPosition(ctx, championID, difficulty, teamID, "NONE")
}

func (lf *Lockfile) AddCustomBotAtPosition(ctx context.Context, championID int, difficulty, teamID, position string) error {
	if championID <= 0 {
		return fmt.Errorf("champion id must be positive")
	}
	difficulty = strings.ToUpper(strings.TrimSpace(difficulty))
	allowedDifficulty := map[string]bool{"NONE": true, "EASY": true, "MEDIUM": true, "HARD": true, "UBER": true, "TUTORIAL": true, "INTRO": true}
	if !allowedDifficulty[difficulty] {
		return fmt.Errorf("unsupported bot difficulty")
	}
	if teamID != "100" && teamID != "200" {
		return fmt.Errorf("team id must be 100 or 200")
	}
	position = strings.ToUpper(strings.TrimSpace(position))
	allowedPositions := map[string]bool{"NONE": true, "TOP": true, "JUNGLE": true, "MIDDLE": true, "BOTTOM": true, "UTILITY": true}
	if !allowedPositions[position] {
		return fmt.Errorf("unsupported bot position")
	}
	botUUID, err := newCustomBotUUID()
	if err != nil {
		return err
	}
	_, err = lf.doJSON(ctx, http.MethodPost, "/lol-lobby/v1/lobby/custom/bots", map[string]any{
		"botDifficulty": difficulty, "championId": championID, "teamId": teamID,
		"position": position, "botUuid": botUUID,
	})
	return err
}

func (lf *Lockfile) TogglePlayerMuted(ctx context.Context, payload map[string]any) error {
	if payload == nil {
		return fmt.Errorf("player payload is required")
	}
	puuid, ok := payload["puuid"].(string)
	puuid = strings.TrimSpace(puuid)
	if !ok || puuid == "" || len([]rune(puuid)) > 128 {
		return fmt.Errorf("player PUUID is required")
	}
	cleanPayload := map[string]any{"puuid": puuid}
	if muted, present := payload["muted"]; present {
		value, ok := muted.(bool)
		if !ok {
			return fmt.Errorf("muted must be a boolean")
		}
		cleanPayload["muted"] = value
	}
	_, err := lf.doJSON(ctx, http.MethodPost, "/lol-champ-select/v1/toggle-player-muted", cleanPayload)
	return err
}

func (lf *Lockfile) FetchGameSettings(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-game-settings/v1/game-settings")
}

func (lf *Lockfile) FetchInputSettings(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-game-settings/v1/input-settings")
}

func (lf *Lockfile) PatchGameSettings(ctx context.Context, payload json.RawMessage) error {
	if len(payload) == 0 || !json.Valid(payload) {
		return fmt.Errorf("game settings payload is invalid")
	}
	_, err := lf.doRequest(ctx, http.MethodPatch, "/lol-game-settings/v1/game-settings", strings.NewReader(string(payload)))
	return err
}

func (lf *Lockfile) PatchInputSettings(ctx context.Context, payload json.RawMessage) error {
	if len(payload) == 0 || !json.Valid(payload) {
		return fmt.Errorf("input settings payload is invalid")
	}
	_, err := lf.doRequest(ctx, http.MethodPatch, "/lol-game-settings/v1/input-settings", strings.NewReader(string(payload)))
	return err
}

func (lf *Lockfile) SaveGameSettings(ctx context.Context) error {
	_, err := lf.DoRequest(ctx, http.MethodPost, "/lol-game-settings/v1/save")
	return err
}

func (lf *Lockfile) FetchItemSets(ctx context.Context, summonerID int64) ([]byte, error) {
	if summonerID <= 0 {
		return nil, fmt.Errorf("summoner id must be positive")
	}
	return lf.DoRequest(ctx, http.MethodGet, fmt.Sprintf("/lol-item-sets/v1/item-sets/%d/sets", summonerID))
}

func (lf *Lockfile) UpdateItemSets(ctx context.Context, summonerID int64, payload json.RawMessage) error {
	if summonerID <= 0 || len(payload) == 0 || !json.Valid(payload) {
		return fmt.Errorf("item-set payload is invalid")
	}
	_, err := lf.doRequest(ctx, http.MethodPut, fmt.Sprintf("/lol-item-sets/v1/item-sets/%d/sets", summonerID), strings.NewReader(string(payload)))
	return err
}

func (lf *Lockfile) FetchReplayMetadata(ctx context.Context, gameID string) ([]byte, error) {
	id, err := validateNumericID(gameID, "game id")
	if err != nil {
		return nil, err
	}
	return lf.DoRequest(ctx, http.MethodGet, fmt.Sprintf("/lol-replays/v1/metadata/%d", id))
}

func (lf *Lockfile) DownloadReplay(ctx context.Context, gameID string) error {
	id, err := validateNumericID(gameID, "game id")
	if err != nil {
		return err
	}
	_, err = lf.DoRequest(ctx, http.MethodPost, fmt.Sprintf("/lol-replays/v1/rofls/%d/download", id))
	return err
}

func (lf *Lockfile) WatchReplay(ctx context.Context, gameID string) error {
	id, err := validateNumericID(gameID, "game id")
	if err != nil {
		return err
	}
	_, err = lf.DoRequest(ctx, http.MethodPost, fmt.Sprintf("/lol-replays/v1/rofls/%d/watch", id))
	return err
}

func (lf *Lockfile) FetchPendingRewards(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-rewards/v1/grants?status=PENDING_SELECTION")
}

func (lf *Lockfile) FetchProfileRegalia(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-regalia/v2/current-summoner/regalia")
}

func (lf *Lockfile) FetchChallengeTitles(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-challenges/v1/titles/local-player")
}

func (lf *Lockfile) FetchChallengeTokens(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-challenges/v1/challenges/local-player")
}

func (lf *Lockfile) FetchChallengeSummary(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-challenges/v1/summary-player-data/local-player")
}

func (lf *Lockfile) FetchRegaliaInventory(ctx context.Context, inventoryType string) ([]byte, error) {
	inventoryType = strings.ToUpper(strings.TrimSpace(inventoryType))
	if inventoryType != "REGALIA_BANNER" && inventoryType != "REGALIA_CREST" {
		return nil, fmt.Errorf("unsupported regalia inventory type")
	}
	return lf.DoRequest(ctx, http.MethodGet, "/lol-regalia/v3/inventory/"+inventoryType)
}

// UpdateChallengePreferences writes only the documented challenge identity
// fields. Callers must revalidate ownership against the local-player
// catalogues immediately before using this method.
func (lf *Lockfile) UpdateChallengePreferences(ctx context.Context, title string, challengeIDs []int, bannerAccent string) error {
	if len(challengeIDs) > 3 {
		return fmt.Errorf("at most three challenge tokens can be displayed")
	}
	payload := make(map[string]any, 3)
	if title = strings.TrimSpace(title); title != "" {
		if _, err := validateNumericID(title, "title id"); err != nil {
			return err
		}
		payload["title"] = title
	}
	if challengeIDs != nil {
		for _, id := range challengeIDs {
			if id <= 0 {
				return fmt.Errorf("challenge token ids must be positive")
			}
		}
		payload["challengeIds"] = challengeIDs
	}
	if bannerAccent = strings.TrimSpace(bannerAccent); bannerAccent != "" {
		if len(bannerAccent) > 80 {
			return fmt.Errorf("banner id is too long")
		}
		payload["bannerAccent"] = bannerAccent
	}
	if len(payload) == 0 {
		return fmt.Errorf("at least one challenge preference is required")
	}
	_, err := lf.doJSON(ctx, http.MethodPost, "/lol-challenges/v1/update-player-preferences", payload)
	return err
}

// UpdateProfileRegalia changes the League-owned banner/crest presentation.
// Ownership and selectable-value validation belongs to the handler because it
// requires the live inventory response.
func (lf *Lockfile) UpdateProfileRegalia(ctx context.Context, preferredBannerType, preferredCrestType string, selectedPrestigeCrest int) error {
	preferredBannerType = strings.TrimSpace(preferredBannerType)
	preferredCrestType = strings.TrimSpace(preferredCrestType)
	if preferredBannerType == "" || preferredCrestType == "" || len(preferredBannerType) > 80 || len(preferredCrestType) > 80 || selectedPrestigeCrest < 0 {
		return fmt.Errorf("regalia selection is invalid")
	}
	_, err := lf.doJSON(ctx, http.MethodPut, "/lol-regalia/v2/current-summoner/regalia", map[string]any{
		"preferredBannerType":   preferredBannerType,
		"preferredCrestType":    preferredCrestType,
		"selectedPrestigeCrest": selectedPrestigeCrest,
	})
	return err
}

func (lf *Lockfile) FetchArenaAugments(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-game-data/assets/v1/cherry-augments.json")
}

func (lf *Lockfile) FetchGameVersion(ctx context.Context) ([]byte, error) {
	return lf.DoRequest(ctx, http.MethodGet, "/lol-patch/v1/game-version")
}

func (lf *Lockfile) SelectReward(ctx context.Context, grantID, rewardGroupID string, selections []string) error {
	grantID = strings.TrimSpace(grantID)
	rewardGroupID = strings.TrimSpace(rewardGroupID)
	if grantID == "" || rewardGroupID == "" || len(selections) == 0 || len(selections) > 20 {
		return fmt.Errorf("reward grant, group, and selections are required")
	}
	for _, selection := range selections {
		if strings.TrimSpace(selection) == "" || len(selection) > 160 {
			return fmt.Errorf("reward selection is invalid")
		}
	}
	_, err := lf.doJSON(ctx, http.MethodPost, "/lol-rewards/v1/grants/"+url.PathEscape(grantID)+"/select", map[string]any{
		"grantId": grantID, "rewardGroupId": rewardGroupID, "selections": selections,
	})
	return err
}
