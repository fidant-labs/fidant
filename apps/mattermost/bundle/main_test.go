package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
	"testing"
	"time"
)

func TestTheArchiveIsTheSameEveryTime(t *testing.T) {
	files := map[string][]byte{"server/dist/plugin-linux-arm64": []byte("arm"), "plugin.json": []byte("{}"), "server/dist/plugin-linux-amd64": []byte("amd")}
	executables := []string{"server/dist/plugin-linux-amd64", "server/dist/plugin-linux-arm64"}
	first, err := archive("se.fidant", files, executables)
	if err != nil {
		t.Fatal(err)
	}
	if again, _ := archive("se.fidant", files, executables); !bytes.Equal(first, again) {
		t.Fatal("two archives of the same files differ")
	}
	gz, err := gzip.NewReader(bytes.NewReader(first))
	if err != nil {
		t.Fatal(err)
	}
	if !gz.ModTime.IsZero() || gz.Name != "" {
		t.Errorf("gzip header %+v", gz.Header)
	}
	want := []struct {
		name string
		mode int64
		body string
	}{
		{"se.fidant/plugin.json", 0o644, "{}"},
		{"se.fidant/server/dist/plugin-linux-amd64", 0o755, "amd"},
		{"se.fidant/server/dist/plugin-linux-arm64", 0o755, "arm"},
	}
	r := tar.NewReader(gz)
	for _, w := range want {
		h, err := r.Next()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(r)
		if h.Name != w.name || h.Mode != w.mode || h.Typeflag != tar.TypeReg || !h.ModTime.Equal(time.Unix(0, 0)) || h.Uid != 0 || h.Gid != 0 || h.Uname != "" || h.Gname != "" || string(body) != w.body {
			t.Errorf("entry %+v holding %q, want %s %o %q", h, body, w.name, w.mode, w.body)
		}
	}
	if _, err := r.Next(); err != io.EOF {
		t.Errorf("more entries than %d", len(want))
	}
}
