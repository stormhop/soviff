package model

type AppInfo struct {
	CustomFrame bool   `json:"customFrame,omitempty"`
	Version     string `json:"version"`
	OS          string `json:"os"`
	Arch        string `json:"arch"`
	Packaged    bool   `json:"packaged"`
}

type UpdateInfo struct {
	Version          string            `json:"version"`
	ReleaseNotes     string            `json:"releaseNotes"`
	LocalizedNotes   map[string]string `json:"localizedNotes,omitempty"`
	PublishedAt      string            `json:"publishedAt"`
	DownloadURL      string            `json:"downloadUrl"`
	AssetName        string            `json:"assetName"`
	SHA256           string            `json:"sha256"`
	SignatureURL     string            `json:"signatureUrl"`
	ManualInstallURL string            `json:"manualInstallUrl"`
}

type UpdateCheckResult struct {
	Info  *UpdateInfo `json:"info"`
	Error string      `json:"error"`
}
