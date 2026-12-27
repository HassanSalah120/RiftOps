package engine

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/HassanSalah120/RiftOps/internal/certificate"
	"github.com/HassanSalah120/RiftOps/internal/model"
	"github.com/HassanSalah120/RiftOps/internal/platform"
	"github.com/HassanSalah120/RiftOps/internal/proxysetup"
	"github.com/HassanSalah120/RiftOps/internal/sessionvault"
	"github.com/HassanSalah120/RiftOps/internal/settings"
)

// ProxyStatus reports the local trusted-chat setup without exposing tokens,
// private keys, or certificate material.
func (e *Engine) ProxyStatus(ctx context.Context) ProxyStatus {
	e.mu.RLock()
	configuredHostname := strings.TrimSpace(e.config.ProxyHostname)
	e.mu.RUnlock()
	hostname := configuredHostname
	bundled := false
	if hostname == "" {
		hostname = certificate.BundledHostname()
		bundled = hostname != ""
	}
	status := ProxyStatus{Hostname: hostname, Bundled: bundled, Mode: "native-fallback"}
	if hostname == "" {
		status.Mode = "loopback-self-signed"
		return status
	}
	status.Configured = true
	status.Mode = "trusted-local-proxy"
	if bundled {
		status.Mode = "trusted-bundled-proxy"
	}
	if err := ensureLoopbackEndpoint(ctx, hostname); err == nil {
		status.LoopbackReady = true
	}
	var cert tls.Certificate
	var err error
	if bundled {
		cert, err = certificate.LoadBundled(ctx, hostname)
		if err != nil || cert.Leaf == nil {
			if cachePath, cacheErr := certificate.DefaultCachePath(); cacheErr == nil {
				status.CertificatePath = cachePath
				if cachedCert, cachedErr := (certificate.Provider{CachePath: cachePath, Hostname: hostname}).LoadCached(ctx); cachedErr == nil && cachedCert.Leaf != nil {
					cert, err = cachedCert, nil
					status.Mode = "trusted-local-proxy"
				}
			}
		}
	} else {
		cachePath, cacheErr := certificate.DefaultCachePath()
		if cacheErr != nil {
			return status
		}
		status.CertificatePath = cachePath
		cert, err = (certificate.Provider{CachePath: cachePath, Hostname: hostname}).LoadCached(ctx)
	}
	if err != nil || cert.Leaf == nil {
		return status
	}
	status.CertificateOK = true
	status.ExpiresAt = cert.Leaf.NotAfter
	return status
}

// ConfigureProxy provisions a trusted certificate for the caller's own
// DuckDNS hostname. The token is used only for this request and is not stored.
// Existing Riot sessions are intentionally left untouched; the UI must ask the
// user to restart Riot explicitly before the proxy can take effect.
func (e *Engine) ConfigureProxy(ctx context.Context, hostname, token, email string) (ProxyStatus, error) {
	hostname = strings.ToLower(strings.TrimSpace(hostname))
	cachePath, err := certificate.DefaultCachePath()
	if err != nil {
		return ProxyStatus{}, err
	}
	if _, err := proxysetup.Provision(ctx, proxysetup.ProvisionOptions{
		Hostname: hostname, Token: token, Email: email, CertPath: cachePath,
	}); err != nil {
		return ProxyStatus{}, err
	}
	if err := ensureLoopbackHostOrDNS(ctx, hostname, proxysetup.EnsureLoopbackHost, ensureLoopbackEndpoint); err != nil {
		return ProxyStatus{}, err
	}
	e.mu.Lock()
	updated := e.config.Clone()
	updated.ProxyHostname = hostname
	if updated.Status == model.StatusOffline && !updated.Enabled {
		updated.UpdateActiveRuntime(true, updated.Status)
	}
	if err := updated.Validate(); err != nil {
		e.mu.Unlock()
		return ProxyStatus{}, err
	}
	e.config = updated
	emitSnapshot := false
	var snapshot Snapshot
	if !e.running {
		e.snapshot.Enabled = updated.Enabled
		snapshot = e.snapshot
		emitSnapshot = true
	}
	e.mu.Unlock()
	if err := e.saveSettings(); err != nil {
		return ProxyStatus{}, err
	}
	if emitSnapshot {
		e.emit(snapshot)
	}
	return e.ProxyStatus(ctx), nil
}

func ensureLoopbackHostOrDNS(
	ctx context.Context,
	hostname string,
	ensureHosts func(string) error,
	resolveLoopback func(context.Context, string) error,
) error {
	hostErr := ensureHosts(hostname)
	if hostErr == nil {
		return nil
	}
	for attempt := range 3 {
		if attempt > 0 {
			timer := time.NewTimer(500 * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				return hostErr
			case <-timer.C:
			}
		}
		if resolveLoopback(ctx, hostname) == nil {
			slog.Info("hosts file update skipped; hostname resolves to loopback", "hostname", hostname)
			return nil
		}
	}
	return hostErr
}

