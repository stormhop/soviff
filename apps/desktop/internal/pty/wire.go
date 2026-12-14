package pty

import (
	"encoding/binary"
	"errors"
	"io"
)

const (
	MuxProtocolVersion uint8 = 1

	// Server -> Client frame types
	FrameOutput   uint8 = 0x01
	FrameSnapshot uint8 = 0x02
	FrameExited   uint8 = 0x03
	FrameMeta     uint8 = 0x04
	FrameReset    uint8 = 0x05
	FrameError    uint8 = 0x06

	// Client -> Server frame types
	FrameAttach       uint8 = 0x10
	FrameDetach       uint8 = 0x11
	FrameInput        uint8 = 0x12
	FrameResize       uint8 = 0x13
	FrameAck          uint8 = 0x14
	FrameVisibility   uint8 = 0x15
	FrameSaveSnapshot uint8 = 0x16

	// Bidirectional keepalive
	FramePing uint8 = 0x20
	FramePong uint8 = 0x21

	ResetReasonGap    uint8 = 1
	ResetReasonUnhide uint8 = 2

	MaxMuxFrameSize = 4 << 20 // 4 MiB max single mux frame (e.g. snapshot)
)

type MuxFrame struct {
	Type    uint8
	ID      string
	Payload []byte
}

func EncodeMuxFrame(typ uint8, id string, payload []byte) ([]byte, error) {
	if len(id) > 128 {
		return nil, errors.New("PTY ID too long")
	}
	total := 3 + len(id) + len(payload)
	if total > MaxMuxFrameSize {
		return nil, errors.New("Mux frame exceeds limit")
	}
	out := make([]byte, total)
	out[0] = MuxProtocolVersion
	out[1] = typ
	out[2] = uint8(len(id))
	copy(out[3:], id)
	copy(out[3+len(id):], payload)
	return out, nil
}

func DecodeMuxFrame(raw []byte) (MuxFrame, error) {
	if len(raw) < 3 {
		return MuxFrame{}, errors.New("Truncated mux frame")
	}
	if raw[0] != MuxProtocolVersion {
		return MuxFrame{}, errors.New("Unsupported mux frame version")
	}
	idLen := int(raw[2])
	if idLen > 128 || len(raw) < 3+idLen {
		return MuxFrame{}, errors.New("Invalid mux frame ID length")
	}
	return MuxFrame{
		Type:    raw[1],
		ID:      string(raw[3 : 3+idLen]),
		Payload: raw[3+idLen:],
	}, nil
}

func WriteLengthPrefixed(w io.Writer, frame []byte) error {
	if len(frame) > MaxMuxFrameSize {
		return errors.New("Mux frame exceeds limit")
	}
	var hdr [4]byte
	binary.BigEndian.PutUint32(hdr[:], uint32(len(frame)))
	if _, err := w.Write(hdr[:]); err != nil {
		return err
	}
	if len(frame) == 0 {
		return nil
	}
	_, err := w.Write(frame)
	return err
}

func ReadLengthPrefixed(r io.Reader) ([]byte, error) {
	var hdr [4]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return nil, err
	}
	n := binary.BigEndian.Uint32(hdr[:])
	if n == 0 || n > MaxMuxFrameSize {
		return nil, errors.New("Invalid mux frame length")
	}
	buf := make([]byte, n)
	if _, err := io.ReadFull(r, buf); err != nil {
		return nil, err
	}
	return buf, nil
}
