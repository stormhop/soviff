package jira

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/stormhop/hunklo/apps/desktop/internal/tracker"
)

type Viewer struct {
	AccountID   string `json:"accountId"`
	DisplayName string `json:"displayName"`
	Email       string `json:"email"`
}

var cloudIDPattern = regexp.MustCompile(`^[A-Za-z0-9-]+$`)

func NormalizeSiteURL(raw, authType string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("Enter a Jira site URL")
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "https://" + trimmed
	}
	u, err := url.Parse(strings.TrimRight(trimmed, "/"))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("Enter a valid Jira site URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if authType == "server" {
		if scheme != "https" && scheme != "http" {
			return "", errors.New("Enter an HTTP or HTTPS Jira site URL")
		}
	} else {
		if scheme != "https" {
			return "", errors.New("Enter an HTTPS Jira Cloud site URL")
		}
		if u.Path != "" {
			return "", errors.New("Enter the Jira Cloud site origin without a path")
		}
	}
	u.Scheme = scheme
	u.Host = strings.ToLower(u.Host)
	u.Path = strings.TrimRight(u.Path, "/")
	return u.String(), nil
}

func SiteDisplayName(siteURL string) string {
	u, err := url.Parse(siteURL)
	if err != nil || u.Host == "" {
		return siteURL
	}
	host := u.Hostname()
	if strings.HasSuffix(host, ".atlassian.net") {
		if sub := strings.TrimSuffix(host, ".atlassian.net"); sub != "" {
			return sub
		}
	}
	if u.Path != "" {
		return u.Host + u.Path
	}
	return u.Host
}

func SiteID(siteURL, email, authType string) string {
	base := strings.ToLower(strings.TrimRight(siteURL, "/"))
	if authType == "" {
		authType = "cloud"
	}
	if strings.TrimSpace(email) != "" {
		return authType + ":" + base + ":" + strings.ToLower(strings.TrimSpace(email))
	}
	return authType + ":" + base
}

func endpointLabel(baseURL, path string) string {
	u, err := url.Parse(baseURL + path)
	if err != nil {
		return baseURL + path
	}
	return u.Host + u.Path
}

func describeFailure(err error, endpoint string) string {
	var statusErr *tracker.HTTPStatusError
	if errors.As(err, &statusErr) {
		if statusErr.ScopeMismatch {
			return statusErr.Error()
		}
		status := fmt.Sprintf(" (HTTP %d)", statusErr.StatusCode)
		switch statusErr.StatusCode {
		case http.StatusUnauthorized:
			return fmt.Sprintf("Jira rejected the credential at %s%s. Check the account email, token expiry, and access to this site.", endpoint, status)
		case http.StatusForbidden:
			return fmt.Sprintf("Jira denied access at %s%s. Check account permissions and API token scopes.", endpoint, status)
		default:
			return fmt.Sprintf("Jira could not verify the credential at %s%s. Check the site URL and Jira availability.", endpoint, status)
		}
	}
	var jsonErr *tracker.InvalidJSONError
	if errors.As(err, &jsonErr) {
		return fmt.Sprintf("Jira returned an unexpected account response at %s (HTTP %d). Check that the site URL includes the Jira installation's base path.", endpoint, jsonErr.StatusCode)
	}
	return fmt.Sprintf("Could not reach %s. Check the connection, proxy, and Jira site URL.", endpoint)
}

