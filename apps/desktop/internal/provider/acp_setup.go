package provider

import (
	"context"
	"errors"
	"fmt"
	"os"

	acp "github.com/coder/acp-go-sdk"
)

type ACPAuthMethod struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Terminal bool   `json:"terminal,omitempty"`
}

type ACPSetup struct {
	Methods        []ACPAuthMethod
	Models         []string
	NeedsLogin     bool
	TerminalOpened bool
}

type TerminalLogin func(context.Context, string, []string) error

func InspectACP(ctx context.Context, cfg SessionConfig, method string, openTerminal TerminalLogin) (ACPSetup, error) {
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
			result.Methods = append(result.Methods, ACPAuthMethod{ID: id, Name: m.Agent.Name})
			if method != "" && method == id {
				matched = true
				_, err = s.conn.Authenticate(ctx, acp.AuthenticateRequest{MethodId: m.Agent.Id})
			}
		case m.Terminal != nil:
			id := string(m.Terminal.Id)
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
	caps := s.info.AgentCapabilities
	if caps.Auth.Status != nil {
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
	if caps.SessionCapabilities.Options != nil {
		res, callErr := s.conn.UnstableSessionOptions(ctx, acp.UnstableSessionOptionsRequest{Cwd: dir})
		options, err = res.ConfigOptions, callErr
	} else {
		res, callErr := s.conn.NewSession(ctx, acp.NewSessionRequest{Cwd: dir, McpServers: []acp.McpServer{}})
		options, err = res.ConfigOptions, callErr
		if err == nil && caps.SessionCapabilities.Delete != nil {
			_, _ = s.conn.DeleteSession(ctx, acp.DeleteSessionRequest{SessionId: res.SessionId})
		} else if err == nil && caps.SessionCapabilities.Close != nil {
			_, _ = s.conn.CloseSession(ctx, acp.CloseSessionRequest{SessionId: res.SessionId})
		}
	}
	var rpcError *acp.RequestError
	if errors.As(err, &rpcError) {
		if rpcError.Code == -32000 {
			result.NeedsLogin = true
			return result, nil
		}
		return result, fmt.Errorf("ACP provider check: %s", rpcError.Message)
	}
	if err != nil {
		return result, err
	}
	_, result.Models = acpModelOptions(options)
	return result, nil
}
