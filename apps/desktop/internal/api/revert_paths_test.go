package api

import (
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"

	"github.com/stormhop/hunklo/apps/desktop/internal/model"
)

func TestCheckpointRevertPreservesManualFilesBetweenTurns(t *testing.T) {
	repoPath := repo(t)
	aPath := filepath.Join(repoPath, "a.txt")
	if err := os.WriteFile(aPath, []byte("initial a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "after")
	if err != nil {
		t.Fatal(err)
	}
	personalPath := filepath.Join(repoPath, "personal.txt")
	if err := os.WriteFile(personalPath, []byte("manual between turns\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "before")
	if err != nil {
		t.Fatal(err)
	}
	bPath := filepath.Join(repoPath, "b.txt")
	if err := os.WriteFile(bPath, []byte("agent b\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "after")
	if err != nil {
		t.Fatal(err)
	}
	turns := []model.Turn{
		{ID: "turn-one", Status: "completed", CheckpointBefore: beforeOne.Ref, CheckpointAfter: afterOne.Ref},
		{ID: "turn-two", Status: "completed", CheckpointBefore: beforeTwo.Ref, CheckpointAfter: afterTwo.Ref},
	}
	paths, err := checkpointRevertPaths(repoPath, beforeOne.Ref, afterTwo.Ref, turns, 0)
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(paths)
	if !reflect.DeepEqual(paths, []string{"a.txt", "b.txt"}) {
		t.Fatalf("unexpected revert paths: %v", paths)
	}
	if err := restoreCheckpointPaths(repoPath, beforeOne.Ref, paths); err != nil {
		t.Fatal(err)
	}
	if content, err := os.ReadFile(aPath); err != nil || string(content) != "initial a\n" {
		t.Fatalf("turn one file was not restored: %q %v", content, err)
	}
	if _, err := os.Stat(bPath); !os.IsNotExist(err) {
		t.Fatalf("turn two file was not removed: %v", err)
	}
	if content, err := os.ReadFile(personalPath); err != nil || string(content) != "manual between turns\n" {
		t.Fatalf("manual file was not preserved: %q %v", content, err)
	}
	if _, err := checkpointRevertPaths(repoPath, beforeOne.Ref, afterTwo.Ref, turns, 0); err == nil {
		t.Fatal("expected a conflict after a reverted turn file diverged from its checkpoint")
	}
}

func TestCheckpointRevertRejectsManualChangeToTurnFileBetweenTurns(t *testing.T) {
	repoPath := repo(t)
	aPath := filepath.Join(repoPath, "a.txt")
	if err := os.WriteFile(aPath, []byte("initial a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "after")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("manual a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoPath, "b.txt"), []byte("agent b\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "after")
	if err != nil {
		t.Fatal(err)
	}
	turns := []model.Turn{
		{ID: "turn-one", Status: "completed", CheckpointBefore: beforeOne.Ref, CheckpointAfter: afterOne.Ref},
		{ID: "turn-two", Status: "completed", CheckpointBefore: beforeTwo.Ref, CheckpointAfter: afterTwo.Ref},
	}
	if _, err := checkpointRevertPaths(repoPath, beforeOne.Ref, afterTwo.Ref, turns, 0); err == nil {
		t.Fatal("expected conflict for a manually changed path between turns")
	}
}

func TestCheckpointRevertChecksGapAfterTargetCheckpoint(t *testing.T) {
	repoPath := repo(t)
	aPath := filepath.Join(repoPath, "a.txt")
	if err := os.WriteFile(aPath, []byte("initial a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent one\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "after")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("manual between turns\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent two\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "after")
	if err != nil {
		t.Fatal(err)
	}
	turns := []model.Turn{
		{ID: "turn-one", Status: "completed", CheckpointBefore: beforeOne.Ref, CheckpointAfter: afterOne.Ref},
		{ID: "turn-two", Status: "completed", CheckpointBefore: beforeTwo.Ref, CheckpointAfter: afterTwo.Ref},
	}
	if _, err := checkpointRevertPaths(repoPath, beforeOne.Ref, afterTwo.Ref, turns, 0); err == nil {
		t.Fatal("expected conflict for a manually changed path between after and before checkpoints")
	}
	paths, err := checkpointRevertPaths(repoPath, beforeTwo.Ref, afterTwo.Ref, turns, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCheckpointPaths(repoPath, beforeTwo.Ref, paths); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(aPath); err != nil || string(data) != "manual between turns\n" {
		t.Fatalf("reverting the second turn should restore its manual baseline: %q, %v", data, err)
	}
}

func TestCheckpointRevertChecksGapAcrossEarlierRevertedTurn(t *testing.T) {
	repoPath := repo(t)
	aPath := filepath.Join(repoPath, "a.txt")
	if err := os.WriteFile(aPath, []byte("initial a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent one\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterOne, err := CreateCheckpoint(repoPath, "thread", "turn-one", "after")
	if err != nil {
		t.Fatal(err)
	}
	beforeTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent two\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterTwo, err := CreateCheckpoint(repoPath, "thread", "turn-two", "after")
	if err != nil {
		t.Fatal(err)
	}
	if err := restoreCheckpointPaths(repoPath, beforeTwo.Ref, []string{"a.txt"}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("manual after revert\n"), 0600); err != nil {
		t.Fatal(err)
	}
	beforeThree, err := CreateCheckpoint(repoPath, "thread", "turn-three", "before")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aPath, []byte("agent three\n"), 0600); err != nil {
		t.Fatal(err)
	}
	afterThree, err := CreateCheckpoint(repoPath, "thread", "turn-three", "after")
	if err != nil {
		t.Fatal(err)
	}
	turns := []model.Turn{
		{ID: "turn-one", Status: "completed", CheckpointBefore: beforeOne.Ref, CheckpointAfter: afterOne.Ref},
		{ID: "turn-two", Status: "reverted", CheckpointBefore: beforeTwo.Ref, CheckpointAfter: afterTwo.Ref},
		{ID: "turn-three", Status: "completed", CheckpointBefore: beforeThree.Ref, CheckpointAfter: afterThree.Ref},
	}
	if _, err := checkpointRevertPaths(repoPath, beforeOne.Ref, afterThree.Ref, turns, 0); err == nil {
		t.Fatal("expected conflict for a manual change across an earlier reverted turn")
	}
}
