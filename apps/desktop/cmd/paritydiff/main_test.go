package main

import (
	"image"
	"image/color"
	"path/filepath"
	"testing"
)

func TestScaledReferenceAndZones(t *testing.T) {
	ref := image.NewRGBA(image.Rect(0, 0, 1, 1))
	ref.SetRGBA(0, 0, color.RGBA{20, 40, 60, 255})
	shot := image.NewRGBA(image.Rect(0, 0, 2, 1))
	shot.Set(0, 0, ref.At(0, 0))
	shot.SetRGBA(1, 0, color.RGBA{40, 60, 80, 255})
	prefix := filepath.Join(t.TempDir(), "example")
	rates, err := compare(ref, shot, prefix, map[string]rect{"right": {1, 0, 1, 1}, "left": {0, 0, 1, 1}})
	if err != nil || rates["screen"] != 50 || rates["right"] != 100 || rates["left"] != 0 {
		t.Fatal(rates, err)
	}
	for suffix, want := range map[string]color.Color{"-overlay.png": color.RGBA{30, 50, 70, 255}, "-diff.png": color.Gray{255}} {
		img, err := read(prefix + suffix)
		if err != nil {
			t.Fatal(err)
		}
		if color.RGBAModel.Convert(img.At(1, 0)) != color.RGBAModel.Convert(want) {
			t.Fatal(suffix, img.At(1, 0))
		}
	}
}
