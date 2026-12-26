package tracker

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHostedRequestTail(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/api/v4/projects/org/repo/jobs/9/trace" || r.Header.Get("PRIVATE-TOKEN") != "fixture" {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.String())
		}
		fmt.Fprint(w, strings.Repeat("a", 31)+"TAIL-OF-LOG")
	}))
	defer server.Close()
	account := HostedAccount{ID: "fixture", Provider: "GitLab", Host: strings.TrimPrefix(server.URL, "https://"), Token: "fixture", HTTP: server.Client()}
	data, truncated, err := account.RequestTail(context.Background(), "projects/org/repo/jobs/9/trace", 17)
	if err != nil || !truncated || string(data) != strings.Repeat("a", 6)+"TAIL-OF-LOG" {
		t.Fatalf("unexpected tail %q truncated=%v err=%v", data, truncated, err)
	}
	if _, _, err = account.RequestTail(context.Background(), "projects/org/repo/jobs/9/trace", 0); err == nil {
		t.Fatal("accepted an invalid tail limit")
	}
	if _, _, err = account.RequestTail(context.Background(), "projects/org/repo/jobs/9/trace", 1<<21); err == nil {
		t.Fatal("accepted an unbounded tail limit")
	}
}

func TestLogTailRetainsExactSuffix(t *testing.T) {
	for _, limit := range []int{0, 1, 3, 5, 16, 33, 1000} {
		tail := NewLogTail(limit)
		all := ""
		for _, chunk := range []string{"", "a", "bc", "de", "fgh", "ij", "klmnop", "0123456789abcdefgh", "a", "xyz"} {
			n, err := tail.Write([]byte(chunk))
			if err != nil || n != len(chunk) {
				t.Fatalf("write %d %v", n, err)
			}
			all += chunk
			want := all[max(len(all)-limit, 0):]
			if string(tail.Bytes()) != want || tail.Truncated() != (len(all) > limit) {
				t.Fatalf("limit %d got %q want %q truncated %v", limit, tail.Bytes(), want, tail.Truncated())
			}
		}
	}
}
