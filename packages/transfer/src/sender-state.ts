// Per-recipient delivery state on the sender, as a pure reducer.
//
// The sender page owns one SenderState. User actions (add, remove) and
// network events (joined, channel-open, ...) go through `update`, which
// returns the next state and a list of effects for the caller to carry out
// (start a peer connection, refuse a joiner, close a connection).
//
// Transitions per recipient (anything not listed is ignored):
//
// | from                           | event          | to         | effect             |
// |--------------------------------|----------------|------------|--------------------|
// | waiting, declined, failed      | joined         | connecting | start              |
// | connecting ... receiving (2)   | joined (3)     | (same)     | restart            |
// | checking ... receiving (8)     | joined (3)     | waiting    | refuse turn or drop, close |
// | connecting ... receiving (2)   | joined         | (same)     | refuse busy        |
// | delivered, or locked           | joined         | (same)     | refuse used        |
// | (its attempt just ended) (4)   | joined         | (same)     | refuse drop        |
// | connecting                     | channel-open   | offered, or checking with check |  |
// | checking                       | checked        | offered    |                    |
// | checking                       | check-differs  | waiting    | refuse drop, close |
// | (any)                          | mismatch       | (same)     |                    |
// | offered                        | accepted       | receiving  |                    |
// | offered                        | declined       | declined   | close              |
// | receiving (11)                 | declined       | failed, locked | close          |
// | receiving                      | declined       | declined   | close              |
// | receiving                      | progress       | receiving  |                    |
// | receiving                      | end-sent       | (same)     |                    |
// | receiving                      | receipt-in (12) | (same)    |                    |
// | receiving                      | receipt(true)  | delivered  | close              |
// | receiving                      | receipt(false) | failed     | close              |
// | connecting ... receiving (2)   | dropped (9)    | waiting    | refuse drop or turn, close |
// | connecting, checking           | timeout        | waiting    | refuse drop, close |
// | connecting (no check), offered (check or 10) | unsendable | failed | refuse drop, close |
// | connecting, offered (10)       | outdated       | failed     | close              |
// | connecting                     | left           | waiting    | close              |
// | connecting (5)                 | server-lost    | waiting    | close              |
// | connecting                     | resume-refused | waiting    | close              |
// | connecting (6)                 | turn-up        | (same)     |                    |
// | connecting (7)                 | stalled        | waiting, asking, or (same) |    |
// | waiting, asking                | allow          | waiting    | host, refuse turn  |
// | waiting, asking                | left, server-lost | waiting |                    |
// | waiting, connecting, checking, declined, failed (not locked) | file-lost | failed, locked | close if connecting or checking |
// | offered, receiving             | file-lost      | (same)     |                    |
// | connecting ... receiving (2)   | path relay (1) | waiting    | refuse drop, close |
// | (its attempt matches)          | path           | (same)     |                    |
// | connecting (11)                | closed         | failed or delivered, locked | close |
// | waiting (11)                   | used-up        | failed, locked |                |
// | declined, failed (11)          | used-up        | (same), locked |                |
// | (not on the list)              | joined         | -          | refuse unknown     |
//
// (1) For the current attempt, when its `joined` said the sender refused the relay.
// (2) connecting, checking, offered or receiving: the active statuses.
// (3) With the attempt ID of the attempt in progress: the server's answer to that recipient joining again.
// (4) With the attempt ID of the recipient's last attempt that ended (`ended`).
// (5) Unless the page holds a resume token for its attempt (`armed`).
// (6) For the current attempt.
// (7) Under `turn` false. With `turn-up` the attempt ends and the sender is asked (effect: close),
//     or with `allowRelay` is answered at once as by `allow` (close, host, refuse turn);
//     without `turn-up` the attempt only notes the stall.
// (8) With `restarts` false: the sender can't restart ICE (the CLI). "turn" from
//     offered or receiving without `check`, else "drop". While connecting such a join restarts as above.
// (9) "turn" with `rejoin`, from offered or receiving without `check`; "drop" otherwise.
// (10) Offered only on a request link (`jobKey`), whose sender waits for the requester's FORM
//      before META (0107).
// (11) Only on a request link (`jobKey`).
// (12) From then on only `receipt` ends the attempt: `dropped`, a join (8) and our relay under (1)
//      no longer do, so a delivery is never shown as interrupted while its route is read (0203).
//
// Rules:
// - A link is used only once the recipient's RECEIPT matches (delivered).
//   Any later join on it is refused with "used" while the page still hosts it.
// - A join while a transfer is in progress (connecting, offered, receiving)
//   is refused with "busy". The server normally refuses a second joiner
//   itself; the sender is the authority either way.
// - A join while a transfer is in progress that carries that transfer's own
//   attempt ID is the same recipient asking again, because its open
//   connection dropped (decision 0031). It is refused nothing and changes
//   nothing but `turn`: the `restart` effect hands its ICE servers to the
//   attempt's peer, which restarts ICE once its channel has opened and ignores
//   them before. After delivery or a lock such a join is refused with "used".
//   After any other end it is refused with "drop" and changes nothing: the
//   join crossed the sender's refusal on the wire and reached a server that had
//   already unbound the attempt, so it paired as a first join, but the
//   recipient's peer for it is gone on this side and starting a new one would
//   only time out, and for a `check` recipient cost one of its CHECK_ATTEMPTS.
//   The reducer remembers only the last ended attempt (`ended`); a new attempt
//   always joins with a new random ID (see receiver-controller.ts), so it starts as usual.
// - A sender that can't restart ICE (the CLI, whose WebRTC library
//   has no ICE restart) says so with `restarts: false` on `joined`. Such a join
//   again once the channel opened ends the attempt as a drop would: back to
//   "waiting", with INTERRUPTED from "receiving", the attempt refused and its
//   connection closed. The refusal's reason is "turn", which asks the
//   recipient's page to join again at once as a new attempt; that attempt
//   continues the file from ACCEPT's offset. A `check` recipient is refused
//   with "drop" instead, because its page doesn't join again on "turn" once
//   the channel opened: a new attempt would need a new safety number, which
//   only the person can start. While connecting the join changes nothing, as
//   for any sender: its peer ignores the restart and the setup timeout ends the
//   attempt. A join again that crossed the "turn" refusal is refused with
//   "drop" through `ended`, as above.
// - `dropped` with `rejoin` is the same sender's own peer failing or closing:
//   from offered or receiving without `check` it refuses with "turn" instead of
//   "drop", so the recipient joins again as a new attempt. From connecting, or
//   for a `check` recipient, it refuses with "drop" as without the flag.
// - A join for a link ID not on the list is refused with "unknown".
// - `left` (the server says the recipient's signaling socket closed) ends an
//   attempt only while it is still connecting. Once the data channel is open
//   the socket no longer matters: the recipient closes it right after sending
//   RECEIPT or DECLINE, so `left` can arrive before that frame is decrypted,
//   and a recipient whose socket drops mid-transfer can still finish. From
//   then on only the peer closing (dropped), a receipt or a decline end it.
// - `dropped` means the sender's peer for the link failed or closed before
//   delivery; `timeout` means its data channel did not open within
//   SETUP_TIMEOUT_MS of the join. Either way the server may still have the
//   joiner bound to the link (a peer can fail while the joiner's socket stays
//   open, and someone who knows a link ID but not its secret can join and then
//   stay silent or send garbage). So the sender also refuses the joiner, which
//   makes the server unbind it and frees the link for the real recipient. The
//   reason is "drop", which tells the recipient the attempt failed and the
//   link still works (see ReceivePage). "busy" is only for a join while a
//   transfer is in progress; the server also sends it for a second joiner.
//   If the joiner already left, the server ignores the refusal. `left` needs
//   no refusal: the joiner is gone.
// - `server-lost` (our own signaling socket dropped) does the same for every
//   connecting recipient, since the server forgot their joins with the socket.
//   Unlike `left` it never sets `noRelay` or `noConnect`: the server dropped, not the relay.
// - A recipient whose current attempt the page holds a resume token for
//   (`armed` in `server-lost`, see armedLinks) is left as it is by
//   `server-lost`: the server holds that attempt, with its email binding, for
//   the page's next socket to take back (decision 0033). If the server refuses
//   that `resume`, or the socket closes before it answers, `resume-refused`
//   does to the recipient what `server-lost` would have done.
// - Every join carries the recipient's attempt ID, and every refusal names the
//   attempt it refuses. A join is refused with its own attempt; `dropped`,
//   `timeout` and `unsendable` refuse the attempt stored when the recipient
//   started connecting. The server ignores a refusal whose attempt is not the
//   bound joiner's, so a late drop of one attempt cannot turn away the next
//   joiner.
// - A drop before delivery returns the recipient to "waiting" with bytesSent
//   0. Only a drop while receiving also sets `error: INTERRUPTED`, which the
//   next join clears. Of it the reducer keeps only `unsure`, `unconfirmed` and `retried`: the next join
//   starts a new transfer, which a recipient that kept part of the file continues from ACCEPT's
//   offset (see send-file.ts).
// - A decline marks the recipient "declined", so the sender sees the link was
//   opened and turned down. The link stays usable: the next join starts over,
//   exactly like a join from "waiting".
// - A decline while receiving means the requester's page stopped a submission it
//   had accepted, because it stalled (decision 0125) or its files were over the
//   requester's limit (decision 0222), which DECLINE doesn't tell. The recipient
//   is marked "failed" with TOO_SLOW and `locked`, so the sender lets go of the
//   link: every later join is refused with "used", and `hostedLinks` leaves it
//   out. The attempt is only closed, not refused: the `host` that follows drops
//   the link. On a recipient link only `fidant receive` sends it, for files over
//   its limit (0222), and it is the same decline as at the offer.
// - `closed` means the requester's page said, sealed with the link's key, that its
//   group link takes no more submissions (decision 0227). The recipient is marked "failed" with
//   LINK_CLOSED and `locked`, as after a stalled submission: the `host` that
//   follows drops the link. With `has` it named what this sender last sent whole, whose receipt was
//   lost: the recipient is "delivered" with no route, and `locked` too, so our server sees the same
//   `host` either way (decision 0236).
// - A mismatching RECEIPT marks the recipient "failed" with an error. The link
//   stays usable: the next join clears the error and starts over, exactly like
//   a join from "waiting".
// - `unsendable` means the connection can't carry a text in one chunk (see
//   textFitsOneChunk in text-secret.ts). Without the check it arrives when the
//   data channel just opened, so nothing was sent. With the check on it arrives
//   only after `checked`: INIT and CHECK went but no META, so a link's holder
//   can't tell a secret from a file before both confirmed, and it never counts
//   in `checkFailures`, like a file sender's own floor. In a request transfer
//   it arrives after the FORM, once the sender's answer is a text (0107). The recipient is marked
//   "failed" with an error, the joiner is refused with "drop" and the
//   connection closed, and the next join starts over, as after a mismatching
//   RECEIPT.
// - `outdated` means the two pages run different frame versions, so the
//   sender's peer made no offer (see peer.ts). The recipient is marked "failed"
//   with SENDER_OUTDATED when this page is the older one, else
//   RECIPIENT_OUTDATED, and the connection closed. This reducer sends no
//   refusal: a recipient page with the check ends the attempt itself, and a
//   refusal could reach it before the sender's version marker that tells it
//   why. A request's FORM with a field kind this page doesn't know (0107) ends
//   the attempt the same way, from offered, with SENDER_OUTDATED.
//   The sender controller, with outdated-refusal, refuses the joiner with
//   "drop" at the join deadline, which ends a recipient page from before the
//   check and which the server ignores once the joiner has left. The next join
//   starts over, as after a mismatching RECEIPT.
// - Events that do not fit the current status (for example a late progress
//   after a drop) are ignored, as are events for link IDs not on the list.
// - `path` records how the current attempt's connection runs. It applies only
//   to the attempt it names, so a path read late for an earlier attempt is
//   ignored. Anything that resets the recipient clears it; delivery keeps it.
//   An unknown path clears it too, so no route is claimed. Once our relay carried
//   a part of what a recipient took on this link, it stays "relay", except on an
//   attempt that turns out to start over instead of continuing (decision 0181).
//   Once our relay carried a part, or a part ran while the route was unknown,
//   wentStraight() never says that the link's delivery went directly, also after
//   it started over (decision 0203).
// - Each attempt keeps the sender's own choice on our relay when the server
//   paired it (`relayAllowed`: `allowRelay` or the link's grant), which its
//   offer tells the recipient (0167), and whether its peer may use the relay
//   (`turn`): that choice and the `turn` its `joined` carried, so a server that
//   ignores the choice can't override it. `turn` can be false with the relay
//   allowed: it is down, or this build doesn't name it. Under `turn` false the start effect gets only
//   the `stun:` URLs, with no credential. A join that restarts the attempt
//   sets both again the same way and filters its effect's servers by `turn`, so
//   the refusal that counts is the one at the latest `joined`. An attempt that ends while
//   still connecting (dropped, timeout, left) under `turn` false after it
//   `stalled` returns to "waiting" with `noRelay`, because the missing relay is
//   the likely reason it never connected. The next join clears it. Otherwise
//   it returns with `noConnect` instead, so the sender sees that someone tried
//   and couldn't connect, and with `badLink` if the joiner's first signal didn't open; the next
//   join clears those too.
// - A `relay` path for an active attempt under `relayAllowed` false ends that attempt
//   like a timeout, with `noRelay` if it stalled. This is a backstop for a recipient that
//   uses a relay on its own side: the sender's peer has no TURN server then,
//   and an honest server gives the recipient none either.
// - The ask (decision 0036). `turn-up` records that the server said a relay is
//   up for the current attempt. `stalled` means the sender's peer, which has no
//   relay, stalled (onSetupStalled in peer.ts), or that the setup timeout came
//   before a slow route had stalled (decision 0176). With
//   `turn-up`, the attempt ends: the recipient returns to "waiting" with `ask`,
//   the attempt's ID, and the connection is closed. No refusal is sent, so the
//   server keeps the recipient bound while the sender is asked. It counts as a
//   failed check like any other end while connecting, and one that locks the
//   link refuses and closes it with no ask. Without `turn-up` the attempt runs
//   on and only notes `stalled`, and so does a stall with `noAsk` and the relay
//   refused: a sender that can't answer an ask (the CLI without its menu) lets the
//   attempt run into its setup timeout instead.
// - `allow` answers the ask: the recipient gets `relay`, the grant, which
//   lasts for the link and which no reset clears (`grants-refused` and a
//   replaced link drop it), and the effects are `host`
//   (send `host` again, now with the link in `turnLinks`) and then a refusal of
//   the waiting attempt with "turn", which makes the recipient's page join
//   again. The order matters: the server must hold the grant before that join.
//   `allow` without a link ID answers every open ask, for when the sender ticks
//   the relay checkbox. A stall that would ask while the box is ticked
//   (`allowRelay`, as when it was ticked after the attempt joined) is answered
//   the same way at once, so no ask shows: `close`, then `allow`'s effects.
//   `left`, `server-lost` and the next join take an ask away without a grant.
// - `grants-refused` drops every grant: the server refused a `host` with
//   `turnLinks`, as a server from before 0036 does after a rollback. The next
//   `host` then leaves the field out, so the links stay hosted and only the
//   grants are lost (FID-449). No effects: the page hosts on any change of
//   `turnLinks`, which the closing socket drops, and the reconnect hosts again.
// - Removing a recipient is always allowed. If it was mid-transfer, the
//   result includes a close effect.
// - A recipient added with an email address starts at mail "sending"; `email`
//   then records what the server said. The latest status wins, because a
//   timed-out notice may still arrive and every new code says "verifying",
//   except that "verified" stays once reached and a late notice reply
//   ("sent", "failed", "limit") never replaces "verifying". Recipients without
//   an address ignore it. A reply with a mark means the server took the link and emailed
//   the marked copy, so the recipient's `url` becomes that copy. A refusal
//   without one (`limit`, or `failed` before anything went out) came after the
//   `email` message gave the server the link's secret, so the page passes a
//   `fresh` link and the recipient takes it in place of the old one, keeping
//   its name and mail status; `hostedLinks` then names the new link ID, not the
//   old. The page's own `failed` (its socket was closed, so nothing was sent)
//   carries no `fresh` link and keeps the plain link.
// - `server-lost` (and `resume-refused`) also unbinds every recipient whose link the server emailed
//   or may have emailed (a mark, "sending", or "verifying"/"verified" without
//   a mark, see `unmarked`): the server dropped its binding with the socket,
//   so `hostedLinks` leaves the link out from then on and nobody can host its
//   ID plain from this page. It also clears `noRelay` and `noConnect` there:
//   an unbound link can't be retried.
// - The server answers every `email` it refuses with `failed` or `limit`, naming
//   the link and with no mark, so a refusal never needs guessing which card it was for.
//
// - A recipient added with `check` shows the safety number once its channel
//   opens ("checking") and reaches "offered" only when both sides said the
//   numbers match (`checked`). `check-differs` returns it to "waiting" with
//   CHECK_DIFFERS, which the next join clears; the link still works, because a
//   misheard digit is the likely cause. It also sets `lastCheck` to "differed", the warning
//   that somebody may be in between, and so does `mismatch`, which comes as soon as the sender says
//   so, before the attempt has ended: how it then ends is up to the other side. Only `checked`
//   takes it back, which needs the sender's own "It matches" for a new number, or removing the
//   recipient: whoever was in between can join, leave and wait, but not hide the warning (0242).
//   A check that ends in any other way before both confirmed sets it to "cut", unless a number
//   differed before: they know both numbers first, so a careful one hangs up before anyone compared.
// - `timeout` also ends a "checking" attempt that both people have not
//   confirmed within CHECK_TIMEOUT_MS, as a failed check with CHECK_EXPIRED:
//   someone in the middle could otherwise hold one attempt open while it
//   makes the recipient connect again and again.
// - Every attempt of a `check` recipient that ends in connecting or checking
//   (dropped, timeout, left, server-lost, a refused relay, check-differs)
//   adds one to `checkFailures`, and nothing lowers it: someone
//   in the middle learns the sender's number from the offer, so it must not get
//   unlimited tries at a matching one. An attempt that ends with `outdated`
//   doesn't count, because it ends before the offer, and neither does one that
//   ends with `unsendable`, which comes only after both confirmed. At CHECK_ATTEMPTS the recipient is
//   "failed" with CHECK_LIMIT and `locked`, its attempt refused and closed,
//   every later join refused with "used", and `hostedLinks` leaves it out.
// - On a request link the controller counts the offers instead (decision 0157), and sends `used-up`
//   once CHECK_ATTEMPTS went out and the last attempt ended: a waiting recipient is "failed" with
//   CHECK_LIMIT and `locked`, a declined or failed one keeps its status and error
//   and is `locked`, and any other is left alone. A link added again after that is added so at once.
// - `file-lost` (a file of the send can't be read any more: a read of it
//   failed, or the program that handed it over stopped) makes every recipient that is waiting,
//   connecting, checking, declined or failed and not already locked "failed"
//   with FILE_LOST and `locked`: every later join is refused with "used", and
//   `hostedLinks` leaves it out. A connecting or checking attempt is only
//   closed, not refused: the `host` that follows the change drops the link,
//   and the server then sends its joiner "host-gone". Offered and receiving
//   recipients are left as they are, because they may need no more reads and
//   so can still be delivered. `file-lost` also sets `fileLost` on the state,
//   and while it is set every later update locks a recipient that has left
//   offered and receiving without a delivery, so one that then ends is locked
//   too, with FILE_LOST in place of any error it ended with (unless that end
//   locked it already), since its link no longer works and its card must offer no retry. While it is set, `add` adds nobody, since
//   there is no file to send. `reset` clears it. Delivered recipients
//   stay hosted, so a late join on them is still refused with "used".
//
// Effects carry only link IDs, attempt IDs, refusal reasons and the ICE servers from the
// server's `joined`, which hold TURN credentials: pass them to the peer, never log or keep them. Recipient
// names never leave this module through an effect, so nothing built from
// effects can send a name to the network.

