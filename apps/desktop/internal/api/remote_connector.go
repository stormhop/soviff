package api

import (
	"path/filepath"

	"github.com/stormhop/soviff/apps/desktop/internal/remote"
)

func ConnectorSource(dir string) remote.Source {
	source := remote.Source{PublicKey: updatePublicKey, Dir: filepath.Join(dir, "connector"), Client: newUpdateHTTPClient(0), State: filepath.Join(dir, "remote.json")}
	if !IsDevBuild() {
		source.Release = "https://github.com/" + githubRepo + "/releases/download/v" + AppVersion()
	}
	return source
}
