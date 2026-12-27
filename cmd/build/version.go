package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type SemVer struct {
	Major int
	Minor int
	Patch int
}

func (s SemVer) String() string {
	return fmt.Sprintf("%d.%d.%d", s.Major, s.Minor, s.Patch)
}

func parseSemVer(v string) (SemVer, error) {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	parts := strings.Split(v, ".")
	if len(parts) != 3 {
		return SemVer{}, fmt.Errorf("invalid semver %q, expected X.Y.Z", v)
	}
	major, err := strconv.Atoi(parts[0])
	if err != nil {
		return SemVer{}, fmt.Errorf("invalid major version %q: %w", parts[0], err)
	}
	minor, err := strconv.Atoi(parts[1])
	if err != nil {
		return SemVer{}, fmt.Errorf("invalid minor version %q: %w", parts[1], err)
	}
	patch, err := strconv.Atoi(parts[2])
	if err != nil {
		return SemVer{}, fmt.Errorf("invalid patch version %q: %w", parts[2], err)
	}
	if major < 0 || minor < 0 || patch < 0 {
		return SemVer{}, fmt.Errorf("invalid negative version component in %q", v)
	}
	return SemVer{Major: major, Minor: minor, Patch: patch}, nil
}

func (s SemVer) Bump(part string) (SemVer, error) {
	switch strings.ToLower(strings.TrimSpace(part)) {
	case "major":
		return SemVer{Major: s.Major + 1, Minor: 0, Patch: 0}, nil
	case "minor":
		return SemVer{Major: s.Major, Minor: s.Minor + 1, Patch: 0}, nil
	case "patch":
		return SemVer{Major: s.Major, Minor: s.Minor, Patch: s.Patch + 1}, nil
	default:
		return parseSemVer(part)
	}
}

func readCanonicalVersion(root string) (string, error) {
	data, err := os.ReadFile(filepath.Join(root, "VERSION"))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(data)), nil
}

func resolveBuildVersion(root, override string) (string, error) {
	canonical, err := readCanonicalVersion(root)
	if err != nil {
		return "", fmt.Errorf("read VERSION: %w", err)
	}
	if canonical == "" {
		return "", fmt.Errorf("VERSION is empty; edit VERSION before building")
	}
	if strings.TrimSpace(override) == "" {
		return canonical, nil
	}
	if strings.TrimSpace(override) != canonical {
		return "", fmt.Errorf("build version %q does not match canonical VERSION %q; edit VERSION instead", override, canonical)
	}
	return canonical, nil
}

func runVersionCommand(root string, args []string) error {
	if len(args) == 0 {
		printVersionHelp()
		return nil
	}
	switch strings.ToLower(args[0]) {
	case "status", "check":
		return cmdVersionStatus(root)
	case "sync":
		target := ""
		if len(args) > 1 {
			target = args[1]
		}
		return cmdVersionSync(root, target)
	case "bump":
		if len(args) < 2 {
			return fmt.Errorf("bump requires patch, minor, major, or explicit X.Y.Z version")
		}
		_, err := cmdVersionBump(root, args[1])
		return err
	case "release":
		if len(args) < 2 {
			return fmt.Errorf("release requires patch, minor, major, or explicit X.Y.Z version")
		}
		next, err := cmdVersionBump(root, args[1])
		if err != nil {
			return err
		}
		fmt.Printf("VERSION prepared for v%s. Build and publish explicitly.\n", next)
		return nil
	default:
		printVersionHelp()
		return fmt.Errorf("unknown version action %q", args[0])
	}
}

func cmdVersionStatus(root string) error {
	version, err := readCanonicalVersion(root)
	if err != nil {
		return fmt.Errorf("read canonical version: %w", err)
	}
	if _, err := parseSemVer(version); err != nil {
		return fmt.Errorf("canonical VERSION is invalid: %w", err)
	}
	fmt.Printf("Canonical release version: v%s\n", version)
	return nil
}

func cmdVersionSync(root, targetVersion string) error {
	version, err := readCanonicalVersion(root)
	if err != nil {
		return fmt.Errorf("read canonical version: %w", err)
	}
	if targetVersion != "" {
		sv, err := parseSemVer(targetVersion)
		if err != nil {
			return err
		}
		version = sv.String()
	}
	if _, err := parseSemVer(version); err != nil {
		return fmt.Errorf("canonical VERSION is invalid: %w", err)
	}
	if current, err := readCanonicalVersion(root); err == nil && current == version {
		fmt.Printf("VERSION already set to v%s.\n", version)
		return nil
	}
	if err := os.WriteFile(filepath.Join(root, "VERSION"), []byte(version+"\n"), 0644); err != nil {
		return fmt.Errorf("write VERSION: %w", err)
	}
	fmt.Printf("Updated VERSION to v%s.\n", version)
	return nil
}

func cmdVersionBump(root, bumpType string) (string, error) {
	current, err := readCanonicalVersion(root)
	if err != nil {
		return "", fmt.Errorf("read current version: %w", err)
	}
	semver, err := parseSemVer(current)
	if err != nil {
		return "", fmt.Errorf("parse current version %q: %w", current, err)
	}
	next, err := semver.Bump(bumpType)
	if err != nil {
		return "", fmt.Errorf("bump version: %w", err)
	}
	fmt.Printf("Bumping version: v%s -> v%s\n", semver, next)
	if err := cmdVersionSync(root, next.String()); err != nil {
		return "", err
	}
	return next.String(), nil
}

func printVersionHelp() {
	fmt.Println("Usage: go run ./cmd/build version <status|sync|bump|release> [arg]")
}
