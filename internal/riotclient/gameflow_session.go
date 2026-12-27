package riotclient

import (
	"encoding/json"
	"strings"
)

// GameflowQueueFromSession reads the queue identity from a gameflow session.
// Live matches nest it under gameData.queue and name the custom flag
// isCustomGame. Older payloads keep the flat gameData fields.
func GameflowQueueFromSession(body []byte) (queueID int, gameMode string, custom bool) {
	var session struct {
		GameData struct {
			IsCustom     bool   `json:"isCustom"`
			IsCustomGame bool   `json:"isCustomGame"`
			QueueID      int    `json:"queueId"`
			GameMode     string `json:"gameMode"`
			Queue        struct {
				ID       int    `json:"id"`
				GameMode string `json:"gameMode"`
				IsCustom bool   `json:"isCustom"`
			} `json:"queue"`
		} `json:"gameData"`
	}
	if json.Unmarshal(body, &session) != nil {
		return 0, "", false
	}
	data := session.GameData
	queueID = data.QueueID
	if queueID <= 0 {
		queueID = data.Queue.ID
	}
	gameMode = strings.TrimSpace(data.GameMode)
	if gameMode == "" {
		gameMode = strings.TrimSpace(data.Queue.GameMode)
	}
	custom = data.IsCustom || data.IsCustomGame || data.Queue.IsCustom
	return queueID, gameMode, custom
}
