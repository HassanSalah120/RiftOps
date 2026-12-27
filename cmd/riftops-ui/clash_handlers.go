package main

import (
	"encoding/json"
	"net/http"

	"github.com/HassanSalah120/RiftOps/internal/riotclient"
)

func lcuClashHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		httpError(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	lf := riotclient.GetLCULockfile()
	if lf == nil {
		httpError(w, "LCU not connected", http.StatusServiceUnavailable)
		return
	}
	view, err := lf.FetchClashView(r.Context())
	if err != nil {
		httpError(w, "Clash is unavailable right now.", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(view)
}