import {
  type EmailStatus,
  emailedFragment,
  type IceServer,
  MAX_LINKS,
  type RefuseReason,
} from "@fidant/protocol";
import type { Link } from "./link.ts";
import type { OpenPath } from "./peer.ts";

export type RecipientStatus =
  | "waiting"
  | "connecting"
  | "checking"
  | "offered"
  | "declined"
  | "receiving"
  | "delivered"
  | "failed";

export type Recipient = {
  readonly name: string;
  readonly linkId: string;
  readonly secret: string;
  readonly url: string;
  readonly status: RecipientStatus;
  readonly bytesSent: number;
  readonly error?: RecipientError;
  /** The attempt ID of the join that started the current connection. */
  readonly attempt?: string;
  /** The attempt ID of the last attempt that ended: a join carrying it is refused with "drop". */
  readonly ended?: string;
  /**
   * The route to show: `own`, or "relay" once `relayed`, unless the attempt is `fresh`.
   */
  readonly path?: OpenPath;
  /** How the current attempt's connection runs, once its data channel opened and if that is known. */
  readonly own?: OpenPath;
  /** The current attempt's route was read, so without `own` it is unknown. */
  readonly read?: true;
  /** Our relay carried a part of what a recipient took on this link, on any attempt: the sender can't tell which one a later attempt continues. */
  readonly relayed?: boolean;
  /** The current attempt started from the beginning, and our relay carried nothing of it yet. */
  readonly fresh?: boolean;
  /** A part of what a recipient took on this link, on any attempt, ran while the route was unknown or not read yet. */
  readonly unsure?: true;
  /** All of the file and END went out on the current attempt. */
  readonly endSent?: true;
  /** An attempt was lost after `endSent`, so what was sent on this link may have arrived. */
  readonly unconfirmed?: true;
  /** A new attempt has started since `unconfirmed`, so it is about an earlier one. */
  readonly retried?: true;
  /** The recipient's receipt is in, so only the `receipt` that follows it ends the attempt. */
  readonly receiptIn?: true;
  /** The sender's own choice on our relay for the current attempt, when it joined. */
  readonly relayAllowed?: boolean;
  /** Whether the current attempt's peer may use our relay: `relayAllowed`, and the server's `turn`. */
  readonly turn?: boolean;
  /** The server said a relay is up for the current attempt. */
  readonly turnUp?: true;
  /** The current attempt stalled (onSetupStalled in peer.ts). */
  readonly stalled?: true;
  /** The sender is asked to allow our relay: the attempt ID of the recipient waiting for the answer. */
  readonly ask?: string;
  /** The sender allowed our relay for this link. */
  readonly relay?: true;
  /** The last attempt stalled without our relay: refused, down, or not named by this build. */
  readonly noRelay?: true;
  /** The last attempt ended before it connected, with our relay in use or before a stall. */
  readonly noConnect?: true;
  /** With `noConnect`: the joiner's first signal didn't open, so its link probably had a wrong key. */
  readonly badLink?: true;
  /** The address the server emails this link to, if the sender gave one. */
  readonly email?: string;
  /** Where that email stands: "sending" until the server answers. */
  readonly mail?: "sending" | EmailStatus;
  /** The server's value in the emailed link, once it took the link. Never logged. */
  readonly mark?: string;
  /** The server dropped this link's email binding, so the link is dead and no longer hosted. */
  readonly unbound?: true;
  /** Both people compare the safety number before anything about the file goes. */
  readonly check?: true;
  /** A request link's: the job's public key, sent first on each new attempt (request.ts). */
  readonly jobKey?: string;
  /** Checked attempts that ended before both sides confirmed. Never lowered. */
  readonly checkFailures?: number;
  /** Why a safety number on this link wasn't confirmed, until one is (decision 0242). */
  readonly lastCheck?: LastCheck;
  /** The check failed CHECK_ATTEMPTS times, a request link had that many offers, the file was lost, the requester's page stopped the submission, or its link takes no more, also with a delivery: the link is no longer hosted. */
  readonly locked?: true;
};

