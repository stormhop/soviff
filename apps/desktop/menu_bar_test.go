package main

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func TestMacMenuBarIconInsetsTheMarkAndUnreadDotTogether(t *testing.T) {
	marked, err := unreadIcon(menuBarIcon)
	if err != nil {
		t.Fatal(err)
	}
	for _, source := range [][]byte{menuBarIcon, marked} {
		raw, err := png.Decode(bytes.NewReader(source))
		if err != nil {
			t.Fatal(err)
		}
		data, err := macMenuBarIcon(source)
		if err != nil {
			t.Fatal(err)
		}
		icon, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if icon.Bounds() != image.Rect(0, 0, 192, 192) {
			t.Fatal(icon.Bounds())
		}
		for y := 0; y < 192; y++ {
			for x := 0; x < 192; x++ {
				r, g, b, a := icon.At(x, y).RGBA()
				wr, wg, wb, wa := raw.At(x-32, y-32).RGBA()
				if r != wr || g != wg || b != wb || a != wa {
					t.Fatalf("unexpected menu bar pixel at %d,%d", x, y)
				}
			}
		}
	}
}

func TestUnreadIndicatorMarksAndRestoresTheMenuBarIcon(t *testing.T) {
	base, err := png.Decode(bytes.NewReader(menuBarIcon))
	if err != nil {
		t.Fatal(err)
	}
	white := 0
	for y := base.Bounds().Min.Y; y < base.Bounds().Max.Y; y++ {
		for x := base.Bounds().Min.X; x < base.Bounds().Max.X; x++ {
			r, g, b, a := base.At(x, y).RGBA()
			if a == 0 {
				continue
			}
			if r != a || g != a || b != a {
				t.Fatalf("menu bar icon is not a white template at %d,%d", x, y)
			}
			white++
		}
	}
	if white < 300 {
		t.Fatalf("menu bar icon has too few opaque pixels: %d", white)
	}
	var icons [][]byte
	mark := unreadIndicator(func(icon []byte) { icons = append(icons, icon) })
	for _, count := range []int{0, 1, 4, 0, 0} {
		mark(count)
	}
	if len(icons) != 2 {
		t.Fatalf("icon changed %d times, want 2", len(icons))
	}
	if bytes.Equal(icons[0], menuBarIcon) || !bytes.Equal(icons[1], menuBarIcon) {
		t.Fatal("unread activity must show a marked icon and reading it must restore the original")
	}
	marked, err := png.Decode(bytes.NewReader(icons[0]))
	if err != nil {
		t.Fatal(err)
	}
	original := base
	if marked.Bounds() != original.Bounds() {
		t.Fatalf("icon size changed to %v", marked.Bounds())
	}
	r, g, b, a := marked.At(105, 22).RGBA()
	if a != 0xffff || b <= g || g <= r {
		t.Fatalf("unread dot is not blue: %d %d %d %d", r, g, b, a)
	}
	if marked.At(40, 100) != original.At(40, 100) {
		t.Fatal("the rest of the icon must stay unchanged")
	}
}
