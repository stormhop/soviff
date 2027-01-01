package api

import (
	"context"

	"github.com/stormhop/soviff/apps/desktop/internal/tracker"
)

const remoteDeviceService = "dev.soviff.remote.devices"

func (a *API) HasDevices(ctx context.Context, origin string) bool {
	return tracker.DefaultSecretStore.Has(ctx, remoteDeviceService, contentHash([]byte(a.Store.Dir+" "+origin)))
}

func (a *API) LoadDevices(ctx context.Context, origin string) (string, error) {
	return tracker.DefaultSecretStore.Load(ctx, remoteDeviceService, contentHash([]byte(a.Store.Dir+" "+origin)))
}

func (a *API) SaveDevices(ctx context.Context, origin, raw string) error {
	return tracker.DefaultSecretStore.Save(ctx, remoteDeviceService, contentHash([]byte(a.Store.Dir+" "+origin)), raw)
}
