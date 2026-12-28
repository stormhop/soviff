package main

import (
	"testing"
	"time"
)

func TestWebMemoryWakesOnlyAfterRest(t *testing.T) {
	var memory webMemory
	start := time.Now()
	if memory.focus(start) {
		t.Fatal("the first focus must not wake the page")
	}
	memory.blur(start)
	if memory.focus(start.Add(webMemoryRest / 2)) {
		t.Fatal("a short switch must not wake the page")
	}
	memory.blur(start)
	memory.blur(start.Add(webMemoryRest))
	if !memory.focus(start.Add(webMemoryRest)) {
		t.Fatal("the page was not woken after a rest")
	}
	if memory.focus(start.Add(2 * webMemoryRest)) {
		t.Fatal("the page was woken twice")
	}
}
