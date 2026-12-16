package api

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/accounts"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

type antigravityNativeCredential struct {
	Contents []byte
	Store    string
}

type invalidAntigravityLoginError string

func (e invalidAntigravityLoginError) Error() string { return string(e) }

type antigravityNativeCredentialStore interface {
	Read(context.Context) (antigravityNativeCredential, error)
	Write(context.Context, []byte, antigravityNativeCredential) error
	Clear(context.Context, antigravityNativeCredential) error
}

type systemAntigravityCredentialStore struct {
	mu sync.Mutex
}

func restoreNativeAntigravityCredential(ctx context.Context, store antigravityNativeCredentialStore, previous, current antigravityNativeCredential) error {
	if len(previous.Contents) == 0 {
		return store.Clear(context.WithoutCancel(ctx), current)
	}
	return store.Write(context.WithoutCancel(ctx), previous.Contents, current)
}

var systemAntigravityCredentials antigravityNativeCredentialStore = &systemAntigravityCredentialStore{}

func nativeAntigravityCredentialStore() antigravityNativeCredentialStore {
	return systemAntigravityCredentials
}

func (h *Harness) antigravityNativeCredentialStore() antigravityNativeCredentialStore {
	if h.nativeAntigravityCredentials != nil {
		return h.nativeAntigravityCredentials
	}
	return nativeAntigravityCredentialStore()
}

func base64Encode(value []byte) string {
	return base64.StdEncoding.EncodeToString(value)
}

func base64Decode(value string) ([]byte, error) {
	return base64.StdEncoding.DecodeString(value)
}

func hexDecode(value string) ([]byte, error) {
	return hex.DecodeString(value)
}

func (s *systemAntigravityCredentialStore) Read(ctx context.Context) (antigravityNativeCredential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read(ctx)
}

func (s *systemAntigravityCredentialStore) Write(ctx context.Context, contents []byte, expected antigravityNativeCredential) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.read(ctx)
	if err != nil {
		return err
	}
	if current.Store != expected.Store || string(current.Contents) != string(expected.Contents) {
		return errors.New("The system Antigravity login changed. Refresh account settings and try again.")
	}
	store := expected.Store
	if store == "" {
		store = s.defaultStore()
	}
	switch store {
	case "mac-keychain":
		return s.writeMacOS(ctx, contents)
	case "linux-keyring":
		return s.writeLinux(ctx, contents)
	case "file":
		return s.writeFile(contents, expected)
	default:
		return errors.New("Native Antigravity account switching is unavailable on this system")
	}
}

func (s *systemAntigravityCredentialStore) Clear(ctx context.Context, expected antigravityNativeCredential) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.read(ctx)
	if err != nil {
		return err
	}
	if current.Store != expected.Store || string(current.Contents) != string(expected.Contents) {
		return errors.New("The system Antigravity login changed. Refresh account settings and try again.")
	}
	switch expected.Store {
	case "mac-keychain":
		clearCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(clearCtx, "/usr/bin/security", "delete-generic-password", "-s", "gemini", "-a", "antigravity")
		if output, err := cmd.CombinedOutput(); err != nil && exitCode(err) != 44 {
			_ = output
			return errors.New("The macOS Antigravity Keychain entry could not be removed")
		}
	case "linux-keyring":
		binary, err := exec.LookPath("secret-tool")
		if err != nil {
			return errors.New("Antigravity account switching on Linux requires secret-tool")
		}
		clearCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(clearCtx, binary, "clear", "service", "gemini", "username", "antigravity")
		if output, err := cmd.CombinedOutput(); err != nil {
			_ = output
			return errors.New("The Linux Antigravity keyring entry could not be removed")
		}
	case "file":
		path, err := systemAntigravityCredentialPath()
		if err != nil {
			return err
		}
		data, exists, err := readSystemAntigravityFile()
		if err != nil || !exists || string(data) != string(expected.Contents) {
			return errors.New("The system Antigravity login changed. Refresh account settings and try again.")
		}
		if err = os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return errors.New("The system Antigravity account file could not be removed")
		}
	default:
		return errors.New("Native Antigravity account switching is unavailable on this system")
	}
	actual, err := s.read(ctx)
	if err != nil {
		return err
	}
	if len(actual.Contents) > 0 {
		return errors.New("The system Antigravity login could not be cleared")
	}
	return nil
}

