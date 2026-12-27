//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strconv"
	"sync"
	"syscall"
	"unsafe"

	"github.com/jchv/go-webview2/pkg/edge"
	"golang.org/x/sys/windows"
)

const (
	wmAppMsg        = 0x8000
	wmDestroy       = 0x0002
	wmSize          = 0x0005
	wmActivate      = 0x0006
	wmClose         = 0x0010
	wmQuit          = 0x0012
	wmGetMinMaxInfo = 0x0024
	wmNCLButtonDown = 0x00A1
	wmNCCalcSize    = 0x0083
	wmNCHitTest     = 0x0084
	wmMoving        = 0x0216
	wmMove          = 0x0003
	waInactive      = 0
	sizeMinimized   = 1

	wsOverlappedWindow = 0x00CF0000
	wsThickFrame       = 0x00040000
	wsMinimizeBox      = 0x00020000
	wsMaximizeBox      = 0x00010000
	wsCaption          = 0x00C00000
	swpFrameChanged    = 0x0020
	swpNoMove          = 0x0002
	swpNoSize          = 0x0001
	swpNoZOrder        = 0x0004

	smCxScreen       = 0
	smCyScreen       = 1
	smCxSizeFrame    = 32
	smCySizeFrame    = 33
	smCxPaddedBorder = 92
	gaRoot           = 2
	swShow           = 5
	idcArrow         = 32512
	imageIcon        = 1
	lrDefaultSize    = 0x00000040
	lrShared         = 0x00008000

	htClient      = 1
	htLeft        = 10
	htRight       = 11
	htTop         = 12
	htTopLeft     = 13
	htTopRight    = 14
	htBottom      = 15
	htBottomLeft  = 16
	htBottomRight = 17

	vkF3  = 0x72
	vkF5  = 0x74
	vkF7  = 0x76
	vkF12 = 0x7B
)

var (
	user32DLL             = windows.NewLazySystemDLL("user32.dll")
	gdi32DLL              = windows.NewLazySystemDLL("gdi32.dll")
	procRegisterClassExW  = user32DLL.NewProc("RegisterClassExW")
	procCreateWindowExW   = user32DLL.NewProc("CreateWindowExW")
	procShowWindow        = user32DLL.NewProc("ShowWindow")
	procUpdateWindow      = user32DLL.NewProc("UpdateWindow")
	procSetFocus          = user32DLL.NewProc("SetFocus")
	procDefWindowProcW    = user32DLL.NewProc("DefWindowProcW")
	procDestroyWindow     = user32DLL.NewProc("DestroyWindow")
	procPostMessageW      = user32DLL.NewProc("PostMessageW")
	procPostThreadMsgW    = user32DLL.NewProc("PostThreadMessageW")
	procPostQuitMessage   = user32DLL.NewProc("PostQuitMessage")
	procGetMessageW       = user32DLL.NewProc("GetMessageW")
	procTranslateMessage  = user32DLL.NewProc("TranslateMessage")
	procDispatchMessageW  = user32DLL.NewProc("DispatchMessageW")
	procIsDialogMessageW  = user32DLL.NewProc("IsDialogMessageW")
	procGetAncestor       = user32DLL.NewProc("GetAncestor")
	procGetWindowLongW    = user32DLL.NewProc("GetWindowLongW")
	procSetWindowLongW    = user32DLL.NewProc("SetWindowLongW")
	procSetWindowPos      = user32DLL.NewProc("SetWindowPos")
	procGetWindowRect     = user32DLL.NewProc("GetWindowRect")
	procGetSystemMetrics  = user32DLL.NewProc("GetSystemMetrics")
	procIsZoomed          = user32DLL.NewProc("IsZoomed")
	procIsIconic          = user32DLL.NewProc("IsIconic")
	procSetForegroundWnd  = user32DLL.NewProc("SetForegroundWindow")
	procSendMessageW      = user32DLL.NewProc("SendMessageW")
	procReleaseCapture    = user32DLL.NewProc("ReleaseCapture")
	procLoadImageW        = user32DLL.NewProc("LoadImageW")
	procLoadCursorW       = user32DLL.NewProc("LoadCursorW")
	procCreateSolidBrush  = gdi32DLL.NewProc("CreateSolidBrush")
	kernel32DLL           = windows.NewLazySystemDLL("kernel32.dll")
	procGetCurrentThread  = kernel32DLL.NewProc("GetCurrentThreadId")
	procRtlMoveMemory     = kernel32DLL.NewProc("RtlMoveMemory")
)

