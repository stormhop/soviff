//go:build !darwin

package workspaces

import "errors"

func clonePath(src, dst string) error { return errors.ErrUnsupported }