func (s *systemAntigravityCredentialStore) read(ctx context.Context) (antigravityNativeCredential, error) {
	if forceAntigravityFileStore() {
		contents, _, err := readSystemAntigravityFile()
		if err != nil {
			return antigravityNativeCredential{}, err
		}
		return antigravityNativeCredential{Contents: contents, Store: "file"}, nil
	}
	switch runtime.GOOS {
	case "darwin":
		return s.readMacOS(ctx)
	case "linux":
		return s.readLinux(ctx)
	default:
		return antigravityNativeCredential{}, errors.New("Native Antigravity account switching is unavailable on this system")
	}
}

func (s *systemAntigravityCredentialStore) defaultStore() string {
	if forceAntigravityFileStore() {
		return "file"
	}
	switch runtime.GOOS {
	case "darwin":
		return "mac-keychain"
	case "linux":
		if linuxSecretServiceAvailable() {
			return "linux-keyring"
		}
		return "file"
	default:
		return ""
	}
}

func forceAntigravityFileStore() bool {
	if runtime.GOOS == "windows" {
		return true
	}
	value := os.Getenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE")
	return strings.EqualFold(value, "true") || value == "1"
}

func (s *systemAntigravityCredentialStore) readMacOS(ctx context.Context) (antigravityNativeCredential, error) {
	if _, err := os.Stat("/usr/bin/security"); err != nil {
		return antigravityNativeCredential{}, errors.New("The macOS Antigravity Keychain is unavailable")
	}
	readCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(readCtx, "/usr/bin/security", "find-generic-password", "-s", "gemini", "-a", "antigravity", "-w")
	data, err := cmd.Output()
	if err == nil {
		return parseMacOSAntigravityCredential(data)
	}
	if readCtx.Err() != nil {
		return antigravityNativeCredential{}, errors.New("The macOS Antigravity Keychain did not respond")
	}
	if exitCode(err) != 44 {
		return antigravityNativeCredential{}, errors.New("The macOS Antigravity Keychain could not be read")
	}
	contents, exists, fileErr := readSystemAntigravityFile()
	if fileErr != nil {
		return antigravityNativeCredential{}, fileErr
	}
	if exists {
		return antigravityNativeCredential{Contents: contents, Store: "file"}, nil
	}
	return antigravityNativeCredential{Store: "mac-keychain"}, nil
}

func parseMacOSAntigravityCredential(data []byte) (antigravityNativeCredential, error) {
	contents := decodeAntigravityKeychainContents(bytesTrimLine(data))
	if !readAntigravityGrant(contents).usable() {
		return antigravityNativeCredential{}, invalidAntigravityLoginError("The macOS Antigravity Keychain entry is invalid")
	}
	return antigravityNativeCredential{Contents: contents, Store: "mac-keychain"}, nil
}

func (s *systemAntigravityCredentialStore) writeMacOS(ctx context.Context, contents []byte) error {
	if !readAntigravityGrant(contents).usable() {
		return errors.New("The selected Antigravity account is invalid")
	}
	encoded := "go-keyring-base64:" + base64Encode(contents)
	if strings.ContainsAny(encoded, "\r\n\"") {
		return errors.New("The selected Antigravity account is invalid")
	}
	input := "add-generic-password -U -s \"gemini\" -a \"antigravity\" -w " + encoded + "\n"
	if len(input) > 4096 {
		return errors.New("The Antigravity login is too large for the macOS Keychain command")
	}
	writeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(writeCtx, "/usr/bin/security", "-i")
	cmd.Stdin = strings.NewReader(input)
	if output, err := cmd.CombinedOutput(); err != nil || writeCtx.Err() != nil {
		_ = output
		return errors.New("The macOS Antigravity Keychain could not be updated")
	}
	actual, err := s.readMacOS(ctx)
	if err != nil || string(actual.Contents) != string(contents) {
		return errors.New("The macOS Antigravity Keychain update could not be verified")
	}
	return nil
}

