package main

import (
	"testing"

	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func TestApplyGameflowQueueDoesNotEraseAKnownQueue(t *testing.T) {
	state := riotclient.QoLState{QueueID: 440}
	applyGameflowQueue(&state, []byte(`{"phase":"InProgress"}`))
	if state.QueueID != 440 || state.IsCustom {
		t.Fatalf("state = %+v", state)
	}
	applyGameflowQueue(&state, []byte(`{"gameData":{"queue":{"id":1750,"gameMode":"CHERRY"}}}`))
	if state.QueueID != 1750 || state.IsCustom {
		t.Fatalf("updated state = %+v", state)
	}
}

func TestApplyGameflowQueueMarksPracticeTool(t *testing.T) {
	state := riotclient.QoLState{}
	applyGameflowQueue(&state, []byte(`{"gameData":{"isCustomGame":true,"queue":{"id":3140,"gameMode":"PRACTICETOOL"}}}`))
	if state.QueueID != 3140 || !state.IsCustom {
		t.Fatalf("state = %+v", state)
	}
}