/** A number was marked as different, or its connection ended before it was confirmed, which never replaces the first. */
export type LastCheck = "differed" | "cut";

/** Recipients in the order they were added. Link IDs are unique. */
export type SenderState = {
  readonly recipients: readonly Recipient[];
  /**
   * A file of the send was lost (`file-lost`). While set, every update also locks a recipient that has
   * left offered and receiving without a delivery. `reset` clears it.
   */
  readonly fileLost?: true;
};

export type SenderAction =
  | {
      type: "add";
      link: Link;
      name: string;
      email?: string;
      check?: boolean;
      jobKey?: string;
      /** A request link that already had CHECK_ATTEMPTS offers: added locked. */
      usedUp?: boolean;
      /** The sender already allowed our relay for this link: added with its grant. */
      relay?: boolean;
      /** The link was on the list before, and tookDetour(). */
      unsure?: boolean;
      /** The attempt a link that was removed and added again last had: it never starts again. */
      ended?: string;
    }
  | { type: "remove"; linkId: string }
  /** Empties the list, as `remove` on every recipient, so the sender can start on a new file or secret. */
  | { type: "reset" }
  | {
      type: "joined";
      linkId: string;
      attempt: string;
      iceServers: IceServer[];
      /** The server's `turn`, false too when this build names none of its relays (signaling-client.ts). */
      turn: boolean;
      /** The sender's own relay checkbox when the join arrived. */
      allowRelay: boolean;
      /**
       * `false`: the sender can't restart ICE (the CLI), so a join again once the
       * channel opened ends the attempt and asks the recipient to join again as a new attempt.
       */
      restarts?: false;
    }
  | { type: "channel-open"; linkId: string }
  | { type: "checked"; linkId: string }
  | { type: "check-differs"; linkId: string }
  /** The sender said the numbers differ; the attempt ends a little later, as `check-differs` or otherwise. */
  | { type: "mismatch"; linkId: string }
  /** `resumed`: it continues what an earlier attempt sent. */
  | { type: "accepted"; linkId: string; resumed?: boolean }
  | { type: "progress"; linkId: string; bytesSent: number }
  /** All of the file and END went out. */
  | { type: "end-sent"; linkId: string }
  /** The recipient's receipt arrived; the route is read before the `receipt` that says so. */
  | { type: "receipt-in"; linkId: string }
  /** `path`: how the connection ran when the receipt arrived, if that was read; undefined when unknown. */
  | { type: "receipt"; linkId: string; match: boolean; path?: OpenPath | undefined }
  /**
   * `rejoin`: the sender can't restart ICE (the CLI), so a drop once the channel
   * opened asks the recipient to join again as a new attempt ("turn") instead of refusing "drop".
   * `unreadable`: the joiner's first signal didn't open.
   */
  | { type: "dropped"; linkId: string; rejoin?: true; unreadable?: true }
  | { type: "timeout"; linkId: string }
  | { type: "left"; linkId: string }
  /** A file of the send can't be read any more: every unsent link stops working. */
  | { type: "file-lost" }
  /** Our signaling socket closed. `armed` names the links whose attempt the next socket may take back. */
  | { type: "server-lost"; armed?: readonly string[] }
  /** The server refused to give a link's attempt back to our new socket, or never answered. */
  | { type: "resume-refused"; linkId: string }
  | { type: "turn-up"; linkId: string; attempt: string }
  /**
   * `allowRelay`: the sender's relay checkbox when the attempt stalled. Ticked, an ask is answered at once.
   * `noAsk`: the sender can't answer an ask (the CLI without its menu), so a refused relay only notes the stall.
   */
  | { type: "stalled"; linkId: string; allowRelay?: boolean; noAsk?: boolean }
  /** The sender allows our relay for the asking link, or without `linkId` for every asking link. */
  | { type: "allow"; linkId?: string }
  /** The server refused a `host` that carried `turnLinks`: every grant is dropped. */
  | { type: "grants-refused" }
  /** The recipient declined the offer, or stopped the transfer after accepting it. */
  | { type: "declined"; linkId: string }
  | { type: "unsendable"; linkId: string }
  /** The requester's page proved that its group link takes no more submissions (decision 0227). `has`: and that it has what was last sent whole (0236). */
  | { type: "closed"; linkId: string; has?: boolean }
  /** A request link with no attempt under way had CHECK_ATTEMPTS offers (decision 0127 point 7). */
  | { type: "used-up"; linkId: string }
  /** The two pages run different frame versions; `older` is the one that must reload. */
  | { type: "outdated"; linkId: string; older: "sender" | "recipient" }
  | { type: "path"; linkId: string; attempt: string; path: OpenPath | undefined }
  | {
      type: "email";
      linkId: string;
      status: EmailStatus;
      mark?: string | undefined;
      /** A new link to replace this one if the server refused its email: it saw the secret. */
      fresh?: Link | undefined;
    };

