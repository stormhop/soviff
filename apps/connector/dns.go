package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"time"
)

const (
	fallbackDelay   = 300 * time.Millisecond
	exchangeTimeout = 4 * time.Second
)

var fallbackServers = []string{"1.1.1.1:53", "8.8.8.8:53"}

type upstream struct {
	network, address string
	delay            time.Duration
}

type dnsConn struct {
	upstreams []upstream
	query     bytes.Buffer
	answer    bytes.Reader
	deadline  time.Time
}

type dnsAddr string

func (a dnsAddr) Network() string { return "tcp" }
func (a dnsAddr) String() string  { return string(a) }

func dialDNS(_ context.Context, _, address string) (net.Conn, error) {
	upstreams := []upstream{{"tcp", address, 0}, {"udp", address, 0}}
	for _, server := range fallbackServers {
		upstreams = append(upstreams, upstream{"tcp", server, fallbackDelay})
	}
	return &dnsConn{upstreams: upstreams}, nil
}

func (c *dnsConn) Write(p []byte) (int, error) { return c.query.Write(p) }

func (c *dnsConn) Read(p []byte) (int, error) {
	if c.answer.Len() == 0 {
		raw := c.query.Bytes()
		if len(raw) < 14 || int(binary.BigEndian.Uint16(raw)) != len(raw)-2 {
			return 0, io.EOF
		}
		answer, err := race(c.upstreams, bytes.Clone(raw), c.deadline)
		if err != nil {
			return 0, err
		}
		c.query.Reset()
		c.answer.Reset(answer)
	}
	return c.answer.Read(p)
}

func (c *dnsConn) Close() error                       { return nil }
func (c *dnsConn) LocalAddr() net.Addr                { return dnsAddr("connector") }
func (c *dnsConn) RemoteAddr() net.Addr               { return dnsAddr(c.upstreams[0].address) }
func (c *dnsConn) SetDeadline(t time.Time) error      { c.deadline = t; return nil }
func (c *dnsConn) SetReadDeadline(t time.Time) error  { c.deadline = t; return nil }
func (c *dnsConn) SetWriteDeadline(_ time.Time) error { return nil }

func race(upstreams []upstream, query []byte, deadline time.Time) ([]byte, error) {
	limit := time.Now().Add(exchangeTimeout)
	if !deadline.IsZero() && deadline.Before(limit) {
		limit = deadline
	}
	ctx, cancel := context.WithDeadline(context.Background(), limit)
	defer cancel()
	type result struct {
		answer []byte
		err    error
	}
	results := make(chan result, len(upstreams))
	for _, server := range upstreams {
		go func() {
			select {
			case <-time.After(server.delay):
			case <-ctx.Done():
				results <- result{err: ctx.Err()}
				return
			}
			answer, err := exchange(ctx, server, query, limit)
			results <- result{answer, err}
		}()
	}
	var failure error
	for range upstreams {
		r := <-results
		if r.err == nil {
			return r.answer, nil
		}
		failure = errors.Join(failure, r.err)
	}
	return nil, failure
}

func exchange(ctx context.Context, server upstream, query []byte, limit time.Time) ([]byte, error) {
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, server.network, server.address)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if err := conn.SetDeadline(limit); err != nil {
		return nil, err
	}
	framed := make([]byte, 2+65535)
	size := 0
	if server.network == "udp" {
		if _, err := conn.Write(query[2:]); err != nil {
			return nil, err
		}
		if size, err = conn.Read(framed[2:]); err != nil {
			return nil, err
		}
		binary.BigEndian.PutUint16(framed, uint16(size))
	} else {
		if _, err := conn.Write(query); err != nil {
			return nil, err
		}
		if _, err := io.ReadFull(conn, framed[:2]); err != nil {
			return nil, err
		}
		size = int(binary.BigEndian.Uint16(framed))
		if _, err := io.ReadFull(conn, framed[2:2+size]); err != nil {
			return nil, err
		}
	}
	answer := framed[2 : 2+size]
	if size < 12 || !bytes.Equal(answer[:2], query[2:4]) || answer[2]&0x80 == 0 {
		return nil, errors.New("invalid DNS answer")
	}
	if code := answer[3] & 15; code != 0 && code != 3 || answer[2]&2 != 0 {
		return nil, errors.New("unusable DNS answer")
	}
	return framed[:2+size], nil
}
