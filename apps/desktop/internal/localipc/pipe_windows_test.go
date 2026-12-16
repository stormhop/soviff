package localipc

import (
	"context"
	"io"
	"testing"
	"time"
)

func TestLocalPipeRoundTrip(t *testing.T) {
	state := t.TempDir()
	name := Name(state, "runtime")
	if name == Name(state, "ptyd") || name == Name(t.TempDir(), "runtime") {
		t.Fatal("shared endpoint")
	}
	l, err := Listen(name)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if other, e := Listen(name); e == nil {
		other.Close()
		t.Fatal("duplicate listener")
	}
	go func() {
		c, e := l.Accept()
		if e == nil {
			defer c.Close()
			c.Write([]byte("ready"))
		}
	}()
	c, err := Dial(context.Background(), name)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(5 * time.Second))
	b := make([]byte, 5)
	if _, err = io.ReadFull(c, b); err != nil || string(b) != "ready" {
		t.Fatal(err, string(b))
	}
}