func (s *systemAntigravityCredentialStore) readLinux(ctx context.Context) (antigravityNativeCredential, error) {
	if linuxSecretServiceAvailable() {
		binary, err := exec.LookPath("secret-tool")
		if err != nil {
			return antigravityNativeCredential{}, errors.New("Antigravity account switching on Linux requires secret-tool")
		}
		readCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(readCtx, binary, "lookup", "service", "gemini", "username", "antigravity")
		data, err := cmd.Output()
		if err == nil {
			contents := bytesTrimLine(data)
			if !readAntigravityGrant(contents).usable() {
				return antigravityNativeCredential{}, errors.New("The Linux Antigravity keyring entry is invalid")
			}
			return antigravityNativeCredential{Contents: contents, Store: "linux-keyring"}, nil
		}
		if readCtx.Err() != nil {
			return antigravityNativeCredential{}, errors.New("The Linux Antigravity keyring did not respond")
		}
		if exitCode(err) != 1 {
			return antigravityNativeCredential{}, errors.New("The Linux Antigravity keyring could not be read")
		}
	}
	contents, exists, err := readSystemAntigravityFile()
	if err != nil {
		return antigravityNativeCredential{}, err
	}
	if exists {
		return antigravityNativeCredential{Contents: contents, Store: "file"}, nil
	}
	store := s.defaultStore()
	return antigravityNativeCredential{Store: store}, nil
}

func (s *systemAntigravityCredentialStore) writeLinux(ctx context.Context, contents []byte) error {
	if !readAntigravityGrant(contents).usable() {
		return errors.New("The selected Antigravity account is invalid")
	}
	binary, err := exec.LookPath("secret-tool")
	if err != nil {
		return errors.New("Antigravity account switching on Linux requires secret-tool")
	}
	if len(contents) > 8191 {
		return errors.New("The selected Antigravity account exceeds the Linux keyring limit")
	}
	writeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(writeCtx, binary, "store", "--label=Password for 'antigravity' on 'gemini'", "service", "gemini", "username", "antigravity")
	cmd.Stdin = strings.NewReader(string(contents))
	if output, err := cmd.CombinedOutput(); err != nil || writeCtx.Err() != nil {
		_ = output
		return errors.New("The Linux Antigravity keyring could not be updated")
	}
	actual, err := s.readLinux(ctx)
	if err != nil || string(actual.Contents) != string(contents) {
		return errors.New("The Linux Antigravity keyring update could not be verified")
	}
	return nil
}

func (s *systemAntigravityCredentialStore) writeFile(contents []byte, expected antigravityNativeCredential) error {
	if !readAntigravityGrant(contents).usable() {
		return errors.New("The selected Antigravity account is invalid")
	}
	path, err := systemAntigravityCredentialPath()
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return errors.New("The system Antigravity account file could not be prepared")
	}
	current, exists, err := readSystemAntigravityFile()
	if err != nil || string(current) != string(expected.Contents) || exists != (len(expected.Contents) > 0) {
		return errors.New("The system Antigravity login changed. Refresh account settings and try again.")
	}
	if err := atomicWritePrivateFile(path, contents); err != nil {
		return errors.New("The system Antigravity account file could not be updated")
	}
	actual, exists, err := readSystemAntigravityFile()
	if err != nil || !exists || string(actual) != string(contents) {
		return errors.New("The system Antigravity account file update could not be verified")
	}
	return nil
}