export type SenderEffect =
  | { type: "start"; linkId: string; attempt: string; iceServers: IceServer[] }
  /** The active recipient joined again: its peer restarts ICE with these servers. */
  | { type: "restart"; linkId: string; iceServers: IceServer[] }
  | { type: "refuse"; linkId: string; attempt: string; reason: RefuseReason }
  | { type: "close"; linkId: string }
  /** Send `host` again, before the effects that follow. */
  | { type: "host" };

export type SenderUpdate = { state: SenderState; effects: SenderEffect[] };

/** How long after a join the data channel may take to open before the attempt is dropped. */
export const SETUP_TIMEOUT_MS = 20_000;
/** How long both people have to compare the safety number before the attempt ends as a failed check. */
export const CHECK_TIMEOUT_MS = 5 * 60_000;
/** Checked attempts per link that may end without both sides confirming, and a request link's offers before it locks (0157). */
export const CHECK_ATTEMPTS = 5;

export const CHECKSUM_MISMATCH = "The recipient's checksum did not match.";
export const TOO_SMALL_FOR_TEXT = "The connection can't carry a text in one chunk.";
export const CHECK_DIFFERS = "The safety numbers didn't match.";
export const CHECK_LIMIT = "The check failed too many times, so this link no longer works.";
export const CHECK_EXPIRED = "The safety number wasn't confirmed in time.";
export const SENDER_OUTDATED = "This page runs an older version than the recipient's.";
export const RECIPIENT_OUTDATED = "The recipient's page runs an older version than this one.";
export const INTERRUPTED = "The connection ended while the file was on its way.";
export const FILE_LOST = "The file can't be sent any more, so this link no longer works.";
export const TOO_SLOW = "The requester's side stopped the submission after accepting it.";
export const LINK_CLOSED = "The requester's page takes no more submissions on this link.";
export type RecipientError =
  | typeof INTERRUPTED
  | typeof CHECKSUM_MISMATCH
  | typeof TOO_SMALL_FOR_TEXT
  | typeof CHECK_DIFFERS
  | typeof CHECK_LIMIT
  | typeof CHECK_EXPIRED
  | typeof SENDER_OUTDATED
  | typeof RECIPIENT_OUTDATED
  | typeof FILE_LOST
  | typeof TOO_SLOW
  | typeof LINK_CLOSED;

