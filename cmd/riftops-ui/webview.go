//go:build windows

package main

import (
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	webviewHost    *desktopHost
	webviewMu      sync.RWMutex
	webviewOpening bool
	webviewHWND    atomic.Uintptr
)

// initializeCOM prepares the dedicated WebView goroutine as a single-threaded
// COM apartment. WebView2 must be created and pumped on this same OS thread.
func initializeCOM() (func(), error) {
	ole32 := windows.NewLazySystemDLL("ole32.dll")
	coInitializeEx := ole32.NewProc("CoInitializeEx")
	coUninitialize := ole32.NewProc("CoUninitialize")
	result, _, _ := coInitializeEx.Call(0, 2) // COINIT_APARTMENTTHREADED
	if int32(result) < 0 {
		return func() {}, fmt.Errorf("CoInitializeEx failed: HRESULT 0x%08x", uint32(result))
	}
	return func() { _, _, _ = coUninitialize.Call() }, nil
}

func setHostState(host *desktopHost, opening bool) {
	webviewMu.Lock()
	webviewHost = host
	webviewOpening = opening
	webviewMu.Unlock()
}

func currentHost() (*desktopHost, bool) {
	webviewMu.RLock()
	host, opening := webviewHost, webviewOpening
	webviewMu.RUnlock()
	return host, opening
}

func extendDWMFrame(hwnd uintptr) {
	dwmapi := windows.NewLazySystemDLL("dwmapi.dll")
	dwmExtend := dwmapi.NewProc("DwmExtendFrameIntoClientArea")
	type marginsRect struct {
		cxLeftWidth, cxRightWidth, cyTopHeight, cyBottomHeight int32
	}
	margins := marginsRect{-1, -1, -1, -1}
	_, _, _ = dwmExtend.Call(hwnd, uintptr(unsafe.Pointer(&margins)))
}

func windowMinimize() {
	host, _ := currentHost()
	if host == nil {
		return
	}
	host.dispatch(func() {
		if host.hwnd != 0 {
			_, _, _ = procShowWindow.Call(host.hwnd, 6) // SW_MINIMIZE
		}
	})
}

func windowToggleMaximize() {
	host, _ := currentHost()
	if host == nil {
		return
	}
	host.dispatch(func() {
		if host.hwnd == 0 {
			return
		}
		res, _, _ := procIsZoomed.Call(host.hwnd)
		if res != 0 {
			_, _, _ = procShowWindow.Call(host.hwnd, 9) // SW_RESTORE
		} else {
			_, _, _ = procShowWindow.Call(host.hwnd, 3) // SW_MAXIMIZE
		}
	})
}

// windowClose unloads WebView2 into the tray without blocking the UI thread
// RPC callback that invoked it, so the message loop can process wmClose
// cleanly and tear down all child msedgewebview2.exe processes.
func windowClose() {
	host, _ := currentHost()
	if host == nil || host.hwnd == 0 {
		return
	}
	webviewHWND.Store(0)
	setHostState(nil, false)
	_, _, _ = procPostMessageW.Call(host.hwnd, wmClose, 0, 0)
}

func windowStartDrag() {
	host, _ := currentHost()
	if host == nil {
		return
	}
	host.dispatch(func() {
		if host.hwnd != 0 {
			_, _, _ = procReleaseCapture.Call()
			_, _, _ = procSendMessageW.Call(host.hwnd, wmNCLButtonDown, 2 /* HTCAPTION */, 0)
		}
	})
}

func windowStartResize(edgeName string) {
	host, _ := currentHost()
	if host == nil {
		return
	}
	host.dispatch(func() {
		if host.hwnd == 0 {
			return
		}
		var ht uintptr
		switch strings.ToLower(strings.TrimSpace(edgeName)) {
		case "left", "w":
			ht = htLeft
		case "right", "e":
			ht = htRight
		case "top", "n":
			ht = htTop
		case "top-left", "nw":
			ht = htTopLeft
		case "top-right", "ne":
			ht = htTopRight
		case "bottom", "s":
			ht = htBottom
		case "bottom-left", "sw":
			ht = htBottomLeft
		case "bottom-right", "se":
			ht = htBottomRight
		default:
			return
		}
		_, _, _ = procReleaseCapture.Call()
		_, _, _ = procSendMessageW.Call(host.hwnd, wmNCLButtonDown, ht, 0)
	})
}

func windowIsMaximized() bool {
	hwnd := webviewHWND.Load()
	if hwnd == 0 {
		return false
	}
	res, _, _ := procIsZoomed.Call(hwnd)
	return res != 0
}

func setDarkTitleBar(hwnd uintptr) {
	const dwmwaUseImmersiveDarkMode = 20
	dwmapi := windows.NewLazySystemDLL("dwmapi.dll")
	dwmset := dwmapi.NewProc("DwmSetWindowAttribute")
	dark := uint32(1)
	_, _, _ = dwmset.Call(hwnd, dwmwaUseImmersiveDarkMode, uintptr(unsafe.Pointer(&dark)), 4)
}

func setWindowIcons(hwnd uintptr) {
	const (
		wmSetIcon = 0x0080
		iconSmall = 0
		iconBig   = 1
		smCxIcon  = 11
		smCyIcon  = 12
		smCxSm    = 49
		smCySm    = 50
	)
	var hinstance windows.Handle
	_ = windows.GetModuleHandleEx(0, nil, &hinstance)
	cxSm, _, _ := procGetSystemMetrics.Call(smCxSm)
	cySm, _, _ := procGetSystemMetrics.Call(smCySm)
	cxLg, _, _ := procGetSystemMetrics.Call(smCxIcon)
	cyLg, _, _ := procGetSystemMetrics.Call(smCyIcon)

	if hSmall, _, _ := procLoadImageW.Call(uintptr(hinstance), 1, imageIcon, cxSm, cySm, lrShared); hSmall != 0 {
		_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, iconSmall, hSmall)
	}
	if hBig, _, _ := procLoadImageW.Call(uintptr(hinstance), 1, imageIcon, cxLg, cyLg, lrShared); hBig != 0 {
		_, _, _ = procSendMessageW.Call(hwnd, wmSetIcon, iconBig, hBig)
	}
}

