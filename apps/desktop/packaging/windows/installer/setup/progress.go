package setup

import (
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
)

const (
	product = "soviff-desktop.exe"
	cli     = "soviff.exe"
)

func filesSize(dir string) int64 {
	var total int64
	for _, name := range []string{product, cli} {
		if info, err := os.Stat(filepath.Join(dir, name)); err == nil {
			total += info.Size()
		}
	}
	return total
}

func (m model) verifyFiles(size int64) int {
	if m.uninstall {
		for _, name := range []string{product, cli} {
			if _, err := os.Stat(filepath.Join(m.path, name)); !os.IsNotExist(err) {
				return 21
			}
		}
		if _, err := os.Stat(filepath.Join(m.path, "uninstall.exe")); !os.IsNotExist(err) {
			return 22
		}
	} else if filesSize(m.path) != size {
		return 13
	}
	return 0
}

type job struct {
	step    atomic.Int32
	result  chan int
	start   time.Time
	staging string
	size    int64
}

func (j *job) Write(p []byte) (int, error) {
	for _, v := range p {
		if v >= '1' && v <= '0'+byte(removingRegistration) {
			j.step.Store(int32(v - '0'))
		}
	}
	return len(p), nil
}

func (j *job) update(m *model) {
	m.elapsed = time.Since(j.start).Seconds()
	m.step = stage(j.step.Load())
	if m.uninstall {
		return
	}
	switch m.step {
	case copying:
		m.percent = int(min(100, 100*filesSize(j.staging)/j.size))
	case shortcuts, finishing:
		m.percent = 100
	}
}