type winPoint struct{ x, y int32 }
type winRect struct{ left, top, right, bottom int32 }
type winMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      winPoint
}
type winMinMaxInfo struct {
	ptReserved     winPoint
	ptMaxSize      winPoint
	ptMaxPosition  winPoint
	ptMinTrackSize winPoint
	ptMaxTrackSize winPoint
}
type wndClassExW struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     windows.Handle
	hIcon         windows.Handle
	hCursor       windows.Handle
	hbrBackground windows.Handle
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       windows.Handle
}

type desktopHost struct {
	hwnd       uintptr
	mainThread uintptr
	chromium   *edge.Chromium
	minSize    winPoint
	minimized  bool
	mu         sync.Mutex
	bindings   map[string]any
	dispatchQ  []func()
	done       chan struct{}
	closedOnce sync.Once
}

var (
	hostClassOnce sync.Once
	hostCtxMu     sync.RWMutex
	hostCtxMap    = make(map[uintptr]*desktopHost)
)

func registerHostClass(hinstance windows.Handle) {
	hostClassOnce.Do(func() {
		var icon uintptr
		icon, _, _ = procLoadImageW.Call(uintptr(hinstance), 1, imageIcon, 0, 0, lrDefaultSize|lrShared)
		cursor, _, _ := procLoadCursorW.Call(0, idcArrow)
		// COLORREF is 0x00BBGGRR -> #030912 (--ro-abyss)
		brush, _, _ := procCreateSolidBrush.Call(0x00120903)
		className, _ := windows.UTF16PtrFromString("RiftOpsDesktopHost")
		wc := wndClassExW{
			cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
			lpfnWndProc:   syscall.NewCallback(desktopHostWndProc),
			hInstance:     hinstance,
			hIcon:         windows.Handle(icon),
			hIconSm:       windows.Handle(icon),
			hCursor:       windows.Handle(cursor),
			hbrBackground: windows.Handle(brush),
			lpszClassName: className,
		}
		_, _, _ = procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	})
}

func desktopHostWndProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	hostCtxMu.RLock()
	h := hostCtxMap[hwnd]
	hostCtxMu.RUnlock()
	if h == nil {
		res, _, _ := procDefWindowProcW.Call(hwnd, msg, wParam, lParam)
		return res
	}

	switch msg {
	case wmNCCalcSize:
		if wParam != 0 {
			return 0
		}
	case wmNCHitTest:
		zoomed, _, _ := procIsZoomed.Call(hwnd)
		if zoomed == 0 {
			if hit := hitTestWindowBorder(hwnd, lParam); hit != htClient {
				return hit
			}
			return htClient
		}
	case wmMove, wmMoving:
		if h.chromium != nil {
			_ = h.chromium.NotifyParentWindowPositionChanged()
		}
	case wmNCLButtonDown:
		_, _, _ = procSetFocus.Call(hwnd)
		res, _, _ := procDefWindowProcW.Call(hwnd, msg, wParam, lParam)
		return res
	case wmSize:
		if h.chromium != nil {
			minimized := wParam == sizeMinimized
			if minimized != h.minimized {
				h.minimized = minimized
				if ctrl := h.chromium.GetController(); ctrl != nil {
					_ = ctrl.PutIsVisible(!minimized)
				}
			}
			if !minimized {
				h.chromium.Resize()
			}
		}
	case wmActivate:
		if wParam != waInactive && h.chromium != nil {
			h.chromium.Focus()
		}
	case wmGetMinMaxInfo:
		if h.minSize.x > 0 && h.minSize.y > 0 && lParam != 0 {
			offset := unsafe.Offsetof(winMinMaxInfo{}.ptMinTrackSize)
			minTrack := h.minSize
			_, _, _ = procRtlMoveMemory.Call(lParam+offset, uintptr(unsafe.Pointer(&minTrack)), unsafe.Sizeof(minTrack))
		}
	case wmClose:
		h.teardown()
		return 0
	case wmDestroy:
		_, _, _ = procPostQuitMessage.Call(0)
		return 0
	default:
		res, _, _ := procDefWindowProcW.Call(hwnd, msg, wParam, lParam)
		return res
	}
	return 0
}

