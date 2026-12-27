package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func main() {
	root, err := repoRoot()
	if err != nil {
		fatalf("%v", err)
	}
	if len(os.Args) < 2 {
		printUsage()
		return
	}

	switch strings.ToLower(os.Args[1]) {
	case "verify":
		err = runVerifyCommand(root, os.Args[2:])
	case "windows":
		err = runWindowsBuild(root, os.Args[2:])
	case "macos":
		err = runMacOSBuild(root, os.Args[2:])
	case "version":
		err = runVersionCommand(root, os.Args[2:])
	case "clean":
		err = runClean(root)
	case "help", "-h", "--help":
		printUsage()
	default:
		printUsage()
		err = fmt.Errorf("unknown command %q", os.Args[1])
	}

	if err != nil {
		fatalf("%v", err)
	}
}

func printUsage() {
	fmt.Println(`RiftOps unified build CLI

Usage:
  go run ./cmd/build verify [--skip-install] [--skip-race]
  go run ./cmd/build windows [flags]
  go run ./cmd/build macos [flags]
  go run ./cmd/build version <status|sync|bump|release> [arg]
  go run ./cmd/build clean`)
}

func fatalf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "Error: "+format+"\n", args...)
	os.Exit(1)
}

func repoRoot() (string, error) {
	wd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	dir := wd
	for {
		if _, err := os.Stat(filepath.Join(dir, "VERSION")); err == nil {
			if _, modErr := os.Stat(filepath.Join(dir, "go.mod")); modErr == nil {
				return dir, nil
			}
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return "", errors.New("could not locate repository root (missing VERSION and go.mod)")
}

func runVerifyCommand(root string, args []string) error {
	fs := flag.NewFlagSet("verify", flag.ContinueOnError)
	skipInstall := fs.Bool("skip-install", false, "skip npm ci")
	skipRace := fs.Bool("skip-race", false, "skip -race on go test")
	if err := fs.Parse(args); err != nil {
		return err
	}

	if err := buildFrontend(root, !*skipInstall, false); err != nil {
		return err
	}
	return runGoChecks(root, os.Environ(), *skipRace)
}

func buildFrontend(root string, install, skipTests bool) error {
	npmBin, err := exec.LookPath("npm")
	if err != nil {
		return fmt.Errorf("npm is required to build the embedded dashboard: %w", err)
	}
	feDir := filepath.Join(root, "cmd", "riftops-ui", "frontend")

	if install {
		fmt.Println("==> Installing locked frontend dependencies...")
		if err := runInDir(feDir, nil, npmBin, "ci", "--ignore-scripts"); err != nil {
			return fmt.Errorf("frontend install failed: %w", err)
		}
	}
	if !skipTests {
		fmt.Println("==> Linting and testing frontend...")
		if err := runInDir(feDir, nil, npmBin, "run", "lint"); err != nil {
			return fmt.Errorf("frontend lint failed: %w", err)
		}
		if err := runInDir(feDir, nil, npmBin, "test"); err != nil {
			return fmt.Errorf("frontend tests failed: %w", err)
		}
	}
	fmt.Println("==> Building embedded frontend...")
	if err := runInDir(feDir, nil, npmBin, "run", "build"); err != nil {
		return fmt.Errorf("frontend build failed: %w", err)
	}
	return nil
}

func runGoChecks(root string, env []string, skipRace bool) error {
	testArgs := []string{"test"}
	if !skipRace {
		if runtime.GOOS != "windows" || hasEnvCGO(env) {
			testArgs = append(testArgs, "-race")
		}
	}
	testArgs = append(testArgs, "-tags", "desktop", "./...")

	fmt.Println("==> Running Go desktop tests...")
	if err := runInDir(root, env, "go", testArgs...); err != nil {
		return fmt.Errorf("go tests failed: %w", err)
	}
	fmt.Println("==> Running go vet...")
	if err := runInDir(root, env, "go", "vet", "-tags", "desktop", "./..."); err != nil {
		return fmt.Errorf("go vet failed: %w", err)
	}
	return nil
}

func hasEnvCGO(env []string) bool {
	for _, entry := range env {
		if entry == "CGO_ENABLED=1" {
			return true
		}
	}
	return false
}

func runInDir(dir string, env []string, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	if len(env) > 0 {
		cmd.Env = env
	}
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func writeSHA256File(filePath string) (string, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	checksumPath := filePath + ".sha256"
	content := fmt.Sprintf("%s  %s\n", sum, filepath.Base(filePath))
	if err := os.WriteFile(checksumPath, []byte(content), 0644); err != nil {
		return "", err
	}
	return checksumPath, nil
}

func runClean(root string) error {
	targets := []string{
		filepath.Join(root, "dist"),
		filepath.Join(root, "cmd", "riftops-ui", "frontend", "dist"),
		filepath.Join(root, "cmd", "riftops-ui", "RiftOps.exe"),
	}
	for _, target := range targets {
		if err := os.RemoveAll(target); err != nil {
			return err
		}
		fmt.Printf("Cleaned %s\n", target)
	}
	return nil
}