export const initialSenderState: SenderState = { recipients: [] };

const ACTIVE: ReadonlySet<RecipientStatus> = new Set([
  "connecting",
  "checking",
  "offered",
  "receiving",
]);

/** True while a peer connection for the recipient is being set up or used. */
export function isActive(recipient: Recipient): boolean {
  return ACTIVE.has(recipient.status);
}

/** True for a relay path on the recipient's active `attempt` that joined with the relay refused. */
export function refusesRelay(
  recipient: Recipient,
  attempt: string,
  path: OpenPath | undefined,
): boolean {
  return (
    path === "relay" &&
    recipient.attempt === attempt &&
    recipient.relayAllowed === false &&
    !recipient.receiptIn &&
    isActive(recipient)
  );
}

/** True once our relay, or a route that is unknown or not read yet, carried a part of what a recipient took on this link, on any attempt. */
export function tookDetour({ status, own, relayed, unsure }: Recipient): boolean {
  return relayed === true || unsure === true || (status === "receiving" && !own);
}

/** True for a delivery on a link whose every attempt is known to have gone directly between the two devices (decision 0203). */
export function wentStraight(recipient: Recipient): boolean {
  const { status, path } = recipient;
  return status === "delivered" && path !== undefined && path !== "relay" && !tookDetour(recipient);
}

/**
 * Whether what was sent on the link may have arrived, for as long as that is all the page knows
 * (decisions 0223 and 0244): "now" until the next try starts, then "earlier" until one is confirmed.
 */
export function arrivalNote(recipient: Recipient): "now" | "earlier" | undefined {
  // A closed link's own sentence says that it wasn't confirmed.
  if (
    !recipient.unconfirmed ||
    recipient.status === "delivered" ||
    recipient.error === LINK_CLOSED
  ) {
    return undefined;
  }
  return recipient.retried ? "earlier" : "now";
}

/**
 * What to say about the link's last check beside its status. A check cut off isn't said when the
 * status has it already (the time limit, the fifth attempt), or beside `arrivalNote`, which asks
 * the sender to do something.
 */
export function checkNote(recipient: Recipient): LastCheck | undefined {
  const { lastCheck, error } = recipient;
  return lastCheck === "cut" &&
    (error === CHECK_EXPIRED || error === CHECK_LIMIT || arrivalNote(recipient))
    ? undefined
    : lastCheck;
}

/** Finds a recipient by link ID. */
export function findRecipient(state: SenderState, linkId: string): Recipient | undefined {
  return state.recipients.find((r) => r.linkId === linkId);
}

const MAIL_PENDING: ReadonlySet<Recipient["mail"]> = new Set(["sending", "verifying", "verified"]);

/** True while the server may hold an email binding for the link but has not given the marked copy. */
export function unmarked(recipient: Recipient): boolean {
  return recipient.mark === undefined && MAIL_PENDING.has(recipient.mail);
}

/** True while the server holds, or may hold, an email binding for the recipient's link. */
export function emailBound(recipient: Recipient): boolean {
  return !recipient.unbound && (recipient.mark !== undefined || unmarked(recipient));
}

/**
 * The links whose current attempt a held resume token can take back: those of
 * `tokens` (link ID → the attempt its token is for) still hosted, whose
 * recipient's attempt is still that attempt (decision 0033).
 */
