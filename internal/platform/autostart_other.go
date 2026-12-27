//go:build !windows

package platform

// AutostartEnabled reports whether OS login autostart is registered on non-Windows hosts.
func AutostartEnabled() bool {
	return false
}

// SetAutostartEnabled is a no-op on non-Windows hosts.
func SetAutostartEnabled(enabled bool) error {
	if enabled {
		return nil // silently succeed on non-Windows
	}
	return nil
}
