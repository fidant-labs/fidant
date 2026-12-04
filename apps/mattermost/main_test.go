package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

// fake embeds a nil plugin.API, so a call to any method it doesn't override panics.
type fake struct {
	plugin.API
	t          *testing.T
	site       *string
	users      map[string]*model.User
	channels   map[string]*model.Channel
	kv         map[string][]byte
	expiry     map[string]int64
	kvFails    bool
	registered []*model.Command
	rejects    string
	calls      []string
}

func newFake(t *testing.T) *fake {
	site := "https://chat.example.com/"
	return &fake{
		t:    t,
		site: &site,
		users: map[string]*model.User{
			"alice":  {Id: "alice", Locale: "en"},
			"bertil": {Id: "bertil", Locale: "sv"},
		},
		channels: map[string]*model.Channel{
			"town": {Id: "town", Name: "town-square", Type: model.ChannelTypeOpen},
		},
		kv:     map[string][]byte{},
		expiry: map[string]int64{},
	}
}

func (f *fake) record(call string, args ...any) {
	b, err := json.Marshal(args)
	if err != nil {
		f.t.Fatal(err)
	}
	f.calls = append(f.calls, call+" "+string(b))
}

func (f *fake) GetConfig() *model.Config {
	f.record("GetConfig")
	return &model.Config{ServiceSettings: model.ServiceSettings{SiteURL: f.site}}
}

func (f *fake) GetUser(id string) (*model.User, *model.AppError) {
	f.record("GetUser", id)
	if user, ok := f.users[id]; ok {
		return user, nil
	}
	return nil, model.NewAppError("GetUser", "missing", nil, "", 404)
}

func (f *fake) GetChannel(id string) (*model.Channel, *model.AppError) {
	f.record("GetChannel", id)
	if channel, ok := f.channels[id]; ok {
		return channel, nil
	}
	return nil, model.NewAppError("GetChannel", "missing", nil, "", 404)
}

func (f *fake) RegisterCommand(command *model.Command) error {
	f.record("RegisterCommand", command)
	if command.Trigger == f.rejects {
		return errors.New("taken")
	}
	f.registered = append(f.registered, command)
	return nil
}

func (f *fake) KVGet(key string) ([]byte, *model.AppError) {
	f.record("KVGet", key)
	if f.kvFails {
		return nil, model.NewAppError("KVGet", "down", nil, "", 500)
	}
	return f.kv[key], nil
}

func (f *fake) KVSetWithOptions(key string, value []byte, options model.PluginKVSetOptions) (bool, *model.AppError) {
	f.record("KVSetWithOptions", key, string(value), options)
	if !options.Atomic || options.ExpireInSeconds < 1 || options.ExpireInSeconds > life {
		f.t.Errorf("KVSetWithOptions(%q) with %+v: every write must be atomic and expire within 30 minutes", key, options)
	}
	if f.kvFails {
		return false, model.NewAppError("KVSetWithOptions", "down", nil, "", 500)
	}
	current, ok := f.kv[key]
	if (options.OldValue == nil && ok) || (options.OldValue != nil && string(current) != string(options.OldValue)) {
		return false, nil
	}
	f.kv[key] = value
	f.expiry[key] = options.ExpireInSeconds
	return true, nil
}

func newPlugin(api plugin.API) *Plugin {
	p := &Plugin{}
	p.SetAPI(api)
	return p
}

func run(t *testing.T, p *Plugin, user, channel, command string) string {
	t.Helper()
	response, err := p.ExecuteCommand(&plugin.Context{}, &model.CommandArgs{UserId: user, ChannelId: channel, RootId: "root", Command: command})
	if err != nil {
		t.Fatal(err)
	}
	if response.ResponseType != model.CommandResponseTypeEphemeral {
		t.Fatalf("response type %q, want ephemeral", response.ResponseType)
	}
	return response.Text
}

var replyTarget = regexp.MustCompile(`#chat(\.m1\.[A-Za-z0-9_-]+)?\)`)