export function armedLinks(
  state: SenderState,
  tokens: ReadonlyMap<string, { readonly attempt: string }>,
): string[] {
  return state.recipients
    .filter(
      (r) =>
        !r.unbound &&
        !r.locked &&
        r.attempt !== undefined &&
        r.attempt === tokens.get(r.linkId)?.attempt,
    )
    .map((r) => r.linkId);
}

/**
 * Every link ID the sender should host: all recipients, including delivered
 * ones, so that the sender can answer a late join on them with "used", except
 * those whose email binding the server dropped or that are locked (see `locked`).
 */
export function hostedLinks(state: SenderState): string[] {
  return state.recipients.filter((r) => !r.unbound && !r.locked).map((r) => r.linkId);
}

/** Every hosted link the sender allowed our relay for, until it is delivered. */
export function turnLinks(state: SenderState): string[] {
  const hosted = new Set(hostedLinks(state));
  return state.recipients
    .filter((r) => r.relay && r.status !== "delivered" && hosted.has(r.linkId))
    .map((r) => r.linkId);
}

export function update(state: SenderState, action: SenderAction): SenderUpdate {
  const result = step(state, action);
  if (action.type === "reset") {
    return state.fileLost ? { state: initialSenderState, effects: result.effects } : result;
  }
  if (action.type !== "file-lost" && !state.fileLost) {
    return result;
  }
  // The lock pass: a recipient that is not offered, receiving or delivered can't be sent the lost
  // file, so it fails with FILE_LOST, whatever error it had: its link no longer works, and the card
  // must not offer a retry.
  const effects = [...result.effects];
  let changed = false;
  const recipients = result.state.recipients.map((r): Recipient => {
    if (
      r.status === "delivered" ||
      r.status === "offered" ||
      r.status === "receiving" ||
      r.locked
    ) {
      return r;
    }
    changed = true;
    if (isActive(r)) {
      effects.push({ type: "close", linkId: r.linkId });
    }
    return { ...reset(r, "failed"), error: FILE_LOST, locked: true };
  });
  if (!changed && result.state.fileLost) {
    return result;
  }
  return {
    state: { recipients: changed ? recipients : result.state.recipients, fileLost: true },
    effects,
  };
}

