package main

import (
	"encoding/binary"
	"io"
	"net"
	"testing"
	"time"
)

func startServer(t *testing.T, behavior string) string {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				head := make([]byte, 2)
				if _, err := io.ReadFull(conn, head); err != nil {
					return
				}
				query := make([]byte, binary.BigEndian.Uint16(head))
				if _, err := io.ReadFull(conn, query); err != nil {
					return
				}
				if behavior == "silent" {
					io.Copy(io.Discard, conn)
					return
				}
				query[2] |= 0x80
				if behavior == "refused" {
					query[3] = 5
				}
				conn.Write(append(head, append(query, behavior...)[:len(query)]...))
			}()
		}
	}()
	return listener.Addr().String()
}

func TestAnswerRace(t *testing.T) {
	working := startServer(t, "working")
	query := []byte{0, 12, 7, 9, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0}
	for _, behavior := range []string{"working", "silent", "refused"} {
		t.Run(behavior, func(t *testing.T) {
			conn := &dnsConn{upstreams: []upstream{{"tcp", startServer(t, behavior), 0}, {"tcp", working, fallbackDelay}}}
			started := time.Now()
			if _, err := conn.Write(query); err != nil {
				t.Fatal(err)
			}
			answer := make([]byte, 14)
			if _, err := io.ReadFull(conn, answer); err != nil {
				t.Fatal(err)
			}
			if answer[2] != 7 || answer[3] != 9 || answer[4]&0x80 == 0 || answer[5] != 0 {
				t.Fatal("unexpected answer", answer)
			}
			if time.Since(started) > 2*time.Second {
				t.Fatal("fallback took too long")
			}
		})
	}
	conn := &dnsConn{upstreams: []upstream{{"tcp", startServer(t, "silent"), 0}}}
	conn.SetDeadline(time.Now().Add(100 * time.Millisecond))
	conn.Write(query)
	if _, err := conn.Read(make([]byte, 2)); err == nil {
		t.Fatal("silent server produced an answer")
	}
}
