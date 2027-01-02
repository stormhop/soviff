package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/pty"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/api"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/remote"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if remote.Connector(os.Args[1:]) {
		return
	}
	var prevPID int
	os.Args, prevPID = api.TakeRelaunchWait(os.Args)
	api.WaitForPreviousInstance(prevPID)
	if len(os.Args) == 2 && (os.Args[1] == "--version" || os.Args[1] == "-v") {
		fmt.Printf("soviff %s\n", api.AppVersion())
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "--ptyd" {
		if err := pty.Serve(os.Args[2]); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) == 4 && os.Args[1] == "permission-mcp" {
		if err := provider.RunPermissionMCP(os.Args[2], os.Args[3]); err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	store, e := api.NewStore()
	if e != nil {
		startupError(e)
	}
	instance, forwarded, e := desktopInstance(store.Dir)
	if e != nil {
		startupError(e)
	}
	if forwarded {
		return
	}
	if instance != nil {
		defer instance.Close()
	}
	if logFile, err := api.StartLog(store.Dir); err != nil {
		log.Print(err)
	} else {
		defer logFile.Close()
	}
	harness := api.NewHarness(store)
	defer harness.Close()
	if e = harness.StartRuntime(); e != nil {
		startupError(e)
	}
	srv := &api.API{Store: store, Harness: harness, SignIn: openCLILogin, NativeEvents: runtime.GOOS == "windows"}
	defer srv.Close()
	if err := srv.MigrateSpaces(context.Background()); err != nil {
		log.Printf("move accounts to spaces: %v", err)
	}
	reader, err := fs.Sub(assets, "frontend/dist/remote")
	if err != nil {
		startupError(err)
	}
	listener, err := remote.StartIfRequested(os.Args[1:], harness.DB(), reader)
	if err != nil {
		log.Printf("start remote: %v", err)
	}
	if listener != nil {
		log.Printf("Soviff Remote listening on %s", listener.Addr())
	}
	manager := remote.NewManager(harness.DB(), listener, nil, reader, srv, api.ConnectorSource(store.Dir))
	defer manager.Close()
	srv.RemotePanel = manager.Desktop
	notificationService := notifications.New()
	srv.NotifyAuthorization = notificationService.RequestNotificationAuthorization
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		srv.Initial = os.Args[1]
	}
	var browserArgs []string
	if port, err := strconv.ParseUint(os.Getenv("SOVIFF_WEBVIEW_DEBUG_PORT"), 10, 16); err == nil && port > 0 {
		browserArgs = append(browserArgs, "--remote-debugging-port="+strconv.FormatUint(port, 10))
	}
	app := application.New(application.Options{Windows: application.WindowsOptions{AdditionalBrowserArgs: browserArgs}, Name: "Soviff", Description: "Local Git diff and review", Assets: application.AssetOptions{Handler: appHandler(srv, assets)}, Services: []application.Service{application.NewService(notificationService)}})
	settings, settingsErr := srv.GetSettings()
	customFrame := runtime.GOOS == "windows" && os.Getenv("SOVIFF_SYSTEM_FRAME") != "1" && settingsErr == nil && settings.FrameMode == "csd"
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Frameless:        customFrame,
		Windows:          application.WindowsWindow{NonClientRegionSupport: customFrame, WebView2CompositionHosting: customFrame},
		Title:            "Soviff",
		Width:            1440,
		Height:           940,
		MinWidth:         940,
		MinHeight:        620,
		URL:              "/",
		BackgroundColour: windowBackground(settings, systemDark()),
		EnableFileDrop:   true,
		Permissions:      map[application.PermissionType]application.Permission{application.PermissionMicrophone: application.PermissionAllow},
		Mac:              application.MacWindow{TitleBar: application.MacTitleBarHidden},
	})
	if customFrame {
		srv.WindowAction = func(action string) error {
			switch action {
			case "minimize":
				window.Minimise()
			case "maximize":
				window.ToggleMaximise()
			case "close":
				window.Close()
			default:
				return errors.New("Unknown window action")
			}
			return nil
		}
	}
	var trafficLights sync.Once
	window.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		trafficLights.Do(func() {
			placeTrafficLights(window)
			useDisplayRefreshRate(window)
			if runtime.GOOS == "windows" {
				go api.ConfirmWindowsUpdate()
			}
			if instance != nil {
				go receiveLaunches(instance, func(folder string) {
					window.UnMinimise()
					window.Show()
					window.Focus()
					if folder != "" {
						payload, _ := json.Marshal(folder)
						window.ExecJS(fmt.Sprintf("window.dispatchEvent(new CustomEvent('soviff:open-folder',{detail:%s}))", string(payload)))
					}
				})
			}
		})
	})
	window.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		files := e.Context().DroppedFiles()
		if len(files) == 0 {
			return
		}
		targetKind := ""
		targetID := ""
		if details := e.Context().DropTargetDetails(); details != nil && details.Attributes != nil {
			targetKind = details.Attributes["data-file-drop-target"]
			targetID = details.Attributes["data-file-drop-id"]
		}
		payload, err := json.Marshal(struct {
			TargetKind string   `json:"targetKind"`
			TargetID   string   `json:"targetId"`
			Files      []string `json:"files"`
		}{
			TargetKind: targetKind,
			TargetID:   targetID,
			Files:      files,
		})
		if err != nil {
			return
		}
		window.ExecJS(fmt.Sprintf("window.dispatchEvent(new CustomEvent('soviff:files-dropped',{detail:%s}))", string(payload)))
	})
	syncFullscreen := func(*application.WindowEvent) {
		window.ExecJS(fmt.Sprintf("document.documentElement.dataset.fullscreen = '%t'", window.IsFullscreen()))
	}
	for _, event := range []events.WindowEventType{events.Common.WindowRuntimeReady, events.Common.WindowFullscreen, events.Common.WindowUnFullscreen} {
		window.OnWindowEvent(event, syncFullscreen)
	}
	if customFrame {
		syncMaximized := func(*application.WindowEvent) {
			window.ExecJS(fmt.Sprintf("document.documentElement.dataset.maximized = '%t'", window.IsMaximised()))
		}
		for _, event := range []events.WindowEventType{events.Common.WindowRuntimeReady, events.Common.WindowMaximise, events.Common.WindowUnMaximise} {
			window.OnWindowEvent(event, syncMaximized)
		}
	}
	memory := &webMemory{}
	window.OnWindowEvent(events.Common.WindowLostFocus, func(*application.WindowEvent) { memory.blur(time.Now()) })
	window.OnWindowEvent(events.Common.WindowFocus, func(*application.WindowEvent) {
		if memory.focus(time.Now()) {
			wakeWebMemory(window)
		}
	})
	configureNotifications(srv, app, window, notificationService)
	activityCtx, stopActivity := context.WithCancel(context.Background())
	defer stopActivity()
	srv.WarmSessions(activityCtx)
	harness.WatchUsage()
	app.Event.OnApplicationEvent(events.Common.SystemDidWake, func(*application.ApplicationEvent) {
		harness.WakeUsage()
	})
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
	})
	showWindow := func() {
		window.UnMinimise()
		window.Show()
		window.Focus()
	}
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) {
		showWindow()
	})
	srv.Pick = func() (string, error) {
		return app.Dialog.OpenFile().AttachToWindow(window).SetTitle(nativeText("Choose a project folder")).CanChooseDirectories(true).CanChooseFiles(false).PromptForSingleSelection()
	}
	srv.Copy = func(text string) error {
		if !app.Clipboard.SetText(text) {
			return errors.New("Could not copy feedback")
		}
		return nil
	}
	srv.Export = func(name string, source io.Reader) (bool, error) {
		destination, err := app.Dialog.SaveFile().SetFilename(filepath.Base(name)).PromptForSingleSelection()
		if err != nil || destination == "" {
			return false, err
		}
		file, err := os.CreateTemp(filepath.Dir(destination), ".soviff-export-*")
		if err != nil {
			return false, err
		}
		defer os.Remove(file.Name())
		_, err = io.Copy(file, source)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = os.Rename(file.Name(), destination)
		}
		return err == nil, err
	}
	dispatchCommand := func(id string) {
		quoted, err := json.Marshal(id)
		if err != nil {
			return
		}
		window.ExecJS(fmt.Sprintf("window.dispatchEvent(new CustomEvent('soviff:command',{detail:%s}))", string(quoted)))
	}
	quitCompletely := func(*application.Context) {
		d := app.Dialog.Question().SetTitle(nativeText("Quit completely?")).SetMessage(nativeText("Close all terminal sessions and quit Soviff?"))
		d.AddButton(nativeText("Cancel")).SetAsCancel()
		d.AddButton(nativeText("Quit Completely")).OnClick(func() {
			go func() {
				if err := srv.QuitTerminals(context.Background()); err != nil {
					log.Print(err)
					return
				}
				app.Quit()
			}()
		})
		d.Show()
	}
	updateTray, markUnread := configureMenuBar(app, showWindow, func() {
		showWindow()
		dispatchCommand("open-settings")
	}, quitCompletely)
	setDockBadge := srv.Badge
	srv.Badge = func(count int) {
		setDockBadge(count)
		markUnread(count)
	}
	srv.WatchActivity(activityCtx, window.IsFocused)
	srv.WatchServices(activityCtx, window.IsFocused)
	applyMenu := func(commands []api.MenuCommand, language string) {
		if nativeRussian.Swap(language == "ru") != (language == "ru") {
			updateTray()
		}
		menu := app.NewMenu()
		menu.AddRole(application.AppMenu)
		if item := menu.ItemAt(0); item != nil {
			item.GetSubmenu().Add(nativeText("Quit Completely…")).OnClick(quitCompletely)
		}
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
			sub := menu.AddSubmenu(nativeText(name))
			for _, cmd := range items {
				commandID := cmd.ID
				item := sub.Add(cmd.Title).SetEnabled(cmd.Enabled).OnClick(func(*application.Context) {
					dispatchCommand(commandID)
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
		translateMenu(menu)
		app.Menu.Set(menu)
	}
	srv.SyncMenu = applyMenu
	srv.OpenExternalURL = app.Browser.OpenURL
	srv.RestartApp = func() error {
		return scheduleRestart(app.Quit)
	}
	api.RepairStaleBundleInBackground(context.Background())
	applyMenu(nil, "en")
	if e = app.Run(); e != nil {
		startupError(e)
	}
}

func windowBackground(settings api.AppSettings, dark bool) application.RGBA {
	var r, g, b uint8
	fmt.Sscanf(model.ThemeBackground(settings, dark), "#%02x%02x%02x", &r, &g, &b)
	return application.NewRGB(r, g, b)
}

func appHandler(api http.Handler, frontend fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", api)
	mux.Handle("/", application.BundledAssetFileServer(frontend))
	return mux
}
