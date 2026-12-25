package api

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strings"
	"time"
)

type turnComparison struct {
	Before string `json:"before"`
	Base   string `json:"base"`
	Head   string `json:"head"`
}

type checkpointRecord struct {
	checkoutVersion
	CleanTree string          `json:"cleanTree,omitempty"`
	HeadMoves int             `json:"headMoves,omitempty"`
	Turn      *turnComparison `json:"turn,omitempty"`
}

type headMove struct{ commit, action string }

var localCommitAction = regexp.MustCompile(`^(commit|cherry-pick|revert|am|merge|pull|rebase[^:]*\((pick|reword|edit|squash|fixup|continue)\))`)

func readCheckpointRecord(repo, ref string) (checkpointRecord, error) {
	var record checkpointRecord
	out, err := git(repo, "show", "-s", "--format=%b", "--end-of-options", ref, "--")
	if err != nil {
		return record, err
	}
	if json.Unmarshal([]byte(out), &record) != nil || record.IndexTree == "" {
		return record, errors.New("Checkpoint has no saved index or checkout identity")
	}
	return record, nil
}

func headMoves(repo string) ([]headMove, error) {
	out, err := git(repo, "log", "-g", "--no-show-signature", "--format=%H%x00%gs", "HEAD", "--")
	if err != nil {
		return nil, err
	}
	var moves []headMove
	for _, line := range strings.Split(out, "\n") {
		if commit, action, ok := strings.Cut(line, "\x00"); ok {
			moves = append(moves, headMove{commit, action})
		}
	}
	return moves, nil
}

func switchedTurnComparison(repo, beforeRef string, next checkpointRecord) (*turnComparison, error) {
	before, err := commitRef(repo, beforeRef)
	if err != nil {
		return nil, err
	}
	old, err := readCheckpointRecord(repo, before)
	if err != nil {
		return nil, err
	}
	if old.Branch == next.Branch || old.Head == "" || next.Head == "" || old.CleanTree == "" {
		return nil, nil
	}
	moves, err := headMoves(repo)
	if err != nil {
		return nil, err
	}
	if len(moves) <= old.HeadMoves {
		return nil, nil
	}
	start := commitBeforeTurnWork(moves[:len(moves)-old.HeadMoves], old.Head, next.Head)
	if start == old.Head {
		return nil, nil
	}
	tree, err := carryChanges(repo, start, old.Head, old.CleanTree)
	if err != nil {
		return nil, err
	}
	base, err := writeCommit(repo, tree, []string{start}, "Soviff turn base")
	if err != nil {
		return nil, err
	}
	head, err := writeCommit(repo, next.CleanTree, []string{next.Head}, "Soviff turn result")
	if err != nil {
		return nil, err
	}
	return &turnComparison{Before: before, Base: base, Head: head}, nil
}

func commitBeforeTurnWork(moves []headMove, oldHead, head string) string {
	previous := map[string]string{}
	for i, move := range moves {
		if !localCommitAction.MatchString(move.action) || strings.HasSuffix(move.action, "Fast-forward") {
			continue
		}
		if _, ok := previous[move.commit]; ok {
			continue
		}
		previous[move.commit] = oldHead
		if i+1 < len(moves) {
			previous[move.commit] = moves[i+1].commit
		}
	}
	for {
		parent, ok := previous[head]
		if !ok {
			return head
		}
		delete(previous, head)
		head = parent
	}
}

func carryChanges(repo, target, from, to string) (string, error) {
	changes, err := git(repo, "diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", from, to, "--")
	if err != nil {
		return "", err
	}
	var entries strings.Builder
	fields := strings.Split(changes, "\x00")
	for i := 0; i+1 < len(fields); i += 2 {
		meta := strings.Fields(fields[i])
		if len(meta) != 5 {
			return "", errors.New("Invalid Git diff record")
		}
		entries.WriteString(meta[1] + " " + meta[3] + "\t" + fields[i+1] + "\x00")
	}
	index, err := os.CreateTemp("", "soviff-index-")
	if err != nil {
		return "", err
	}
	defer os.Remove(index.Name())
	if err = index.Close(); err != nil {
		return "", err
	}
	env := []string{"GIT_INDEX_FILE=" + index.Name()}
	if _, err = gitWithExtraEnv(repo, env, "read-tree", target); err != nil {
		return "", err
	}
	if entries.Len() > 0 {
		if _, err = gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(entries.String()), env, "update-index", "--replace", "-z", "--index-info"); err != nil {
			return "", err
		}
	}
	tree, err := gitWithExtraEnv(repo, env, "write-tree")
	return strings.TrimSpace(tree), err
}
