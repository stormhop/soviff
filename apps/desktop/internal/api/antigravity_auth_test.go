package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

type antigravitySecretStore struct {
	secret string
	known  bool
}

func (s *antigravitySecretStore) Save(_ context.Context, _, _, secret string) error {
	s.secret, s.known = secret, true
	return nil
}

func (s *antigravitySecretStore) Load(context.Context, string, string) (string, error) {
	if !s.known {
		return "", errors.New("missing")
	}
	return s.secret, nil
}

func (s *antigravitySecretStore) Has(context.Context, string, string) bool {
	return s.known
}

func (s *antigravitySecretStore) Delete(context.Context, string, string) error {
	s.secret, s.known = "", false
	return nil
}

type antigravityRoundTrip func(*http.Request) (*http.Response, error)

func (f antigravityRoundTrip) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

type fakeAntigravityNativeStore struct {
	credential antigravityNativeCredential
}

func (s *fakeAntigravityNativeStore) Read(context.Context) (antigravityNativeCredential, error) {
	return antigravityNativeCredential{Contents: append([]byte{}, s.credential.Contents...), Store: s.credential.Store}, nil
}

func (s *fakeAntigravityNativeStore) Write(_ context.Context, contents []byte, expected antigravityNativeCredential) error {
	if s.credential.Store != expected.Store || string(s.credential.Contents) != string(expected.Contents) {
		return errors.New("changed")
	}
	s.credential.Contents = append([]byte{}, contents...)
	return nil
}

func antigravityCredential(email string) []byte {
	return antigravityCredentialAt(email, "subject-"+email, 1)
}

func antigravityCredentialAt(email, subject string, issuedAt int) []byte {
	claims, _ := json.Marshal(map[string]any{"iss": "https://accounts.google.com", "sub": subject, "email": email, "email_verified": true, "iat": issuedAt})
	token := "header." + base64.RawURLEncoding.EncodeToString(claims) + ".signature"
	data, _ := json.Marshal(map[string]string{"id_token": token})
	return data
}

func TestNormalizeAntigravityChatAuth(t *testing.T) {
	got, err := normalizeAntigravityChatAuth(AntigravityChatAuthConfig{Method: " oauth-business ", GCPProject: " p ", GCPLocation: " us-central1 "})
	if err != nil || got != (AntigravityChatAuthConfig{Method: "oauth-business", GCPProject: "p", GCPLocation: "us-central1"}) {
		t.Fatalf("normalize config = %#v, %v", got, err)
	}
	if _, err := normalizeAntigravityChatAuth(AntigravityChatAuthConfig{Method: "oauth-business", GCPProject: "p"}); err == nil {
		t.Fatal("enterprise config without location was accepted")
	}
	if got, err := normalizeAntigravityChatAuth(AntigravityChatAuthConfig{}); err != nil || got.Method != "oauth-personal" {
		t.Fatalf("empty config = %#v, %v", got, err)
	}
}

