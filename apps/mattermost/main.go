package main

import (
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

const (
	origin   = "https://fidant.se"
	life     = 30 * 60
	maxPosts = 5
	maxBody  = 256
)

type texts struct {
	Line    string `json:"line"`
	Secret  string `json:"secret"`
	File    string `json:"file"`
	Warning string `json:"warning"`
	Posted  string `json:"posted"`
	SignIn  string `json:"signIn"`
	Bad     string `json:"bad"`
	Denied  string `json:"denied"`
	Again   string `json:"again"`
	Gone    string `json:"gone"`
	Over    string `json:"over"`
	Failed  string `json:"failed"`
}

//go:embed texts.json
var textsJSON []byte

var words = func() (w map[string]texts) {
	if err := json.Unmarshal(textsJSON, &w); err != nil {
		panic(err)
	}
	return w
}()

//go:embed page.js
var pageJS string

var (
	page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fidant</title><p id="answer" role="status"></p><script>` + pageJS + `</script></html>`
	csp  = "default-src 'none'; script-src 'sha256-" + digest(pageJS) + "'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

func digest(s string) string {
	sum := sha256.Sum256([]byte(s))
	return base64.StdEncoding.EncodeToString(sum[:])
}

var fragment = regexp.MustCompile(`^([A-Z2-7]{26})\.(en|sv)\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$`)

type grant struct {
	User    string   `json:"user"`
	Channel string   `json:"channel"`
	Root    string   `json:"root"`
	Until   int64    `json:"until"`
	Links   []string `json:"links"`
}

type Plugin struct {
	plugin.MattermostPlugin
}

func main() {
	plugin.ClientMain(&Plugin{})
}

func (p *Plugin) OnActivate() error {
	for _, c := range []model.Command{
		{Trigger: "fidant", AutoComplete: true, AutoCompleteDesc: "Share a secret with Fidant"},
		{Trigger: "fidant-secret", AutoComplete: true, AutoCompleteDesc: "Share a secret with Fidant"},
		{Trigger: "fidant-file", AutoComplete: true, AutoCompleteDesc: "Send a file with Fidant"},
	} {
		if err := p.API.RegisterCommand(&c); err != nil {
			return err
		}
	}
	return nil
}

func (p *Plugin) ExecuteCommand(_ *plugin.Context, args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	trigger, _, _ := strings.Cut(args.Command, " ")
	t := words[p.language(args.UserId)]
	lead, address := t.Secret, origin+"/send/secret"
	if strings.EqualFold(trigger, "/fidant-file") {
		lead, address = t.File, origin+"/send/file"
	}
	marker := "chat"
	if target := p.issue(args); target != "" {
		marker += "." + target
	}
	return &model.CommandResponse{
		ResponseType: model.CommandResponseTypeEphemeral,
		Text:         lead + "\n[" + address + "](" + address + "#" + marker + ")\n\n" + t.Warning,
	}, nil
}

func (p *Plugin) language(userID string) string {
	user, err := p.API.GetUser(userID)
	if err == nil && user != nil && (user.Locale == "sv" || strings.HasPrefix(user.Locale, "sv-")) {
		return "sv"
	}
	return "en"
}

func (p *Plugin) issue(args *model.CommandArgs) string {
	config := p.API.GetConfig()
	if config == nil || config.ServiceSettings.SiteURL == nil {
		return ""
	}
	site := strings.TrimRight(*config.ServiceSettings.SiteURL, "/")
	if !strings.HasPrefix(site, "https://") {
		return ""
	}
	channel, err := p.API.GetChannel(args.ChannelId)
	if err != nil || channel == nil {
		return ""
	}
	name := ""
	if channel.Type == model.ChannelTypeOpen || channel.Type == model.ChannelTypePrivate {
		name = channel.Name
	}
	token := rand.Text()
	now := time.Now().Unix()
	value, _ := json.Marshal(grant{User: args.UserId, Channel: args.ChannelId, Root: args.RootId, Until: now + life, Links: []string{}})
	stored, err := p.API.KVSetWithOptions(token, value, model.PluginKVSetOptions{Atomic: true, ExpireInSeconds: life})
	if err != nil || !stored {
		return ""
	}
	return target(site, token, now, name)
}

func target(site, token string, seconds int64, channel string) string {
	payload, _ := json.Marshal([]any{site, token, seconds, channel})
	return "m1." + base64.RawURLEncoding.EncodeToString(payload)
}

func (p *Plugin) ServeHTTP(_ *plugin.Context, w http.ResponseWriter, r *http.Request) {
	header := w.Header()
	header.Set("Content-Security-Policy", csp)
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("Cache-Control", "no-store")
	header.Set("X-Content-Type-Options", "nosniff")
	if r.URL.Path != "/post" {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodGet:
		header.Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, page)
	case http.MethodPost:
		lang, status := p.post(w, r)
		header.Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, answer(words[lang], status))
	default:
		header.Set("Allow", "GET, POST")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
	}
}

func (p *Plugin) post(w http.ResponseWriter, r *http.Request) (string, int) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	lang := "en"
	if parts := strings.SplitN(string(body), ".", 3); len(parts) > 1 && parts[1] == "sv" {
		lang = "sv"
	}
	m := fragment.FindStringSubmatch(string(body))
	if err != nil || m == nil || !decodes(m[3], 16) || !decodes(m[4], 32) {
		return lang, http.StatusBadRequest
	}
	token, linkID, secret := m[1], m[3], m[4]
	user := r.Header.Get("Mattermost-User-Id")
	if user == "" {
		return lang, http.StatusUnauthorized
	}
	g, status := p.claim(token, user, linkID)
	if status != http.StatusOK {
		return lang, status
	}
	if _, err := p.API.CreatePost(&model.Post{UserId: user, ChannelId: g.Channel, RootId: g.Root, Message: words[lang].Line + "\n" + origin + "/r/" + linkID + "#" + secret}); err != nil {
		return lang, http.StatusInternalServerError
	}
	return lang, http.StatusOK
}

func decodes(s string, size int) bool {
	b, err := base64.RawURLEncoding.Strict().DecodeString(s)
	return err == nil && len(b) == size
}

func (p *Plugin) claim(token, user, linkID string) (grant, int) {
	for range 3 {
		old, err := p.API.KVGet(token)
		if err != nil {
			return grant{}, http.StatusInternalServerError
		}
		var g grant
		if old == nil || json.Unmarshal(old, &g) != nil {
			return grant{}, http.StatusGone
		}
		left := g.Until - time.Now().Unix()
		switch {
		case left < 1 || g.User != user:
			return grant{}, http.StatusGone
		case slices.Contains(g.Links, linkID):
			return grant{}, http.StatusConflict
		case len(g.Links) >= maxPosts:
			return grant{}, http.StatusTooManyRequests
		case !p.API.HasPermissionToChannel(user, g.Channel, model.PermissionCreatePost):
			return grant{}, http.StatusForbidden
		}
		g.Links = append(g.Links, linkID)
		value, _ := json.Marshal(g)
		stored, err := p.API.KVSetWithOptions(token, value, model.PluginKVSetOptions{Atomic: true, OldValue: old, ExpireInSeconds: left})
		if err != nil {
			return grant{}, http.StatusInternalServerError
		}
		if stored {
			return g, http.StatusOK
		}
	}
	return grant{}, http.StatusInternalServerError
}

func answer(t texts, status int) string {
	switch status {
	case http.StatusOK:
		return t.Posted
	case http.StatusBadRequest:
		return t.Bad
	case http.StatusUnauthorized:
		return t.SignIn
	case http.StatusForbidden:
		return t.Denied
	case http.StatusConflict:
		return t.Again
	case http.StatusGone:
		return t.Gone
	case http.StatusTooManyRequests:
		return t.Over
	}
	return t.Failed
}
