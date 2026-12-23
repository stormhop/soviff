package main

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"os"

	"github.com/tc-hib/winres"
)

const (
	iconPath = "packaging/icon.ico"
	iconID   = winres.ID(3)
)

var objects = map[string]winres.Arch{
	"rsrc_windows_amd64.syso": winres.ArchAMD64,
	"rsrc_windows_arm64.syso": winres.ArchARM64,
}

func buildObject(ico []byte, arch winres.Arch) ([]byte, error) {
	icon, err := winres.LoadICO(bytes.NewReader(ico))
	if err != nil {
		return nil, err
	}
	resources := winres.ResourceSet{}
	if err := resources.SetIcon(iconID, icon); err != nil {
		return nil, err
	}
	var object bytes.Buffer
	if err := resources.WriteObject(&object, arch); err != nil {
		return nil, err
	}
	return object.Bytes(), nil
}

func checkExecutable(exe io.ReadSeeker, ico []byte) error {
	want, err := winres.LoadICO(bytes.NewReader(ico))
	if err != nil {
		return err
	}
	resources, err := winres.LoadFromEXE(exe)
	if err != nil {
		return fmt.Errorf("read resources: %w", err)
	}
	got, err := resources.GetIcon(iconID)
	if err != nil {
		return fmt.Errorf("read icon %d: %w", iconID, err)
	}
	var wantICO, gotICO bytes.Buffer
	if err := want.SaveICO(&wantICO); err != nil {
		return err
	}
	if err := got.SaveICO(&gotICO); err != nil {
		return err
	}
	if !bytes.Equal(wantICO.Bytes(), gotICO.Bytes()) {
		return fmt.Errorf("embedded icon differs from %s", iconPath)
	}
	return nil
}

func run(args []string) error {
	ico, err := os.ReadFile(iconPath)
	if err != nil {
		return err
	}
	if len(args) == 2 && args[0] == "check" {
		exe, err := os.Open(args[1])
		if err != nil {
			return err
		}
		defer exe.Close()
		return checkExecutable(exe, ico)
	}
	if len(args) != 0 {
		return fmt.Errorf("usage: resources [check <file.exe>]")
	}
	for name, arch := range objects {
		object, err := buildObject(ico, arch)
		if err != nil {
			return err
		}
		if err := os.WriteFile(name, object, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func main() {
	log.SetFlags(0)
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}
