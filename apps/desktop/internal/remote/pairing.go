package remote

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"rsc.io/qr"
)

const (
	pairTTL       = 10 * time.Minute
	codeTTL       = 3 * time.Minute
	finishTTL     = time.Minute
	sessionTTL    = 30 * 24 * time.Hour
	maxDevices    = 8
	defaultClient = "https://soviff.relayclient.dev"
)

type FileAccess struct {
	Attachments bool   `json:"attachments,omitempty"`
	GitHub      bool   `json:"github,omitempty"`
	GitLab      bool   `json:"gitlab,omitempty"`
	Jira        bool   `json:"jira,omitempty"`
	TerminalKey string `json:"terminalKey,omitempty"`
	Input       bool   `json:"input,omitempty"`
	Files       bool   `json:"files"`
	Edit        bool   `json:"edit"`
	Git         bool   `json:"git"`
	Modes       bool   `json:"modes,omitempty"`
}

type device struct {
	Terminal *TerminalRef `json:"terminal,omitempty"`
	FileAccess
	Connected  bool      `json:"connected"`
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Project    string    `json:"project"`
	Permission string    `json:"permission"`
	Last       time.Time `json:"last"`
	Expires    time.Time `json:"expires"`
	Added      time.Time `json:"added"`
}

type invitation struct {
	Link string `json:"link,omitempty"`
	device
	Image    string `json:"image,omitempty"`
	Code     string `json:"code,omitempty"`
	Approved bool   `json:"approved"`
	secret   string
	ticket   string
}

type session struct {
	commands ledger
	agents   Agents
	streamID string
	device
	ctx     context.Context
	cancel  context.CancelFunc
	sockets int
	saved   time.Time
	push    pushTarget
}

type pairReceipt struct {
	path     string
	previous string
	attempt  string
	response []byte
	next     string
	until    time.Time
}
type pairing struct {
	*registry
	origin string
	client string
}

type registry struct {
	receipts           []pairReceipt
	boot               string
	vault              Vault
	vaultScope         string
	vaultLocked        bool
	changed            func()
	seen               map[[32]byte]time.Time
	agents             Agents
	mu                 sync.Mutex
	db                 *store.Store
	now                func() time.Time
	invite             *invitation
	sessions           map[string]*session
	window             time.Time
	attempts, requests int
	closed             bool
	pushClient         *http.Client
	alertDelay         time.Duration
	stopAlerts         context.CancelFunc
}

func exactOrigin(origin string) bool {
	u, err := url.Parse(origin)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && origin == "https://"+u.Host && !strings.ContainsAny(u.Host, "*%")
}

func newPairing(db *store.Store, origin string) (*pairing, error) {
	if !exactOrigin(origin) {
		return nil, errors.New("remote requires an exact HTTPS origin")
	}
	return newRegistry(db).at(origin, os.Getenv("SOVIFF_REMOTE_CLIENT_ORIGIN"))
}

func newRegistry(db *store.Store) *registry {
	return &registry{boot: rand.Text(), db: db, now: time.Now, sessions: make(map[string]*session), pushClient: pushClient(nil), alertDelay: alertDelay}
}

func (r *registry) at(origin, client string) (*pairing, error) {
	if client == "" || client == "tunnel" {
		client = origin
	}
	if origin != "" && !exactOrigin(origin) || !exactOrigin(client) {
		return nil, errors.New("invalid remote origin")
	}
	return &pairing{registry: r, origin: origin, client: client}, nil
}

func (p *registry) expire(now time.Time) {
	if p.invite != nil && !now.Before(p.invite.Expires) {
		p.invite = nil
	}
	for key, s := range p.sessions {
		if !now.Before(s.Expires) || s.ctx.Err() != nil {
			s.cancel()
			delete(p.sessions, key)
		}
	}
	p.receipts = slices.DeleteFunc(p.receipts, func(entry pairReceipt) bool {
		return !now.Before(entry.until) || p.sessions[entry.next] == nil && (p.invite == nil || p.invite.ticket != entry.next)
	})
}

func (p *registry) announce() {
	if p.changed != nil {
		p.changed()
	}
}

func (p *registry) activeKeys() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expire(p.now())
	keys := []string{}
	if p.closed {
		return keys
	}
	if p.invite != nil {
		keys = append(keys, cmp.Or(p.invite.secret, p.invite.ticket))
	}
	for key := range p.sessions {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

func (p *registry) close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	p.invite = nil
	if p.stopAlerts != nil {
		p.stopAlerts()
	}
	for _, s := range p.sessions {
		s.cancel()
	}
	clear(p.sessions)
	p.receipts = nil
}

func (p *pairing) issue(project string) error {
	if len(p.sessions) >= maxDevices {
		return errDenied
	}
	secret := secretKey()
	link := p.client + "/#v4." + secret
	if p.client != p.origin && p.origin != "" {
		link += "." + base64.RawURLEncoding.EncodeToString([]byte(p.origin))
	}
	code, err := qr.Encode(link, qr.M)
	if err != nil {
		return err
	}
	code.Scale = 6
	p.invite = &invitation{
		device: device{ID: rand.Text(), Project: project, Permission: "read", Expires: p.now().Add(pairTTL)},
		secret: secret, Link: link,
		Image: "data:image/png;base64," + base64.StdEncoding.EncodeToString(code.PNG()),
	}
	return nil
}

