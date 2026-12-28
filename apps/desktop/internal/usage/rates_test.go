package usage

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestUnknownModelPricesAreDownloadedOnce(t *testing.T) {
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests++
		_, _ = w.Write([]byte(`{
 "gpt-9": {"input_cost_per_token": 0.000002, "cache_read_input_token_cost": 0.0000002, "output_cost_per_token": 0.00001,
  "input_cost_per_token_above_272k_tokens": 0.000004, "output_cost_per_token_above_272k_tokens": 0.000015, "input_cost_per_token_priority": 0.000004},
 "gemini/gemini-9": {"input_cost_per_token": 0.000001, "output_cost_per_token": 0.000003},
 "reseller/other": {"input_cost_per_token": 1, "output_cost_per_token": 1},
 "gpt-6.3-astra": {"input_cost_per_token": 1, "output_cost_per_token": 1},
 "no-output": {"input_cost_per_token": 1}
}`))
	}))
	defer server.Close()
	path := filepath.Join(t.TempDir(), "prices.json")
	rates := LoadRates(path)
	rates.url = server.URL
	if !rates.Refresh(context.Background()) {
		t.Fatal("refresh did not start")
	}
	for deadline := time.Now().Add(5 * time.Second); rates.Refresh(context.Background()); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("refresh did not finish")
		}
	}
	saved := LoadRates(path)
	saved.url = server.URL
	if saved.Refresh(context.Background()) || requests != 1 {
		t.Fatal("price list downloaded again", requests)
	}
	rate, ok := saved.Find("GPT-9[1m]")
	if !ok || rate.Input != 2 || rate.LongInput != 4 || rate.Fast != 2 {
		t.Fatal(rate, ok)
	}
	if rate, ok = saved.Find("gemini-9"); !ok || rate.Cached != 1 {
		t.Fatal(rate, ok)
	}
	if rate, _ = saved.Find("gpt-6.3-astra"); rate.Input != 8 {
		t.Fatal("built-in price replaced", rate)
	}
	for _, name := range []string{"other", "no-output", ""} {
		if _, ok = saved.Find(name); ok {
			t.Fatal(name)
		}
	}
}