func ResolveGatewayBaseURL(ctx context.Context, httpClient *http.Client, siteURL string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tenantURL := strings.TrimRight(siteURL, "/") + "/_edge/tenant_info"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, tenantURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Hunklo")
	client := httpClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("Could not resolve a valid Atlassian cloud ID. Check the Jira Cloud site URL and connection.")
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return "", fmt.Errorf("Could not resolve the Atlassian cloud ID at %s (HTTP %d). Check the Jira Cloud site URL.", endpointLabel(siteURL, "/_edge/tenant_info"), res.StatusCode)
	}
	var payload struct {
		CloudID string `json:"cloudId"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&payload); err != nil {
		return "", errors.New("Could not resolve a valid Atlassian cloud ID. Check the Jira Cloud site URL and connection.")
	}
	cloudID := strings.TrimSpace(payload.CloudID)
	if cloudID == "" || !cloudIDPattern.MatchString(cloudID) {
		return "", errors.New("Could not resolve a valid Atlassian cloud ID. Check the Jira Cloud site URL and connection.")
	}
	return "https://api.atlassian.com/ex/jira/" + cloudID, nil
}

func verifyViewer(ctx context.Context, httpClient *http.Client, baseURL, email, token, authType string) (Viewer, error) {
	path := "/rest/api/3/myself"
	if authType == "server" {
		path = "/rest/api/2/myself"
	}
	client := tracker.Client{URL: baseURL, Email: email, Token: token, HTTP: httpClient}
	var raw struct {
		AccountID    string `json:"accountId"`
		Key          string `json:"key"`
		Name         string `json:"name"`
		DisplayName  string `json:"displayName"`
		EmailAddress string `json:"emailAddress"`
	}
	if err := client.Request(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return Viewer{}, err
	}
	accountID := strings.TrimSpace(raw.AccountID)
	if accountID == "" {
		accountID = strings.TrimSpace(raw.Key)
	}
	if accountID == "" {
		accountID = strings.TrimSpace(raw.Name)
	}
	if accountID == "" {
		return Viewer{}, &tracker.InvalidJSONError{StatusCode: http.StatusOK, Endpoint: baseURL + path, Err: errors.New("Jira did not return an account identity.")}
	}
	displayName := strings.TrimSpace(raw.DisplayName)
	if displayName == "" {
		displayName = strings.TrimSpace(raw.Name)
	}
	if displayName == "" {
		displayName = email
	}
	resolvedEmail := strings.TrimSpace(raw.EmailAddress)
	if resolvedEmail == "" {
		resolvedEmail = email
	}
	return Viewer{
		AccountID:   accountID,
		DisplayName: displayName,
		Email:       resolvedEmail,
	}, nil
}

func VerifyCredentials(ctx context.Context, httpClient *http.Client, rawSiteURL, email, token, authType string) (Viewer, string, string, error) {
	if authType != "server" {
		authType = "cloud"
	}
	siteURL, err := NormalizeSiteURL(rawSiteURL, authType)
	if err != nil {
		return Viewer{}, "", "", err
	}
	email = strings.TrimSpace(email)
	token = strings.TrimSpace(token)
	if token == "" {
		return Viewer{}, "", "", errors.New("Enter an API token")
	}
	path := "/rest/api/3/myself"
	if authType == "server" {
		path = "/rest/api/2/myself"
	}
	var siteFailure string
	if email != "" || authType == "server" {
		viewer, err := verifyViewer(ctx, httpClient, siteURL, email, token, authType)
		if err == nil {
			return viewer, siteURL, "", nil
		}
		siteFailure = describeFailure(err, endpointLabel(siteURL, path))
		var statusErr *tracker.HTTPStatusError
		if authType == "server" || !errors.As(err, &statusErr) || statusErr.StatusCode != http.StatusUnauthorized {
			return Viewer{}, "", "", errors.New(siteFailure)
		}
	}
	gatewayURL, err := ResolveGatewayBaseURL(ctx, httpClient, siteURL)
	if err != nil {
		if siteFailure != "" {
			return Viewer{}, "", "", errors.New(siteFailure + " " + err.Error())
		}
		return Viewer{}, "", "", err
	}
	viewer, err := verifyViewer(ctx, httpClient, gatewayURL, email, token, authType)
	if err != nil {
		detail := describeFailure(err, endpointLabel(gatewayURL, path))
		if siteFailure != "" {
			return Viewer{}, "", "", errors.New(siteFailure + " Gateway check: " + detail)
		}
		return Viewer{}, "", "", errors.New(detail)
	}
	return viewer, siteURL, gatewayURL, nil
}
