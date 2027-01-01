package main

import (
	"encoding/json"
	"os"
)

func loadPreviewSecrets() map[string]string {
	values := map[string]string{}
	if path := os.Getenv("SOVIFF_SMOKE_SECRETS"); path != "" {
		if raw, err := os.ReadFile(path); err == nil {
			_ = json.Unmarshal(raw, &values)
		}
	}
	return values
}

func savePreviewSecrets(values map[string]string) {
	if path := os.Getenv("SOVIFF_SMOKE_SECRETS"); path != "" {
		if raw, err := json.Marshal(values); err == nil {
			_ = os.WriteFile(path, raw, 0600)
		}
	}
}