func hitTestWindowBorder(hwnd, lParam uintptr) uintptr {
	var bounds winRect
	ok, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&bounds)))
	if ok == 0 {
		return htClient
	}
	x := int32(int16(lParam & 0xffff))
	y := int32(int16((lParam >> 16) & 0xffff))
	mx, _, _ := procGetSystemMetrics.Call(smCxSizeFrame)
	my, _, _ := procGetSystemMetrics.Call(smCySizeFrame)
	mp, _, _ := procGetSystemMetrics.Call(smCxPaddedBorder)
	borderX := int32(mx)
	borderY := int32(my)
	if borderX <= 0 {
		borderX = 8
	}
	if borderY <= 0 {
		borderY = 8
	}
	borderX += int32(mp)
	borderY += int32(mp)

	left := x < bounds.left+borderX
	right := x >= bounds.right-borderX
	top := y < bounds.top+borderY
	bottom := y >= bounds.bottom-borderY

	switch {
	case left && top:
		return htTopLeft
	case right && top:
		return htTopRight
	case left && bottom:
		return htBottomLeft
	case right && bottom:
		return htBottomRight
	case left:
		return htLeft
	case right:
		return htRight
	case top:
		return htTop
	case bottom:
		return htBottom
	default:
		return htClient
	}
}

func newDesktopHost(title, dataPath string, width, height uint) (*desktopHost, error) {
	var hinstance windows.Handle
	_ = windows.GetModuleHandleEx(0, nil, &hinstance)
	registerHostClass(hinstance)

	sw, _, _ := procGetSystemMetrics.Call(smCxScreen)
	sh, _, _ := procGetSystemMetrics.Call(smCyScreen)
	posX := (uint(sw) - width) / 2
	posY := (uint(sh) - height) / 2

	className, _ := windows.UTF16PtrFromString("RiftOpsDesktopHost")
	windowName, _ := windows.UTF16PtrFromString(title)

	hwnd, _, err := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(windowName)),
		wsOverlappedWindow,
		uintptr(posX),
		uintptr(posY),
		uintptr(width),
		uintptr(height),
		0, 0,
		uintptr(hinstance),
		0,
	)
	if hwnd == 0 {
		return nil, fmt.Errorf("create desktop window: %w", err)
	}

	style, _, _ := procGetWindowLongW.Call(hwnd, ^uintptr(15)) // GWL_STYLE (-16)
	frameless := (style &^ wsCaption) | wsThickFrame | wsMinimizeBox | wsMaximizeBox
	_, _, _ = procSetWindowLongW.Call(hwnd, ^uintptr(15), frameless)
	extendDWMFrame(hwnd)
	_, _, _ = procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, swpFrameChanged|swpNoMove|swpNoSize|swpNoZOrder)

	tid, _, _ := procGetCurrentThread.Call()
	chromium := edge.NewChromium()
	chromium.DataPath = dataPath
	chromium.SetPermission(edge.CoreWebView2PermissionKindClipboardRead, edge.CoreWebView2PermissionStateAllow)
	chromium.AcceleratorKeyCallback = func(vk uint) bool {
		switch vk {
		case vkF3, vkF5, vkF7, vkF12:
			return true
		default:
			return false
		}
	}

	host := &desktopHost{
		hwnd:       hwnd,
		mainThread: tid,
		chromium:   chromium,
		minSize:    winPoint{x: 1024, y: 700},
		bindings:   make(map[string]any),
		done:       make(chan struct{}),
	}
	chromium.MessageCallback = host.handleRPCMessage

	hostCtxMu.Lock()
	hostCtxMap[hwnd] = host
	hostCtxMu.Unlock()

	_, _, _ = procShowWindow.Call(hwnd, swShow)
	_, _, _ = procUpdateWindow.Call(hwnd)
	_, _, _ = procSetFocus.Call(hwnd)

	if !chromium.Embed(hwnd) {
		hostCtxMu.Lock()
		delete(hostCtxMap, hwnd)
		hostCtxMu.Unlock()
		_, _, _ = procDestroyWindow.Call(hwnd)
		return nil, errors.New("WebView2 returned no controller; runtime may be unavailable or profile could not be initialized")
	}
	chromium.Resize()
	applyAppShellSettings(chromium)
	return host, nil
}

