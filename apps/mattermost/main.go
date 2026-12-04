package main

import (
	"crypto/rand"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

const (
	origin = "https://fidant.se"
	life   = 30 * 60
)

type texts struct {
	Line    string `json:"line"`
	Secret  string `json:"secret"`
	File    string `json:"file"`
	Warning string `json:"warning"`
}

//go:embed texts.json
var textsJSON []byte

var words = func() (w map[string]texts) {
	if err := json.Unmarshal(textsJSON, &w); err != nil {
		panic(err)
	}
	return w
}()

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
