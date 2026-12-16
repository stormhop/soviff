package tracker

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

type windowsSecrets struct{}

var DefaultSecretStore SecretStore = windowsSecrets{}

func secretPath(service, account string) (string, error) {
	dir, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	name := fmt.Sprintf("%x.bin", sha256.Sum256([]byte(service+"\x00"+account)))
	return filepath.Join(dir, "Soviff", "Secrets", name), nil
}

func protectSecret(data []byte, name string, encrypt bool) ([]byte, error) {
	if len(data) == 0 || len(data) > 16<<20 {
		return nil, errors.New("Invalid secret size")
	}
	salt := sha256.Sum256([]byte(name))
	entropy := windows.DataBlob{Size: uint32(len(salt)), Data: &salt[0]}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	var err error
	if encrypt {
		err = windows.CryptProtectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, fmt.Errorf("Windows Data Protection: %w", err)
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	raw := unsafe.Slice(out.Data, int(out.Size))
	defer clear(raw)
	return append([]byte(nil), raw...), nil
}

func (windowsSecrets) Save(ctx context.Context, service, account, secret string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	path, err := secretPath(service, account)
	if err != nil {
		return err
	}
	data, err := protectSecret([]byte(secret), filepath.Base(path), true)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".secret-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
func (windowsSecrets) Load(ctx context.Context, service, account string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	path, err := secretPath(service, account)
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	data, err := protectSecret(b, filepath.Base(path), false)
	defer clear(data)
	return string(data), err
}
func (windowsSecrets) Has(ctx context.Context, service, account string) bool {
	path, err := secretPath(service, account)
	if err != nil {
		return true
	}
	_, err = os.Stat(path)
	return !os.IsNotExist(err)
}
func (windowsSecrets) Delete(ctx context.Context, service, account string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	path, err := secretPath(service, account)
	if err != nil {
		return err
	}
	err = os.Remove(path)
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
