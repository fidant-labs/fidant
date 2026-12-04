package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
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
	interfere  int
	registered []*model.Command
	rejects    string
	denied     bool
	postFails  bool
	posts      []*model.Post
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
	if options.OldValue != nil && f.interfere > 0 {
		f.interfere--
		var g grant
		_ = json.Unmarshal(f.kv[key], &g)
		g.Links = append(g.Links, strings.Repeat("Z", 22))
		f.kv[key], _ = json.Marshal(g)
	}
	current, ok := f.kv[key]
	if (options.OldValue == nil && ok) || (options.OldValue != nil && string(current) != string(options.OldValue)) {
		return false, nil
	}
	f.kv[key] = value
	f.expiry[key] = options.ExpireInSeconds
	return true, nil
}

func (f *fake) HasPermissionToChannel(user, channel string, permission *model.Permission) bool {
	f.record("HasPermissionToChannel", user, channel, permission.Id)
	if permission != model.PermissionCreatePost {
		f.t.Errorf("checked %s, want create_post", permission.Id)
	}
	return !f.denied
}

func (f *fake) CreatePost(post *model.Post) (*model.Post, *model.AppError) {
	f.record("CreatePost", post)
	if f.postFails {
		return nil, model.NewAppError("CreatePost", "down", nil, "", 500)
	}
	f.posts = append(f.posts, post)
	return post, nil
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
	if want := []string{"ExecuteCommand", "OnActivate", "ServeHTTP"}; !slices.Equal(got, want) {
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

func send(p *Plugin, method, path, user, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if user != "" {
		r.Header.Set("Mattermost-User-Id", user)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(&plugin.Context{}, w, r)
	return w
}

func issued(t *testing.T, f *fake, user string) string {
	t.Helper()
	_, token, _, _ := decodeTarget(t, targetOf(t, run(t, newPlugin(f), user, "town", "/fidant")))
	return token
}

var (
	linkID = strings.Repeat("A", 21) + "Q"
	secret = strings.Repeat("A", 42) + "Q"
)

func TestAPostGoesOutOnceAsTheUserWithTheFixedLine(t *testing.T) {
	for lang, line := range map[string]string{"en": words["en"].Line, "sv": words["sv"].Line} {
		f := newFake(t)
		token := issued(t, f, "alice")
		var g grant
		_ = json.Unmarshal(f.kv[token], &g)
		g.Until -= 20 * 60
		f.kv[token], _ = json.Marshal(g)
		w := send(newPlugin(f), "POST", "/post", "alice", token+"."+lang+"."+linkID+"."+secret)
		if w.Code != 200 || w.Body.String() != words[lang].Posted || w.Header().Get("Content-Type") != "text/plain; charset=utf-8" {
			t.Fatalf("%s: %d %q", lang, w.Code, w.Body)
		}
		want := &model.Post{UserId: "alice", ChannelId: "town", RootId: "root", Message: line + "\nhttps://fidant.se/r/" + linkID + "#" + secret}
		if len(f.posts) != 1 || !reflect.DeepEqual(f.posts[0], want) {
			t.Errorf("%s: posted %v, want %v", lang, f.posts, want.Message)
		}
		g = grant{}
		_ = json.Unmarshal(f.kv[token], &g)
		if !slices.Equal(g.Links, []string{linkID}) || f.expiry[token] < 10*60-5 || f.expiry[token] > 10*60 {
			t.Errorf("%s: stored %s for %ds", lang, f.kv[token], f.expiry[token])
		}
		if w := send(newPlugin(f), "POST", "/post", "alice", token+"."+lang+"."+linkID+"."+secret); w.Code != 409 || w.Body.String() != words[lang].Again || len(f.posts) != 1 {
			t.Errorf("%s: the same link again got %d %q", lang, w.Code, w.Body)
		}
	}
}

func TestTheM1VectorsMessages(t *testing.T) {
	for name, v := range vectors(t) {
		f := newFake(t)
		f.kv[v.Token], _ = json.Marshal(grant{User: "alice", Channel: "town", Until: time.Now().Unix() + 60, Links: []string{}})
		w := send(newPlugin(f), "POST", "/post", "alice", v.Fragment)
		if w.Code != 200 || len(f.posts) != 1 || f.posts[0].Message != v.Message {
			t.Errorf("%s: %d, posted %+v, want %q", name, w.Code, f.posts, v.Message)
		}
	}
}

func TestATokenPostsAfterARestart(t *testing.T) {
	f := newFake(t)
	token := issued(t, f, "alice")
	if w := send(newPlugin(f), "POST", "/post", "alice", token+".en."+linkID+"."+secret); w.Code != 200 || len(f.posts) != 1 {
		t.Fatalf("a new Plugin on the same store got %d", w.Code)
	}
}

func TestALostCompareAndSetIsRetried(t *testing.T) {
	f := newFake(t)
	token := issued(t, f, "alice")
	f.interfere = 2
	if w := send(newPlugin(f), "POST", "/post", "alice", token+".en."+linkID+"."+secret); w.Code != 200 || len(f.posts) != 1 {
		t.Fatalf("after two lost writes got %d", w.Code)
	}
	var g grant
	_ = json.Unmarshal(f.kv[token], &g)
	if z := strings.Repeat("Z", 22); !slices.Equal(g.Links, []string{z, z, linkID}) {
		t.Errorf("links %v", g.Links)
	}

	f = newFake(t)
	token = issued(t, f, "alice")
	f.interfere = 3
	w := send(newPlugin(f), "POST", "/post", "alice", token+".sv."+linkID+"."+secret)
	if w.Code != 500 || w.Body.String() != words["sv"].Failed || len(f.posts) != 0 {
		t.Errorf("after three lost writes got %d %q and %d posts", w.Code, w.Body, len(f.posts))
	}
}

func TestAFailedPostStillCounts(t *testing.T) {
	f := newFake(t)
	token := issued(t, f, "alice")
	f.postFails = true
	body := token + ".en." + linkID + "." + secret
	if w := send(newPlugin(f), "POST", "/post", "alice", body); w.Code != 500 || w.Body.String() != words["en"].Failed {
		t.Fatalf("got %d %q", w.Code, w.Body)
	}
	f.postFails = false
	if w := send(newPlugin(f), "POST", "/post", "alice", body); w.Code != 409 || len(f.posts) != 0 {
		t.Errorf("the link again got %d", w.Code)
	}
}

func TestEveryRefusalWritesNothing(t *testing.T) {
	good := func(token string) string { return token + ".sv." + linkID + "." + secret }
	links := func(n int) []string {
		out := []string{}
		for i := range n {
			out = append(out, strings.Repeat(string(rune('B'+i)), 21)+"A")
		}
		return out
	}
	for _, c := range []struct {
		name, user, lang string
		body             func(token string) string
		row              func(g *grant)
		denied, kvFails  bool
		status           int
		text             func(t texts) string
	}{
		{name: "no user", lang: "sv", body: good, status: 401, text: func(t texts) string { return t.SignIn }},
		{name: "another user", user: "bertil", lang: "sv", body: good, status: 410, text: func(t texts) string { return t.Gone }},
		{name: "unknown token", user: "alice", lang: "sv", body: func(string) string { return good(strings.Repeat("B", 26)) }, status: 410, text: func(t texts) string { return t.Gone }},
		{name: "expired", user: "alice", lang: "sv", body: good, row: func(g *grant) { g.Until = time.Now().Unix() }, status: 410, text: func(t texts) string { return t.Gone }},
		{name: "a sixth post", user: "alice", lang: "sv", body: good, row: func(g *grant) { g.Links = links(5) }, status: 429, text: func(t texts) string { return t.Over }},
		{name: "already posted", user: "alice", lang: "en", body: func(token string) string { return token + ".en." + linkID + "." + secret }, row: func(g *grant) { g.Links = append(links(4), linkID) }, status: 409, text: func(t texts) string { return t.Again }},
		{name: "no permission", user: "alice", lang: "sv", body: good, denied: true, status: 403, text: func(t texts) string { return t.Denied }},
		{name: "store down", user: "alice", lang: "en", body: func(token string) string { return token + ".en." + linkID + "." + secret }, kvFails: true, status: 500, text: func(t texts) string { return t.Failed }},
		{name: "empty", user: "alice", lang: "en", body: func(string) string { return "" }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "another language", user: "alice", lang: "en", body: func(token string) string { return token + ".de." + linkID + "." + secret }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a lowercase token", user: "alice", lang: "sv", body: func(token string) string { return good(strings.ToLower(token)) }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a short token", user: "alice", lang: "sv", body: func(token string) string { return good(token[1:]) }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a short link ID", user: "alice", lang: "sv", body: func(token string) string { return token + ".sv." + linkID[1:] + "." + secret }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a long secret", user: "alice", lang: "sv", body: func(token string) string { return good(token) + "A" }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a link ID that isn't canonical", user: "alice", lang: "sv", body: func(token string) string { return token + ".sv." + linkID[:21] + "B." + secret }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a secret that isn't canonical", user: "alice", lang: "sv", body: func(token string) string { return token + ".sv." + linkID + "." + secret[:42] + "B" }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "an extra field", user: "alice", lang: "sv", body: func(token string) string { return good(token) + ".x" }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a line break", user: "alice", lang: "sv", body: func(token string) string { return good(token) + "\n" }, status: 400, text: func(t texts) string { return t.Bad }},
		{name: "a whole link", user: "alice", lang: "en", body: func(token string) string { return token + ".en.https://evil.example/r/" + linkID + "#" + secret }, status: 400, text: func(t texts) string { return t.Bad }},
	} {
		f := newFake(t)
		token := issued(t, f, "alice")
		if c.row != nil {
			var g grant
			_ = json.Unmarshal(f.kv[token], &g)
			c.row(&g)
			f.kv[token], _ = json.Marshal(g)
		}
		before := maps.Clone(f.kv)
		f.denied, f.kvFails = c.denied, c.kvFails
		w := send(newPlugin(f), "POST", "/post", c.user, c.body(token))
		if w.Code != c.status || w.Body.String() != c.text(words[c.lang]) {
			t.Errorf("%s: %d %q, want %d %q", c.name, w.Code, w.Body, c.status, c.text(words[c.lang]))
		}
		if !maps.EqualFunc(before, f.kv, func(a, b []byte) bool { return string(a) == string(b) }) || len(f.posts) != 0 {
			t.Errorf("%s: wrote %d rows and %d posts", c.name, len(f.kv), len(f.posts))
		}
	}
}

type endless struct{ read int }

func (e *endless) Read(p []byte) (int, error) {
	if e.read > 1<<20 {
		return 0, io.EOF
	}
	for i := range p {
		p[i] = 'A'
	}
	e.read += len(p)
	return len(p), nil
}

func TestTheBodyIsReadOnlyUpToItsCap(t *testing.T) {
	f := newFake(t)
	body := &endless{}
	r := httptest.NewRequest("POST", "/post", body)
	r.Header.Set("Mattermost-User-Id", "alice")
	w := httptest.NewRecorder()
	newPlugin(f).ServeHTTP(&plugin.Context{}, w, r)
	if w.Code != 400 || body.read > maxBody+1 || len(f.calls) != 0 {
		t.Errorf("got %d after reading %d bytes", w.Code, body.read)
	}
}

func TestOnlyPostToPostIsServed(t *testing.T) {
	f := newFake(t)
	for _, c := range []struct {
		method, path string
		status       int
	}{
		{"GET", "/", 404}, {"POST", "/post/", 404}, {"GET", "/post.js", 404}, {"POST", "/Post", 404},
		{"PUT", "/post", 405}, {"DELETE", "/post", 405}, {"HEAD", "/post", 405},
	} {
		w := send(newPlugin(f), c.method, c.path, "alice", "")
		if w.Code != c.status || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Errorf("%s %s: %d with %v", c.method, c.path, w.Code, w.Header())
		}
		if c.status == 405 && w.Header().Get("Allow") != "GET, POST" {
			t.Errorf("%s %s: Allow %q", c.method, c.path, w.Header().Get("Allow"))
		}
	}
	if len(f.calls) != 0 {
		t.Errorf("calls %v", f.calls)
	}
}

func TestThePageAllowsOnlyItsOwnScript(t *testing.T) {
	f := newFake(t)
	w := send(newPlugin(f), "GET", "/post", "", "")
	script, err := os.ReadFile("page.js")
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(script)
	want := http.Header{
		"Content-Security-Policy": {"default-src 'none'; script-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"},
		"Referrer-Policy":         {"no-referrer"},
		"Cache-Control":           {"no-store"},
		"X-Content-Type-Options":  {"nosniff"},
		"Content-Type":            {"text/html; charset=utf-8"},
	}
	if w.Code != 200 || !reflect.DeepEqual(w.Header(), want) {
		t.Errorf("%d with %v, want %v", w.Code, w.Header(), want)
	}
	body := w.Body.String()
	if !strings.Contains(body, "<script>"+string(script)+"</script>") || strings.Count(body, "<script") != 1 {
		t.Errorf("page %q doesn't hold page.js as its one script", body)
	}
	if len(f.calls) != 0 {
		t.Errorf("serving the page called %v", f.calls)
	}
}
