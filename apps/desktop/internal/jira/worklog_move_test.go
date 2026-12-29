package jira

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestWorklogMoveResumesAfterFailedRemoval(t *testing.T) {
	entries := map[string]int64{}
	var next, requests int64
	failing := true
	client := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests++
		var key, id string
		parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/rest/api/2/issue/"), "/")
		key = parts[0]
		if len(parts) == 3 {
			id = parts[2]
		}
		var in struct{ TimeSpentSeconds int64 }
		if r.Method != "DELETE" {
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				t.Error(err)
			}
		}
		switch r.Method {
		case "POST":
			next++
			id = fmt.Sprint(next + 100)
			entries[key+"/"+id] = in.TimeSpentSeconds
			w.WriteHeader(201)
			fmt.Fprintf(w, `{"id":%q}`, id)
		case "PUT":
			entries[key+"/"+id] = in.TimeSpentSeconds
			fmt.Fprint(w, "{}")
		case "DELETE":
			if key == "AUD-1" && failing {
				w.WriteHeader(503)
				return
			}
			delete(entries, key+"/"+id)
			w.WriteHeader(204)
		}
	})
	now := time.Date(2026, 12, 29, 18, 0, 0, 0, time.UTC)
	check := func(want map[string]int64) {
		t.Helper()
		if !maps.Equal(entries, want) {
			t.Fatal(entries)
		}
	}
	move := WorklogChange{Key: "AUD-2", FromKey: "AUD-1", ID: "7", Dates: []string{"2026-12-29"}, Seconds: 3600}
	entries["AUD-1/7"] = 3600
	if first := client.SaveWorklog(t.Context(), move, now); first.OK || first.Moved != "AUD-2" {
		t.Fatal(first)
	}
	check(map[string]int64{"AUD-1/7": 3600, "AUD-2/101": 3600})
	move.Seconds = 7200
	if again := client.SaveWorklog(t.Context(), move, now); again.OK {
		t.Fatal(again)
	}
	check(map[string]int64{"AUD-1/7": 3600, "AUD-2/101": 7200})
	move.Key = "AUD-3"
	if other := client.SaveWorklog(t.Context(), move, now); other.OK {
		t.Fatal(other)
	}
	check(map[string]int64{"AUD-1/7": 3600, "AUD-3/102": 7200})
	failing = false
	before := requests
	if last := client.SaveWorklog(t.Context(), move, now); !last.OK || requests != before+1 {
		t.Fatal(last, requests-before)
	}
	check(map[string]int64{"AUD-3/102": 7200})
}
