package main

import (
	"strings"

	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

// applyGameflowQueue copies a positive queue id onto the QoL snapshot. A
// session that does not name a queue leaves the lobby value in place instead
// of replacing it with zero.
func applyGameflowQueue(state *riotclient.QoLState, body []byte) {
	if state == nil {
		return
	}
	queueID, gameMode, custom := riotclient.GameflowQueueFromSession(body)
	if queueID > 0 {
		state.QueueID = queueID
	}
	state.IsCustom = state.IsCustom || custom || queueID == riotclient.PracticeToolQueueID || strings.EqualFold(gameMode, "PRACTICETOOL")
}