func linuxSecretServiceAvailable() bool {
	if strings.EqualFold(os.Getenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE"), "true") || os.Getenv("AGY_CLI_FORCE_FILE_TOKEN_STORAGE") == "1" {
		return false
	}
	bus := os.Getenv("DBUS_SESSION_BUS_ADDRESS")
	return bus != "" && bus != "none:" && bus != "disabled:"
}

func systemAntigravityCredentialPath() (string, error) {
	geminiHome := os.Getenv("GEMINI_HOME")
	if geminiHome == "" {
		home := os.Getenv("HOME")
		if home == "" {
			var err error
			home, err = os.UserHomeDir()
			if err != nil {
				return "", errors.New("The system Antigravity home is unavailable")
			}
		}
		geminiHome = filepath.Join(home, ".gemini")
	}
	return filepath.Join(geminiHome, "antigravity-cli", "antigravity-oauth-token"), nil
}

func readSystemAntigravityFile() ([]byte, bool, error) {
	path, err := systemAntigravityCredentialPath()
	if err != nil {
		return nil, false, err
	}
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > 64<<10 || !privateCredential(path, info) {
		return nil, false, errors.New("The system Antigravity account file could not be read safely")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, false, errors.New("The system Antigravity account file is invalid")
	}
	if !readAntigravityGrant(data).usable() {
		return nil, false, invalidAntigravityLoginError("The system Antigravity account file is invalid")
	}
	return data, true, nil
}

func decodeAntigravityKeychainContents(data []byte) []byte {
	value := strings.TrimSpace(string(data))
	if encoded, ok := strings.CutPrefix(value, "go-keyring-base64:"); ok {
		decoded, err := base64Decode(encoded)
		if err == nil {
			return decoded
		}
	}
	if encoded, ok := strings.CutPrefix(value, "go-keyring-encoded:"); ok {
		decoded, err := hexDecode(encoded)
		if err == nil {
			return decoded
		}
	}
	return []byte(value)
}

func bytesTrimLine(value []byte) []byte {
	return []byte(strings.TrimSuffix(strings.TrimSuffix(string(value), "\n"), "\r"))
}

func sameAntigravityGrant(left, right []byte) bool {
	if len(left) == 0 || len(right) == 0 {
		return false
	}
	if string(left) == string(right) {
		return true
	}
	a, b := readAntigravityGrant(left), readAntigravityGrant(right)
	if ai, bi := a.identity(), b.identity(); ai != nil && bi != nil {
		return sameAntigravityIdentity(ai, bi)
	}
	return (a.RefreshToken != "" && a.RefreshToken == b.RefreshToken) || (a.AccessToken != "" && a.AccessToken == b.AccessToken)
}

func sameAntigravityIdentity(left, right *provider.AccountIdentity) bool {
	if left == nil || right == nil {
		return false
	}
	if left.Subject != "" && right.Subject != "" {
		return left.Subject == right.Subject
	}
	return left.Email != "" && right.Email != "" && strings.EqualFold(left.Email, right.Email)
}

func exitCode(err error) int {
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitCode()
	}
	return -1
}

func matchesSavedAntigravityLogin(account accounts.Account, saved, incoming []byte, identity *provider.AccountIdentity) bool {
	if sameAntigravityGrant(saved, incoming) {
		return true
	}
	if stored := parseAntigravityIdentity(saved); stored != nil {
		return sameAntigravityIdentity(identity, stored)
	}
	return readAntigravityGrant(saved).usable() && identity != nil && identity.Subject != "" && account.Subject == identity.Subject
}

