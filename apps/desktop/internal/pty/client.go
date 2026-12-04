package pty

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

type Client struct {
	sync.Mutex
	http *http.Client
}

func (c *Client) Connect(ctx context.Context, state string) (*http.Client, error) {
	c.Lock()
	defer c.Unlock()
	if c.http == nil {

		c.http = &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			socket, release, err := socketPath(state)
			if err != nil {
				return nil, err
			}
			defer release()
			return (&net.Dialer{}).DialContext(ctx, "unix", socket)
		}}}
	}
	replacing := false
	check := func() (bool, error) {
		req, _ := http.NewRequestWithContext(ctx, "GET", "http://ptyd/version", nil)
		res, err := c.http.Do(req)
		if err != nil {
			return false, nil
		}
		defer res.Body.Close()
		b, err := io.ReadAll(io.LimitReader(res.Body, 64))
		if err != nil {
			return false, err
		}
		if string(b) != Version {
			if replacing {
				return false, nil
			}
			if res.Header.Get("Hunklo-Handover") == "1" {
				exe, err := os.Executable()
				if err != nil {
					return false, err
				}
				b, _ := json.Marshal(exe)
				request, _ := http.NewRequestWithContext(ctx, "POST", "http://ptyd/replace", bytes.NewReader(b))
				reply, err := c.http.Do(request)
				if err != nil && !errors.Is(err, io.EOF) {
					return false, err
				}
				if reply != nil {
					defer reply.Body.Close()
					if reply.StatusCode != 200 {
						return false, errors.New("Daemon handover failed")
					}
				}
				replacing = true
				return false, nil
			}
			return false, fmt.Errorf("Incompatible terminal daemon protocol %q", b)
		}
		return true, nil
	}
	if ok, err := check(); ok || err != nil {
		return c.http, err
	}
	if !replacing {
		exe, err := os.Executable()
		if err != nil {
			return nil, err
		}
		cmd := exec.Command(exe, "--ptyd", state)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		if err = cmd.Start(); err != nil {
			return nil, err
		}
		go cmd.Wait()
	}
	for range 100 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(20 * time.Millisecond):
		}
		if ok, err := check(); ok || err != nil {
			return c.http, err
		}
	}
	return nil, errors.New("Terminal daemon did not start")
}

func (c *Client) Call(ctx context.Context, state, op string, req Request, out any) error {
	h, err := c.Connect(ctx, state)
	if err != nil {
		return err
	}
	b, err := json.Marshal(req)
	if err != nil {
		return err
	}
	r, err := http.NewRequestWithContext(ctx, "POST", "http://ptyd/"+op, bytes.NewReader(b))
	if err != nil {
		return err
	}
	res, err := h.Do(r)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		b, _ := io.ReadAll(res.Body)
		return errors.New(string(b))
	}
	if out != nil {
		return json.NewDecoder(res.Body).Decode(out)
	}
	return nil
}

func socketPath(state string) (string, func(), error) {
	path := filepath.Join(state, "ptyd.sock")
	if len(path) < 100 {
		return path, func() {}, nil
	}
	dir, err := os.MkdirTemp("/tmp", "hunklo-socket-")
	if err != nil {
		return "", nil, err
	}
	release := func() { os.RemoveAll(dir) }
	link := filepath.Join(dir, "state")
	if err = os.Symlink(state, link); err != nil {
		release()
		return "", nil, err
	}
	return filepath.Join(link, "ptyd.sock"), release, nil
}
