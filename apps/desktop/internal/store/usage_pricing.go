package store

import "github.com/stormhop/soviff/apps/desktop/internal/model"

type tokenRates struct{ input, cached, output, longInput, longCached, longOutput float64 }

var codexRates = map[string]tokenRates{
	"gpt-5":               {1.25, 0.125, 10, 0, 0, 0},
	"gpt-5.1":             {1.25, 0.125, 10, 0, 0, 0},
	"gpt-5.1-codex":       {1.25, 0.125, 10, 0, 0, 0},
	"gpt-5.1-codex-max":   {1.25, 0.125, 10, 0, 0, 0},
	"gpt-5.2":             {1.75, 0.175, 14, 0, 0, 0},
	"gpt-5.2-pro":         {21, 21, 168, 0, 0, 0},
	"gpt-5.2-codex":       {1.75, 0.175, 14, 0, 0, 0},
	"gpt-5.3":             {1.75, 0.175, 14, 0, 0, 0},
	"gpt-5.3-codex":       {1.75, 0.175, 14, 0, 0, 0},
	"gpt-5.3-codex-spark": {1.75, 0.175, 14, 0, 0, 0},
	"gpt-5.4-mini":        {0.75, 0.075, 4.5, 0, 0, 0},
	"gpt-5.4-nano":        {0.2, 0.02, 1.25, 0, 0, 0},
	"gpt-5.4-pro":         {30, 30, 180, 60, 60, 270},
	"gpt-5.4":             {2.5, 0.25, 15, 5, 0.5, 22.5},
	"gpt-5.5-pro":         {30, 30, 180, 60, 60, 270},
	"gpt-5.5":             {5, 0.5, 30, 10, 1, 45},
	"gpt-5.6-sol":         {4, 0.4, 20, 8, 0.8, 30},
	"gpt-5.6-terra":       {2, 0.2, 12, 4, 0.4, 18},
	"gpt-5.6-luna":        {0.2, 0.02, 1.2, 0.4, 0.04, 1.8},
	"gpt-6-astra":         {10, 1, 50, 20, 2, 75},
	"gpt-6-sol":           {2, 0.2, 10, 4, 0.4, 15},
	"gpt-6.1-sol":         {2, 0.1, 10, 4, 0.2, 15},
	"gpt-6.1-terra":       {1, 0.05, 5, 2, 0.1, 7.5},
	"gpt-6.2-astra":       {8, 0.4, 40, 16, 0.8, 60},
	"gpt-6.2-sol":         {2, 0.1, 10, 4, 0.2, 15},
	"gpt-6-luna":          {0.1, 0.01, 0.5, 0.2, 0.02, 0.75},
}

func usagePrice(provider, name string, u model.Usage) (*float64, string) {
	if u.CostKnown || u.CostUSD > 0 {
		return &u.CostUSD, "provider"
	}
	rates, ok := codexRates[name]
	if provider != "codex" || !ok || u.InputTokens+u.OutputTokens == 0 {
		return nil, ""
	}
	if rates.longInput > 0 && u.ContextTokens > 272000 {
		rates.input, rates.cached, rates.output = rates.longInput, rates.longCached, rates.longOutput
	}
	cached := min(u.InputTokens, u.CachedTokens)
	cost := (float64(u.InputTokens-cached)*rates.input + float64(cached)*rates.cached + float64(u.OutputTokens)*rates.output) / 1e6
	return &cost, "pricing"
}