function step(state: SenderState, action: SenderAction): SenderUpdate {
  const unchanged: SenderUpdate = { state, effects: [] };
  if (action.type === "add") {
    if (
      state.fileLost ||
      state.recipients.length >= MAX_LINKS ||
      findRecipient(state, action.link.linkId)
    ) {
      return unchanged;
    }
    const { linkId, secret, url } = action.link;
    const { email, jobKey, ended } = action;
    const added: Recipient = {
      name: action.name,
      linkId,
      secret,
      url,
      status: "waiting",
      bytesSent: 0,
      ...(email === undefined ? {} : { email, mail: "sending" as const }),
      ...(action.check ? { check: true as const } : {}),
      ...(jobKey === undefined ? {} : { jobKey }),
      ...(action.relay ? { relay: true as const } : {}),
      ...(action.unsure ? { unsure: true as const } : {}),
      ...(ended === undefined ? {} : { ended }),
    };
    const recipient = action.usedUp ? usedUp(added) : added;
    return { state: { recipients: [...state.recipients, recipient] }, effects: [] };
  }
  if (action.type === "reset") {
    if (state.recipients.length === 0) {
      return unchanged;
    }
    const effects: SenderEffect[] = state.recipients
      .filter(isActive)
      .map((r) => ({ type: "close", linkId: r.linkId }));
    return { state: { recipients: [] }, effects };
  }
  if (action.type === "server-lost") {
    const effects: SenderEffect[] = [];
    let changed = false;
    const recipients = state.recipients.map((r) => {
      const next = action.armed?.includes(r.linkId) ? r : lose(r, effects);
      changed ||= next !== r;
      return next;
    });
    return { state: changed ? { recipients } : state, effects };
  }
  if (action.type === "file-lost") {
    return unchanged;
  }
  if (action.type === "grants-refused") {
    if (!state.recipients.some((r) => r.relay)) {
      return unchanged;
    }
    const recipients = state.recipients.map((r) => {
      if (!r.relay) {
        return r;
      }
      const { relay, ...rest } = r;
      return rest;
    });
    return { state: { recipients }, effects: [] };
  }
  if (action.type === "allow") {
    const effects: SenderEffect[] = [{ type: "host" }];
    const recipients = state.recipients.map((r) => {
      if (r.ask === undefined || (action.linkId !== undefined && r.linkId !== action.linkId)) {
        return r;
      }
      const { ask, ...rest } = r;
      effects.push({ type: "refuse", linkId: r.linkId, attempt: ask, reason: "turn" });
      return { ...rest, relay: true as const };
    });
    return effects.length > 1 ? { state: { recipients }, effects } : { state, effects: [] };
  }

  const { linkId } = action;
  const current = findRecipient(state, linkId);
  if (!current) {
    const effects: SenderEffect[] =
      action.type === "joined"
        ? [{ type: "refuse", linkId, attempt: action.attempt, reason: "unknown" }]
        : [];
    return { state, effects };
  }

  switch (action.type) {
    case "remove": {
      const recipients = state.recipients.filter((r) => r.linkId !== linkId);
      const effects: SenderEffect[] = isActive(current) ? [{ type: "close", linkId }] : [];
      return { state: { recipients }, effects };
    }
    case "joined": {
      const { attempt, iceServers } = action;
      const relayAllowed = action.allowRelay || current.relay === true;
      const turn = action.turn && relayAllowed;
      if (current.status === "delivered" || current.locked) {
        return { state, effects: [{ type: "refuse", linkId, attempt, reason: "used" }] };
      }
      if (attempt === current.ended) {
        return { state, effects: [{ type: "refuse", linkId, attempt, reason: "drop" }] };
      }
      if (isActive(current) && attempt !== current.attempt) {
        return { state, effects: [{ type: "refuse", linkId, attempt, reason: "busy" }] };
      }
      // Keep only the `stun:` URLs, without credentials, as the server does for a refused relay.
      const allowed = turn
        ? iceServers
        : iceServers.flatMap((server) => {
            const urls = server.urls.filter((url) => url.startsWith("stun:"));
            return urls.length > 0 ? [{ urls }] : [];
          });
      if (isActive(current) && action.restarts === false && current.status !== "connecting") {
        return interrupt(state, current, true);
      }
      if (isActive(current)) {
        return {
          state:
            turn === current.turn && relayAllowed === current.relayAllowed
              ? state
              : replace(state, { ...current, relayAllowed, turn }),
          effects: [{ type: "restart", linkId, iceServers: allowed }],
        };
      }
      return {
        state: replace(state, {
          ...reset(current, "connecting"),
          attempt,
          relayAllowed,
          turn,
          ...(current.unconfirmed && { retried: true }),
        }),
        effects: [{ type: "start", linkId, attempt, iceServers: allowed }],
      };
    }
    case "channel-open":
      if (current.status !== "connecting") {
        return unchanged;
      }
      return {
        state: replace(state, { ...current, status: current.check ? "checking" : "offered" }),
        effects: [],
      };
    case "checked": {
      if (current.status !== "checking") {
        return unchanged;
      }
      const { lastCheck: _lastCheck, ...rest } = current;
      return { state: replace(state, { ...rest, status: "offered" }), effects: [] };
    }
    case "mismatch":
      return { state: replace(state, { ...current, lastCheck: "differed" }), effects: [] };
    case "check-differs":
      if (current.status !== "checking") {
        return unchanged;
      }
      return end(
        state,
        current,
        failedCheck(current, {
          ...waiting(current, false),
          error: CHECK_DIFFERS,
          lastCheck: "differed",
        }),
      );
    case "accepted":
      if (current.status !== "offered") {
        return unchanged;
      }
      return {
        state: replace(
          state,
          routed({ ...current, status: "receiving", fresh: !action.resumed }, current.own),
        ),
        effects: [],
      };
    case "progress":
      if (current.status !== "receiving") {
        return unchanged;
      }
      return {
        state: replace(state, { ...current, bytesSent: Math.max(0, action.bytesSent) }),
        effects: [],
      };
    case "end-sent":
      if (current.status !== "receiving") {
        return unchanged;
      }
      return { state: replace(state, { ...current, endSent: true }), effects: [] };
    case "receipt-in":
      if (current.status !== "receiving") {
        return unchanged;
      }
      return { state: replace(state, { ...current, receiptIn: true }), effects: [] };
    case "receipt": {
      if (current.status !== "receiving") {
        return unchanged;
      }
      const { receiptIn: _receiptIn, ...rest } = current;
      const read: Recipient =
        action.path !== undefined
          ? routed({ ...rest, read: true }, action.path)
          : { ...rest, ...("path" in action && { unsure: true }) };
      const next: Recipient = action.match
        ? { ...read, status: "delivered" }
        : { ...reset(read, "failed"), error: CHECKSUM_MISMATCH };
      return { state: replace(state, next), effects: [{ type: "close", linkId }] };
    }
    case "dropped":
    case "timeout":
      if (action.type === "timeout" && current.status === "checking") {
        return end(
          state,
          current,
          failedCheck(current, { ...waiting(current, false), error: CHECK_EXPIRED }),
        );
      }
      if (action.type === "dropped" ? !isActive(current) : current.status !== "connecting") {
        return unchanged;
      }
      return action.type === "dropped"
        ? interrupt(state, current, action.rejoin === true, action.unreadable === true)
        : interrupt(state, current, false);
    case "left": {
      if (current.ask !== undefined) {
        const { ask: _ask, ...rest } = current;
        return { state: replace(state, rest), effects: [] };
      }
      if (current.status !== "connecting") {
        return unchanged;
      }
      const next = failedCheck(current, waiting(current, true));
      if (next.locked) {
        return end(state, current, next);
      }
      return { state: replace(state, next), effects: [{ type: "close", linkId }] };
    }
    case "turn-up":
      if (current.status !== "connecting" || current.attempt !== action.attempt) {
        return unchanged;
      }
      return { state: replace(state, { ...current, turnUp: true }), effects: [] };
    case "stalled": {
      const { attempt } = current;
      if (current.status !== "connecting" || current.turn !== false || attempt === undefined) {
        return unchanged;
      }
      if (!current.turnUp || (action.noAsk && !action.allowRelay)) {
        return { state: replace(state, { ...current, stalled: true }), effects: [] };
      }
      const next = failedCheck(current, { ...reset(current, "waiting"), ask: attempt });
      if (next.locked) {
        return end(state, current, next);
      }
      const asked = replace(state, next);
      if (!action.allowRelay) {
        return { state: asked, effects: [{ type: "close", linkId }] };
      }
      // The box was ticked after this attempt joined: answer as its button would.
      const allowed = update(asked, { type: "allow", linkId });
      return { state: allowed.state, effects: [{ type: "close", linkId }, ...allowed.effects] };
    }
    case "closed":
      if (current.status !== "connecting" || current.jobKey === undefined) {
        return unchanged;
      }
      return {
        state: replace(
          state,
          action.has
            ? { ...reset(current, "delivered"), locked: true }
            : { ...reset(current, "failed"), error: LINK_CLOSED, locked: true },
        ),
        effects: [{ type: "close", linkId }],
      };
    case "declined":
      if (current.status === "receiving" && current.jobKey !== undefined) {
        return {
          state: replace(state, { ...reset(current, "failed"), error: TOO_SLOW, locked: true }),
          effects: [{ type: "close", linkId }],
        };
      }
      if (current.status !== "offered" && current.status !== "receiving") {
        return unchanged;
      }
      return {
        state: replace(state, reset(current, "declined")),
        effects: [{ type: "close", linkId }],
      };
    case "unsendable":
      if (
        !(current.status === "offered" && (current.check || current.jobKey !== undefined)) &&
        !(current.status === "connecting" && !current.check)
      ) {
        return unchanged;
      }
      return end(state, current, { ...reset(current, "failed"), error: TOO_SMALL_FOR_TEXT });
    case "outdated":
      if (
        current.status !== "connecting" &&
        !(current.status === "offered" && current.jobKey !== undefined)
      ) {
        return unchanged;
      }
      return {
        state: replace(state, {
          ...reset(current, "failed"),
          error: action.older === "sender" ? SENDER_OUTDATED : RECIPIENT_OUTDATED,
        }),
        effects: [{ type: "close", linkId }],
      };
    case "used-up":
      if (
        isActive(current) ||
        current.locked ||
        current.status === "delivered" ||
        !current.jobKey
      ) {
        return unchanged;
      }
      return {
        state: replace(
          state,
          current.status === "waiting" ? usedUp(current) : { ...current, locked: true },
        ),
        effects: [],
      };
    case "resume-refused": {
      const effects: SenderEffect[] = [];
      const next = lose(current, effects);
      return { state: next === current ? state : replace(state, next), effects };
    }
    case "path":
      if (current.attempt !== action.attempt) {
        return unchanged;
      }
      if (refusesRelay(current, action.attempt, action.path)) {
        // Our relay may have carried a part before this ended it, so the route so far isn't known.
        const { own: _own, ...over } = current;
        return end(state, current, {
          ...failedCheck(current, waiting(over, true)),
          ...(current.endSent && { unconfirmed: true }),
        });
      }
      return {
        state: replace(state, routed({ ...current, read: true }, action.path)),
        effects: [],
      };
    case "email": {
      if (current.mail === undefined || current.unbound) {
        return unchanged;
      }
      const keep =
        current.mail === "verified" ||
        (current.mail === "verifying" && action.status !== "verified");
      const mail = keep ? current.mail : action.status;
      const mark = current.mark ?? action.mark;
      if (
        action.fresh &&
        !keep &&
        mark === undefined &&
        (action.status === "limit" || action.status === "failed")
      ) {
        return swap(state, current, action.fresh, action.status);
      }
      if (mail === current.mail && mark === current.mark) {
        return unchanged;
      }
      const marked =
        mark === undefined
          ? {}
          : { mark, url: `${current.url.split("#")[0]}#${emailedFragment(mark, current.secret)}` };
      return { state: replace(state, { ...current, mail, ...marked }), effects: [] };
    }
  }
}

