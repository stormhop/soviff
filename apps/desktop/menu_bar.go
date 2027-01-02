package main

import (
	"bytes"
	_ "embed"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"log"
	"math"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed frontend/public/peek.png
var menuBarIcon []byte

func macMenuBarIcon(source []byte) ([]byte, error) {
	base, err := png.Decode(bytes.NewReader(source))
	if err != nil {
		return nil, err
	}
	size := base.Bounds().Size()
	padding := size.X / 4
	canvas := image.NewNRGBA(image.Rect(0, 0, size.X+2*padding, size.Y+2*padding))
	draw.Draw(canvas, canvas.Bounds().Inset(padding), base, base.Bounds().Min, draw.Src)
	var out bytes.Buffer
	if err := png.Encode(&out, canvas); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func trayArtwork(source []byte) []byte {
	if runtime.GOOS == "darwin" {
		padded, err := macMenuBarIcon(source)
		if err == nil {
			return padded
		}
		log.Print(err)
	}
	return source
}

func unreadIcon(source []byte) ([]byte, error) {
	base, err := png.Decode(bytes.NewReader(source))
	if err != nil {
		return nil, err
	}
	bounds := base.Bounds()
	icon := image.NewNRGBA(bounds)
	draw.Draw(icon, bounds, base, bounds.Min, draw.Src)
	size := float64(bounds.Dx())
	radius, gap := size*0.17, size*0.05
	centerX := float64(bounds.Max.X) - radius - 1
	centerY := float64(bounds.Min.Y) + radius + 1
	dot := color.NRGBA{R: 125, G: 158, B: 216}
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			distance := math.Hypot(float64(x)+0.5-centerX, float64(y)+0.5-centerY)
			if distance >= radius+gap+0.5 {
				continue
			}
			if distance < radius+0.5 {
				dot.A = uint8(255 * min(1, radius+0.5-distance))
				icon.SetNRGBA(x, y, dot)
				continue
			}
			pixel := icon.NRGBAAt(x, y)
			pixel.A = uint8(float64(pixel.A) * max(0, distance-radius-gap+0.5))
			icon.SetNRGBA(x, y, pixel)
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, icon); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func unreadIndicator(setIcon func([]byte)) func(int) {
	marked, err := unreadIcon(menuBarIcon)
	if err != nil {
		log.Print(err)
		return func(int) {}
	}
	shown := false
	return func(count int) {
		if unread := count > 0; unread != shown {
			shown = unread
			if unread {
				setIcon(marked)
			} else {
				setIcon(menuBarIcon)
			}
		}
	}
}

func configureMenuBar(app *application.App, showWindow, openSettings func(), quitCompletely func(*application.Context)) (func(), func(int)) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
		return func() {}, func(int) {}
	}
	tray := app.SystemTray.New().SetIcon(trayArtwork(menuBarIcon))
	if runtime.GOOS == "windows" {
		tray.OnClick(showWindow)
	}
	update := func() {

		menu := app.NewMenu()
		menu.Add(nativeText("Open Tovvu")).OnClick(func(*application.Context) { showWindow() })
		menu.AddSeparator()
		menu.Add(nativeText("Settings")).OnClick(func(*application.Context) { openSettings() })
		menu.Add(nativeText("Check for Updates…")).OnClick(func(*application.Context) {
			if err := app.Browser.OpenURL("https://github.com/stormhop/tovvu/releases"); err != nil {
				log.Print(err)
				app.Dialog.Error().SetTitle(nativeText("Could not open Tovvu releases")).SetMessage(err.Error()).Show()
			}
		})
		menu.AddSeparator()
		menu.Add(nativeText("Quit Completely…")).OnClick(quitCompletely)
		menu.Add(nativeText("Quit")).OnClick(func(*application.Context) { app.Quit() })
		tray.SetMenu(menu)
	}
	update()
	return update, unreadIndicator(func(icon []byte) { tray.SetIcon(trayArtwork(icon)) })
}