func backupAntigravityCredential(catalog *accounts.Catalog, root string, credential []byte, identity *provider.AccountIdentity) (accounts.Account, bool, error) {
	for i := range catalog.Accounts {
		account := &catalog.Accounts[i]
		if account.Provider != "antigravity" {
			continue
		}
		path, _, err := accounts.Path(root, "antigravity", account.ID)
		if err != nil {
			continue
		}
		credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
		data, err := os.ReadFile(credentialPath)
		if err == nil && matchesSavedAntigravityLogin(*account, data, credential, identity) {
			if string(data) != string(credential) {
				if err := atomicWritePrivateFile(credentialPath, credential); err != nil {
					return accounts.Account{}, false, errors.New("The current system Antigravity login could not be preserved")
				}
			}
			if identity != nil && identity.Subject != "" {
				account.Email = identity.Email
				account.Subject = identity.Subject
			}
			return *account, false, nil
		}
	}
	name := "Current Google account"
	var email string
	if identity != nil {
		email = identity.Email
		if email != "" {
			name = email
		}
	}
	account, err := catalog.Add(root, "antigravity", name, false)
	if err != nil {
		return accounts.Account{}, false, err
	}
	account.Email = email
	identitySubject := ""
	if identity != nil {
		identitySubject = identity.Subject
	}
	path, _, err := accounts.Path(root, "antigravity", account.ID)
	if err == nil {
		credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
		err = os.MkdirAll(filepath.Dir(credentialPath), 0700)
		if err == nil {
			err = atomicWritePrivateFile(credentialPath, credential)
		}
	}
	if err != nil {
		_ = os.RemoveAll(filepath.Join(root, "antigravity-homes", account.ID))
		return accounts.Account{}, false, errors.New("The current system Antigravity login could not be preserved")
	}
	if len(catalog.Accounts) == 0 || catalog.Accounts[len(catalog.Accounts)-1].ID != account.ID {
		return accounts.Account{}, false, errors.New("The current Antigravity account could not be recorded")
	}
	catalog.Accounts[len(catalog.Accounts)-1].Email = email
	catalog.Accounts[len(catalog.Accounts)-1].Subject = identitySubject
	account = catalog.Accounts[len(catalog.Accounts)-1]
	return account, true, nil
}

func (h *Harness) selectAntigravityNativeAccount(ctx context.Context, catalog *accounts.Catalog, id string) (func() error, error) {
	return h.selectAntigravityNativeAccountWithTokenPreference(ctx, catalog, id, false)
}

