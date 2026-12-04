package pty

import (
	"encoding/binary"
	"errors"
	"io"
)

func writeFrame(w io.Writer, end int64, data []byte) error {
	var h [12]byte
	binary.BigEndian.PutUint32(h[:4], uint32(len(data)))
	binary.BigEndian.PutUint64(h[4:], uint64(end))
	if _, err := w.Write(h[:]); err != nil {
		return err
	}
	if len(data) > 0 {
		_, err := w.Write(data)
		return err
	}
	return nil
}
func ReadFrame(r io.Reader) (int64, []byte, error) {
	var h [12]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return 0, nil, err
	}
	n := binary.BigEndian.Uint32(h[:4])
	if n > 65536 {
		return 0, nil, errors.New("Invalid PTY frame length")
	}
	data := make([]byte, n)
	_, err := io.ReadFull(r, data)
	return int64(binary.BigEndian.Uint64(h[4:])), data, err
}
