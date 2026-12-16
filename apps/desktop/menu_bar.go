package main

import (
	_ "embed"
	"log"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed frontend/public/peek.png
var menuBarIcon []byte

func configureMenuBar(app *application.App, showWindow, openSettings func(), quitCompletely func(*application.Context)) func() {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
		return func() {}
	}
	tray := app.SystemTray.New().SetIcon(menuBarIcon)
	if runtime.GOOS == "windows" {
		tray.OnClick(showWindow)
	}
	update := func() {

		menu := app.NewMenu()
		menu.Add(nativeText("Open Soviff")).OnClick(func(*application.Context) { showWindow() })
		menu.AddSeparator()
		menu.Add(nativeText("Settings")).OnClick(func(*application.Context) { openSettings() })
		menu.Add(nativeText("Check for Updates…")).OnClick(func(*application.Context) {
			if err := app.Browser.OpenURL("https://github.com/stormhop/soviff/releases"); err != nil {
				log.Print(err)
				app.Dialog.Error().SetTitle(nativeText("Could not open Soviff releases")).SetMessage(err.Error()).Show()
			}
		})
		menu.AddSeparator()
		menu.Add(nativeText("Quit Completely…")).OnClick(quitCompletely)
		menu.Add(nativeText("Quit")).OnClick(func(*application.Context) { app.Quit() })
		tray.SetMenu(menu)
	}
	update()
	return update
}
