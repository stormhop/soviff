//go:build !windows

package ports

import (
	"context"

	"github.com/stormhop/soviff/apps/desktop/internal/resources"
)

func ScanOwned(ctx context.Context, root string, _ map[int]resources.Owner, _ string) ([]Port, error) {
	return Scan(ctx, root)
}