func targetOf(t *testing.T, reply string) string {
	t.Helper()
	m := replyTarget.FindStringSubmatch(reply)
	if m == nil {
		t.Fatalf("no #chat link in %q", reply)
	}
	return strings.TrimPrefix(m[1], ".")
}

func decodeTarget(t *testing.T, target string) (site, token string, seconds int64, channel string) {
	t.Helper()
	if !regexp.MustCompile(`^[A-Za-z0-9_.-]+$`).MatchString(target) {
		t.Fatalf("target %q holds a character other than a letter, a digit, -, _ or .", target)
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(strings.TrimPrefix(target, "m1."))
	if err != nil {
		t.Fatal(err)
	}
	var fields []any
	if err := json.Unmarshal(b, &fields); err != nil || len(fields) != 4 {
		t.Fatalf("payload %s is not an array of 4", b)
	}
	return fields[0].(string), fields[1].(string), int64(fields[2].(float64)), fields[3].(string)
}

func TestOnActivateRegistersTheThreeCommands(t *testing.T) {
	f := newFake(t)
	if err := newPlugin(f).OnActivate(); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, c := range f.registered {
		if !c.AutoComplete || c.AutoCompleteDesc == "" || c.AutoCompleteHint != "" || c.AutocompleteData != nil {
			t.Errorf("%q: autocomplete on with a description and no hint, got %+v", c.Trigger, c)
		}
		got = append(got, c.Trigger)
	}
	if want := []string{"fidant", "fidant-secret", "fidant-file"}; !slices.Equal(got, want) {
		t.Errorf("registered %v, want %v", got, want)
	}
}

func TestOnActivateReturnsTheFirstRegisterError(t *testing.T) {
	f := newFake(t)
	f.rejects = "fidant-secret"
	if err := newPlugin(f).OnActivate(); err == nil || err.Error() != "taken" {
		t.Fatalf("got %v, want the error RegisterCommand returned", err)
	}
	if len(f.calls) != 2 {
		t.Errorf("RegisterCommand ran %d times, want it to stop at the error", len(f.calls))
	}
}

func TestTheReplyLinksToTheRightPageInTheUsersLanguage(t *testing.T) {
	secret, file := "https://fidant.se/send/secret", "https://fidant.se/send/file"
	for _, c := range []struct{ user, command, lead, address, warning string }{
		{"alice", "/fidant", "Share a secret with Fidant:", secret, "Never type a secret, a file name or a link after the command."},
		{"alice", "/fidant-secret", "Share a secret with Fidant:", secret, "Never type a secret, a file name or a link after the command."},
		{"alice", "/fidant-file", "Send a file with Fidant:", file, "Never type a secret, a file name or a link after the command."},
		{"alice", "/FIDANT-File", "Send a file with Fidant:", file, "Never type a secret, a file name or a link after the command."},
		{"bertil", "/fidant", "Dela en hemlighet med Fidant:", secret, "Skriv aldrig en hemlighet, ett filnamn eller en länk efter kommandot."},
		{"bertil", "/fidant-secret", "Dela en hemlighet med Fidant:", secret, "Skriv aldrig en hemlighet, ett filnamn eller en länk efter kommandot."},
		{"bertil", "/fidant-file", "Skicka en fil med Fidant:", file, "Skriv aldrig en hemlighet, ett filnamn eller en länk efter kommandot."},
	} {
		f := newFake(t)
		before := time.Now().Unix()
		reply := run(t, newPlugin(f), c.user, "town", c.command)
		after := time.Now().Unix()
		target := targetOf(t, reply)
		if want := c.lead + "\n[" + c.address + "](" + c.address + "#chat." + target + ")\n\n" + c.warning; reply != want {
			t.Errorf("%s %s:\n got %q\nwant %q", c.user, c.command, reply, want)
		}
		site, token, seconds, channel := decodeTarget(t, target)
		if site != "https://chat.example.com" || !regexp.MustCompile(`^[A-Z2-7]{26}$`).MatchString(token) || seconds < before || seconds > after || channel != "town-square" {
			t.Errorf("%s %s: target holds %q %q %d %q", c.user, c.command, site, token, seconds, channel)
		}
		row, _ := json.Marshal(grant{User: c.user, Channel: "town", Root: "root", Until: seconds + life, Links: []string{}})
		if string(f.kv[token]) != string(row) || f.expiry[token] != life || len(f.kv) != 1 {
			t.Errorf("%s %s: stored %q for %ds, want only %s for 1800s", c.user, c.command, f.kv[token], f.expiry[token], row)
		}
	}
}

func TestSwedishGoesOnlyToASwedishLocale(t *testing.T) {
	for locale, want := range map[string]string{"sv": "Dela", "sv-FI": "Dela", "sv-SE": "Dela", "en": "Share", "": "Share", "se": "Share", "svx": "Share", "nb": "Share"} {
		f := newFake(t)
		f.users["alice"].Locale = locale
		if reply := run(t, newPlugin(f), "alice", "town", "/fidant"); !strings.HasPrefix(reply, want) {
			t.Errorf("locale %q: got %q", locale, reply)
		}
	}
	f := newFake(t)
	if reply := run(t, newPlugin(f), "nobody", "town", "/fidant"); !strings.HasPrefix(reply, "Share") {
		t.Errorf("a user GetUser can't find gets %q, want English", reply)
	}
}

func TestNoTargetWithoutAnHTTPSSiteURL(t *testing.T) {
	for _, site := range []string{"", "/", "http://chat.example.com", "https:/", "https:///", "ftp://chat.example.com"} {
		f := newFake(t)
		f.site = &site
		if target := targetOf(t, run(t, newPlugin(f), "alice", "town", "/fidant")); target != "" || len(f.kv) != 0 {
			t.Errorf("SiteURL %q: target %q and %d rows, want #chat alone and nothing stored", site, target, len(f.kv))
		}
	}
	f := newFake(t)
	f.site = nil
	if target := targetOf(t, run(t, newPlugin(f), "alice", "town", "/fidant")); target != "" {
		t.Errorf("no SiteURL: target %q, want #chat alone", target)
	}
}

func TestNoTargetWhenTheTokenIsNotStored(t *testing.T) {
	f := newFake(t)
	f.kvFails = true
	if target := targetOf(t, run(t, newPlugin(f), "alice", "town", "/fidant-file")); target != "" {
		t.Errorf("target %q, want #chat alone", target)
	}
	f = newFake(t)
	if target := targetOf(t, run(t, newPlugin(f), "alice", "elsewhere", "/fidant")); target != "" || len(f.kv) != 0 {
		t.Errorf("a channel GetChannel can't find: target %q, want #chat alone and nothing stored", target)
	}
}

func TestDirectAndGroupMessagesGetNoLabel(t *testing.T) {
	for _, kind := range []model.ChannelType{model.ChannelTypeDirect, model.ChannelTypeGroup, model.ChannelTypeSpace, model.ChannelTypeOpenBoard, model.ChannelTypePrivateBoard, model.ChannelTypePrivate} {
		f := newFake(t)
		f.channels["here"] = &model.Channel{Id: "here", Name: "canary-name", Type: kind}
		_, _, _, channel := decodeTarget(t, targetOf(t, run(t, newPlugin(f), "alice", "here", "/fidant")))
		want := ""
		if kind == model.ChannelTypePrivate {
			want = "canary-name"
		}
		if channel != want {
			t.Errorf("type %q: label %q, want %q", kind, channel, want)
		}
	}
}

func leaks(t *testing.T, f *fake, canary string, outputs ...string) {
	t.Helper()
	for key, value := range f.kv {
		outputs = append(outputs, key, string(value))
	}
	for _, out := range outputs {
		for _, m := range regexp.MustCompile(`m1\.([A-Za-z0-9_-]+)`).FindAllStringSubmatch(out, -1) {
			payload, _ := base64.RawURLEncoding.DecodeString(m[1])
			outputs = append(outputs, string(payload))
		}
	}
	for _, out := range append(outputs, f.calls...) {
		if strings.Contains(out, canary) {
			t.Errorf("%q reached %q", canary, out)
		}
	}
}

func TestNothingTypedAfterTheCommandIsUsed(t *testing.T) {
	for _, command := range []string{
		"/fidant canary-typed",
		"/fidant-secret  canary-typed and more",
		"/fidant-file canary-typed /fidant-file",
		"/fidant https://fidant.se/r/canary-typed#canary-typed",
	} {
		f := newFake(t)
		reply := run(t, newPlugin(f), "alice", "town", command)
		leaks(t, f, "canary-typed", reply)
	}
}

func fill(v any, keep ...string) {
	r := reflect.ValueOf(v).Elem()
	for i := range r.NumField() {
		field, name := r.Field(i), r.Type().Field(i).Name
		if slices.Contains(keep, name) || !field.CanSet() {
			continue
		}
		canary := reflect.ValueOf("canary-record-" + name)
		switch {
		case field.Kind() == reflect.String:
			field.SetString(canary.String())
		case field.Kind() == reflect.Pointer && field.Type().Elem().Kind() == reflect.String:
			p := reflect.New(field.Type().Elem())
			p.Elem().SetString(canary.String())
			field.Set(p)
		case field.Kind() == reflect.Map && field.Type().Key().Kind() == reflect.String && (field.Type().Elem().Kind() == reflect.String || field.Type().Elem().Kind() == reflect.Interface):
			m := reflect.MakeMap(field.Type())
			m.SetMapIndex(canary.Convert(field.Type().Key()), canary.Convert(field.Type().Elem()))
			field.Set(m)
		}
	}
}

func TestOnlyLocaleNameAndTypeAreReadFromTheRecords(t *testing.T) {
	for _, kind := range []model.ChannelType{model.ChannelTypeOpen, model.ChannelTypeDirect} {
		f := newFake(t)
		user := &model.User{Id: "alice", Locale: "sv"}
		fill(user, "Id", "Locale")
		channel := &model.Channel{Id: "town", Name: "town-square", Type: kind}
		fill(channel, "Id", "Name", "Type")
		f.users["alice"], f.channels["town"] = user, channel
		reply := run(t, newPlugin(f), "alice", "town", "/fidant")
		if !strings.HasPrefix(reply, "Dela") {
			t.Errorf("reply %q, want Swedish", reply)
		}
		leaks(t, f, "canary-record", reply)
	}
}

type vector struct {
	Site, Token, Channel, Target, Lang, Link, Fragment, Message string
	Seconds                                                     int64
}

func vectors(t *testing.T) map[string]vector {
	t.Helper()
	b, err := os.ReadFile("testdata/m1.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases map[string]vector
	if err := json.Unmarshal(b, &cases); err != nil || len(cases) != 2 {
		t.Fatalf("testdata/m1.json: %v", err)
	}
	return cases
}

func TestTheM1VectorsTargets(t *testing.T) {
	for name, v := range vectors(t) {
		if got := target(v.Site, v.Token, v.Seconds, v.Channel); got != v.Target {
			t.Errorf("%s: target %q, want %q", name, got, v.Target)
		}
		id, secret, _ := strings.Cut(strings.TrimPrefix(v.Link, "https://fidant.se/r/"), "#")
		if v.Fragment != v.Token+"."+v.Lang+"."+id+"."+secret || v.Message != words[v.Lang].Line+"\n"+v.Link {
			t.Errorf("%s: the fragment or the message doesn't follow from the token, the language and the link", name)
		}
	}
}

func TestBothLanguagesHaveEveryText(t *testing.T) {
	if len(words) != 2 {
		t.Fatalf("texts.json has %d languages, want en and sv", len(words))
	}
	for _, lang := range []string{"en", "sv"} {
		v := reflect.ValueOf(words[lang])
		for i := range v.NumField() {
			if v.Field(i).String() == "" {
				t.Errorf("%s has no %s", lang, v.Type().Field(i).Name)
			}
		}
	}
}

func TestTheManifestHasNoSettingsAndTwoExecutables(t *testing.T) {
	b, err := os.ReadFile("plugin.json")
	if err != nil {
		t.Fatal(err)
	}
	var keys struct {
		All    map[string]json.RawMessage
		Server map[string]json.RawMessage `json:"server"`
	}
	if err := json.Unmarshal(b, &keys.All); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &keys); err != nil {
		t.Fatal(err)
	}
	if got, want := slices.Sorted(maps.Keys(keys.All)), []string{"description", "homepage_url", "id", "min_server_version", "name", "server", "version"}; !slices.Equal(got, want) {
		t.Errorf("plugin.json keys %v, want %v", got, want)
	}
	if got := slices.Sorted(maps.Keys(keys.Server)); !slices.Equal(got, []string{"executables"}) {
		t.Errorf("server keys %v, want only executables", got)
	}
	var manifest model.Manifest
	if err := json.Unmarshal(b, &manifest); err != nil {
		t.Fatal(err)
	}
	if err := manifest.IsValid(); err != nil {
		t.Error(err)
	}
	want := map[string]string{"linux-amd64": "server/dist/plugin-linux-amd64", "linux-arm64": "server/dist/plugin-linux-arm64"}
	if manifest.Id != "se.fidant" || manifest.MinServerVersion != "11.7.0" || manifest.Server == nil || !reflect.DeepEqual(manifest.Server.Executables, want) {
		t.Errorf("manifest %+v", manifest)
	}
}

func TestThePluginImplementsOnlyItsHooks(t *testing.T) {
	base := map[string]bool{}
	for m := range reflect.TypeFor[*plugin.MattermostPlugin]().Methods() {
		base[m.Name] = true
	}
	var got []string
	for m := range reflect.TypeFor[*Plugin]().Methods() {
		if !base[m.Name] {
			got = append(got, m.Name)
		}
	}
	if want := []string{"ExecuteCommand", "OnActivate"}; !slices.Equal(got, want) {
		t.Errorf("methods %v, want %v", got, want)
	}
}

func sources(t *testing.T) []*ast.File {
	t.Helper()
	names, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	var files []*ast.File
	for _, name := range names {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), name, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		files = append(files, file)
	}
	if len(files) == 0 {
		t.Fatal("no source files")
	}
	return files
}

