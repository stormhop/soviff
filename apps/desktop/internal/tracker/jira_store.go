package tracker

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

const jiraKeychainService = "dev.soviff.app.jira"
const jiraKeychainAccount = "Soviff"

type JiraAccount struct {
	ID          string `json:"id"`
	SiteURL     string `json:"siteUrl"`
	Email       string `json:"email"`
	Token       string `json:"token"`
	DisplayName string `json:"displayName"`
	AccountID   string `json:"accountId"`
	AuthType    string `json:"authType"`
	APIBaseURL  string `json:"apiBaseUrl,omitempty"`
}

type JiraSiteSummary struct {
	ID          string `json:"id"`
	SiteURL     string `json:"siteUrl"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	AccountID   string `json:"accountId"`
	AuthType    string `json:"authType"`
	APIBaseURL  string `json:"apiBaseUrl,omitempty"`
}

type JiraStore struct {
	Sites        []JiraAccount `json:"sites"`
	ActiveSiteID string        `json:"activeSiteId,omitempty"`
}

func (a JiraAccount) Summary() JiraSiteSummary {
	authType := a.AuthType
	if authType == "" {
		authType = "cloud"
	}
	return JiraSiteSummary{
		ID:          a.ID,
		SiteURL:     a.SiteURL,
		Email:       a.Email,
		DisplayName: a.DisplayName,
		AccountID:   a.AccountID,
		AuthType:    authType,
		APIBaseURL:  a.APIBaseURL,
	}
}

func (a JiraAccount) ToAccount() Account {
	return Account{
		Site:     a.SiteURL,
		Email:    a.Email,
		Token:    a.Token,
		AuthType: a.AuthType,
		SiteID:   a.ID,
	}
}

func LoadJiraStore(ctx context.Context) (JiraStore, error) {
	raw, err := DefaultSecretStore.Load(ctx, jiraKeychainService, jiraKeychainAccount)
	if err != nil {
		return JiraStore{Sites: []JiraAccount{}}, err
	}
	return parseJiraStore(raw)
}

func HasJiraStore(ctx context.Context) bool {
	return DefaultSecretStore.Has(ctx, jiraKeychainService, jiraKeychainAccount)
}

func SaveJiraStore(ctx context.Context, store JiraStore) error {
	if len(store.Sites) == 0 {
		err := DefaultSecretStore.Delete(ctx, jiraKeychainService, jiraKeychainAccount)
		if err != nil && !DefaultSecretStore.Has(ctx, jiraKeychainService, jiraKeychainAccount) {
			return nil
		}
		return err
	}
	if store.ActiveSiteID == "" || store.Find(store.ActiveSiteID) == nil {
		store.ActiveSiteID = store.Sites[0].ID
	}
	data, err := json.Marshal(store)
	if err != nil {
		return err
	}
	return DefaultSecretStore.Save(ctx, jiraKeychainService, jiraKeychainAccount, string(data))
}

func (s JiraStore) Find(id string) *JiraAccount {
	for i := range s.Sites {
		if s.Sites[i].ID == id {
			return &s.Sites[i]
		}
	}
	return nil
}

func (s JiraStore) Active() (JiraAccount, bool) {
	if len(s.Sites) == 0 {
		return JiraAccount{}, false
	}
	if s.ActiveSiteID != "" {
		if found := s.Find(s.ActiveSiteID); found != nil {
			return *found, true
		}
	}
	return s.Sites[0], true
}

func (s *JiraStore) Upsert(account JiraAccount) {
	if account.AuthType == "" {
		account.AuthType = "cloud"
	}
	if account.ID == "" {
		account.ID = strings.ToLower(strings.TrimRight(account.SiteURL, "/"))
	}
	for i := range s.Sites {
		if s.Sites[i].ID == account.ID {
			s.Sites[i] = account
			s.ActiveSiteID = account.ID
			return
		}
	}
	s.Sites = append(s.Sites, account)
	s.ActiveSiteID = account.ID
}

func (s *JiraStore) Remove(siteID string) {
	if siteID == "" {
		s.Sites = nil
		s.ActiveSiteID = ""
		return
	}
	filtered := make([]JiraAccount, 0, len(s.Sites))
	for _, site := range s.Sites {
		if site.ID != siteID {
			filtered = append(filtered, site)
		}
	}
	s.Sites = filtered
	if s.ActiveSiteID == siteID {
		s.ActiveSiteID = ""
		if len(s.Sites) > 0 {
			s.ActiveSiteID = s.Sites[0].ID
		}
	}
}

func parseJiraStore(raw string) (JiraStore, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return JiraStore{Sites: []JiraAccount{}}, errors.New("Account is unavailable in Keychain")
	}
	var multi struct {
		Sites        *[]JiraAccount `json:"sites"`
		ActiveSiteID string         `json:"activeSiteId"`
	}
	if err := json.Unmarshal([]byte(trimmed), &multi); err == nil && multi.Sites != nil {
		store := JiraStore{Sites: *multi.Sites, ActiveSiteID: multi.ActiveSiteID}
		if store.Sites == nil {
			store.Sites = []JiraAccount{}
		}
		return store, nil
	}
	var legacy Account
	if err := json.Unmarshal([]byte(trimmed), &legacy); err != nil {
		return JiraStore{Sites: []JiraAccount{}}, err
	}
	if strings.TrimSpace(legacy.Site) == "" && strings.TrimSpace(legacy.Token) == "" {
		return JiraStore{Sites: []JiraAccount{}}, errors.New("Account is unavailable in Keychain")
	}
	authType := legacy.AuthType
	if authType == "" {
		authType = "cloud"
	}
	id := legacy.SiteID
	if id == "" {
		id = strings.ToLower(strings.TrimRight(legacy.Site, "/"))
	}
	site := JiraAccount{
		ID:          id,
		SiteURL:     strings.TrimRight(legacy.Site, "/"),
		Email:       legacy.Email,
		Token:       legacy.Token,
		DisplayName: strings.TrimPrefix(strings.TrimPrefix(strings.TrimRight(legacy.Site, "/"), "https://"), "http://"),
		AuthType:    authType,
	}
	return JiraStore{Sites: []JiraAccount{site}, ActiveSiteID: site.ID}, nil
}
