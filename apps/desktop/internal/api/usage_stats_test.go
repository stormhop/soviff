package api

import (
	"encoding/base64"
	"io"
	"testing"
)

func TestUsageCardNativeSave(t *testing.T) {
	a := API{}
	image := "\x89PNG\r\n\x1a\n\x00\xff"
	content := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte(image))
	if got, err := a.saveUsageImage(content); err != nil || got != "download" {
		t.Fatal(got, err)
	}
	for _, save := range []bool{false, true} {
		called := false
		a.Export = func(name string, source io.Reader) (bool, error) {
			content, _ := io.ReadAll(source)
			data := string(content)
			called = true
			if name != "soviff-usage.png" || data != image {
				t.Fatal(name, data)
			}
			return save, nil
		}
		result, err := a.saveUsageImage(content)
		if err != nil || !called || (result == "saved") != save {
			t.Fatal(result, err)
		}
	}
}
