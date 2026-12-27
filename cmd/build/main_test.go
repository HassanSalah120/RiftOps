package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseAndBumpSemVer(t *testing.T) {
	v, err := parseSemVer("v2.10.24")
	if err != nil {
		t.Fatalf("parseSemVer failed: %v", err)
	}
	if v.String() != "2.10.24" {
		t.Fatalf("got %q, want 2.10.24", v.String())
	}

	nextPatch, err := v.Bump("patch")
	if err != nil || nextPatch.String() != "2.10.25" {
		t.Fatalf("patch bump got %v, err=%v", nextPatch, err)
	}
	nextMinor, err := v.Bump("minor")
	if err != nil || nextMinor.String() != "2.11.0" {
		t.Fatalf("minor bump got %v, err=%v", nextMinor, err)
	}
	nextMajor, err := v.Bump("major")
	if err != nil || nextMajor.String() != "3.0.0" {
		t.Fatalf("major bump got %v, err=%v", nextMajor, err)
	}
	if _, err := parseSemVer("2.10"); err == nil {
		t.Fatal("expected invalid semver error for 2-part version")
	}
}

func TestFormatWindowsFileVersion(t *testing.T) {
	got, err := formatWindowsFileVersion("2.10.24", 42)
	if err != nil || got != "2.10.24.42" {
		t.Fatalf("got %q, err=%v", got, err)
	}
	if _, err := formatWindowsFileVersion("2.10.70000", 1); err == nil {
		t.Fatal("expected out-of-range error for 70000")
	}
}

func TestResolveBuildVersionMatchesCanonical(t *testing.T) {
	tmp := t.TempDir()
	if err := os.WriteFile(filepath.Join(tmp, "VERSION"), []byte("2.10.24\n"), 0644); err != nil {
		t.Fatal(err)
	}
	v, err := resolveBuildVersion(tmp, "")
	if err != nil || v != "2.10.24" {
		t.Fatalf("got %q, err=%v", v, err)
	}
	if _, err := resolveBuildVersion(tmp, "2.10.99"); err == nil {
		t.Fatal("expected mismatch error when override differs from VERSION")
	}
}

func TestFormatBundledCertSource(t *testing.T) {
	out := formatBundledCertSource([]byte{0x01, 0xab}, "riftops.example")
	if !strings.Contains(out, "//go:build riftops_bundled_cert") {
		t.Fatalf("missing build constraint in %q", out)
	}
	if !strings.Contains(out, "0x01,0xab") || !strings.Contains(out, `"riftops.example"`) {
		t.Fatalf("unexpected generated source: %s", out)
	}
}
