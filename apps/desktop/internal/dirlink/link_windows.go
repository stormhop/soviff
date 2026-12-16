package dirlink

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
)

func Create(source, dest string) (err error) {
	source, err = filepath.Abs(source)
	if err != nil {
		return err
	}
	if len(filepath.VolumeName(source)) != 2 {
		return os.Symlink(source, dest)
	}
	substitute, err := windows.UTF16FromString("\x5c??\x5c" + source)
	if err != nil {
		return err
	}
	display, err := windows.UTF16FromString(source)
	if err != nil {
		return err
	}
	dataSize := 8 + 2*(len(substitute)+len(display))
	if dataSize > 16384-8 {
		return errors.New("Directory link target is too long")
	}
	data := make([]byte, 8, 8+dataSize)
	binary.LittleEndian.PutUint32(data, windows.IO_REPARSE_TAG_MOUNT_POINT)
	binary.LittleEndian.PutUint16(data[4:], uint16(dataSize))
	for _, v := range []int{0, 2 * (len(substitute) - 1), len(substitute) * 2, 2 * (len(display) - 1)} {
		data = binary.LittleEndian.AppendUint16(data, uint16(v))
	}
	for _, name := range [][]uint16{substitute, display} {
		for _, c := range name {
			data = binary.LittleEndian.AppendUint16(data, c)
		}
	}
	path, err := windows.UTF16PtrFromString(dest)
	if err != nil {
		return err
	}
	if err = os.Mkdir(dest, 0700); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = os.Remove(dest)
		}
	}()
	handle, err := windows.CreateFile(path, windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT|windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(handle)
	var returned uint32
	return windows.DeviceIoControl(handle, windows.FSCTL_SET_REPARSE_POINT, &data[0], uint32(len(data)), nil, 0, &returned, nil)
}
