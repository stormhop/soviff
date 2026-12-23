package api

import (
	"slices"
	"strings"
)

const untrackedListLimit = 5000

func limitUntracked(paths []string, limit int) (shown, hidden []string) {
	if len(paths) <= limit {
		return paths, nil
	}
	type span struct{ start, end int }
	keep := make([]bool, len(paths))
	var pick func(area span, depth, budget int)
	pick = func(area span, depth, budget int) {
		if budget == 0 {
			return
		}
		if area.end-area.start <= budget {
			for i := area.start; i < area.end; i++ {
				keep[i] = true
			}
			return
		}
		var groups []span
		previous := ""
		for i := area.start; i < area.end; i++ {
			name := paths[i][min(depth, len(paths[i])):]
			if slash := strings.IndexByte(name, '/'); slash >= 0 {
				name = name[:slash+1]
			}
			if len(groups) == 0 || name != previous {
				groups = append(groups, span{i, i})
				previous = name
			}
			groups[len(groups)-1].end = i + 1
		}
		slices.SortStableFunc(groups, func(a, b span) int { return (a.end - a.start) - (b.end - b.start) })
		for i, group := range groups {
			share := min(group.end-group.start, budget/(len(groups)-i))
			budget -= share
			name := paths[group.start][min(depth, len(paths[group.start])):]
			next := len(paths[group.start]) + 1
			if slash := strings.IndexByte(name, '/'); slash >= 0 {
				next = depth + slash + 1
			}
			pick(group, next, share)
		}
	}
	pick(span{0, len(paths)}, 0, limit)
	shown = make([]string, 0, limit)
	hidden = make([]string, 0, len(paths)-limit)
	for i, path := range paths {
		if keep[i] {
			shown = append(shown, path)
		} else {
			hidden = append(hidden, path)
		}
	}
	return shown, hidden
}
