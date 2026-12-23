package api

import (
	"io"
	"os"
	"path/filepath"
	"unsafe"

	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"golang.org/x/sys/windows"
)

func privateCredential(path string, _ os.FileInfo) bool {
	d, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return false
	}
	owner, _, err := d.Owner()
	if err != nil || owner == nil || !trustedCredentialSID(owner, user.User.Sid) {
		return false
	}
	acl, _, err := d.DACL()
	if err != nil || acl == nil {
		return false
	}
	for i := uint32(0); i < uint32(acl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if windows.GetAce(acl, i, &ace) != nil {
			return false
		}
		if ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 || ace.Header.AceType == windows.ACCESS_DENIED_ACE_TYPE {
			continue
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			return false
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if !trustedCredentialSID(sid, user.User.Sid) {
			return false
		}
	}
	return true
}

func trustedCredentialSID(sid, user *windows.SID) bool {
	return sid.Equals(user) || sid.IsWellKnown(windows.WinLocalSystemSid) || sid.IsWellKnown(windows.WinBuiltinAdministratorsSid)
}

func makeLoginBrowser(dir string) (string, error) {
	path := filepath.Join(dir, "soviff-login-browser.exe")
	in, err := os.Open(orchestration.Command())
	if err != nil {
		return "", err
	}
	defer in.Close()
	out, err := os.OpenFile(path, os.O_EXCL|os.O_CREATE|os.O_WRONLY, 0700)
	if err != nil {
		return "", err
	}
	_, err = io.Copy(out, in)
	if e := out.Close(); err == nil {
		err = e
	}
	return path, err
}