// ClearProxy removes RiftOps' managed local hostname entry and disables the
// trusted-hostname mode. The certificate cache remains until the normal cache
// cleanup flow removes it, so an interrupted setup cannot corrupt a valid cert.
func (e *Engine) ClearProxy() error {
	e.mu.Lock()
	hostname := strings.TrimSpace(e.config.ProxyHostname)
	updated := e.config.Clone()
	updated.ProxyHostname = ""
	e.config = updated
	e.mu.Unlock()
	if hostname != "" {
		if err := proxysetup.RemoveLoopbackHost(hostname); err != nil {
			return err
		}
	}
	return e.saveSettings()
}

// ResolveRiotClientExecutable validates a configured location or falls back to
// native installation discovery.
func (e *Engine) ResolveRiotClientExecutable() (string, error) {
	e.mu.RLock()
	configured := e.config.RiotClientPath
	e.mu.RUnlock()
	return resolveRiotClientExecutable(e.newPlatform(), configured)
}

func resolveRiotClientExecutable(adapter platform.Adapter, configured string) (string, error) {
	if strings.TrimSpace(configured) != "" {
		executable, err := platform.ResolveRiotClientExecutable(configured)
		if err != nil {
			return "", fmt.Errorf("saved Riot Client location is invalid: %w", err)
		}
		return executable, nil
	}
	return adapter.DiscoverRiotClient()
}

func (e *Engine) LaunchProfiles() []settings.LaunchProfile {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.config.Clone().Profiles
}

func (e *Engine) ActiveLaunchProfile() settings.LaunchProfile {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.config.Clone().ActiveProfile()
}

func (e *Engine) SelectLaunchProfile(id string) error {
	e.mu.Lock()
	updated := e.config.Clone()
	if err := updated.SelectProfile(id); err != nil {
		e.mu.Unlock()
		return err
	}
	e.config = updated
	e.snapshot.Status, e.snapshot.Enabled, e.snapshot.Game = updated.Status, updated.Enabled, updated.DefaultGame
	snapshot := e.snapshot
	e.mu.Unlock()
	if err := e.saveSettings(); err != nil {
		return err
	}
	e.emit(snapshot)
	return nil
}

func (e *Engine) SaveLaunchProfile(profile settings.LaunchProfile) error {
	e.mu.Lock()
	updated := e.config.Clone()
	if err := updated.UpsertProfile(profile); err != nil {
		e.mu.Unlock()
		return err
	}
	e.config = updated
	e.mu.Unlock()
	return e.saveSettings()
}

// SaveLaunchProfileExact persists a fully-resolved profile without restoring
// omitted boolean, slice, or map fields from the previous entry.
func (e *Engine) SaveLaunchProfileExact(profile settings.LaunchProfile) error {
	e.mu.Lock()
	updated := e.config.Clone()
	if err := updated.UpsertProfileExact(profile); err != nil {
		e.mu.Unlock()
		return err
	}
	e.config = updated
	e.mu.Unlock()
	return e.saveSettings()
}

func (e *Engine) DeleteLaunchProfile(id string) error {
	e.mu.Lock()
	updated := e.config.Clone()
	if err := updated.DeleteProfile(id); err != nil {
		e.mu.Unlock()
		return err
	}
	e.config = updated
	e.snapshot.Status, e.snapshot.Enabled, e.snapshot.Game = updated.Status, updated.Enabled, updated.DefaultGame
	snapshot := e.snapshot
	e.mu.Unlock()
	if err := e.saveSettings(); err != nil {
		return err
	}
	if e.vault != nil {
		if err := e.vault.Delete(id); err != nil {
			slog.Warn("delete saved Riot login failed", "error", err)
		}
	}
	e.emit(snapshot)
	return nil
}

// ExportProfiles returns a copy of all launch profiles (for export).
func (e *Engine) ExportProfiles() []settings.LaunchProfile {
	return e.LaunchProfiles()
}

// ImportProfiles merges the given profiles into the existing list.
// Profiles with matching IDs are updated; new profiles are appended.
func (e *Engine) ImportProfiles(imported []settings.LaunchProfile) error {
	e.mu.Lock()
	updated := e.config.Clone()
	byID := make(map[string]int, len(updated.Profiles))
	for i, p := range updated.Profiles {
		byID[p.ID] = i
	}
	for _, p := range imported {
		if idx, ok := byID[p.ID]; ok {
			updated.Profiles[idx] = p
		} else {
			updated.Profiles = append(updated.Profiles, p)
		}
	}
	if err := updated.Validate(); err != nil {
		e.mu.Unlock()
		return fmt.Errorf("imported profiles are invalid: %w", err)
	}
	e.config = updated
	e.mu.Unlock()
	return e.saveSettings()
}

