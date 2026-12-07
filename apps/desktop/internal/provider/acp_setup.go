package provider

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	acp "github.com/coder/acp-go-sdk"
	"github.com/stormhop/hunklo/apps/desktop/internal/orchestrator"
)

type ACPAuthMethod struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Terminal bool   `json:"terminal,omitempty"`
}

func accountSignInMethod(id, name string) bool {
	words := strings.NewReplacer("-", "", "_", "", " ", "").Replace(strings.ToLower(id + " " + name))
	return !strings.Contains(words, "apikey") && id != "agent-platform"
}

type ACPModel struct {
	Name          string
	Efforts       []string
	DefaultEffort string
}

type ACPSetup struct {
	ModelOptions   map[string]ACPModel
	DefaultModel   string
	Methods        []ACPAuthMethod
	Models         []string
	NeedsLogin     bool
	TerminalOpened bool
}

type TerminalLogin func(context.Context, string, []string) error

func InspectACP(ctx context.Context, cfg SessionConfig, method string, openTerminal TerminalLogin, models bool) (ACPSetup, error) {
	var result ACPSetup
	dir, err := os.MkdirTemp("", "hunklo-provider-check-")
	if err != nil {
		return result, err
	}
	defer os.RemoveAll(dir)
	cfg.Workspace = dir
	s, err := startACP(ctx, cfg, nil)
	if err != nil {
		return result, err
	}
	defer s.Close()
	matched := false
	for _, m := range s.info.AuthMethods {
		switch {
		case m.Agent != nil:
			id := string(m.Agent.Id)
			if !accountSignInMethod(id, m.Agent.Name) {
				continue
			}
			result.Methods = append(result.Methods, ACPAuthMethod{ID: id, Name: m.Agent.Name})
			if method != "" && method == id {
				matched = true
				_, err = s.conn.Authenticate(ctx, acp.AuthenticateRequest{MethodId: m.Agent.Id})
			}
		case m.Terminal != nil:
			id := string(m.Terminal.Id)
			if !accountSignInMethod(id, m.Terminal.Name) {
				continue
			}
			result.Methods = append(result.Methods, ACPAuthMethod{ID: id, Name: m.Terminal.Name, Terminal: true})
			if method != "" && method == id {
				if openTerminal == nil || len(m.Terminal.Env) != 0 {
					return result, errors.New("Complete sign-in in this agent’s own terminal and check again")
				}
				err = openTerminal(ctx, cfg.Binary, append(append([]string{}, cfg.Args...), m.Terminal.Args...))
				result.TerminalOpened = err == nil
				return result, err
			}
		}
		if err != nil {
			return result, err
		}
	}
	if method != "" && !matched {
		return result, errors.New("Sign-in method is no longer available. Check the provider again")
	}
	if cfg.AuthMethod != "" {
		if err := s.authenticateConfiguredMethod(ctx, cfg.AuthMethod); err != nil {
			return result, err
		}
	}
	caps := s.info.AgentCapabilities
	checkSessions := cfg.Antigravity && caps.SessionCapabilities.List != nil && !models
	if !checkSessions && caps.Auth.Status != nil {
		status, err := s.conn.UnstableAuthStatus(ctx, acp.UnstableAuthStatusRequest{})
		if err != nil {
			return result, err
		}
		if status.State == acp.UnstableAuthStateUnauthenticated {
			result.NeedsLogin = true
			return result, nil
		}
	}
	var options []acp.SessionConfigOption
	if checkSessions {
		_, err = s.conn.ListSessions(ctx, acp.ListSessionsRequest{Cwd: &dir})
	} else if caps.SessionCapabilities.Options != nil && !(cfg.Antigravity && models) {
		res, callErr := s.conn.UnstableSessionOptions(ctx, acp.UnstableSessionOptionsRequest{Cwd: dir})
		options, err = res.ConfigOptions, callErr
	} else {
		res, callErr := s.conn.NewSession(ctx, acp.NewSessionRequest{Cwd: dir, McpServers: []acp.McpServer{}})
		options, err = res.ConfigOptions, callErr
		if err == nil {
			s.id = res.SessionId
			defer func() {
				cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
				defer cancel()
				if caps.SessionCapabilities.Delete != nil {
					_, _ = s.conn.DeleteSession(cleanup, acp.DeleteSessionRequest{SessionId: s.id})
				} else if caps.SessionCapabilities.Close != nil {
					_, _ = s.conn.CloseSession(cleanup, acp.CloseSessionRequest{SessionId: s.id})
				}
			}()
		}
	}
	if errors.Is(normalizeACPAuthError(err), orchestrator.ErrAuthenticationRequired) {
		result.NeedsLogin = true
		return result, nil
	}
	var rpcError *acp.RequestError
	if errors.As(err, &rpcError) {
		return result, fmt.Errorf("ACP provider check: %s", rpcError.Message)
	}
	if err != nil {
		return result, err
	}
	s.inspectModels(ctx, &result, options, cfg.Antigravity && models && s.id != "")
	return result, nil
}
