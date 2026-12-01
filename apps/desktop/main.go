package main

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"

	"github.com/stormhop/hunklo/apps/desktop/internal/api"
	"github.com/stormhop/hunklo/apps/desktop/internal/provider"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if len(os.Args) == 4 && os.Args[1] == "permission-mcp" {
		if err := provider.RunPermissionMCP(os.Args[2], os.Args[3]); err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	store, e := api.NewStore()
	if e != nil {
		log.Fatal(e)
	}
	harness := api.NewHarness(store)
	defer harness.Close()
	srv := &api.API{Store: store, Harness: harness, SignIn: openCLILogin}
	defer srv.Close()
	notificationService := notifications.New()
	srv.NotifyAuthorization = notificationService.RequestNotificationAuthorization
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		srv.Initial = os.Args[1]
	}
	app := application.New(application.Options{Name: "Hunklo", Description: "Local Git diff and review", Assets: application.AssetOptions{Handler: appHandler(srv, assets)}, Services: []application.Service{application.NewService(notificationService)}})
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{Title: "Hunklo", Width: 1440, Height: 940, MinWidth: 940, MinHeight: 620, URL: "/", BackgroundColour: application.NewRGB(11, 12, 14), Mac: application.MacWindow{TitleBar: application.MacTitleBarHiddenInset, InvisibleTitleBarHeight: 46}})
	var windowFocused atomic.Bool
	windowFocused.Store(true)
	window.RegisterHook(events.Common.WindowFocus, func(*application.WindowEvent) {
		windowFocused.Store(true)
	})
	window.RegisterHook(events.Common.WindowLostFocus, func(*application.WindowEvent) {
		windowFocused.Store(false)
	})
	harness.OnNotify = newNotificationDispatcher(
		func() bool { return windowFocused.Load() },
		srv.GetSettings,
		func(threadID string) string {
			snapshot, err := harness.GetThread(threadID)
			if err != nil {
				return ""
			}
			return snapshot.Thread.Title
		},
		func(options notifications.NotificationOptions) error {
			go func() {
				granted, err := notificationService.RequestNotificationAuthorization()
				if err != nil {
					log.Printf("request notification authorization: %v", err)
					return
				}
				if granted && !windowFocused.Load() {
					if err = notificationService.SendNotification(options); err != nil {
						log.Printf("send desktop notification: %v", err)
					}
				}
			}()
			return nil
		},
	)
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
	})
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) {
		window.Show()
		window.Focus()
	})
	srv.Pick = func() (string, error) {
		return app.Dialog.OpenFile().AttachToWindow(window).SetTitle("Choose a project folder").CanChooseDirectories(true).CanChooseFiles(false).PromptForSingleSelection()
	}
	srv.Copy = func(text string) error {
		if !app.Clipboard.SetText(text) {
			return errors.New("Could not copy feedback")
		}
		return nil
	}
	srv.Export = func(name, text string) (bool, error) {
		destination, err := app.Dialog.SaveFile().SetFilename(filepath.Base(name)).PromptForSingleSelection()
		if err != nil || destination == "" {
			return false, err
		}
		err = os.WriteFile(destination, []byte(text), 0600)
		return err == nil, err
	}
	applyMenu := func(commands []api.MenuCommand) {
		menu := app.NewMenu()
		menu.AddRole(application.AppMenu)
		byGroup := map[string][]api.MenuCommand{}
		for _, cmd := range commands {
			if cmd.Menu != "" {
				byGroup[cmd.Menu] = append(byGroup[cmd.Menu], cmd)
			}
		}
		addGroup := func(name string) {
			items := byGroup[name]
			if len(items) == 0 {
				return
			}
			sub := menu.AddSubmenu(name)
			for _, cmd := range items {
				commandID := cmd.ID
				item := sub.Add(cmd.Title).SetEnabled(cmd.Enabled).OnClick(func(*application.Context) {
					quoted, err := json.Marshal(commandID)
					if err != nil {
						return
					}
					window.ExecJS(fmt.Sprintf("window.dispatchEvent(new CustomEvent('hunklo:command',{detail:%s}))", string(quoted)))
				})
				if cmd.Accelerator != "" {
					item.SetAccelerator(cmd.Accelerator)
				}
			}
		}
		addGroup("File")
		menu.AddRole(application.EditMenu)
		addGroup("View")
		addGroup("Git")
		app.Menu.Set(menu)
	}
	srv.SyncMenu = applyMenu
	applyMenu(nil)
	if e = app.Run(); e != nil {
		log.Fatal(e)
	}
}

func appHandler(api http.Handler, frontend fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.Handle("/", application.BundledAssetFileServer(frontend))
	return mux
}
