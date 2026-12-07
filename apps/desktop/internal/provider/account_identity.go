package provider

import (
	"context"
	"encoding/json"
)

type AccountIdentity struct {
	Email          string `json:"email,omitempty"`
	Subject        string `json:"subject,omitempty"`
	Plan           string `json:"plan,omitempty"`
	OrganizationID string `json:"organizationId,omitempty"`
	Organization   string `json:"organization,omitempty"`
	Method         string `json:"method,omitempty"`
}

func ReadCodexAccount(ctx context.Context, binary string, env []string) *AccountIdentity {
	session, err := openCodexConnection(ctx, SessionConfig{Binary: binary, Env: env}, nil, []string{"app-server"}, true)
	if err != nil {
		return nil
	}
	defer session.Close()
	data, err := session.call(ctx, "account/read", map[string]bool{"refreshToken": false})
	if err != nil {
		return nil
	}
	var response struct {
		Account *struct {
			Email         string `json:"email"`
			Plan          string `json:"planType"`
			WorkspaceName string `json:"workspaceName"`
			Type          string `json:"type"`
		} `json:"account"`
	}
	if json.Unmarshal(data, &response) != nil || response.Account == nil {
		return nil
	}
	account := response.Account
	return &AccountIdentity{Email: account.Email, Plan: account.Plan, Organization: account.WorkspaceName, Method: account.Type}
}
