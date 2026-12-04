package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
)

var platforms = []string{"linux-amd64", "linux-arm64"}

func main() {
	if err := bundle(); err != nil {
		fmt.Fprintln(os.Stderr, "bundle:", err)
		os.Exit(1)
	}
}

func bundle() error {
	mod, err := os.ReadFile("go.mod")
	if err != nil {
		return fmt.Errorf("run it in apps/mattermost: %w", err)
	}
	m := regexp.MustCompile(`(?m)^toolchain (go\S+)$`).FindSubmatch(mod)
	if m == nil {
		return errors.New("go.mod names no toolchain")
	}
	toolchain := string(m[1])
	if runtime.Version() != toolchain {
		return fmt.Errorf("this is %s and go.mod pins %s, so the bundle would differ: run GOTOOLCHAIN=%s go run ./bundle", runtime.Version(), toolchain, toolchain)
	}
	manifest, err := os.ReadFile("plugin.json")
	if err != nil {
		return err
	}
	var plugin struct {
		ID      string `json:"id"`
		Version string `json:"version"`
		Server  struct {
			Executables map[string]string `json:"executables"`
		} `json:"server"`
	}
	if err := json.Unmarshal(manifest, &plugin); err != nil {
		return fmt.Errorf("plugin.json: %w", err)
	}
	if plugin.ID == "" || plugin.Version == "" || !slices.Equal(slices.Sorted(maps.Keys(plugin.Server.Executables)), platforms) {
		return errors.New("plugin.json needs an id, a version and an executable for each of " + strings.Join(platforms, " and "))
	}
	dir, err := os.MkdirTemp("", "se.fidant-bundle-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	files := map[string][]byte{"plugin.json": manifest}
	for _, platform := range platforms {
		goos, goarch, _ := strings.Cut(platform, "-")
		out := filepath.Join(dir, platform)
		build := exec.Command("go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w -buildid=", "-o", out, ".")
		build.Env = append(os.Environ(),
			"GOOS="+goos, "GOARCH="+goarch, "CGO_ENABLED=0", "GOTOOLCHAIN="+toolchain,
			"GOFLAGS=-mod=readonly", "GOWORK=off", "GOAMD64=v1", "GOARM64=v8.0", "GOEXPERIMENT=", "GOFIPS140=off",
		)
		build.Stdout, build.Stderr = os.Stderr, os.Stderr
		if err := build.Run(); err != nil {
			return fmt.Errorf("go build for %s: %w", platform, err)
		}
		if files[plugin.Server.Executables[platform]], err = os.ReadFile(out); err != nil {
			return err
		}
	}
	tarball, err := archive(plugin.ID, files, slices.Collect(maps.Values(plugin.Server.Executables)))
	if err != nil {
		return err
	}
	path := filepath.Join("dist", plugin.ID+"-"+plugin.Version+".tar.gz")
	if err := os.MkdirAll("dist", 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(path, tarball, 0o644); err != nil {
		return err
	}
	sum := sha256.Sum256(tarball)
	fmt.Printf("%s  %s\n", hex.EncodeToString(sum[:]), path)
	return nil
}

func archive(root string, files map[string][]byte, executables []string) ([]byte, error) {
	var out bytes.Buffer
	gz := gzip.NewWriter(&out)
	tw := tar.NewWriter(gz)
	for _, name := range slices.Sorted(maps.Keys(files)) {
		mode := int64(0o644)
		if slices.Contains(executables, name) {
			mode = 0o755
		}
		header := &tar.Header{
			Typeflag: tar.TypeReg,
			Name:     root + "/" + name,
			Mode:     mode,
			Size:     int64(len(files[name])),
			ModTime:  time.Unix(0, 0),
			Format:   tar.FormatUSTAR,
		}
		if err := tw.WriteHeader(header); err != nil {
			return nil, err
		}
		if _, err := tw.Write(files[name]); err != nil {
			return nil, err
		}
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	if err := gz.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
