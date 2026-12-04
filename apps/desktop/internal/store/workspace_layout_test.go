package store

import (
	"encoding/json"
	"testing"
)

func TestRepairWorkspaceLayout(t *testing.T) {
	raw := []byte(`{"root":{"type":"split","direction":"vertical","ratio":4,"first":{"type":"leaf","groupId":"a"},"second":{"type":"leaf","groupId":"b"}},"activeGroupId":"missing","tabs":[{"id":"file","entityId":"readme","contentType":"editor","groupId":"missing"}],"groups":[{"id":"a","tabOrder":["gone","file","file"],"activeTabId":"gone"}]}`)
	fixed, changed := repairLayout("ws", raw)
	var l workspaceLayout
	if err := json.Unmarshal(fixed, &l); err != nil {
		t.Fatal(err)
	}
	if !changed || len(l.Groups) != 2 || len(l.Tabs) != 1 || l.Active != "a" || l.Root.Ratio != .85 || *l.Groups[0].Active != "file" || len(l.Groups[0].Order) != 1 {
		t.Fatal(string(fixed))
	}
	if _, changed = repairLayout("ws", fixed); changed {
		t.Fatal("repair is not idempotent")
	}
}
