package api

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

type shellUnknown struct {
	table *struct{ query, addRef, release uintptr }
}
type fileOperation struct {
	table *struct {
		query, addRef, release, advise, unadvise, setFlags                   uintptr
		setProgressMessage, setProgressDialog, setProperties, setOwner       uintptr
		apply, applyMany, rename, renameMany, move, moveMany, copy, copyMany uintptr
		deleteItem, deleteMany, create, perform, aborted                     uintptr
	}
}

func shellResult(result uintptr) error {
	if int32(result) < 0 {
		return fmt.Errorf("Windows Recycle Bin operation failed (0x%08x)", uint32(result))
	}
	return nil
}

func trashLocalPath(ctx context.Context, path string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	path = filepath.Clean(path)
	volume := filepath.VolumeName(path)
	if !filepath.IsAbs(path) || len(volume) != 2 || filepath.Dir(path) == path {
		return errors.New("Recycle Bin unavailable for this path")
	}
	drive, err := windows.UTF16PtrFromString(volume + `\`)
	if err != nil || windows.GetDriveType(drive) != windows.DRIVE_FIXED {
		return errors.New("Recycle Bin unavailable for this drive")
	}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err = windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && !errors.Is(err, syscall.Errno(1)) {
		return err
	}
	defer windows.CoUninitialize()
	cls, _ := windows.GUIDFromString("{3AD05575-8857-4850-9277-11B85BDB8E09}")
	iid, _ := windows.GUIDFromString("{947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8}")
	sid, _ := windows.GUIDFromString("{43826D1E-E718-42EE-BC55-A1E261C37BFE}")
	var op *fileOperation
	hr, _, _ := windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&cls)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&op)))
	if err = shellResult(hr); err != nil {
		return err
	}
	defer syscall.SyscallN(op.table.release, uintptr(unsafe.Pointer(op)))
	var item *shellUnknown
	hr, _, _ = windows.NewLazySystemDLL("shell32.dll").NewProc("SHCreateItemFromParsingName").Call(uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&sid)), uintptr(unsafe.Pointer(&item)))
	if err = shellResult(hr); err != nil {
		return err
	}
	defer syscall.SyscallN(item.table.release, uintptr(unsafe.Pointer(item)))
	const recycleOnDelete = 0x80000
	const warnOnPermanentDelete = 0x4000
	const allowUndo = 0x40
	hr, _, _ = syscall.SyscallN(op.table.setFlags, uintptr(unsafe.Pointer(op)), recycleOnDelete|warnOnPermanentDelete|allowUndo)
	if err = shellResult(hr); err != nil {
		return err
	}
	hr, _, _ = syscall.SyscallN(op.table.deleteItem, uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(item)), 0)
	if err = shellResult(hr); err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	hr, _, _ = syscall.SyscallN(op.table.perform, uintptr(unsafe.Pointer(op)))
	if err = shellResult(hr); err != nil {
		return err
	}
	var aborted int32
	hr, _, _ = syscall.SyscallN(op.table.aborted, uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(&aborted)))
	if err = shellResult(hr); err != nil {
		return err
	}
	if aborted != 0 {
		return errors.New("Move to Recycle Bin was cancelled")
	}
	if _, err = os.Lstat(path); !os.IsNotExist(err) {
		return errors.New("Could not move item to Recycle Bin")
	}
	return nil
}

func discardUntracked(ctx context.Context, root *os.Root, path string) error {
	if err := sidebarPath(root, path, false); err != nil {
		return err
	}
	return trashLocalPath(ctx, filepath.Join(root.Name(), path))
}