func (h *Harness) selectAntigravityNativeAccountWithTokenPreference(ctx context.Context, catalog *accounts.Catalog, id string, preferSelected bool) (func() error, error) {
	if catalog.SystemDefault == nil {
		catalog.SystemDefault = map[string]string{}
	}
	previousDefault, hadPreviousDefault := catalog.SystemDefault["antigravity"]
	var selectedBytes []byte
	if id != "" {
		path, _, err := accounts.Path(h.store.Dir, "antigravity", id)
		if err != nil {
			return nil, err
		}
		selectedBytes, err = os.ReadFile(filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token"))
		if err != nil || !readAntigravityGrant(selectedBytes).usable() {
			return nil, errors.New("The selected Antigravity account has no valid saved login")
		}
	} else {
		systemDefault := catalog.SystemDefault["antigravity"]
		if systemDefault == "" {
			return nil, nil
		}
		if systemDefault != "none" {
			path, _, err := accounts.Path(h.store.Dir, "antigravity", systemDefault)
			if err != nil {
				return nil, errors.New("The saved System default Antigravity login is unavailable")
			}
			selectedBytes, err = os.ReadFile(filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token"))
			if err != nil || !readAntigravityGrant(selectedBytes).usable() {
				return nil, errors.New("The saved System default Antigravity login is unavailable")
			}
		}
	}
	store := h.antigravityNativeCredentialStore()
	current, err := store.Read(ctx)
	if err != nil {
		return nil, err
	}
	sameGrant := sameAntigravityGrant(current.Contents, selectedBytes)
	currentIdentity := parseAntigravityIdentity(current.Contents)
	selectedIdentity := parseAntigravityIdentity(selectedBytes)
	if !sameGrant && len(current.Contents) > 0 {
		if selectedIdentity == nil {
			selectedID := id
			if selectedID == "" {
				selectedID = previousDefault
			}
			for _, account := range catalog.Accounts {
				if account.Provider == "antigravity" && account.ID == selectedID && account.Subject != "" {
					selectedIdentity = &provider.AccountIdentity{Subject: account.Subject, Email: account.Email}
					break
				}
			}
		}
		if currentIdentity == nil && selectedIdentity != nil {
			currentIdentity, _ = readAntigravityGrant(current.Contents).googleIdentity(ctx, h.antigravityUserInfoTransport)
		}
	}
	if sameGrant || sameAntigravityIdentity(currentIdentity, selectedIdentity) {
		if !preferSelected && string(current.Contents) != string(selectedBytes) && id != "" {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", id)
			credentialPath := filepath.Join(path, ".gemini", "antigravity-cli", "antigravity-oauth-token")
			if err := atomicWritePrivateFile(credentialPath, current.Contents); err != nil {
				return nil, errors.New("The refreshed system Antigravity login could not be saved")
			}
			selectedBytes = current.Contents
		}
		if preferSelected {
			if id == "" {
				return nil, errors.New("The selected Antigravity account could not be identified")
			}
			if err := store.Write(ctx, selectedBytes, current); err != nil {
				return nil, err
			}
			after := antigravityNativeCredential{Contents: selectedBytes, Store: current.Store}
			return func() error {
				if err := store.Write(context.WithoutCancel(ctx), current.Contents, after); err != nil {
					return fmt.Errorf("Account selection was saved, but the previous system login could not be restored: %w", err)
				}
				return nil
			}, nil
		}
		if id != "" && catalog.SystemDefault["antigravity"] == "" {
			catalog.SystemDefault["antigravity"] = id
		}
		return nil, nil
	}
	var backup accounts.Account
	addedBackup := false
	if len(current.Contents) > 0 {
		if !readAntigravityGrant(current.Contents).usable() {
			return nil, errors.New("The current system Antigravity login cannot be safely preserved")
		}
		backup, addedBackup, err = backupAntigravityCredential(catalog, h.store.Dir, current.Contents, currentIdentity)
		if err != nil {
			return nil, err
		}
		if id != "" && catalog.SystemDefault["antigravity"] == "" {
			catalog.SystemDefault["antigravity"] = backup.ID
		}
	} else if id != "" && catalog.SystemDefault["antigravity"] == "" {
		catalog.SystemDefault["antigravity"] = "none"
	}
	var after antigravityNativeCredential
	if len(selectedBytes) == 0 {
		err = store.Clear(ctx, current)
	} else {
		err = store.Write(ctx, selectedBytes, current)
	}
	if err != nil {
		if addedBackup {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", backup.ID)
			_ = os.RemoveAll(path)
			catalog.Accounts = slices.DeleteFunc(catalog.Accounts, func(account accounts.Account) bool {
				return account.ID == backup.ID && account.Provider == "antigravity"
			})
		}
		if hadPreviousDefault {
			catalog.SystemDefault["antigravity"] = previousDefault
		} else {
			delete(catalog.SystemDefault, "antigravity")
		}
		return nil, err
	}
	after = antigravityNativeCredential{Contents: selectedBytes, Store: current.Store}
	return func() error {
		var restoreErr error
		if len(current.Contents) == 0 {
			restoreErr = store.Clear(context.WithoutCancel(ctx), after)
		} else {
			restoreErr = store.Write(context.WithoutCancel(ctx), current.Contents, after)
		}
		if restoreErr != nil {
			return fmt.Errorf("Account selection was saved, but the previous system login could not be restored: %w", restoreErr)
		}
		if addedBackup {
			path, _, _ := accounts.Path(h.store.Dir, "antigravity", backup.ID)
			_ = os.RemoveAll(path)
			catalog.Accounts = slices.DeleteFunc(catalog.Accounts, func(account accounts.Account) bool {
				return account.ID == backup.ID && account.Provider == "antigravity"
			})
		}
		if hadPreviousDefault {
			catalog.SystemDefault["antigravity"] = previousDefault
		} else {
			delete(catalog.SystemDefault, "antigravity")
		}
		return nil
	}, nil
}
