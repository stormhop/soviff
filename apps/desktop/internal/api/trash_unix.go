//go:build !windows

package api

import (
	"context"
	"os"
	"os/exec"
	"runtime"
)

func trashLocalPath(ctx context.Context, path string) error {
	if runtime.GOOS == "darwin" {
		return exec.CommandContext(ctx, "osascript", "-l", "JavaScript", "-e", `ObjC.import('Foundation'); function run(argv){const error=Ref();if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[0]),null,error))throw Error(ObjC.unwrap(error[0].localizedDescription))}`, path).Run()
	}
	return os.RemoveAll(path)
}

func discardUntracked(_ context.Context, root *os.Root, path string) error { return root.Remove(path) }
