//go:build !windows

package pty

import (
	"encoding/binary"
	"os"
	"path/filepath"
)

type screenSnapshot struct {
	Offset int64
	Cols   uint16
	Rows   uint16
	Data   []byte
}

func encodeSnapshotFile(snap screenSnapshot) []byte {
	out := make([]byte, 12+len(snap.Data))
	binary.BigEndian.PutUint64(out[0:8], uint64(snap.Offset))
	binary.BigEndian.PutUint16(out[8:10], snap.Cols)
	binary.BigEndian.PutUint16(out[10:12], snap.Rows)
	copy(out[12:], snap.Data)
	return out
}

func decodeSnapshotFile(raw []byte) (screenSnapshot, bool) {
	if len(raw) < 12 || len(raw)-12 > MaxSnapshotBytes {
		return screenSnapshot{}, false
	}
	data := make([]byte, len(raw)-12)
	copy(data, raw[12:])
	return screenSnapshot{
		Offset: int64(binary.BigEndian.Uint64(raw[0:8])),
		Cols:   binary.BigEndian.Uint16(raw[8:10]),
		Rows:   binary.BigEndian.Uint16(raw[10:12]),
		Data:   data,
	}, true
}

func (d *daemon) saveScreenSnapshot(id string, s *session, snap screenSnapshot) error {
	if len(snap.Data) == 0 || len(snap.Data) > MaxSnapshotBytes {
		return nil
	}
	copyData := make([]byte, len(snap.Data))
	copy(copyData, snap.Data)
	snap.Data = copyData

	s.Lock()
	s.snap = &snap
	s.Unlock()

	if d.dir == "" {
		return nil
	}
	return atomicFile(filepath.Join(d.dir, id+".snap"), encodeSnapshotFile(snap))
}

func (d *daemon) loadScreenSnapshot(id string) *screenSnapshot {
	if d.dir == "" {
		return nil
	}
	raw, err := os.ReadFile(filepath.Join(d.dir, id+".snap"))
	if err != nil {
		return nil
	}
	snap, ok := decodeSnapshotFile(raw)
	if !ok {
		return nil
	}
	return &snap
}
