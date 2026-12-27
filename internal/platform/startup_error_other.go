//go:build !windows

package platform

// ShowStartupError is a no-op on non-Windows hosts where fatal startup errors are logged.
func ShowStartupError(_, _ string) {}