func openExternalURL(raw string) error {
	clean, err := validateExternalURL(raw)
	if err != nil {
		return err
	}
	verb, err := windows.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	target, err := windows.UTF16PtrFromString(clean)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, verb, target, nil, nil, windows.SW_SHOWNORMAL)
}

// safeOpenDashboard launches the hardened WebView2 window, or falls back to Chrome --app=.
func safeOpenDashboard(targetURL string) {
	webviewMu.Lock()
	if webviewOpening || webviewHost != nil {
		webviewMu.Unlock()
		return
	}
	webviewOpening = true
	webviewMu.Unlock()

	if os.Getenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") == "" {
		_ = os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-features=msEdgeTranslate,msEdgeShopping,msEdgeSidebar,InterestFeedV2")
	}

	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer func() {
			if rec := recover(); rec != nil {
				webviewHWND.Store(0)
				setHostState(nil, false)
				writeReport("webview-panic", fmt.Sprintf("panic in Windows WebView host: %v", rec))
			}
		}()

		uninitializeCOM, err := initializeCOM()
		if err != nil {
			setHostState(nil, false)
			writeReport("webview-startup", err.Error())
			slog.Error("WebView2 COM initialization failed", "error", err)
			return
		}
		defer uninitializeCOM()

		dataPath := filepath.Join(filepath.Dir(reportDir), "webview2")
		if err := os.MkdirAll(dataPath, 0o700); err != nil {
			setHostState(nil, false)
			writeReport("webview-startup", fmt.Sprintf("create WebView2 data directory: %v", err))
			slog.Error("WebView2 data directory unavailable", "error", err)
			return
		}

		host, err := newDesktopHost("RiftOps", dataPath, 1280, 800)
		if err != nil {
			setHostState(nil, false)
			writeReport("webview-startup", err.Error())
			slog.Warn("WebView2 unavailable, falling back to browser app mode", "error", err)
			if fallbackErr := launchBrowserApp(targetURL); fallbackErr != nil {
				slog.Error("Failed to launch browser fallback", "error", fallbackErr)
			}
			return
		}

		host.bind("riftopsMinimizeWindow", func() { windowMinimize() })
		host.bind("riftopsMaximizeWindow", func() { windowToggleMaximize() })
		host.bind("riftopsCloseWindow", func() { windowClose() })
		host.bind("riftopsStartWindowDrag", func() { windowStartDrag() })
		host.bind("riftopsStartWindowResize", func(edgeName string) { windowStartResize(edgeName) })
		host.bind("riftopsIsWindowMaximized", func() bool { return windowIsMaximized() })
		host.bind("riftopsOpenExternal", func(rawURL string) {
			if openErr := openExternalURL(rawURL); openErr != nil {
				slog.Debug("openExternalURL rejected", "error", openErr)
			}
		})

		webviewHWND.Store(host.hwnd)
		setDarkTitleBar(host.hwnd)
		setWindowIcons(host.hwnd)
		setHostState(host, false)

		host.chromium.Navigate(targetURL)
		host.run()

		webviewHWND.Store(0)
		setHostState(nil, false)
		slog.Info("RiftOps WebView window unloaded to tray")
	}()
}

// showWebViewWindow focuses the open window or recreates WebView2 from tray.
func showWebViewWindow() {
	host, opening := currentHost()
	if host != nil {
		host.dispatch(func() {
			if host.hwnd == 0 {
				return
			}
			isMin, _, _ := procIsIconic.Call(host.hwnd)
			if isMin != 0 {
				_, _, _ = procShowWindow.Call(host.hwnd, 9) // SW_RESTORE
			} else {
				_, _, _ = procShowWindow.Call(host.hwnd, swShow)
			}
			if host.chromium != nil && host.minimized {
				host.minimized = false
				if ctrl := host.chromium.GetController(); ctrl != nil {
					_ = ctrl.PutIsVisible(true)
				}
			}
			_, _, _ = procSetForegroundWnd.Call(host.hwnd)
			setWindowIcons(host.hwnd)
		})
		return
	}
	if !opening {
		safeOpenDashboard(clientURL)
	}
}

// destroyWebView tears down the WebView2 controller and window cleanly so
// child msedgewebview2.exe processes exit immediately.
func destroyWebView() {
	host, _ := currentHost()
	if host == nil {
		webviewHWND.Store(0)
		return
	}
	webviewHWND.Store(0)
	setHostState(nil, false)
	_, _, _ = procPostMessageW.Call(host.hwnd, wmClose, 0, 0)
	tid, _, _ := procGetCurrentThread.Call()
	if tid == host.mainThread {
		return
	}
	select {
	case <-host.done:
	case <-time.After(750 * time.Millisecond):
	}
}

// pumpUIThread asks the WebView2 message loop to run cb. It returns false
// when no window exists, in which case the watchdog skips UI probing.
func pumpUIThread(cb func()) (scheduled bool) {
	host, _ := currentHost()
	if host == nil {
		return false
	}
	defer func() {
		if recover() != nil {
			scheduled = false
		}
	}()
	host.dispatch(cb)
	return true
}
