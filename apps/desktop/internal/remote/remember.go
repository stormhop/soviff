package remote

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
)

type Vault interface {
	HasDevices(context.Context, string) bool
	LoadDevices(context.Context, string) (string, error)
	SaveDevices(context.Context, string, string) error
}

type savedDevice struct {
	Key    string      `json:"key"`
	Device device      `json:"device"`
	Push   *pushTarget `json:"push,omitempty"`
}

var errVaultLocked = errors.New("saved devices are unavailable")

func (p *registry) restore() {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	raw, err := p.vault.LoadDevices(ctx, p.vaultScope)
	if err != nil {
		p.vaultLocked = p.vault.HasDevices(ctx, p.vaultScope)
		return
	}
	var records []savedDevice
	if raw == "" || json.Unmarshal([]byte(raw), &records) != nil {
		return
	}
	for _, record := range records {
		d := record.Device
		if record.Key == "" || d.ID == "" || !d.Expires.After(p.now()) || len(p.sessions) >= maxDevices {
			continue
		}
		if d.Project != store.ApplicationScope {
			project, err := p.db.Project(d.Project)
			if err != nil || project.Task != nil {
				continue
			}
		}
		if d.TerminalKey != allTerminals || d.Project != store.ApplicationScope {
			d.Terminal = nil
			d.TerminalKey = ""
			d.Input = false
		}
		ctx, stop := context.WithCancel(context.Background())
		restored := &session{agents: p.agents, streamID: rand.Text(), device: d, ctx: ctx, cancel: stop, saved: d.Last}
		if record.Push != nil {
			restored.push = *record.Push
		}
		p.sessions[record.Key] = restored
	}
}

func (p *registry) saveDevices(exclude string) error {
	if p.vault == nil {
		return nil
	}
	if p.vaultLocked {
		return errVaultLocked
	}
	records := []savedDevice{}
	for key, s := range p.sessions {
		if s.ID != exclude && s.ctx.Err() == nil {
			record := savedDevice{Key: key, Device: s.device}
			if s.push.Endpoint != "" {
				target := s.push
				record.Push = &target
			}
			records = append(records, record)
		}
	}
	raw, err := json.Marshal(records)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	return p.vault.SaveDevices(ctx, p.vaultScope, string(raw))
}
