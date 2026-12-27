package riotclient

import "testing"

func TestGameflowQueueReadsNestedArenaSession(t *testing.T) {
	id, mode, custom := GameflowQueueFromSession([]byte(`{"gameData":{"isCustomGame":false,"queue":{"id":1750,"gameMode":"CHERRY","name":"Arena 3x6"}}}`))
	if id != 1750 || mode != "CHERRY" || custom {
		t.Fatalf("nested queue = %d %q custom=%v", id, mode, custom)
	}
}

func TestGameflowQueueReadsFlatCustomSession(t *testing.T) {
	id, mode, custom := GameflowQueueFromSession([]byte(`{"gameData":{"isCustom":true,"queueId":3140,"gameMode":"PRACTICETOOL"}}`))
	if id != 3140 || mode != "PRACTICETOOL" || !custom {
		t.Fatalf("flat queue = %d %q custom=%v", id, mode, custom)
	}
}

func TestGameflowQueueReadsCustomGameFlag(t *testing.T) {
	_, _, custom := GameflowQueueFromSession([]byte(`{"gameData":{"isCustomGame":true}}`))
	if !custom {
		t.Fatal("isCustomGame was ignored")
	}
}
