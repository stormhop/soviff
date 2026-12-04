package ports

import "testing"

func TestListenerFields(t *testing.T) {
	rows := parse("p12\ncPython\nn127.0.0.1:8000\nn[::1]:8000\np42\ncworker\nn*:5000\nninvalid\n")
	if len(rows) != 2 || rows[0].Number != 5000 || rows[1].PID != "12" || rows[1].Command != "Python" {
		t.Fatal(rows)
	}
}

func TestAssignReportsProcessDirectory(t *testing.T) {
	rows := []Port{{PID: "30", Number: 5173}, {PID: "40", Number: 6379}, {PID: "50", Number: 7000}}
	tree := map[string]string{"30": "20", "20": "10", "40": "1", "50": "1"}
	cwds := map[string]string{"30": "/repo/app/web", "10": "/repo/app", "40": "/", "50": "/other"}
	assign(rows, tree, cwds, "/repo/app")
	if !rows[0].Workspace || rows[0].Cwd != "/repo/app/web" {
		t.Fatal(rows[0])
	}
	if rows[1].Workspace || rows[1].Cwd != "" {
		t.Fatal(rows[1])
	}
	if rows[2].Workspace || rows[2].Cwd != "/other" {
		t.Fatal(rows[2])
	}
}

func TestStoppableOnlyWorkspaceListeners(t *testing.T) {
	rows := []Port{{PID: "30", Number: 5173, Workspace: true}, {PID: "40", Number: 6379}}
	if pid, err := Stoppable(rows, "30", 5173); err != nil || pid != 30 {
		t.Fatal(pid, err)
	}
	if _, err := Stoppable(rows, "40", 6379); err == nil {
		t.Fatal("stopped an external process")
	}
	if _, err := Stoppable(rows, "30", 9999); err == nil {
		t.Fatal("stopped a stale port")
	}
}