func TestNoNetworkRequestAndNoLogLine(t *testing.T) {
	allowed := []string{
		"crypto/rand", "crypto/sha256", "embed", "encoding/base64", "encoding/json", "io", "net/http", "regexp", "slices", "strings", "time",
		"github.com/mattermost/mattermost/server/public/model", "github.com/mattermost/mattermost/server/public/plugin",
	}
	api := []string{"GetConfig", "GetUser", "GetChannel", "RegisterCommand", "KVGet", "KVSetWithOptions", "HasPermissionToChannel", "CreatePost"}
	client := regexp.MustCompile(`^(Get|Head|Post|PostForm|NewRequest\w*|Client|DefaultClient|Transport|DefaultTransport|RoundTripper|ProxyFromEnvironment)$`)
	for _, file := range sources(t) {
		for _, spec := range file.Imports {
			path := strings.Trim(spec.Path.Value, `"`)
			if !slices.Contains(allowed, path) {
				t.Errorf("imports %s", path)
			}
		}
		ast.Inspect(file, func(n ast.Node) bool {
			s, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if x, ok := s.X.(*ast.Ident); ok && x.Name == "http" && client.MatchString(s.Sel.Name) {
				t.Errorf("uses http.%s", s.Sel.Name)
			}
			if x, ok := s.X.(*ast.SelectorExpr); ok && x.Sel.Name == "API" && !slices.Contains(api, s.Sel.Name) {
				t.Errorf("calls API.%s", s.Sel.Name)
			}
			if strings.HasPrefix(s.Sel.Name, "Log") || s.Sel.Name == "Driver" {
				t.Errorf("uses %s", s.Sel.Name)
			}
			return true
		})
	}
}