func applyAppShellSettings(chromium *edge.Chromium) {
	if chromium == nil {
		return
	}
	if settings, err := chromium.GetSettings(); err == nil && settings != nil {
		for _, apply := range []func() error{
			func() error { return settings.PutAreDefaultContextMenusEnabled(false) },
			func() error { return settings.PutAreDevToolsEnabled(false) },
			func() error { return settings.PutAreBrowserAcceleratorKeysEnabled(false) },
			func() error { return settings.PutIsStatusBarEnabled(false) },
			func() error { return settings.PutIsZoomControlEnabled(false) },
			func() error { return settings.PutIsPinchZoomEnabled(false) },
			func() error { return settings.PutIsSwipeNavigationEnabled(false) },
			func() error { return settings.PutIsBuiltInErrorPageEnabled(false) },
		} {
			if applyErr := apply(); applyErr != nil {
				slog.Debug("WebView2 optional shell setting skipped", "error", applyErr)
			}
		}
	}
	if controller := chromium.GetController(); controller != nil {
		if ctrl2 := controller.GetICoreWebView2Controller2(); ctrl2 != nil {
			_ = ctrl2.PutDefaultBackgroundColor(edge.COREWEBVIEW2_COLOR{A: 255, R: 3, G: 9, B: 18})
		}
	}
}

func closeWebViewController(controller *edge.ICoreWebView2Controller) {
	if controller == nil {
		return
	}
	// ICoreWebView2Controller vtable: 3 IUnknown slots + 22 methods -> slot 25 is Close().
	vtbl := *(*[27]uintptr)(unsafe.Pointer(controller))
	if vtbl[25] != 0 {
		_, _, _ = syscall.SyscallN(vtbl[25], uintptr(unsafe.Pointer(controller)))
	}
}

func (h *desktopHost) teardown() {
	h.closedOnce.Do(func() {
		webviewHWND.Store(0)
		setHostState(nil, false)
		hostCtxMu.Lock()
		delete(hostCtxMap, h.hwnd)
		hostCtxMu.Unlock()
		if h.chromium != nil {
			closeWebViewController(h.chromium.GetController())
		}
		if h.hwnd != 0 {
			_, _, _ = procDestroyWindow.Call(h.hwnd)
		}
	})
}

func (h *desktopHost) dispatch(fn func()) {
	h.mu.Lock()
	h.dispatchQ = append(h.dispatchQ, fn)
	h.mu.Unlock()
	_, _, _ = procPostThreadMsgW.Call(h.mainThread, wmAppMsg, 0, 0)
}