func (e *Engine) SavedLoginStatus() (sessionvault.Status, error) {
	e.mu.RLock()
	vault := e.vault
	profile := e.config.ActiveProfile()
	e.mu.RUnlock()
	return e.savedLoginStatusForProfile(vault, profile)
}

// SavedLoginStatusForProfile reports the saved-session state for a named
// profile without changing which profile is active. It is used by the profile
// picker to render every account's state before the user starts a switch.
func (e *Engine) SavedLoginStatusForProfile(profileID string) (sessionvault.Status, error) {
	e.mu.RLock()
	vault := e.vault
	profiles := append([]settings.LaunchProfile(nil), e.config.Profiles...)
	e.mu.RUnlock()
	for _, profile := range profiles {
		if profile.ID == profileID {
			return e.savedLoginStatusForProfile(vault, profile)
		}
	}
	return sessionvault.Status{}, fmt.Errorf("launch profile %q was not found", profileID)
}

func (e *Engine) savedLoginStatusForProfile(vault *sessionvault.Vault, profile settings.LaunchProfile) (sessionvault.Status, error) {
	if vault == nil {
		return sessionvault.Status{}, errors.New("saved Riot logins are unavailable on this platform")
	}
	status, err := vault.LoginStatus(profile.ID)
	if err != nil {
		return status, err
	}
	expectedRiotID := profileExpectedRiotID(profile.RiotID)
	if expectedRiotID == "" || !sameRiotID(status.Identity.RiotID, expectedRiotID) {
		return status, sessionvault.ErrIdentityMismatch
	}
	return status, nil
}

func sameRiotID(a, b string) bool {
	return a != "" && b != "" && strings.EqualFold(strings.TrimSpace(a), strings.TrimSpace(b))
}

// Legacy profiles used riotId for sign-in usernames. Only a complete Name#Tag
// value is an expected in-game identity; a login username must never be
// compared with the Riot ID reported by the connected client.
func profileExpectedRiotID(value string) string {
	value = strings.TrimSpace(value)
	if strings.Count(value, "#") != 1 {
		return ""
	}
	name, tag, _ := strings.Cut(value, "#")
	if strings.TrimSpace(name) == "" || strings.TrimSpace(tag) == "" {
		return ""
	}
	return value
}

func (e *Engine) CaptureSavedLogin(ctx context.Context, lifetime time.Duration) error {
	return e.captureSavedLogin(ctx, lifetime, false)
}

// CaptureAndCloseSavedLogin is used only after the user confirms closing
// Riot. Some client versions persist their remembered login only on exit.
func (e *Engine) CaptureAndCloseSavedLogin(ctx context.Context, lifetime time.Duration) error {
	return e.captureSavedLogin(ctx, lifetime, true)
}