func TestValidateAntigravityAPIKey(t *testing.T) {
	client := &http.Client{Transport: antigravityRoundTrip(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("x-goog-api-key") != "api-secret" {
			t.Fatalf("API key header = %q", req.Header.Get("x-goog-api-key"))
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"models":[]}`)), Header: make(http.Header)}, nil
	})}
	if err := validateAntigravityAPIKey(context.Background(), "api-secret", client); err != nil {
		t.Fatal(err)
	}
	client.Transport = antigravityRoundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader("{}")), Header: make(http.Header)}, nil
	})
	if err := validateAntigravityAPIKey(context.Background(), "api-secret", client); err == nil {
		t.Fatal("rejected API key was accepted")
	}
	if err := validateAntigravityAPIKey(context.Background(), "bad\nkey", client); err == nil {
		t.Fatal("malformed API key was accepted")
	}
}

func TestDetectAntigravityAuthADCProject(t *testing.T) {
	path := filepath.Join(t.TempDir(), "adc.json")
	if err := os.WriteFile(path, []byte(`{"project_id":"adc-project","quota_project_id":"quota-project"}`), 0600); err != nil {
		t.Fatal(err)
	}
	got := detectAntigravityAuth([]string{"GOOGLE_APPLICATION_CREDENTIALS=" + path})
	if !got.ADC || got.Project != "quota-project" || got.Location != "global" {
		t.Fatalf("ADC detection = %#v", got)
	}
}

func TestAntigravityChatEnvironmentUsesSavedSecret(t *testing.T) {
	previous := tracker.DefaultSecretStore
	secrets := &antigravitySecretStore{secret: "key-from-keychain", known: true}
	tracker.DefaultSecretStore = secrets
	t.Cleanup(func() { tracker.DefaultSecretStore = previous })
	state := &Store{Dir: t.TempDir()}
	h := NewHarness(state)
	t.Cleanup(h.Close)
	config := AntigravityChatAuthConfig{Method: "gemini-api-key"}
	if err := h.saveAntigravityChatAuth(config); err != nil {
		t.Fatal(err)
	}
	env, method, missing, err := h.antigravityChatEnvironment(context.Background(), Provider{}, []string{"HOME=" + t.TempDir(), "GEMINI_API_KEY=env-key"})
	if err != nil || method != config.Method || missing != "" {
		t.Fatal(err)
	}
	key, ok := envValue(env, "GEMINI_API_KEY")
	if !ok || key != "key-from-keychain" {
		t.Fatalf("resolved key = %q, present %v", key, ok)
	}
	if secrets.secret != "key-from-keychain" {
		t.Fatal("saved key changed")
	}
}

func TestAntigravityOwnedHomeArgsAreIsolatedAndPreserveUserArgs(t *testing.T) {
	h := &Harness{store: &Store{Dir: t.TempDir()}}
	overrides, err := h.antigravityOwnedHomeEnv()
	if err != nil {
		t.Fatal(err)
	}
	geminiHome, ok := envValue(overrides, "GEMINI_HOME")
	if !ok || geminiHome == "" {
		t.Fatalf("owned home env = %#v", overrides)
	}
	if _, ok := envValue(overrides, "HOME"); ok {
		t.Fatal("owned home changed HOME")
	}
	if _, ok := envValue(overrides, "XDG_CONFIG_HOME"); ok {
		t.Fatal("owned home changed XDG_CONFIG_HOME")
	}
	args := antigravityHomeArgs([]string{"acp", "--gemini_dir", "/old", "--app-data-dir=old", "--", "--gemini-dir", "passthrough"}, overrides)
	expected := []string{"acp", "--gemini-dir", geminiHome, "--app-data-dir", antigravityACPHome, "--", "--gemini-dir", "passthrough"}
	if !reflect.DeepEqual(args, expected) {
		t.Fatalf("owned home args = %#v, want %#v", args, expected)
	}
	if args = antigravityHomeArgs([]string{"acp"}, []string{"GEMINI_HOME=/host/.gemini"}); !reflect.DeepEqual(args, []string{"acp"}) {
		t.Fatalf("unowned home args = %#v", args)
	}
}

func TestOwnedEnterpriseAuthUsesSettingsWithoutACPAuthenticate(t *testing.T) {
	state := &Store{Dir: t.TempDir()}
	h := NewHarness(state)
	defer h.Close()
	config := AntigravityChatAuthConfig{Method: "oauth-business", GCPProject: "project-id", GCPLocation: "us-central1"}
	if err := h.saveAntigravityChatAuth(config); err != nil {
		t.Fatal(err)
	}
	overrides, err := h.antigravityOwnedHomeEnv()
	if err != nil {
		t.Fatal(err)
	}
	geminiHome, _ := envValue(overrides, "GEMINI_HOME")
	settingsHome := filepath.Join(geminiHome, antigravityACPHome)
	if err := os.MkdirAll(settingsHome, 0700); err != nil {
		t.Fatal(err)
	}
	settingsPath := filepath.Join(settingsHome, "settings.json")
	if err := os.WriteFile(settingsPath, []byte(`{"trust":{"workspace":"accepted"},"auth":{"custom":"preserve"},"gcp":{"billing":"preserve"}}`), 0600); err != nil {
		t.Fatal(err)
	}
	env, authMethod, missing, err := h.antigravityChatEnvironment(context.Background(), Provider{}, overrides)
	if err != nil || authMethod != "" || missing != "" {
		t.Fatalf("enterprise environment authMethod=%q missing=%q error=%v", authMethod, missing, err)
	}
	if project, _ := envValue(env, "GOOGLE_CLOUD_PROJECT"); project != config.GCPProject {
		t.Fatalf("enterprise project = %q", project)
	}
	var settings map[string]map[string]json.RawMessage
	data, err := os.ReadFile(settingsPath)
	if err != nil || json.Unmarshal(data, &settings) != nil {
		t.Fatalf("settings = %s, %v", data, err)
	}
	var authType, custom, project, location, billing, trust string
	_ = json.Unmarshal(settings["auth"]["type"], &authType)
	_ = json.Unmarshal(settings["auth"]["custom"], &custom)
	_ = json.Unmarshal(settings["gcp"]["project"], &project)
	_ = json.Unmarshal(settings["gcp"]["location"], &location)
	_ = json.Unmarshal(settings["gcp"]["billing"], &billing)
	_ = json.Unmarshal(settings["trust"]["workspace"], &trust)
	if authType != config.Method || custom != "preserve" || project != config.GCPProject || location != config.GCPLocation || billing != "preserve" || trust != "accepted" {
		t.Fatalf("merged settings = %+v", settings)
	}
}

func TestSelectAntigravityAccountPreservesAndCanRestoreSystemLogin(t *testing.T) {
	root := t.TempDir()
	selected := antigravityCredential("selected@example.com")
	current := antigravityCredential("system@example.com")
	catalog := accounts.Catalog{Accounts: []accounts.Account{{ID: "6d8b1a2e-6ac6-4f4e-a340-4a43c1785e10", Provider: "antigravity", Name: "Selected"}}, Active: map[string]string{}}
	profilePath, _, err := accounts.Path(root, "antigravity", catalog.Accounts[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	credentialPath := filepath.Join(profilePath, ".gemini", "antigravity-cli", "antigravity-oauth-token")
	if err := os.MkdirAll(filepath.Dir(credentialPath), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(credentialPath, selected, 0600); err != nil {
		t.Fatal(err)
	}
	native := &fakeAntigravityNativeStore{credential: antigravityNativeCredential{Contents: current, Store: "fixture"}}
	h := &Harness{store: &Store{Dir: root}, nativeAntigravityCredentials: native}
	rollback, err := h.selectAntigravityNativeAccount(context.Background(), &catalog, catalog.Accounts[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if string(native.credential.Contents) != string(selected) {
		t.Fatal("selected login was not written to the native store")
	}
	if len(catalog.Accounts) != 2 || catalog.Accounts[1].Email != "system@example.com" {
		t.Fatalf("previous system account wasn't preserved: %#v", catalog.Accounts)
	}
	if rollback == nil {
		t.Fatal("selection didn't provide a rollback")
	}
	if err := rollback(); err != nil {
		t.Fatal(err)
	}
	if string(native.credential.Contents) != string(current) || len(catalog.Accounts) != 1 {
		t.Fatal("rollback didn't restore the previous login and catalog")
	}
}

func TestSelectAntigravityAccountRejectsIncompleteProfile(t *testing.T) {
	root := t.TempDir()
	catalog := accounts.Catalog{Accounts: []accounts.Account{{ID: "6d8b1a2e-6ac6-4f4e-a340-4a43c1785e10", Provider: "antigravity", Name: "Empty"}}}
	native := &fakeAntigravityNativeStore{}
	h := &Harness{store: &Store{Dir: root}, nativeAntigravityCredentials: native}
	if _, err := h.selectAntigravityNativeAccount(context.Background(), &catalog, catalog.Accounts[0].ID); err == nil {
		t.Fatal("incomplete profile was selected")
	}
	if len(native.credential.Contents) != 0 {
		t.Fatal("native login changed for incomplete profile")
	}
}

func TestForcedAntigravityFileStoreDoesNotReadHostKeychain(t *testing.T) {
	home := t.TempDir()
	testcli.SetHome(t, home)
	t.Setenv("GEMINI_HOME", filepath.Join(home, ".gemini"))
	t.Setenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true")
	got, err := (&systemAntigravityCredentialStore{}).Read(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.Store != "file" || len(got.Contents) != 0 {
		t.Fatalf("forced file store = %#v", got)
	}
}

func (s *fakeAntigravityNativeStore) Clear(ctx context.Context, expected antigravityNativeCredential) error {
	return s.Write(ctx, nil, expected)
}
