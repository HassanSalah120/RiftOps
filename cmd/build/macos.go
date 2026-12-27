package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
)

func runMacOSBuild(root string, args []string) error {
	fs := flag.NewFlagSet("macos", flag.ContinueOnError)
	versionOverride := fs.String("version", "", "canonical version from VERSION")
	buildStr := fs.String("build", "1", "macOS app build number")
	skipTests := fs.Bool("skip-tests", false, "skip frontend/Go test gates")
	skipInstall := fs.Bool("skip-install", false, "skip npm ci")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if runtime.GOOS != "darwin" {
		return errors.New("macOS packaging must run on macOS (darwin)")
	}

	version, err := resolveBuildVersion(root, *versionOverride)
	if err != nil {
		return err
	}
	if _, err := strconv.Atoi(*buildStr); err != nil {
		return fmt.Errorf("invalid build number %q: %w", *buildStr, err)
	}

	fyneBin, err := exec.LookPath("fyne")
	if err != nil {
		return errors.New("fyne CLI not found; run: go install fyne.io/tools/cmd/fyne@v1.7.2")
	}

	if err := buildFrontend(root, !*skipInstall, *skipTests); err != nil {
		return err
	}
	if !*skipTests {
		if err := runGoChecks(root, os.Environ(), false); err != nil {
			return err
		}
	}

	fmt.Println("==> Packaging macOS RiftOps.app...")
	ldflags := fmt.Sprintf("-ldflags=-X=github.com/HassanSalah120/RiftOps/internal/buildinfo.Version=%s", version)
	env := append(os.Environ(), "GOFLAGS="+ldflags)
	if existing := os.Getenv("GOFLAGS"); existing != "" {
		env[len(env)-1] = "GOFLAGS=" + existing + " " + ldflags
	}
	iconPath := filepath.Join(root, "cmd", "riftops-ui", "app.png")
	if err := runInDir(root, env, fyneBin,
		"package", "--os", "darwin", "--src", "cmd/riftops-ui", "--release", "--tags", "desktop",
		"--name", "RiftOps", "--app-id", "io.github.hassansalah120.riftops",
		"--app-version", version, "--app-build", *buildStr, "--icon", iconPath,
	); err != nil {
		return fmt.Errorf("fyne package failed: %w", err)
	}

	if err := runInDir(root, nil, "codesign", "--force", "--deep", "--sign", "-", "RiftOps.app"); err != nil {
		return fmt.Errorf("codesign failed: %w", err)
	}
	if err := runInDir(root, nil, "codesign", "--verify", "--deep", "--strict", "--verbose=2", "RiftOps.app"); err != nil {
		return fmt.Errorf("codesign verification failed: %w", err)
	}

	distDir := filepath.Join(root, "dist")
	if err := os.MkdirAll(distDir, 0755); err != nil {
		return err
	}
	zipPath := filepath.Join(distDir, "RiftOps-macOS.zip")
	_ = os.Remove(zipPath)
	if err := runInDir(root, nil, "ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", "RiftOps.app", zipPath); err != nil {
		return fmt.Errorf("ditto zip creation failed: %w", err)
	}
	checksumPath, err := writeSHA256File(zipPath)
	if err != nil {
		return err
	}
	fmt.Printf("Created %s and %s\n", zipPath, checksumPath)
	return nil
}
