package main

import (
	"debug/pe"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var validHostnameRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$`)

type windowsBuildConfig struct {
	version               string
	fileVersion           string
	buildNum              int
	skipTests             bool
	skipInstall           bool
	skipInstaller         bool
	proxyCertificatePath  string
	proxyHostname         string
	requireBundledCert    bool
}

func runWindowsBuild(root string, args []string) error {
	cfg, err := parseWindowsArgs(root, args)
	if err != nil {
		return err
	}

	goWinres, err := findGoWinres()
	if err != nil {
		return err
	}

	env := buildWindowsCGOEnv(os.Environ())
	tempExe := filepath.Join(root, "cmd", "riftops-ui", "RiftOps.exe")
	bundledCertFile := filepath.Join(root, "internal", "certificate", "bundled_release.go")
	createdBundledCert := false

	defer func() {
		_ = os.Remove(tempExe)
		if createdBundledCert {
			_ = os.Remove(bundledCertFile)
		}
	}()
	_ = os.Remove(tempExe)

	if err := buildFrontend(root, !cfg.skipInstall, cfg.skipTests); err != nil {
		return err
	}
	if !cfg.skipTests {
		if err := runGoChecks(root, env, false); err != nil {
			return err
		}
	}

	fmt.Println("==> Generating Windows PE resources...")
	if err := runInDir(
		root,
		env,
		goWinres,
		"simply",
		"--icon", "cmd/riftops-ui/app.ico",
		"--manifest", "gui",
		"--product-version", cfg.version,
		"--file-version", cfg.fileVersion,
		"--product-name", "RiftOps",
		"--file-description", "RiftOps League Companion",
		"--original-filename", "RiftOps.exe",
		"--copyright", "Copyright (c) 2026 Hassan Salah",
		"--arch", "amd64",
		"--out", "cmd/riftops-ui/rsrc",
	); err != nil {
		return fmt.Errorf("go-winres failed: %w", err)
	}

	tags := "desktop,release"
	if cfg.proxyCertificatePath != "" {
		if err := runInDir(root, env, "go", "run", "./cmd/riftops", "-validate-proxy-certificate", cfg.proxyCertificatePath, "-proxy-hostname", cfg.proxyHostname); err != nil {
			return fmt.Errorf("bundled proxy certificate validation failed: %w", err)
		}
		rawCert, err := os.ReadFile(cfg.proxyCertificatePath)
		if err != nil {
			return err
		}
		if len(rawCert) == 0 {
			return errors.New("bundled proxy certificate is empty")
		}
		source := formatBundledCertSource(rawCert, cfg.proxyHostname)
		if err := os.WriteFile(bundledCertFile, []byte(source), 0644); err != nil {
			return err
		}
		createdBundledCert = true
		tags += ",riftops_bundled_cert"
		fmt.Printf("==> Bundling trusted proxy certificate for %s...\n", cfg.proxyHostname)
		if err := runInDir(root, env, "go", "test", "-tags", tags, "./internal/certificate", "-run", "^TestBundledCertificateIsPubliclyTrusted$", "-count=1"); err != nil {
			return fmt.Errorf("embedded proxy certificate smoke test failed: %w", err)
		}
	} else if _, err := os.Stat(bundledCertFile); err == nil {
		tags += ",riftops_bundled_cert"
		fmt.Println("==> Using existing bundled proxy certificate from internal/certificate/bundled_release.go")
		if err := runInDir(root, env, "go", "test", "-tags", tags, "./internal/certificate", "-run", "^TestBundledCertificateIsPubliclyTrusted$", "-count=1"); err != nil {
			return fmt.Errorf("embedded proxy certificate smoke test failed: %w", err)
		}
	} else {
		fmt.Println("Warning: No bundled proxy certificate supplied; keeping per-user setup/native fallback path.")
	}

	ldflags := fmt.Sprintf("-s -w -H=windowsgui -X=github.com/HassanSalah120/RiftOps/internal/buildinfo.Version=%s", cfg.version)
	fmt.Println("==> Compiling RiftOps Windows GUI executable...")
	if err := runInDir(root, env, "go", "build", "-tags", tags, "-trimpath", "-ldflags", ldflags, "-o", tempExe, "./cmd/riftops-ui"); err != nil {
		return fmt.Errorf("windows compilation failed: %w", err)
	}

	distDir := filepath.Join(root, "dist")
	if err := os.MkdirAll(distDir, 0755); err != nil {
		return err
	}
	outputPath, err := copyWithLockedFallback(tempExe, filepath.Join(distDir, fmt.Sprintf("RiftOps-%s-win-x64.exe", cfg.version)))
	if err != nil {
		return err
	}
	if err := verifyWindowsGUIExecutable(outputPath); err != nil {
		return err
	}
	checksumPath, err := writeSHA256File(outputPath)
	if err != nil {
		return err
	}
	fmt.Printf("Created %s and %s\n", outputPath, checksumPath)

	if cfg.skipInstaller {
		fmt.Println("==> Skipping Inno Setup installer as requested.")
		return nil
	}
	return buildWindowsInstaller(root, distDir, outputPath, cfg.version)
}

func parseWindowsArgs(root string, args []string) (windowsBuildConfig, error) {
	fs := flag.NewFlagSet("windows", flag.ContinueOnError)
	var cfg windowsBuildConfig
	fs.StringVar(&cfg.version, "version", "", "canonical version from VERSION")
	fs.IntVar(&cfg.buildNum, "build", 1, "4th component for Windows file version")
	fs.BoolVar(&cfg.skipTests, "skip-tests", false, "skip frontend/Go test gates")
	fs.BoolVar(&cfg.skipInstall, "skip-install", false, "skip npm ci")
	fs.BoolVar(&cfg.skipInstaller, "skip-installer", false, "skip Inno Setup installer build")
	fs.StringVar(&cfg.proxyCertificatePath, "proxy-cert", "", "path to PKCS#12 proxy certificate bundle")
	fs.StringVar(&cfg.proxyHostname, "proxy-hostname", "", "hostname matching bundled proxy cert")
	fs.BoolVar(&cfg.requireBundledCert, "require-bundled-cert", false, "fail if no proxy certificate is provided")
	if err := fs.Parse(args); err != nil {
		return cfg, err
	}

	version, err := resolveBuildVersion(root, cfg.version)
	if err != nil {
		return cfg, err
	}
	cfg.version = version

	if cfg.buildNum < 1 || cfg.buildNum > 65535 {
		return cfg, fmt.Errorf("build must be between 1 and 65535 (got %d)", cfg.buildNum)
	}
	fileVer, err := formatWindowsFileVersion(cfg.version, cfg.buildNum)
	if err != nil {
		return cfg, err
	}
	cfg.fileVersion = fileVer

	if strings.TrimSpace(cfg.proxyCertificatePath) == "" {
		cfg.proxyCertificatePath = strings.TrimSpace(os.Getenv("RIFTOPS_PROXY_CERTIFICATE"))
	}
	if strings.TrimSpace(cfg.proxyHostname) == "" {
		cfg.proxyHostname = strings.TrimSpace(os.Getenv("RIFTOPS_PROXY_HOSTNAME"))
	}
	cfg.proxyCertificatePath = strings.TrimSpace(cfg.proxyCertificatePath)
	cfg.proxyHostname = strings.ToLower(strings.TrimSpace(cfg.proxyHostname))

	if cfg.proxyCertificatePath != "" {
		info, err := os.Stat(cfg.proxyCertificatePath)
		if err != nil || info.IsDir() {
			return cfg, fmt.Errorf("bundled proxy certificate not found: %s", cfg.proxyCertificatePath)
		}
		if !validHostnameRe.MatchString(cfg.proxyHostname) {
			return cfg, errors.New("proxy-hostname must be a valid DNS hostname when proxy-cert is supplied")
		}
	} else if cfg.requireBundledCert {
		return cfg, errors.New("an install-only build requires --proxy-cert (or RIFTOPS_PROXY_CERTIFICATE)")
	}

	return cfg, nil
}

func formatWindowsFileVersion(version string, buildNum int) (string, error) {
	parts := strings.Split(version, ".")
	if len(parts) != 3 && len(parts) != 4 {
		return "", fmt.Errorf("windows resource version must have 3 or 4 numeric components, got %q", version)
	}
	for _, part := range parts {
		n, err := strconv.Atoi(part)
		if err != nil || n < 0 || n > 65535 {
			return "", fmt.Errorf("windows version component %q out of 0..65535 range", part)
		}
	}
	if len(parts) == 3 {
		return fmt.Sprintf("%s.%d", version, buildNum), nil
	}
	return version, nil
}

func formatBundledCertSource(raw []byte, hostname string) string {
	hexBytes := make([]string, len(raw))
	for i, b := range raw {
		hexBytes[i] = fmt.Sprintf("0x%02x", b)
	}
	return fmt.Sprintf("//go:build riftops_bundled_cert\n\npackage certificate\n\nvar bundledPKCS12 = []byte{%s}\nconst bundledHostname = %q\n", strings.Join(hexBytes, ","), hostname)
}

func verifyWindowsGUIExecutable(exePath string) error {
	f, err := pe.Open(exePath)
	if err != nil {
		return fmt.Errorf("inspect PE executable %s: %w", exePath, err)
	}
	defer f.Close()

	var subsystem uint16
	switch hdr := f.OptionalHeader.(type) {
	case *pe.OptionalHeader64:
		subsystem = hdr.Subsystem
	case *pe.OptionalHeader32:
		subsystem = hdr.Subsystem
	default:
		return errors.New("unsupported PE optional header")
	}
	if subsystem != pe.IMAGE_SUBSYSTEM_WINDOWS_GUI {
		return fmt.Errorf("packaged executable uses PE subsystem %d instead of Windows GUI (%d)", subsystem, pe.IMAGE_SUBSYSTEM_WINDOWS_GUI)
	}
	if f.Section(".rsrc") == nil {
		return errors.New("packaged executable is missing .rsrc PE resources section")
	}
	return nil
}

func copyWithLockedFallback(src, primaryDst string) (string, error) {
	if err := copyFileContents(src, primaryDst); err == nil {
		return primaryDst, nil
	}
	ext := filepath.Ext(primaryDst)
	fallback := strings.TrimSuffix(primaryDst, ext) + "-copy" + ext
	if err := copyFileContents(src, fallback); err != nil {
		return "", err
	}
	fmt.Printf("Warning: %s is in use; created %s instead.\n", primaryDst, fallback)
	return fallback, nil
}

func copyFileContents(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func findGoWinres() (string, error) {
	if p, err := exec.LookPath("go-winres"); err == nil {
		return p, nil
	}
	if home, err := os.UserHomeDir(); err == nil {
		for _, candidate := range []string{
			filepath.Join(home, "go", "bin", "go-winres.exe"),
			filepath.Join(home, "go", "bin", "go-winres"),
		} {
			if _, err := os.Stat(candidate); err == nil {
				return candidate, nil
			}
		}
	}
	return "", errors.New("go-winres is required. Run: go install github.com/tc-hib/go-winres@v0.3.3")
}

func buildWindowsCGOEnv(base []string) []string {
	gccPath, _ := exec.LookPath("gcc")
	if gccPath == "" {
		for _, candidate := range []string{
			`C:\ProgramData\mingw64\mingw64\bin\gcc.exe`,
			`C:\mingw64\bin\gcc.exe`,
			`C:\msys64\ucrt64\bin\gcc.exe`,
			`C:\msys64\mingw64\bin\gcc.exe`,
		} {
			if _, err := os.Stat(candidate); err == nil {
				gccPath = candidate
				break
			}
		}
	}

	env := make([]string, 0, len(base)+2)
	cgoVal := "0"
	extraPath := ""
	if gccPath != "" {
		cgoVal = "1"
		extraPath = filepath.Dir(gccPath)
	}
	for _, kv := range base {
		if strings.HasPrefix(strings.ToUpper(kv), "CGO_ENABLED=") {
			continue
		}
		if extraPath != "" && strings.HasPrefix(strings.ToUpper(kv), "PATH=") {
			kv = "PATH=" + extraPath + string(os.PathListSeparator) + kv[5:]
		}
		env = append(env, kv)
	}
	env = append(env, "CGO_ENABLED="+cgoVal)
	return env
}

func buildWindowsInstaller(root, distDir, exePath, version string) error {
	iscc, err := exec.LookPath("iscc")
	if err != nil {
		localAppData := os.Getenv("LOCALAPPDATA")
		for _, candidate := range []string{
			filepath.Join(localAppData, "Programs", "Inno Setup 6", "iscc.exe"),
			`C:\Program Files (x86)\Inno Setup 6\iscc.exe`,
			`C:\Program Files\Inno Setup 6\iscc.exe`,
		} {
			if candidate != "" {
				if _, statErr := os.Stat(candidate); statErr == nil {
					iscc = candidate
					break
				}
			}
		}
	}
	if iscc == "" {
		fmt.Println("Warning: Inno Setup (iscc.exe) not found. Skipping installer packaging.")
		return nil
	}

	issPath := filepath.Join(root, "packaging", "windows", "installer.iss")
	fmt.Printf("==> Compiling Windows installer via %s...\n", iscc)
	if err := runInDir(root, nil, iscc,
		"/DAppVersion="+version,
		"/DSourceExe="+exePath,
		"/DOutputDir="+distDir,
		issPath,
	); err != nil {
		return fmt.Errorf("inno setup failed: %w", err)
	}

	installerPath := filepath.Join(distDir, fmt.Sprintf("RiftOps-Setup-%s-x64.exe", version))
	if _, err := os.Stat(installerPath); err != nil {
		return fmt.Errorf("expected installer at %s was not created", installerPath)
	}
	checksumPath, err := writeSHA256File(installerPath)
	if err != nil {
		return err
	}
	fmt.Printf("Created %s and %s\n", installerPath, checksumPath)
	return nil
}
