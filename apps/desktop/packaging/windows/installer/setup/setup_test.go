package setup

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestControls(t *testing.T) {
	testControls(t, false)
	testControls(t, true)
}

func testControls(t *testing.T, uninstall bool) {
	t.Helper()
	for _, page := range []screen{setup, running, ready, failed} {
		m := model{page: page, uninstall: uninstall}
		controls := m.controls()
		for i, b := range controls {
			if !b.rect.In(image.Rect(0, 0, width, height)) || b.id != m.hit(b.rect.Min.X+1, b.rect.Min.Y+1) {
				t.Fatalf("unreachable control %v", b)
			}
			m.tab(false)
			if m.focus != b.id {
				t.Fatalf("focus order on %v", page)
			}
			for _, other := range controls[:i] {
				if b.rect.Overlaps(other.rect) {
					t.Fatalf("overlapping %v and %v", b, other)
				}
			}
		}
		m.tab(false)
		if m.focus != controls[0].id {
			t.Fatal("tab wrap")
		}
		m.tab(true)
		if m.focus != controls[len(controls)-1].id {
			t.Fatal("reverse tab wrap")
		}
		if (m.hit(544, 17) == closeWindow) == (page == running) {
			t.Fatal("close button in wrong state during operation")
		}
	}
}

func TestInstallerProgress(t *testing.T) {
	temp := t.TempDir()
	job := job{size: 1000, staging: temp, start: time.Now()}
	m := model{page: running}
	for _, step := range []struct {
		data    string
		size    int64
		stage   stage
		percent int
	}{
		{"1", 0, checking, 0},
		{"2", 47, copying, 4},
		{"", 644, copying, 64},
		{"", 1100, copying, 100},
		{"3", 0, finishing, 100},
		{"4", 0, shortcuts, 100},
	} {
		if err := os.WriteFile(filepath.Join(temp, product), make([]byte, step.size), 0600); err != nil {
			t.Fatal(err)
		}
		if n, err := job.Write([]byte(step.data)); n != len(step.data) || err != nil {
			t.Fatal(n, err)
		}
		job.update(&m)
		if m.step != step.stage || m.percent != step.percent {
			t.Errorf("stage %d, progress %d, want %d at %d%%", m.step, m.percent, step.stage, step.percent)
		}
	}
}

func TestAnimation(t *testing.T) {
	c := newCanvas(96)
	frames := func(uninstall, reduced bool) bool {
		m := model{page: running, step: copying, uninstall: uninstall, reduced: reduced}
		c.paint(m)
		first := bytes.Clone(c.Pix[:c.Stride*c.px(banner)])
		m.elapsed = .28
		c.paint(m)
		return !bytes.Equal(first, c.Pix[:len(first)])
	}
	for _, removing := range []bool{false, true} {
		if !frames(removing, false) || frames(removing, true) {
			t.Error("the owl must follow Windows animation preferences")
		}
	}
}

func TestFolderChoice(t *testing.T) {
	for in, want := range map[string]string{
		"C:\\":               "C:\\Soviff",
		"D:\\Apps\\Soviff":   "D:\\Apps\\Soviff",
		"D:\\Apps\\SOVIFF\\": "D:\\Apps\\SOVIFF",
		"D:\\Рабочая папка":  "D:\\Рабочая папка\\Soviff",
	} {
		if got := destination(in); got != want {
			t.Errorf("%q => %q, want %q", in, got, want)
		}
	}
}

func TestFrames(t *testing.T) {
	folder := os.Getenv("SOVIFF_SETUP_SHOTS")
	for _, dpi := range []int{96, 120, 144, 192} {
		c := newCanvas(dpi)
		path := "C:\\Users\\Александр\\" + strings.Repeat("Long directory\\", 8) + "Soviff"
		shown := c.fit(path, 368)
		if !strings.HasSuffix(shown, "Soviff") || !strings.Contains(shown, "…") || c.measure(regular, shown).Ceil() > c.px(368) {
			t.Fatal(shown)
		}
		for _, night := range []bool{false, true} {
			mode := "light"
			if night {
				mode = "dark"
			}
			for _, page := range []screen{setup, running, ready, failed} {
				m := model{page: page, dark: night, desktop: true, version: "3.3.3", arch: "x64", path: "C:\\Users\\Alex\\AppData\\Local\\Programs\\Soviff", step: copying, percent: 64, issue: failure(11)}
				c.paint(m)
				x, y := c.px(460), c.px(370)
				if c.RGBAAt(x, y) != ink(c.accent).C && page != running {
					t.Errorf("primary button missing at %d dpi on page %d", dpi, page)
				}
				if page == running && c.RGBAAt(c.px(130), c.px(253)) != ink(c.accent).C {
					t.Errorf("progress missing at %d dpi", dpi)
				}
				if c.RGBAAt(c.px(5), c.px(200)) != ink(c.bg).C {
					t.Error("wrong theme")
				}
				saveFrame(t, c, folder, fmt.Sprintf("%d-%s-%d.png", dpi, mode, page))
				m.uninstall = true
				m.step = removingApp
				m.issue = problem{}
				if page == failed {
					m.fail(21)
				}
				c.paint(m)
				if page == setup && c.RGBAAt(x, y) != ink(0xb93a2b).C {
					t.Errorf("missing destructive action at %d dpi", dpi)
				}
				if page == ready && c.RGBAAt(x, y) != ink(c.accent).C {
					t.Errorf("missing close action at %d dpi", dpi)
				}
				if c.measure(display, m.title()).Ceil() > c.px(400) {
					t.Errorf("uninstall title overlaps the owl at %d dpi", dpi)
				}
				saveFrame(t, c, folder, fmt.Sprintf("uninstall-%d-%s-%d.png", dpi, mode, page))
			}
		}
	}
}

func saveFrame(t *testing.T, c *canvas, folder, name string) {
	t.Helper()
	if folder == "" {
		return
	}
	f, err := os.Create(filepath.Join(folder, name))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, c.RGBA); err != nil {
		t.Fatal(err)
	}
}

func TestFailures(t *testing.T) {
	m := model{desktop: false}
	m.show(running)
	m.step = shortcuts
	if !strings.Contains(m.task(), "Start menu") {
		t.Fatal(m.task())
	}
	m.fail(11)
	if !m.issue.retry || m.page != failed || !strings.Contains(m.issue.title, "WebView2") {
		t.Fatalf("%+v", m)
	}
	m.fail(12)
	if m.issue.retry {
		t.Fatal("folder errors must allow going back")
	}
}
