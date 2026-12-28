# Every signaling message

`packages/protocol/src/signaling.ts`. The server reads every field listed here. None carries file content, a file name, type or size, or a key, except `email`. The first `relay` of a request's pairing carries the job's public key, which is not secret (0071).

| Message | Direction | Fields | Path | Sensitive |
| --- | --- | --- | --- | --- |
| `hello` | server → page | `mail` | all | no |
| `host` | sender → server | `links` (IDs), `turn`, `turnLinks` (IDs), `owner` (0215) | all | `owner` is a bearer value, never logged; the rest is not sensitive, and `turn` and `turnLinks` are never logged |
| `join` | recipient → server | `link`, `attempt`, `token` on an emailed link, `wait` from the Request a file page, `fidant request`, `fidant receive` after its accept, or a send link's recipient whose sender left (0074, 0084, 0106, 0146, 0186), `group`, only with `wait` and only from a group request's page or `fidant request --group` (0118, 0128), `closed`, only with `group` and only from the page of a group link that takes no more submissions (0227) | all; `wait` on request, and on failures and refusals; `group` on a group request; `closed` once it stopped collecting | `token` is a bearer value, never logged; `wait`, `group` and `closed` are not sensitive, and never logged |
| `joined` | server → both | `link`, `attempt`, `iceServers`, `turn` | all | TURN credential, never logged |
| `turn-up` | server → both | `link`, `attempt` | all | no; never logged |
| `relay` | page → server → page | `link`, `data` sealed with the signal key; on a request, the job's first `relay` of each pairing is its public key, unsealed (0084) | all | sealed; server can't read it (except on emailed paths and for a link someone pastes after a Slack command); a request's public key is not secret (0071) |
| `refuse` | sender → server | `link`, `attempt`, `reason` | failures and refusals | no; the reason `turn` is never logged |
| `refused` | server → recipient | `reason` | failures and refusals | no |
| `left` | server → sender | `link`; sent when the recipient left, or when the sender stopped hosting a link with a recipient paired | all | no |
| `host-gone` | server → recipient | none | failures and refusals; group request | no |
| `error` | server → page | `code` | failures and refusals | no |
| `path` | sender → server | `link`, `path` | all | no; logged without the link |
| `email` | sender → server | `link`, `to`, `secret`, `from`, `lang` | emailed | **yes: the link's secret, the address and the typed name** |
| `email` | server → sender | `link`, `status`, `mark` | emailed | `mark` is the value, never logged |
| `gate` | recipient ⇄ server | `link`, `mark` / `link`, `to` (masked address) | emailed | `mark`, never logged |
| `send-code` | recipient → server | `link`, `mark` | emailed | `mark`, never logged |
| `code` | recipient ⇄ server | `link`, `code`, `mark` / `link`, `result` | emailed | `code`, never logged |
| `token` | server → recipient | `link`, `token` | emailed | `token`, never logged |
| `resume` | page or CLI → server | `link`, `attempt`, `token` | failures and refusals | `token` is a bearer value, never logged |
| `resume` | server → page or CLI | `link`, `attempt`, `token` (none if refused) | all | `token` is a bearer value, never logged |

On a request, each new pairing (a `joined` with an attempt ID the page hasn't seen) starts with the job's raw public key, 87 base64url characters, unsealed, as the data of its first `relay`, before any sealed signal (`packages/transfer/src/request.ts`). The page tells it apart by its position, never by its length, and holds back the signals after it until the key has made its peer. A repeated `joined` for the same attempt brings no key. The sealed `data` of a `relay` message is a `commit`, an `offer`, an `answer`, an `ice` candidate (each page's first is its version marker, and the only one from the page of a group link that has closed is the closed marker, 0227, which names the latest answer that the page has from that sender, 0236) or, when the relay is added or a dropped route is recovered, a `restart-offer` or a `restart-answer` (`packages/transfer/src/peer-signal.ts`).

A `join` can come again from the socket the server has already bound to that link, with the same attempt ID: the recipient's page sends it when its open connection drops (see "Recovering a dropped route"). The server checks its token again, counts it toward the link's pairings and answers with `joined` to both pages, or with `refused` (`busy`) or `gate`, which leave the binding as it is. So one attempt can get more than one `joined`, each with ICE servers and `turn` made at that moment. The CLI, which can't restart ICE, answers it with `refuse` and `turn` instead, and the recipient's page joins again as a new attempt. Any other `join` on a bound socket gets `error` with `already-joined`. After a takeover, the repeated `join` comes from the socket that took the recipient's side, which the server has bound in the old one's place. Once its data channel is open, the recipient's page ignores `refused` with `busy`, any `refused` after `host-gone`, `gate` and `error`. `refused` with `turn` means, before the channel opens, that the sender allowed the relay, and after it, that the sender asks for a new attempt; both make the page join again by itself (see "Allowing the relay" and "Continuing after a drop").

`resume` goes both ways with the same fields. The server sends it with a token when it arms an attempt and to answer a page's or the CLI's `resume`, and without one to refuse it. The page, or the CLI when it is the sender, sends it first on a new socket, with the token it holds (see "Taking an attempt back on a new socket").

`owner` in `host` is the sender's own random secret, the same in every `host` of one page's or CLI's sender. The server gives a new socket that names it the links that the old one still holds (see "Taking links back on a new socket"). No message carries it back or to anyone else.
