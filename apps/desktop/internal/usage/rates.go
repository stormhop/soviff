package usage

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

type Rate struct {
	Input      float64 `json:"input"`
	Cached     float64 `json:"cached"`
	Output     float64 `json:"output"`
	LongInput  float64 `json:"longInput,omitempty"`
	LongCached float64 `json:"longCached,omitempty"`
	LongOutput float64 `json:"longOutput,omitempty"`
	Fast       float64 `json:"fast,omitempty"`
}

type Tokens struct {
	Input, Cached, Output             int64
	LongInput, LongCached, LongOutput int64
	Fast                              bool
}

type Price struct{ Input, Cached, Output, Savings float64 }

func (p Price) Total() float64 { return p.Input + p.Cached + p.Output }

func (r Rate) Price(t Tokens) Price {
	var price Price
	add := func(input, cached, output int64, in, hit, out float64) {
		cached = min(input, cached)
		price.Input += float64(input-cached) * in / 1e6
		price.Cached += float64(cached) * hit / 1e6
		price.Output += float64(output) * out / 1e6
		price.Savings += float64(cached) * (in - hit) / 1e6
	}
	if r.LongInput == 0 {
		t.LongInput, t.LongCached, t.LongOutput = 0, 0, 0
	}
	add(t.Input-t.LongInput, t.Cached-t.LongCached, t.Output-t.LongOutput, r.Input, r.Cached, r.Output)
	add(t.LongInput, t.LongCached, t.LongOutput, r.LongInput, r.LongCached, r.LongOutput)
	if t.Fast && r.Fast > 0 {
		price.Input *= r.Fast
		price.Cached *= r.Fast
		price.Output *= r.Fast
		price.Savings *= r.Fast
	}
	return price
}

var knownRates = map[string]Rate{
	"gpt-5":               {1.25, 0.125, 10, 0, 0, 0, 2},
	"gpt-5.1":             {1.25, 0.125, 10, 0, 0, 0, 2},
	"gpt-5.1-codex":       {1.25, 0.125, 10, 0, 0, 0, 2},
	"gpt-5.1-codex-max":   {1.25, 0.125, 10, 0, 0, 0, 2},
	"gpt-5.2":             {1.75, 0.175, 14, 0, 0, 0, 2},
	"gpt-5.2-pro":         {21, 21, 168, 0, 0, 0, 0},
	"gpt-5.2-codex":       {1.75, 0.175, 14, 0, 0, 0, 2},
	"gpt-5.3":             {1.75, 0.175, 14, 0, 0, 0, 2},
	"gpt-5.3-codex":       {1.75, 0.175, 14, 0, 0, 0, 2},
	"gpt-5.3-codex-spark": {1.75, 0.175, 14, 0, 0, 0, 0},
	"gpt-5.4-mini":        {0.75, 0.075, 4.5, 0, 0, 0, 2},
	"gpt-5.4-nano":        {0.2, 0.02, 1.25, 0, 0, 0, 0},
	"gpt-5.4-pro":         {30, 30, 180, 60, 60, 270, 0},
	"gpt-5.4":             {2.5, 0.25, 15, 5, 0.5, 22.5, 2},
	"gpt-5.5-pro":         {30, 30, 180, 60, 60, 270, 0},
	"gpt-5.5":             {5, 0.5, 30, 10, 1, 45, 2.5},
	"gpt-5.6-sol":         {4, 0.4, 20, 8, 0.8, 30, 2},
	"gpt-5.6-terra":       {2, 0.2, 12, 4, 0.4, 18, 2},
	"gpt-5.6-luna":        {0.2, 0.02, 1.2, 0.4, 0.04, 1.8, 2},
	"gpt-6-astra":         {10, 1, 50, 20, 2, 75, 2},
	"gpt-6-sol":           {2, 0.2, 10, 4, 0.4, 15, 2},
	"gpt-6-luna":          {0.1, 0.01, 0.5, 0.2, 0.02, 0.75, 2},
	"gpt-6.1-sol":         {2, 0.1, 10, 4, 0.2, 15, 2},
	"gpt-6.1-terra":       {1, 0.05, 5, 2, 0.1, 7.5, 2},
	"gpt-6.2-astra":       {8, 0.4, 40, 16, 0.8, 60, 2},
	"gpt-6.2-sol":         {2, 0.1, 10, 4, 0.2, 15, 2},
	"gpt-6.3-astra":       {8, 0.4, 40, 16, 0.8, 60, 2},
	"gemini-4-argon":      {4, 0.2, 20, 0, 0, 0, 0},
	"gemini-4-carbon":     {4, 0.2, 20, 0, 0, 0, 0},
	"gemini-4-neon":       {3, 0.15, 15, 0, 0, 0, 0},
	"gemini-4-hydrogen":   {1.5, 0.075, 7.5, 0, 0, 0, 0},
	"claude-opus-5-5":     {4, 0.2, 20, 0, 0, 0, 0},
	"claude-opus-5-6":     {4, 0.2, 20, 0, 0, 0, 0},
	"claude-sonnet-5-5":   {2, 0.1, 10, 0, 0, 0, 0},
	"claude-sonnet-5-6":   {2, 0.1, 10, 0, 0, 0, 0},
	"claude-haiku-5-5":    {0.1, 0.01, 0.5, 0, 0, 0, 0},
}

