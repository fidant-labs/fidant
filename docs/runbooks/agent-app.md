# The agent App's keys

`docs/decisions/0088-agents-act-as-a-github-app.md` holds the decision that agents act on GitHub as the App `fidant-agent`, and how the App was made. A maintainer runs the steps below in their own terminal, never in a Claude Code session. The steps in GitHub's settings need an owner of the organization `fidant-labs`. The App's page is https://github.com/organizations/fidant-labs/settings/apps/fidant-agent.

Each maintainer's laptop holds a key of its own. GitHub keeps only the public half. The private half is never in a tracked file, Linear or a pull request, and is never printed.

## Setting up a laptop's key

1. On the App's page, under Private keys, generate a private key. The browser saves a `.pem` file. In the terminal, set `pem` to its path.
2. Store the key and delete the file. The command deletes the file only once it holds a key and the stored key matches it. `fp` alone can't tell: for a file without a key it prints the digest of empty input, so the command first checks the file with `openssl pkey`.
   - macOS: `fp() { openssl rsa -pubout -outform DER 2>/dev/null | openssl sha256 -binary | openssl base64; } && openssl pkey -noout -in "$pem" 2>/dev/null && printf 'add-generic-password -U -s fidant-agent -a private-key -w %s\n' "$(base64 -i "$pem")" | security -i && [ "$(security find-generic-password -s fidant-agent -a private-key -w | base64 -d | fp)" = "$(fp < "$pem")" ] && rm "$pem" && echo stored` must print `stored`. `printf` is a shell builtin, so the key is in no process's command line. The key is now in the login Keychain, in base64.
   - Linux: `fp() { openssl rsa -pubout -outform DER 2>/dev/null | openssl sha256 -binary | openssl base64; } && openssl pkey -noout -in "$pem" 2>/dev/null && install -d -m 700 ~/.config/fidant-agent && install -m 600 "$pem" ~/.config/fidant-agent/private-key.pem && [ "$(fp < ~/.config/fidant-agent/private-key.pem)" = "$(fp < "$pem")" ] && rm "$pem" && echo stored` must print `stored`, and `stat -c '%a' ~/.config/fidant-agent ~/.config/fidant-agent/private-key.pem` must print `700` and `600` on two lines.
3. In the same terminal, where step 2 defined `fp`, print the stored key's fingerprint: `security find-generic-password -s fidant-agent -a private-key -w | base64 -d | fp` on macOS, `fp < ~/.config/fidant-agent/private-key.pem` on Linux. It is the fingerprint of the public half (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps). It must equal the value after `SHA256:` next to that key on the App's page, and the page must list exactly one key for each maintainer who has run these steps. During a leak, the old key is still listed until it is deleted.
4. Restart Claude Code. A new session's context must say `This session acts on GitHub as fidant-agent[bot] (0088).` When the session acts as its maintainer instead, the context says why.

## If a key leaks

Whoever holds a key can open, push to and merge pull requests as the App.

1. Suspend the App's installation: in the organization's settings, under GitHub Apps, `fidant-agent`, Configure. This stops every token the App minted, the other laptop's too: a suspended App "cannot access resources owned by that installation account" (https://docs.github.com/en/apps/maintaining-github-apps/suspending-a-github-app-installation).
2. Delete the key on the App's page, under Private keys. GitHub won't delete an App's only key until a new one exists (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps), so with one key left, generate a new one first.
3. Read the branches, pull requests and runs for actions nobody asked for.
4. Keep the installation suspended until an hour after the key was deleted. Tokens the leaked key minted stay good for up to an hour, and no GitHub page says that unsuspending leaves them refused.

## Taking the App back

1. Uninstall and delete the App in the organization's settings. Then `gh api 'orgs/fidant-labs/installations?per_page=100' --jq '[.installations[] | select(.app_slug == "fidant-agent")] | length'` must print `0`.
2. On each laptop, delete the key:
   - macOS: `security delete-generic-password -s fidant-agent -a private-key`, after which `security find-generic-password -s fidant-agent -a private-key 2>&1 >/dev/null | grep -q 'could not be found' && echo gone` must print `gone`.
   - Linux: `rm -r ~/.config/fidant-agent`, after which `[ -e ~/.config/fidant-agent ] || echo gone` must print `gone`.
3. On each laptop, delete the kept token with `rm -r ~/.cache/fidant-agent`, after which `[ -e ~/.cache/fidant-agent ] || echo gone` must print `gone`.
4. On each laptop, restart Claude Code. A later session then finds no key and acts as its maintainer.
5. Revert FID-187's second pull request, #479.

To take back one laptop only, first find which key on the App's page is that laptop's: run the `fp() { openssl rsa -pubout -outform DER 2>/dev/null | openssl sha256 -binary | openssl base64; }` definition that starts the command in step 2 of "Setting up a laptop's key", then print and compare the fingerprint as its step 3 says. Then run steps 2 to 4 above on that laptop, and delete its key on the App's page. The App and the other laptops stay as they are.
