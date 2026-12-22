package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/localipc"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func startupError(err error) {
	text, _ := windows.UTF16PtrFromString(err.Error())
	caption, _ := windows.UTF16PtrFromString("Soviff")
	windows.MessageBox(0, text, caption, windows.MB_OK|windows.MB_ICONERROR)
	os.Exit(1)
}

func hasWebView() bool {
	if os.Getenv("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER") != "" {
		return true
	}
	const key = `Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`
	for _, root := range []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER} {
		k, err := registry.OpenKey(root, key, registry.QUERY_VALUE|registry.WOW64_32KEY)
		if err != nil {
			continue
		}
		version, _, err := k.GetStringValue("pv")
		k.Close()
		if err == nil && version != "" && version != "0.0.0.0" {
			return true
		}
	}
	return false
}

func desktopInstance(state string) (net.Listener, bool, error) {
	name := localipc.Name(state, "window")
	l, err := localipc.Listen(name)
	if err == nil {
		if !hasWebView() {
			l.Close()
			return nil, false, errors.New("Install Microsoft Edge WebView2 Runtime and reopen Soviff.\nhttps://developer.microsoft.com/microsoft-edge/webview2/")
		}
		return l, false, nil
	}
	c, e := localipc.Dial(context.Background(), name)
	if e != nil {
		return nil, false, fmt.Errorf("Cannot open Soviff profile: %w", err)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
	path := ""
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		path, e = filepath.Abs(os.Args[1])
		if e != nil {
			return nil, false, e
		}
	}
	if e = json.NewEncoder(c).Encode(path); e != nil {
		return nil, false, e
	}
	return nil, true, nil
}

func receiveLaunches(l net.Listener, show func(string)) {
	for {
		c, e := l.Accept()
		if e != nil {
			return
		}
		c.SetReadDeadline(time.Now().Add(3 * time.Second))
		var dir string
		e = json.NewDecoder(io.LimitReader(c, 128<<10)).Decode(&dir)
		c.Close()
		if e == nil && (dir == "" || filepath.IsAbs(dir)) {
			show(dir)
		}
	}
}

func systemDark() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	light, _, err := k.GetIntegerValue("AppsUseLightTheme")
	return err == nil && light == 0
}