const (
	priceListURL     = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"
	priceListAge     = 24 * time.Hour
	priceListMaxSize = 64 << 20
)

type Rates struct {
	path     string
	url      string
	mu       sync.Mutex
	saved    savedRates
	updating bool
}

type savedRates struct {
	Checked time.Time       `json:"checked"`
	Rates   map[string]Rate `json:"rates"`
}

func LoadRates(path string) *Rates {
	r := &Rates{path: path, url: priceListURL}
	if raw, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(raw, &r.saved)
	}
	return r
}

func rateName(name string) string {
	name, _, _ = strings.Cut(strings.ToLower(strings.TrimSpace(name)), "[")
	return name
}

func (r *Rates) Find(name string) (Rate, bool) {
	name = rateName(name)
	if rate, ok := knownRates[name]; ok {
		return rate, true
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	rate, ok := r.saved.Rates[name]
	return rate, ok
}

func (r *Rates) Refresh(ctx context.Context) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.updating {
		return true
	}
	if time.Since(r.saved.Checked) < priceListAge {
		return false
	}
	r.updating = true
	go r.download(ctx)
	return true
}

func (r *Rates) download(ctx context.Context) {
	rates, err := fetchRates(ctx, r.url)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.updating = false
	r.saved.Checked = time.Now()
	if err != nil {
		return
	}
	r.saved.Rates = rates
	if raw, err := json.Marshal(r.saved); err == nil {
		_ = os.WriteFile(r.path, raw, 0o600)
	}
}

func fetchRates(ctx context.Context, url string) (map[string]Rate, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, errors.New("Price list unavailable: " + res.Status)
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, priceListMaxSize))
	if err != nil {
		return nil, err
	}
	return parseRates(raw)
}

func parseRates(raw []byte) (map[string]Rate, error) {
	var list map[string]json.RawMessage
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	rates := map[string]Rate{}
	for key, body := range list {
		maker, name, prefixed := strings.Cut(key, "/")
		if !prefixed {
			name = key
		} else if maker != "gemini" && maker != "openai" && maker != "anthropic" && maker != "xai" {
			continue
		}
		var entry struct {
			Input      *float64 `json:"input_cost_per_token"`
			Cached     *float64 `json:"cache_read_input_token_cost"`
			Output     *float64 `json:"output_cost_per_token"`
			LongInput  float64  `json:"input_cost_per_token_above_272k_tokens"`
			LongCached *float64 `json:"cache_read_input_token_cost_above_272k_tokens"`
			LongOutput *float64 `json:"output_cost_per_token_above_272k_tokens"`
			Priority   float64  `json:"input_cost_per_token_priority"`
		}
		if json.Unmarshal(body, &entry) != nil || entry.Input == nil || entry.Output == nil {
			continue
		}
		rate := Rate{Input: *entry.Input * 1e6, Output: *entry.Output * 1e6}
		rate.Cached = rate.Input
		if entry.Cached != nil {
			rate.Cached = *entry.Cached * 1e6
		}
		if entry.LongInput > 0 {
			rate.LongInput, rate.LongCached, rate.LongOutput = entry.LongInput*1e6, entry.LongInput*1e6, rate.Output
			if entry.LongCached != nil {
				rate.LongCached = *entry.LongCached * 1e6
			}
			if entry.LongOutput != nil {
				rate.LongOutput = *entry.LongOutput * 1e6
			}
		}
		if *entry.Input > 0 {
			rate.Fast = entry.Priority / *entry.Input
		}
		rates[rateName(name)] = rate
	}
	if len(rates) == 0 {
		return nil, errors.New("Price list is empty")
	}
	return rates, nil
}