func (h *desktopHost) run() {
	defer close(h.done)
	var msg winMsg
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			return
		}
		if msg.message == wmAppMsg {
			h.mu.Lock()
			q := append([]func(){}, h.dispatchQ...)
			h.dispatchQ = nil
			h.mu.Unlock()
			for _, fn := range q {
				fn()
			}
			continue
		}
		if msg.message == wmQuit {
			return
		}
		root, _, _ := procGetAncestor.Call(msg.hwnd, gaRoot)
		isDlg, _, _ := procIsDialogMessageW.Call(root, uintptr(unsafe.Pointer(&msg)))
		if isDlg != 0 {
			continue
		}
		_, _, _ = procTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		_, _, _ = procDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func (h *desktopHost) bind(name string, fn any) {
	v := reflect.ValueOf(fn)
	if v.Kind() != reflect.Func || v.Type().NumOut() > 2 {
		return
	}
	h.mu.Lock()
	h.bindings[name] = fn
	h.mu.Unlock()
	encodedName, _ := json.Marshal(name)
	h.chromium.Init("(function() { var name = " + string(encodedName) + ";" + `
		var RPC = window._rpc = (window._rpc || {nextSeq: 1});
		window[name] = function() {
			var seq = RPC.nextSeq++;
			var promise = new Promise(function(resolve, reject) {
				RPC[seq] = { resolve: resolve, reject: reject };
			});
			window.external.invoke(JSON.stringify({
				id: seq,
				method: name,
				params: Array.prototype.slice.call(arguments),
			}));
			return promise;
		};
	})()`)
}

type hostRPCMessage struct {
	ID     int               `json:"id"`
	Method string            `json:"method"`
	Params []json.RawMessage `json:"params"`
}

func (h *desktopHost) handleRPCMessage(raw string) {
	var msg hostRPCMessage
	if json.Unmarshal([]byte(raw), &msg) != nil {
		return
	}
	id := strconv.Itoa(msg.ID)
	res, err := h.invokeBinding(msg)
	if err != nil {
		errJSON, _ := json.Marshal(err.Error())
		h.dispatch(func() {
			h.chromium.Eval("window._rpc[" + id + "].reject(" + string(errJSON) + "); window._rpc[" + id + "] = undefined;")
		})
		return
	}
	valJSON, encErr := json.Marshal(res)
	if encErr != nil {
		errJSON, _ := json.Marshal(encErr.Error())
		h.dispatch(func() {
			h.chromium.Eval("window._rpc[" + id + "].reject(" + string(errJSON) + "); window._rpc[" + id + "] = undefined;")
		})
		return
	}
	h.dispatch(func() {
		h.chromium.Eval("window._rpc[" + id + "].resolve(" + string(valJSON) + "); window._rpc[" + id + "] = undefined;")
	})
}

func (h *desktopHost) invokeBinding(msg hostRPCMessage) (any, error) {
	h.mu.Lock()
	fn, ok := h.bindings[msg.Method]
	h.mu.Unlock()
	if !ok {
		return nil, nil
	}
	v := reflect.ValueOf(fn)
	t := v.Type()
	if len(msg.Params) != t.NumIn() {
		return nil, errors.New("function arguments mismatch")
	}
	args := make([]reflect.Value, len(msg.Params))
	for i, rawParam := range msg.Params {
		arg := reflect.New(t.In(i))
		if err := json.Unmarshal(rawParam, arg.Interface()); err != nil {
			return nil, err
		}
		args[i] = arg.Elem()
	}
	errType := reflect.TypeOf((*error)(nil)).Elem()
	out := v.Call(args)
	switch len(out) {
	case 0:
		return nil, nil
	case 1:
		if out[0].Type().Implements(errType) {
			if out[0].Interface() != nil {
				return nil, out[0].Interface().(error)
			}
			return nil, nil
		}
		return out[0].Interface(), nil
	case 2:
		if !out[1].Type().Implements(errType) {
			return nil, errors.New("second return value must be an error")
		}
		if out[1].Interface() != nil {
			return out[0].Interface(), out[1].Interface().(error)
		}
		return out[0].Interface(), nil
	default:
		return nil, errors.New("unexpected number of return values")
	}
}
