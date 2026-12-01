package main

import (
	"embed"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/stormhop/hunklo/internal/api"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	store, e := api.NewStore()
	if e != nil {
		log.Fatal(e)
	}
	harness := api.NewHarness(store)
	defer harness.Close()
	srv := &api.API{Store: store, Harness: harness, SignIn: openCLILogin}
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		srv.Initial = os.Args[1]
	}
	app := application.New(application.Options{Name: "Hunklo", Description: "Local Git diff and review", Assets: application.AssetOptions{Handler: appHandler(srv, assets)}})
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{Title: "Hunklo", Width: 1440, Height: 940, MinWidth: 940, MinHeight: 620, URL: "/", BackgroundColour: application.NewRGB(9, 9, 11), Mac: application.MacWindow{TitleBar: application.MacTitleBarHiddenInset, InvisibleTitleBarHeight: 44}})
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
	menu := app.NewMenu()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.EditMenu)
	app.Menu.Set(menu)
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
