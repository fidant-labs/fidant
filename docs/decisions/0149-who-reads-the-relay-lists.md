# 0149: Who may read and set 0043's lists once a relay proves its name by certificate

- Status: Proposed
- Date: 2026-12-14
- Linear: FID-880
- Features: relay

This record amends 0043 (`0043-relay-share-per-address.md`) and 0139 (`0139-relay-proves-its-name.md`). Neither has built its report yet: FID-395, FID-397, FID-398 and FID-399 wait on this record.

## Context

0043 has each relay box send the server a signed report every minute: its over list, the addresses at or above their share, each as `HMAC-SHA256(match key, address)`, with the match key derived from the relay's secret (0043, Telling the server). The server checks the over list at pairing and leaves the relay out for an address on it (0043, At pairing). It answers a verified report with the exemptions, active lifts included: each entry's range, share and end date. The box keeps that list on disk and applies the shares and hard cuts itself (0043, Exemptions). An exemption names a company's address ranges, which 0043 calls customer data. A lift names the one network address that a request mail gave, kept in plain text for its 7 days (0043, Asking us to lift a limit).

0043 had the box sign the report with `relay.key`, whose public half a maintainer committed to `apps/server/relays.json`. 0139 drops that key from the list, so that a replaced box serves with no hand step, and has the report signed with the key of the certificate that the server's check last read at the relay's name (0139, Replacements, 0043). From then on, whoever can sign a statement can sign a report. 0139, "Who can get a relay's secret", lists them: whoever controls the relay's DNS record in `FidantDns` (`fidant-dns`) or `fidant.se`'s delegation, whoever controls the address the name points at (for a Lightsail relay, `fidant-poc` and its deploy jobs), whoever holds the private key of that certificate (root on the box, coturn's `turnserver` user, a copy of the box's disk), and whoever holds another unexpired certificate for the name that the TLS read reaches. Before 0139 only holders of `relay.key` could sign a report: root on the box, a copy of its disk, and so `fidant-poc`'s deploy jobs through a snapshot (0090, Consequences).

So from FID-395's merge these parties can set the over list, and so keep the relay from addresses they choose while it keeps serving everyone else. From FID-397's merge they can read every exempt company's ranges, and from FID-399's the network addresses that lift requests named. For `fidant-dns`, the delegation, coturn's user and a mis-issued certificate, that is new.

One fact bounds every option. A party that passes the server's check at the relay's name gets the relay's secret: it posts a statement with a `relay.pub` of its own, and the server answers with the secret sealed to that key (0139, What the server answers). coturn holds the secret too, as its `static-auth-secret`. Whatever the box gets with no hand step, these parties get as well, because the server can't tell them from the box: that is the trade 0139 made. And no change may add a hand step to starting a relay box (0139, `AGENTS.md`). What remains to decide is what the box gets.

## Options considered

### A. Accept the trade and say so

Keep 0043 as 0139 amends it: the box signs with the certificate key and gets the whole list of exemptions and lifts. FID-395, FID-397 and FID-399 then name the new readers and writers in 0043, in "Every path and its traces" and "The people and jobs that run Fidant" in `docs/how-fidant-works.md`, and on `/privacy`, as 0139 already asks of them.

- Costs nothing to build beyond the documentation.
- Every party above can read all exempt ranges and every active lift's address, with one forged report, at any time.
- They can set the over list.

### B. Sign the report with an HMAC under a key derived from the relay's secret

The box signs with a key derived from the secret instead of the certificate key, as the issue raised and 0139's review left open.

- Changes nobody's reach: every party above can get the secret (see Context), and coturn holds it already. The set of signers stays the same, and so does who can read and set the lists.
- It moves report signing off the certificate key, so a report never needs a TLS read of its own. The statement check still needs one for the secret.

### C. Answer only about the addresses a report names

The server keeps the lists and never sends them. The box's report names each address at or above 100 GB, by its match hash, with whether the box counts it over. The server answers each named hash with the share and hard cut that apply to that address, or with nothing when none does. The box keeps those answers per hash, on disk and readable only by root, and applies them as it applies the list today. The pairing check needs nothing new, since the box still decides who is over.

- The box never holds a range, a label or a lift's address. It holds a share and a cut only for addresses that have already relayed 100 GB from it, whose plain address it saw anyway.
- A forged report still learns something: whether an address it names is exempt, and its share, but only for addresses it already knows. The server can cap the hashes per report above what a real box sends. A company's ranges no longer leave the server and SSM.
- They can still set the over list.
- An exempt network's first minute over 100 GB counts as over, since the box hasn't had an answer for it yet, so for up to a minute pairing can leave the relay out for it. The box's answers survive an outage of the server, as the list does today, but a network that first crosses 100 GB during an outage gets no exemption until the server answers.
- 0043's text for FID-395, FID-397, FID-398 and FID-399 changes before any of them is built.

### D. Send the lists hashed

The server sends each exempt address or range as match hashes, not in plain text.

- Doesn't help: a keyed hash of an IPv4 address can be reversed by anyone with the key, by trying every address (0043, Telling the server), and every party above can get the key.
- A range turns into one hash per address, so a large range makes a large answer.

### Also weighed: detection on top

Any option can add an alert when one relay's statements verify under two certificate keys, or come with two `relay.pub` keys, within a short time, which a party posting next to the real box would cause. The route keeps and logs nothing today (0139, What the server answers), so the server would keep a digest of the last key per relay in memory. A replacement causes one switch on its own, so the alert has to tell one switch from a back and forth. FID-863 decides on watching Certificate Transparency, which catches a mis-issued certificate but not a party that controls the name or the address. Neither prevents a read; each only tells a person afterwards.