/**
 * Replaces a recipient whose email the server refused with `fresh`, keeping its name and mail
 * status. A joiner on the old link, which the server only allows before the `email` message, is
 * refused as unknown and its connection closed.
 */
function swap(
  state: SenderState,
  current: Recipient,
  fresh: Link,
  mail: EmailStatus,
): SenderUpdate {
  const { linkId, attempt } = current;
  // The grant was for the old link, so the fresh one starts without it.
  const { relay: _relay, ...kept } = reset(current, "waiting");
  const next: Recipient = {
    ...kept,
    linkId: fresh.linkId,
    secret: fresh.secret,
    url: fresh.url,
    mail,
  };
  const effects: SenderEffect[] = isActive(current)
    ? [
        ...(attempt === undefined
          ? []
          : [{ type: "refuse", linkId, attempt, reason: "unknown" } as const]),
        { type: "close", linkId },
      ]
    : [];
  return {
    state: { recipients: state.recipients.map((r) => (r === current ? next : r)) },
    effects,
  };
}

/**
 * What losing our signaling socket does to a recipient: the server dropped its email binding with
 * the socket, and forgot its join if it was still connecting. Pushes the close effect, if any.
 */
function lose(recipient: Recipient, effects: SenderEffect[]): Recipient {
  let next = recipient;
  if (emailBound(recipient)) {
    const { noRelay: _noRelay, noConnect: _noConnect, badLink: _badLink, ...rest } = next;
    next = { ...rest, unbound: true };
  }
  if (recipient.status === "connecting") {
    effects.push({ type: "close", linkId: recipient.linkId });
    next = failedCheck(recipient, waiting(next, false));
  }
  // The server dropped the waiting recipient with the socket, so nobody waits for an answer.
  if (next.ask !== undefined) {
    const { ask: _ask, ...rest } = next;
    next = rest;
  }
  return next;
}

/**
 * Ends an active attempt whose connection dropped or timed out, unless its receipt is in: back to
 * waiting. With `rejoin`, a recipient whose channel opened and that has no `check` is refused with
 * "turn", which makes its page join again as a new attempt; otherwise with "drop".
 */
function interrupt(
  state: SenderState,
  current: Recipient,
  rejoin: boolean,
  unreadable = false,
): SenderUpdate {
  if (current.receiptIn) {
    return { state, effects: [] };
  }
  const opened = current.status === "offered" || current.status === "receiving";
  const next = failedCheck(current, waiting(current, current.status === "connecting"));
  return end(
    state,
    current,
    {
      ...next,
      ...(unreadable && next.noConnect && { badLink: true }),
      // Says why the card is back at waiting; the next join clears it.
      ...(current.status === "receiving" && { error: INTERRUPTED }),
      ...(current.endSent && { unconfirmed: true }),
    },
    rejoin && opened && !current.check ? "turn" : "drop",
  );
}

/** Ends the current attempt as `next`: its joiner refused with `reason` and its connection closed. */
function end(
  state: SenderState,
  current: Recipient,
  next: Recipient,
  reason: RefuseReason = "drop",
): SenderUpdate {
  const { linkId, attempt } = current;
  return {
    state: replace(state, next),
    effects: [
      // An active recipient always has the attempt its join stored.
      ...(attempt === undefined ? [] : [{ type: "refuse", linkId, attempt, reason } as const]),
      { type: "close", linkId },
    ],
  };
}

/**
 * `next` for an attempt that ended: if `current` was a check recipient still
 * connecting or checking, one more failed check, and locked at CHECK_ATTEMPTS.
 */
function failedCheck(current: Recipient, next: Recipient): Recipient {
  if (!current.check || (current.status !== "connecting" && current.status !== "checking")) {
    return next;
  }
  const checkFailures = (current.checkFailures ?? 0) + 1;
  if (checkFailures < CHECK_ATTEMPTS) {
    return { ...next, checkFailures };
  }
  return { ...usedUp(next), checkFailures };
}

function usedUp(recipient: Recipient): Recipient {
  return { ...reset(recipient, "failed"), error: CHECK_LIMIT, locked: true };
}

/** Back to waiting, with `noRelay` (stalled with the relay refused) or `noConnect` if the attempt was `blocked`. */
function waiting(recipient: Recipient, blocked: boolean): Recipient {
  const next = reset(recipient, "waiting");
  if (!blocked) {
    return next;
  }
  return recipient.turn === false && recipient.stalled
    ? { ...next, noRelay: true }
    : { ...next, noConnect: true };
}

/** The recipient on a connection that runs over `own`, with the route to show. */
function routed(recipient: Recipient, own: OpenPath | undefined): Recipient {
  const { path: _path, own: _own, ...rest } = recipient;
  const taken = recipient.status === "receiving" || recipient.status === "delivered";
  const next: Recipient = {
    ...rest,
    ...(own && { own }),
    ...(taken && rest.read && !own && { unsure: true }),
  };
  if ((recipient.relayed && !recipient.fresh) || (taken && own === "relay")) {
    return { ...next, path: "relay", relayed: true, fresh: false };
  }
  return own ? { ...next, path: own } : next;
}

/**
 * The recipient with a new status, no progress, error, attempt, path, relay choice, `turnUp`,
 * `stalled`, ask, noRelay, noConnect, badLink, `read`, `endSent`, `receiptIn` or `fresh`. Its attempt, if any,
 * becomes `ended`. The grant (`relay`), `relayed`, `unsure`, `unconfirmed`, `retried` and
 * `lastCheck` stay, and one that was checking without a `lastCheck` gets "cut".
 */
function reset(recipient: Recipient, status: RecipientStatus): Recipient {
  const {
    error: _error,
    attempt,
    path: _path,
    own,
    read: _read,
    fresh: _fresh,
    relayAllowed: _relayAllowed,
    turn: _turn,
    turnUp: _turnUp,
    stalled: _stalled,
    ask: _ask,
    noRelay: _noRelay,
    noConnect: _noConnect,
    badLink: _badLink,
    endSent: _endSent,
    receiptIn: _receiptIn,
    ...rest
  } = recipient;
  return {
    ...rest,
    ...(attempt === undefined ? {} : { ended: attempt }),
    ...(recipient.status === "receiving" && !own && { unsure: true as const }),
    ...(recipient.status === "checking" && { lastCheck: recipient.lastCheck ?? "cut" }),
    status,
    bytesSent: 0,
  };
}

function replace(state: SenderState, recipient: Recipient): SenderState {
  return {
    recipients: state.recipients.map((r) => (r.linkId === recipient.linkId ? recipient : r)),
  };
}
