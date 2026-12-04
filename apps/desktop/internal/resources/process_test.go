package resources

import "testing"

func TestTree(t *testing.T) {
	s := Tree("1 0 1 4 system\n21 1 3.5 10 Main\n22 21 5 7 /Web Kit\n40 1 0 1 shell\n41 40 1 2 child\n99 1 42 100 unrelated", 21, map[int]Owner{40: {Workspace: "ws"}})
	if len(s.Processes) != 4 || s.RSS != 20*1024 || s.CPU != 9.5 || s.Processes[1].Name != "Web Kit" || s.Processes[3].Workspace != "ws" {
		t.Fatal(s)
	}
}
