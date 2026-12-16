package main

import (
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

func captureLoginURL(executable string, args []string) error {
	if !strings.HasPrefix(filepath.Base(filepath.Dir(executable)), "soviff-sign-in-") || len(args) != 1 || len(args[0]) > 16384 {
		return errors.New("Invalid login capture")
	}
	u, err := url.Parse(args[0])
	if err != nil || u.Scheme != "https" || u.User != nil || (u.Host != "claude.ai" && u.Host != "claude.com") {
		return errors.New("Unexpected login URL")
	}
	link := executable + ".link"
	f, err := os.OpenFile(link+".tmp", os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.WriteString(args[0])
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), link)
}
