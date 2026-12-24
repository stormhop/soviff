package tracker

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestJiraFailuresAreExplained(t *testing.T) {
	closed := httptest.NewServer(http.NotFoundHandler())
	closed.Close()
	request := func(handler http.HandlerFunc, url string, timeout time.Duration) error {
		if handler != nil {
			server := httptest.NewServer(handler)
			defer server.Close()
			url = server.URL
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		var out map[string]any
		return Client{URL: url}.Request(ctx, http.MethodGet, "/rest", nil, &out)
	}
	status := func(code int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(code)
			_, _ = w.Write([]byte("<html>nginx</html>"))
		}
	}
	for name, test := range map[string]struct {
		err  error
		want string
	}{
		"refused": {request(nil, closed.URL, time.Second), "Could not reach Jira"},
		"timeout": {request(func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }, "", 50*time.Millisecond), "did not respond in time"},
		"html":    {request(status(200), "", time.Second), "unexpected page"},
		"gateway": {request(status(502), "", time.Second), "temporarily unavailable"},
		"token":   {request(status(401), "", time.Second), "Update the token"},
	} {
		if test.err == nil || !strings.Contains(test.err.Error(), test.want) {
			t.Errorf("%s: %v", name, test.err)
		}
	}
}