func (e *Engine) captureSavedLogin(ctx context.Context, lifetime time.Duration, closeClient bool) error {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	e.mu.RLock()
	vault := e.vault
	profile := e.config.ActiveProfile()
	e.mu.RUnlock()
	if vault == nil {
		return errors.New("saved Riot logins are unavailable on this platform")
	}
	processes, err := e.newPlatform().KnownProcesses(ctx)
	if err != nil {
		return fmt.Errorf("inspect Riot Client before saving its session: %w", err)
	}
	if len(processes) == 0 {
		return errors.New("Riot Client must be running and signed in before its session can be saved")
	}
	expectedRiotID := profileExpectedRiotID(profile.RiotID)
	if expectedRiotID == "" {
		return ErrRiotIDRequired
	}
	account, err := e.readRiotAccount(ctx)
	if err != nil || !account.Authorized {
		return ErrRiotAccountUnverified
	}
	if !sameRiotID(account.RiotID, expectedRiotID) {
		return ErrRiotAccountMismatch
	}
	verify := func() error {
		current, err := e.readRiotAccount(ctx)
		if err != nil || !current.Authorized {
			return ErrRiotAccountUnverified
		}
		if current.PUUID != account.PUUID {
			return ErrRiotAccountMismatch
		}
		return nil
	}
	if closeClient {
		if err := verify(); err != nil {
			return err
		}
		if err := e.closeRiot(ctx, e.newPlatform()); err != nil {
			return err
		}
		e.mu.RLock()
		cancel := e.cancel
		e.mu.RUnlock()
		if cancel != nil {
			cancel()
			if err := e.waitUntilStopped(ctx); err != nil {
				return err
			}
		}
		// Authorization was verified before quit. CaptureVerified additionally
		// checks the settled file's subject against that verified PUUID.
		verify = func() error { return nil }
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		err := vault.CaptureVerified(profile.ID, lifetime, sessionvault.Identity{PUUID: account.PUUID, RiotID: account.RiotID}, verify)
		if !errors.Is(err, sessionvault.ErrNotRemembered) || closeClient || time.Now().After(deadline) {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func (e *Engine) RiotSessionActive(ctx context.Context) (bool, error) {
	processes, err := e.newPlatform().KnownProcesses(ctx)
	return len(processes) > 0, err
}

// RefreshSavedLogin updates only an existing, unexpired, identity-bound save.
// Riot rotates its remembered-login state; replaying the original snapshot on
// every launch can resurrect superseded state. Retention is never extended.
func (e *Engine) RefreshSavedLogin(ctx context.Context) error {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	e.mu.RLock()
	vault, profile := e.vault, e.config.ActiveProfile()
	e.mu.RUnlock()
	status, err := e.savedLoginStatusForProfile(vault, profile)
	if err != nil {
		return err
	}
	account, err := e.readRiotAccount(ctx)
	if err != nil || !account.Authorized {
		return ErrRiotAccountUnverified
	}
	if account.PUUID != status.Identity.PUUID || !sameRiotID(account.RiotID, profileExpectedRiotID(profile.RiotID)) {
		return ErrRiotAccountMismatch
	}
	return vault.RefreshVerified(profile.ID, sessionvault.Identity{PUUID: account.PUUID, RiotID: account.RiotID}, func() error {
		current, err := e.readRiotAccount(ctx)
		if err != nil || !current.Authorized {
			return ErrRiotAccountUnverified
		}
		if current.PUUID != account.PUUID || !sameRiotID(current.RiotID, account.RiotID) {
			return ErrRiotAccountMismatch
		}
		return nil
	})
}

func (e *Engine) ForgetSavedLogin() error {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	e.mu.RLock()
	vault := e.vault
	profileID := e.config.ActiveProfileID
	e.mu.RUnlock()
	if vault == nil {
		return errors.New("saved Riot logins are unavailable on this platform")
	}
	return vault.Delete(profileID)
}

// SwitchLaunchProfile closes Riot and selects the target. It never captures
// the current client into a profile: that could save another account's login.
func (e *Engine) SwitchLaunchProfile(ctx context.Context, id string) (ProfileSwitchResult, error) {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	e.mu.RLock()
	updated := e.config.Clone()
	vault := e.vault
	e.mu.RUnlock()
	if err := updated.SelectProfile(id); err != nil {
		return ProfileSwitchResult{}, err
	}
	target := updated.ActiveProfile()

	if vault != nil {
		if _, err := e.savedLoginStatusForProfile(vault, target); err != nil && !ignorableSavedLogin(err) {
			return ProfileSwitchResult{}, fmt.Errorf("inspect target profile session: %w", err)
		}
	}

	// Stop the old runtime without its asynchronous process-killer. The switch
	// closes Riot synchronously below; a delayed Stop goroutine could otherwise
	// kill the newly launched target account after this method returns.
	e.mu.RLock()
	stopRuntime := e.cancel
	snapshot := e.snapshot
	e.mu.RUnlock()
	adapter := e.newPlatform()
	if err := e.closeRiot(ctx, adapter); err != nil {
		return ProfileSwitchResult{}, err
	}
	if stopRuntime != nil {
		e.emit(Snapshot{Phase: PhaseStopping, Status: snapshot.Status, Enabled: snapshot.Enabled, Game: snapshot.Game, Detail: "Switching Riot accounts"})
		stopRuntime()
	}
	if err := e.waitUntilStopped(ctx); err != nil {
		return ProfileSwitchResult{}, err
	}
	if err := e.refreshStoppedProfile(ctx, adapter, e.ActiveLaunchProfile()); err != nil {
		return ProfileSwitchResult{}, err
	}
	// Closing the current account can complete an older incomplete save. Use
	// the settled status when deciding whether the target needs a fresh login.
	result := ProfileSwitchResult{Profile: target}
	if vault != nil {
		status, err := e.savedLoginStatusForProfile(vault, target)
		switch {
		case err == nil:
			result.TargetSessionAvailable = true
			result.TargetPUUID = status.Identity.PUUID
		case errors.Is(err, sessionvault.ErrExpired):
			result.TargetSessionExpired = true
		case errors.Is(err, sessionvault.ErrUnverified), errors.Is(err, sessionvault.ErrIdentityMismatch), errors.Is(err, sessionvault.ErrNotRemembered):
			result.TargetSessionUnverified = true
		case errors.Is(err, sessionvault.ErrNotFound):
		default:
			return ProfileSwitchResult{}, fmt.Errorf("inspect settled target profile session: %w", err)
		}
	}

	if err := e.SelectLaunchProfile(id); err != nil {
		return ProfileSwitchResult{}, err
	}
	return result, nil
}