func (p *pairing) claim(secret, name string) (string, string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expire(p.now())
	i := p.invite
	if i == nil || i.secret == "" || subtle.ConstantTimeCompare([]byte(secret), []byte(i.secret)) != 1 {
		return "", "", errDenied
	}
	number, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", "", err
	}
	i.secret, i.Image, i.Link = "", "", ""
	i.Expires = p.now().Add(codeTTL)
	i.ticket = secretKey()
	i.Code = fmt.Sprintf("%06d", number)
	i.Name = name
	i.ID = rand.Text()
	return i.ticket, i.Code, nil
}

func (p *pairing) finish(ticket string) (string, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.expire(p.now())
	i := p.invite
	if i == nil || ticket == "" || i.ticket != ticket {
		return "", http.StatusForbidden
	}
	if !i.Approved {
		return "", http.StatusAccepted
	}
	ctx, cancel := context.WithCancel(context.Background())
	i.Last = p.now()
	i.Expires = i.Last.Add(sessionTTL)
	i.Added = i.Last
	key := secretKey()
	p.sessions[key] = &session{agents: p.agents, streamID: rand.Text(), device: i.device, ctx: ctx, cancel: cancel, saved: i.Last}
	p.invite = nil
	if p.saveDevices("") != nil {
		cancel()
		delete(p.sessions, key)
		return "", http.StatusServiceUnavailable
	}
	p.announce()
	return key, http.StatusOK
}

type project struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type panel struct {
	Terminals []TerminalRef `json:"terminals,omitempty"`
	Client    string        `json:"client"`
	State     string        `json:"state"`
	Retrying  bool          `json:"retrying,omitempty"`
	Download  bool          `json:"download,omitempty"`
	Progress  *int          `json:"progress,omitempty"`
	Failure   string        `json:"failure,omitempty"`
	Managed   bool          `json:"managed"`
	Pairable  bool          `json:"pairable"`
	Origin    string        `json:"origin"`
	Projects  []project     `json:"projects"`
	Invite    *invitation   `json:"invite"`
	Devices   []device      `json:"devices"`
}

func (p *pairing) manage(action, id string) (panel, error) {
	return p.manageAccess(action, id, FileAccess{})
}

func (p *pairing) manageAccess(action, id string, access FileAccess) (panel, error) {
	permission := "read"
	switch action {
	case "approve-control", "approve-requests", "approve-both":
		permission = strings.TrimPrefix(action, "approve-")
		action = "approve"
	}
	state := panel{Client: p.client, Origin: p.origin, Projects: []project{}, Devices: []device{}}
	if action == "status" || action == "issue" || action == "approve" {
		state.Projects = append(state.Projects, project{store.ApplicationScope, "Soviff"})
		projects, err := p.db.Projects()
		if err != nil {
			return panel{}, err
		}
		for _, v := range projects {
			if v.Task == nil && v.ID != "" {
				state.Projects = append(state.Projects, project{v.ID, v.DisplayName})
			}
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return panel{}, errDenied
	}
	p.expire(p.now())
	valid := func(id string) bool {
		for _, v := range state.Projects {
			if v.ID == id {
				return true
			}
		}
		return false
	}
	switch action {
	case "status":
	case "issue":
		if !valid(id) {
			return panel{}, errDenied
		}
		if err := p.issue(id); err != nil {
			return panel{}, err
		}
		p.announce()
	case "deny", "approve":
		i := p.invite
		if i == nil || i.ID != id {
			return panel{}, errDenied
		}
		if action == "deny" {
			p.invite = nil
		} else {
			if i.ticket == "" || i.Approved || !valid(i.Project) {
				return panel{}, errDenied
			}
			if permission != "read" && p.agents == nil {
				return panel{}, errDenied
			}
			if access.Attachments && permission != "control" && permission != "both" {
				return panel{}, errDenied
			}
			if access.Modes && permission != "both" {
				return panel{}, errDenied
			}
			i.Terminal = nil
			if access.TerminalKey == allTerminals && i.Project == store.ApplicationScope {
				if _, ok := p.agents.(Terminals); !ok {
					return panel{}, errDenied
				}
			} else if access.TerminalKey != "" {
				terms, err := p.terminals(i.Project)
				if err != nil {
					return panel{}, errDenied
				}
				for _, term := range terms {
					if term.Key == access.TerminalKey {
						i.Terminal = &term
						break
					}
				}
				if i.Terminal == nil {
					return panel{}, errDenied
				}
			} else if access.Input {
				return panel{}, errDenied
			}
			if access.Files {
				if _, ok := p.agents.(WorkspaceService); !ok {
					return panel{}, errDenied
				}
			} else if access.Edit || access.Git {
				return panel{}, errDenied
			}
			i.FileAccess = access
			i.Permission = permission
			i.Approved = true
			i.Expires = p.now().Add(finishTTL)
		}
	case "revoke":
		for key, s := range p.sessions {
			if s.ID == id {
				if p.saveDevices(id) != nil {
					return panel{}, errDenied
				}
				s.cancel()
				delete(p.sessions, key)
			}
		}
	default:
		return panel{}, errDenied
	}
	if p.invite != nil {
		copy := *p.invite
		state.Invite = &copy
		if copy.Code != "" && !copy.Approved {
			state.Terminals, _ = p.terminals(copy.Project)
		}
	}
	for _, s := range p.sessions {
		d := s.device
		d.Connected = s.sockets > 0
		state.Devices = append(state.Devices, d)
	}
	slices.SortFunc(state.Devices, func(a, b device) int { return cmp.Or(a.Added.Compare(b.Added), cmp.Compare(a.ID, b.ID)) })
	return state, nil
}
