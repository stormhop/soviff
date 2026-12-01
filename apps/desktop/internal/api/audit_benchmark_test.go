package api

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func BenchmarkAuditReview(b *testing.B) {
	dir := b.TempDir()
	for _, args := range [][]string{{"init", "-b", "main"}, {"config", "user.name", "Benchmark"}, {"config", "user.email", "bench@example.invalid"}} {
		if _, err := git(dir, args...); err != nil {
			b.Fatal(err)
		}
	}
	file := filepath.Join(dir, "main.go")
	if err := os.WriteFile(file, []byte("package main\n"), 0600); err != nil {
		b.Fatal(err)
	}
	if _, err := git(dir, "add", "."); err != nil {
		b.Fatal(err)
	}
	if _, err := git(dir, "commit", "-m", "Initial"); err != nil {
		b.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("package main\nfunc main() {}\n"), 0600); err != nil {
		b.Fatal(err)
	}
	for _, route := range []string{"status", "diff", "git/state"} {
		b.Run(route, func(b *testing.B) {
			a := &API{Store: &Store{Dir: b.TempDir()}}
			defer a.Close()
			data, _ := json.Marshal(Query{Repo: dir, Path: "main.go", Mode: "working"})
			trace := filepath.Join(b.TempDir(), "trace")
			b.Setenv("GIT_TRACE2_EVENT", trace)
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				req := httptest.NewRequest("POST", "/api/"+route, bytes.NewReader(data))
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				a.ServeHTTP(w, req)
				if w.Code != 200 {
					b.Fatal(w.Body.String())
				}
			}
			b.StopTimer()
			log, err := os.ReadFile(trace)
			if err != nil {
				b.Fatal(err)
			}
			b.ReportMetric(float64(bytes.Count(log, []byte(`"event":"start"`)))/float64(b.N), "git/op")
		})
	}
}
