#!/usr/bin/env bash
# Ends an exposed maintainer's AWS access in all three accounts; the runbook says when to run each mode.
set -euo pipefail

PROFILES="fidant-mgmt fidant-poc fidant-dns"
POLICY=FidantRevokeOlderSessions
DENY_ALL=arn:aws:iam::aws:policy/AWSDenyAll
me=
mine=
cutting=

usage() {
  echo "usage: bash $0 who | end <username> [gone|everyone] | check <username> | read <since> | lift"
  exit 1
}

fail() {
  echo "$1"
  exit 1
}

central() { aws "$@" --profile fidant-mgmt --region eu-north-1; }
admin() { central sso-admin "$@" --instance-arn "$instance"; }
people() { central identitystore "$@" --identity-store-id "$store"; }

# A list ends with a marker, so one that a killed or failed command cut short never reads as a short or empty list.
rows() {
  local out filter=$1
  shift
  out=$(jq -rn "$@" "($filter), \"end\"") && [ "${out##*$'\n'}" = end ] || return 1
  printf '%s' "${out%end}"
}

utc() {
  local t
  t=$(jq -nr --argjson s "$1" '$s | todate') && [[ $t =~ ^20[0-9-]+T[0-9:]+Z$ ]] && echo "$t"
}

clock() { now=$(date +%s) && [[ $now =~ ^[0-9]+$ ]] || fail "could not read this computer's clock"; }

again() {
  local n out
  for n in 1 2 3 4 5; do
    if out=$("$@" 2>&1); then
      echo "$out"
      return 0
    fi
    [ "$n" = 5 ] || sleep 3
  done
  echo "$out" >&2
  return 1
}

signin() {
  local p out account arn
  for p in $PROFILES; do
    out=$(aws sts get-caller-identity --query '[Account, Arn]' --output text --profile "$p" --region eu-north-1) ||
      fail "sign-in: the profile $p has no session; run aws sso login --sso-session fidant"
    read -r account arn <<<"$out"
    [[ $account =~ ^[0-9]{12}$ && $arn == *:assumed-role/AWSReservedSSO_*/* ]] ||
      fail "sign-in: the profile $p is not a maintainer's own sign-in"
    [ "${me:-${arn##*/}}" = "${arn##*/}" ] || fail "sign-in: the profiles sign in as different users"
    me=${arn##*/}
    arn=${arn%/*}
    mine="$mine $p=${arn##*/} "
    case $p in
    fidant-mgmt) mgmt=$account ;;
    fidant-poc) poc=$account ;;
    fidant-dns) dns=$account ;;
    esac
  done
  out=$(central organizations describe-organization --query Organization.MasterAccountId --output text) ||
    fail "sign-in: AWS refuses you in fidant-mgmt; follow \"If AWS refuses you\" in the runbook"
  [ "$out" = "$mgmt" ] || fail "sign-in: the profile fidant-mgmt is not in the management account"
  out=$(central sso-admin list-instances --output json | jq -rn --arg a "$mgmt" 'input | [.Instances[] | select(.OwnerAccountId == $a)] | select(length == 1) | .[0] | [.InstanceArn, .IdentityStoreId] | @tsv') && [ -n "$out" ] ||
    fail "Identity Center: could not find the organization's instance"
  read -r instance store <<<"$out"
  users=$(people list-users --output json | jq -cn '[input.Users[] | {id: .UserId, name: .UserName, status: (.UserStatus // "unread")}]') &&
    own=$(user_id "$me") && [ -n "$own" ] || fail "Identity Center: could not list the users, or find you among them"
  echo "signed in as $me"
}

user_id() { rows 'input[] | select(.name == $n) | .id' --arg n "$1" <<<"$users"; }

target() {
  [[ $1 =~ ^[A-Za-z0-9_+=,.@-]+$ ]] || fail "the username $1 has a character that the policy can't take literally"
  [ "$1" != "$me" ] || fail "$1 is your own user, so nothing was changed"
  id=$(user_id "$1") || fail "Identity Center: could not look up $1"
  name=$1
}

role_of() {
  local r=${mine#* "$1"=}
  echo "${r%% *}"
}

# Prints 2 for the permission set that takes the runner into the management account, 1 for another of theirs, 0 for the rest.
rank() {
  if [[ $(role_of fidant-mgmt) == "AWSReservedSSO_$1_"* ]]; then
    echo 2
  elif [[ $mine == *"=AWSReservedSSO_$1_"* ]]; then
    echo 1
  else
    echo 0
  fi
}

inline() {
  admin get-inline-policy-for-permission-set --permission-set-arn "$1" --output json |
    jq -cSn 'input | .InlinePolicy // "" | if . == "" then {Version: "2012-10-17", Statement: []} else fromjson | .Statement |= ([.] | flatten) end'
}

HELD='
  def found($sid; $op; $key): [.Statement[] | select(.Sid == $sid) | .Condition? | .[$op]? | .[$key]?] | flatten | map(strings);
  def deny($sid; $op; $key; $list): if $list == [] then [] else [{Sid: $sid, Effect: "Deny", Action: "*", Resource: "*", Condition: {($op): {($key): ($list | unique)}}}] end;
  def held: {
    ids: (found("FidantDenyExposedId"; "StringEquals"; "identitystore:userId") | map(select(test("^[A-Za-z0-9-]+$") and . != $own))),
    names: (found("FidantDenyExposedName"; "StringLike"; "aws:userid") | map(ltrimstr("*:") | select(test("^[A-Za-z0-9_+=,.@-]+$") and . != $me))),
    times: (found("FidantDenyExposedOlder"; "DateLessThan"; "aws:TokenIssueTime") | map(select(test("^20[0-9-]+T[0-9:]+Z$") and . <= $cut)))
  };
  def with($h): .Statement = [.Statement[] | select(.Sid // "" | startswith("FidantDenyExposed") | not)]
    + deny("FidantDenyExposedId"; "StringEquals"; "identitystore:userId"; $h.ids)
    + deny("FidantDenyExposedName"; "StringLike"; "aws:userid"; $h.names | map("*:" + .))
    + deny("FidantDenyExposedOlder"; "DateLessThan"; "aws:TokenIssueTime"; $h.times);'
NOBODY='{"ids": [], "names": [], "times": []}'

policy() { jq -cSn --arg me "$me" --arg own "$own" --arg cut "$cut" --argjson h "$held" "$HELD input | $1"; }

# Reads every permission set and whom they deny together, so that one run puts the same denies in all of them.
load_sets() {
  local list arn label before next
  held=$NOBODY sets='' unread=''
  list=$(admin list-permission-sets --output json | rows 'input.PermissionSets[]') && [ -n "$list" ] || return 1
  for arn in $list; do
    label=$(admin describe-permission-set --permission-set-arn "$arn" --query PermissionSet.Name --output text) && [ -n "$label" ] &&
      before=$(inline "$arn") && next=$(policy 'held as $n | {ids: ($h.ids + $n.ids | unique), names: ($h.names + $n.names | unique), times: ($h.times + $n.times | unique)}' <<<"$before") && [ -n "$next" ] ||
      { unread="$unread $arn"; continue; }
    held=$next
    sets="$sets$arn $label"$'\n'
  done
}

deny_too() {
  local next
  next=$(jq -cn --arg id "$id" --arg name "$name" 'input | .ids |= (. + ([$id] - [""]) | unique) | .names |= (. + [$name] | unique)' <<<"$held") && [ -n "$next" ] && held=$next
}

settled() {
  local n out
  for ((n = 0; n < 60; n++)); do
    out=$(again "$@" --output json | jq -rn 'input | .[] | "\(.Status) \(.FailureReason // "")"') || return 1
    case $out in
    SUCCEEDED*) return 0 ;;
    FAILED*)
      echo "AWS says: $out"
      return 1
      ;;
    esac
    sleep 2
  done
  echo "AWS is still working on it"
  return 1
}

requested() { [[ $1 =~ ^[A-Za-z0-9-]+$ && $1 != None ]]; }

push() {
  local request arn=$1
  shift
  request=$(again admin provision-permission-set --permission-set-arn "$arn" "$@" --query PermissionSetProvisioningStatus.RequestId --output text) && requested "$request" || return 1
  [ -z "$cutting" ] || return 0
  settled admin describe-permission-set-provisioning-status --provision-permission-set-request-id "$request"
}

# IAM's policy simulator answers for one role, as if a user ID, a username and a sign-in time were the caller's.
decision() {
  local entries out
  entries=$(jq -cn --arg i "$3" --arg n "AROA:$4" --arg t "$5" '[["identitystore:userId", $i, "string"], ["aws:userid", $n, "string"], ["aws:TokenIssueTime", $t, "date"]] | map({ContextKeyName: .[0], ContextKeyValues: [.[1]], ContextKeyType: .[2]})') && [ -n "$entries" ] || return 1
  out=$(aws iam simulate-principal-policy --policy-source-arn "$2" --action-names iam:CreateUser --context-entries "$entries" --query 'EvaluationResults[0].EvalDecision' --output text --profile "$1") || return 1
  [[ $out =~ ^(allowed|explicitDeny|implicitDeny)$ ]] && echo "$out"
}

sso_roles() { aws iam list-roles --path-prefix /aws-reserved/sso.amazonaws.com/ --output json --profile "$1" | rows 'input.Roles[].Arn'; }

keeps_me() {
  local list arn role out
  role=$(role_of "$1")
  list=$(sso_roles "$1") || return 1
  for arn in $list; do
    [ "${arn##*/}" = "$role" ] || continue
    out=$(decision "$1" "$arn" "$own" "$me" "$soon") || return 1
    [ "$out" = allowed ]
    return
  done
  return 1
}

# A permission set of the runner's own reaches a member account first, so one that would shut the runner out never reaches the management account.
provision() {
  local p account
  count=$(admin list-accounts-for-provisioned-permission-set --permission-set-arn "$1" --output json | jq -n 'input.AccountIds | length') && [[ $count =~ ^[0-9]+$ ]] || return 1
  [ "$count" != 0 ] || return 0
  if [ -z "$cutting" ]; then
    for p in fidant-dns fidant-poc; do
      [[ $(role_of "$p") == "AWSReservedSSO_$2_"* ]] || continue
      account=$dns
      [ "$p" = fidant-dns ] || account=$poc
      push "$1" --target-type AWS_ACCOUNT --target-id "$account" || return 1
      again keeps_me "$p" >/dev/null || { echo "the permission set $2 would shut you out too, so it went no further than $p"; return 1; }
      break
    done
  fi
  push "$1" --target-type ALL_PROVISIONED_ACCOUNTS
}

# The statements go beside whatever inline policy the permission set already has, because a put replaces all of it.
edit_set() {
  local before after n
  before=$(inline "$1") && after=$(policy 'with($h)' <<<"$before") && n=$(jq -n 'input.Statement | length' <<<"$after") && [[ $n =~ ^[0-9]+$ ]] || return 1
  if [ "$n" != 0 ]; then
    again admin put-inline-policy-to-permission-set --permission-set-arn "$1" --inline-policy "$after" >/dev/null || return 1
  elif [ "$before" != "$after" ]; then
    again admin delete-inline-policy-from-permission-set --permission-set-arn "$1" >/dev/null || return 1
  fi
  before=$(inline "$1") && [ "$before" = "$after" ] || return 1
  provision "$1" "$2"
}

memberships() { people list-group-memberships-for-member --member-id "UserId=$1" --output json | rows 'input.GroupMemberships[] | "\(.MembershipId) \(.GroupId)"'; }

assignments() {
  admin list-account-assignments-for-principal --principal-id "$1" --principal-type USER --output json |
    rows 'input.AccountAssignments[] | select(.PrincipalType == "USER" and .PrincipalId == $id) | "\(.AccountId) \(.PermissionSetArn)"' --arg id "$1"
}

unassign() {
  local request
  request=$(again admin delete-account-assignment --target-id "$1" --target-type AWS_ACCOUNT --permission-set-arn "$2" --principal-type USER --principal-id "$id" --query AccountAssignmentDeletionStatus.RequestId --output text) && requested "$request" || return 1
  settled admin describe-account-assignment-deletion-status --account-assignment-deletion-request-id "$request"
}

OUTSIDE='(.Path | startswith("/aws-reserved/") or startswith("/aws-service-role/") | not)'
LAST='sort_by(. == "OrganizationAccountAccessRole") | .[]'

all_roles() { aws iam list-roles --output json --profile "$1" | rows "[input.Roles[] | select($OUTSIDE) | .RoleName] | $LAST"; }

# Every role that a signed-in principal could assume, so a session chained from the exposed sign-in is one of theirs.
chained_roles() {
  aws iam list-roles --output json --profile "$1" | rows "[input.Roles[] | select($OUTSIDE)"'
    | select([.AssumeRolePolicyDocument.Statement] | flatten | any(.Effect == "Allow" and (has("NotPrincipal") or .Principal == "*" or (.Principal | type == "object" and has("AWS")))))
    | .RoleName] | '"$LAST"
}

older_than() { jq -cn --arg t "$1" '{Version: "2012-10-17", Statement: [{Effect: "Deny", Action: ["*"], Resource: ["*"], Condition: {DateLessThan: {"aws:TokenIssueTime": $t}}}]}'; }

cutoff_on() {
  aws iam get-role-policy --role-name "$2" --policy-name "$POLICY" --output json --profile "$1" |
    jq -ern 'input.PolicyDocument | (try .Statement[0].Condition.DateLessThan["aws:TokenIssueTime"] catch null) as $t
      | if . == {Version: "2012-10-17", Statement: [{Effect: "Deny", Action: ["*"], Resource: ["*"], Condition: {DateLessThan: {"aws:TokenIssueTime": $t}}}]} then $t else "changed" end'
}

revoked() {
  local out
  out=$(aws iam list-role-policies --role-name "$2" --output json --profile "$1" | jq -n --arg n "$POLICY" 'input.PolicyNames | any(. == $n)') && [[ $out =~ ^(true|false)$ ]] && echo "$out"
}

revoke() {
  local out
  again aws iam put-role-policy --role-name "$2" --policy-name "$POLICY" --policy-document "$document" --profile "$1" >/dev/null || return 1
  out=$(again cutoff_on "$1" "$2") && [ "$out" = "$cut" ]
}

read_cutoff() {
  local has
  has=$(revoked fidant-dns OrganizationAccountAccessRole) || fail "cut-off unread: run it again"
  [ "$has" = true ] || fail "no cut-off: end has not finished, or lift has"
  cut=$(cutoff_on fidant-dns OrganizationAccountAccessRole) && cutoff=$(jq -nr --arg t "$cut" '$t | fromdateiso8601') && [[ $cutoff =~ ^[0-9]+$ ]] ||
    fail "cut-off unread or changed: run it again, and if it stays, run end again"
}

end_access() {
  local bad='' arn label list a b p r n turn
  clock
  cutoff=$((now + 600))
  cut=$(utc "$cutoff") && soon=$(utc $((cutoff + 60))) && document=$(older_than "$cut") && [ -n "$document" ] || fail "could not work out the cut-off, so nothing was changed: run end again"
  load_sets || fail "could not list the permission sets, so nothing was changed: run end again"
  deny_too || fail "could not work out the denies, so nothing was changed: run end again"
  for arn in $unread; do
    echo "FAILED to read the permission set $arn"
    bad=1
  done
  while read -r arn label; do
    [ -n "$arn" ] || continue
    if edit_set "$arn" "$label"; then echo "denied $name in the permission set $label, in $count accounts"; else echo "FAILED to deny in the permission set $label"; bad=1; fi
  done <<<"$sets"
  if [ -n "$id" ]; then
    list=$(memberships "$id") || { echo "FAILED to list the groups"; bad=1; list=; }
    while read -r a b; do
      [ -n "$a" ] || continue
      label=$(people describe-group --group-id "$b" --query DisplayName --output text) && [ -n "$label" ] || label=$b
      if again people delete-group-membership --membership-id "$a" >/dev/null; then echo "removed $name from the group $label"; else echo "FAILED to remove from the group $label"; bad=1; fi
    done <<<"$list"
    list=$(assignments "$id") || { echo "FAILED to list the assignments"; bad=1; list=; }
    while read -r a b; do
      [ -n "$a" ] || continue
      if unassign "$a" "$b"; then echo "removed an assignment of $name"; else echo "FAILED to remove an assignment of $name"; bad=1; fi
    done <<<"$list"
    list=$(memberships "$id" && assignments "$id") && [ -z "$list" ] || { echo "FAILED to see $name without a group and an assignment"; bad=1; }
  fi
  for p in $PROFILES; do
    n=0
    list=$(chained_roles "$p") || { echo "FAILED to list the roles in $p"; bad=1; list=; }
    for r in $list; do
      if revoke "$p" "$r"; then n=$((n + 1)); else echo "FAILED to revoke $p $r"; bad=1; fi
    done
    echo "revoked $n roles in $p"
  done
  clock
  [ "$now" -lt $((cutoff - 120)) ] || { echo "FAILED to finish before the cut-off"; bad=1; }
  [ -z "$bad" ] || fail "not done: run end again"
  if [ "$1" = everyone ]; then
    held=$(jq -cn --arg t "$cut" 'input | .times = [$t]' <<<"$held") && [ -n "$held" ] || fail "not done: run end again"
    for turn in 0 1 2; do
      [ "$turn" = 0 ] || cutting=1
      while read -r arn label; do
        [ -n "$arn" ] && [ "$(rank "$label")" = "$turn" ] || continue
        edit_set "$arn" "$label" || fail "FAILED to cut off the permission set $label; not done: run end again"
        echo "cut off every older session of the permission set $label"
      done <<<"$sets"
    done
    echo "you are cut off too: wait until $cut, then sign in again"
  fi
  echo "done, cut-off $cut"
}

barred() {
  local out
  out=$(jq -n --arg d "$DENY_ALL" 'input.AttachedPolicies | any(.PolicyArn == $d)') && [[ $out =~ ^(true|false)$ ]] && echo "$out"
}

# Ways in that end doesn't close: IAM users, roles that someone outside the three accounts can take, and account access manager.
strangers() {
  local p list a b out
  for p in $PROFILES; do
    list=$(aws iam list-users --output json --profile "$p" | rows 'input.Users[].UserName') || return 1
    for a in $list; do
      out=$(aws iam list-attached-user-policies --user-name "$a" --output json --profile "$p" | barred) || return 1
      [ "$out" = false ] || continue
      if [ "$p $a" = "fidant-poc fidant-mail" ]; then
        out=$(aws iam list-access-keys --user-name "$a" --output json --profile "$p" | rows 'input.AccessKeyMetadata[] | select(.Status != "Inactive") | .Status') || return 1
        [ -n "$out" ] || continue
      fi
      echo "found $p user $a"
    done
    list=$(aws iam list-roles --output json --profile "$p" | rows "input.Roles[] | select($OUTSIDE)"'
      | .RoleName as $r
      | [[.AssumeRolePolicyDocument.Statement] | flatten | .[] | select(.Effect == "Allow")
        | if has("NotPrincipal") then "NotPrincipal" elif .Principal | type == "string" then .Principal else (.Principal.AWS, .Principal.Federated | values) end] | flatten
      | map(select((test("^(arn:aws:(iam|sts)::)?(\($a)|\($b)|\($c))(:(?!oidc-provider/|saml-provider/)|$)")
          or (test("^arn:aws:iam::(\($a)|\($b)|\($c)):oidc-provider/token.actions.githubusercontent.com$") and ($r | IN("fidant-ci-deploy", "fidant-release")))) | not))
      | select(length > 0) | "\($r) \(join(","))"' --arg a "$mgmt" --arg b "$dns" --arg c "$poc") || return 1
    while read -r a b; do
      [ -n "$a" ] || continue
      out=$(aws iam list-attached-role-policies --role-name "$a" --output json --profile "$p" | barred) || return 1
      [ "$out" = true ] || echo "found $p role $a, which trusts $b"
    done <<<"$list"
  done
  out=$(central organizations list-aws-service-access-for-organization --output json | rows 'input.EnabledServicePrincipals[].ServicePrincipal | select(. == "account-access.amazonaws.com")') || return 1
  [ -z "$out" ] || echo "found fidant-mgmt account access manager, which is on"
}

who() {
  local list
  list=$(rows 'input[] | [.name, .status] + (if .name == $me then ["you"] else [] end) | @tsv' --arg me "$me" <<<"$users") || fail "the users are unread: run who again"
  echo "$list"
  list=$(strangers) || fail "the other ways in are unread: run who again"
  [ -z "$list" ] || fail "$list"
  echo "no other way in found"
}

log_group() {
  local out
  group=$(central cloudformation describe-stacks --stack-name FidantWatch --query "Stacks[0].Outputs[?OutputKey=='LogGroupName'].OutputValue | [0]" --output text) &&
    [[ -n $group && $group != None ]] || fail "trail unread: could not read FidantWatch's log group"
  out=$(central cloudtrail get-trail-status --name fidant-watch --query IsLogging --output text) || fail "trail unread: could not read its status"
  [ "$out" = True ] || fail "the trail fidant-watch is off, which is a finding: turn it on"
}

events() {
  central logs filter-log-events --log-group-name "$group" --start-time "$(($1 * 1000))" --filter-pattern "$2" --query 'events[].message' --output json | rows 'input[] | fromjson | tojson'
}

ISSUER='$.userIdentity.sessionContext.sessionIssuer.userName'
PEOPLE="{ ($ISSUER = \"AWSReservedSSO_*\") || ($ISSUER = \"OrganizationAccountAccessRole\") || ($ISSUER = \"cdk-*\") || (\$.userIdentity.onBehalfOf.userId = \"*\") || (\$.userIdentity.type = \"IAMUser\") || (\$.userIdentity.type = \"FederatedUser\") }"
CENTRAL='{ ($.userIdentity.type = "Root") || ($.eventName = "AssumeRoot") || ($.eventName = "AssumeRoleWithWebIdentity") || ($.eventSource = "sso.amazonaws.com") || ($.eventSource = "sso-directory.amazonaws.com") || ($.eventSource = "identitystore.amazonaws.com") || ($.eventSource = "organizations.amazonaws.com") || ($.eventSource = "account.amazonaws.com") }'

trail() {
  local p r list
  events "$1" "$PEOPLE" || return 1
  for p in $PROFILES; do
    list=$(chained_roles "$p") || return 1
    for r in $list; do
      [[ $r == cdk-* || $r == OrganizationAccountAccessRole ]] || events "$1" "{ $ISSUER = \"$r\" }" || return 1
    done
  done
  [ -z "$2" ] || events "$1" "$CENTRAL"
}

# The first line says in how many accounts the trail shows a recent call of the runner's own, so a dead trail can't look like a quiet one.
TRAIL='
  def n: . // "" | gsub("[-:]|\\.[0-9]+"; "");
  def issuer: .userIdentity.sessionContext.sessionIssuer.userName // "";
  def person:
    if issuer | startswith("AWSReservedSSO_") then .userIdentity.principalId // "" | split(":")[1:] | join(":")
    elif .userIdentity.onBehalfOf.userId then .userIdentity.onBehalfOf.userId as $i | [$users[] | select(.id == $i) | .name] | .[0] // $i
    elif .userIdentity.type | IN("IAMUser", "FederatedUser") then "\(.userIdentity.type) \(.userIdentity.userName // .userIdentity.principalId // "-")"
    else null end;
  def seen: "seen \([.[] | select(person == $me and (.eventTime | n) >= ($fresh | todate | n)) | .recipientAccountId] | unique | length)";
  [inputs] | unique_by(.eventID) | sort_by(.eventTime)'

LIVE='
  | ($cutoff | todate | n) as $c
  | [$users[] | select((.id | IN($h.ids[])) or (.name | IN($h.names[])) | not) | .name] as $fine
  | seen, (.[]
    | select(.errorCode == null and (.eventName | IN("GetCallerIdentity", "Logout") | not) and (.eventTime | n) >= $c)
    | person as $p
    | select(if $p == null then .userIdentity.sessionContext.attributes.creationDate | n | (test("^[0-9]{8}T[0-9]{6}Z$") | not) or . < $c else $p | IN($fine[]) | not end)
    | ["live", .eventTime, .awsRegion, .eventSource, .eventName, $p // issuer] | @tsv)'

READ='
  | def account: {($mgmt): "MGMT", ($dns): "DNS", ($poc): "POC"}[. // ""] // "OTHER";
    def who: person // ([(issuer | select(. != "")), .userIdentity.userName, .userIdentity.invokedBy, .userIdentity.type] | map(values) | .[0]) // "-";
    def named: .eventName | IN("AssumeRole", "AssumeRoleWithSAML", "AssumeRoleWithWebIdentity", "AssumeRoot", "ConsoleLogin", "GetRoleCredentials", "GetSecretValue", "BatchGetSecretValue", "GetInstanceAccessDetails", "DownloadDefaultKeyPair");
    def on: .requestParameters | if type == "object" then [.roleArn, .roleName, .userName, .secretId, .stackName, .functionName, .bucketName, .principalId, .name] | map(strings) | .[0] // "-" else "-" end;
    def cut: person == $me and .eventName == "PutRolePolicy" and .requestParameters.policyName == $policy;
    seen, ([.[] | select(issuer | test("^cdk-.*-cfn-exec-role-") | not)]
      | (.[] | select((.readOnly != true or named) and (cut | not)) | [.eventTime, (.recipientAccountId | account), .awsRegion, .eventSource, .eventName, who, on, (.errorCode // "ok")] | @tsv),
        ([.[] | select(cut)] | group_by(.recipientAccountId)[] | ["your cut-offs", (.[0].recipientAccountId | account), length] | @tsv),
        ([.[] | select(.readOnly == true and (named | not) and person != $me and (person != null or issuer != ""))]
          | group_by([.recipientAccountId, .eventSource, .eventName])[] | ["reads", (.[0].recipientAccountId | account), .[0].eventSource, .[0].eventName, length] | @tsv))'

report() {
  jq -rn --arg me "$me" --argjson users "$users" --argjson h "$held" --argjson cutoff "$cutoff" --argjson fresh "$fresh" \
    --arg mgmt "$mgmt" --arg dns "$dns" --arg poc "$poc" --arg policy "$POLICY" "$TRAIL$1"
}

LATE="trail late: it doesn't show your own calls of the last 30 minutes in all three accounts; run it again in 5 minutes"

refused() {
  local out
  out=$(decision "$1" "$2" "$4" "$5" "$6") || out=unread
  [ "$out" = explicitDeny ] || { echo "$1 ${2##*/}: $3 $out"; return 1; }
}

# Every denied user who still exists must be disabled, with no group and no assignment.
closed() {
  local list a b c out bad=''
  list=$(rows 'input[] | select((.id | IN($h.ids[])) or (.name | IN($h.names[]))) | "\(.id) \(.status) \(.name)"' --argjson h "$held" <<<"$users") || { echo "users unread"; return 1; }
  while read -r a b c; do
    [ -n "$a" ] || continue
    [ "$b" = DISABLED ] || { echo "$c is $b, not DISABLED"; bad=1; }
    if ! out=$(memberships "$a"); then
      echo "groups of $c unread"
      bad=1
    elif [ -n "$out" ]; then
      echo "$c is in a group"
      bad=1
    fi
    if ! out=$(assignments "$a"); then
      echo "assignments of $c unread"
      bad=1
    elif [ -n "$out" ]; then
      echo "$c has an assignment"
      bad=1
    fi
  done <<<"$list"
  [ -z "$bad" ]
}

check() {
  local bad='' arn label p r list out n=0 ids names times old
  read_cutoff
  clock
  [ "$now" -ge $((cutoff + 900)) ] || fail "too early: run it again in $((cutoff + 900 - now)) seconds"
  soon=$(utc "$now") && old=$(utc $((cutoff - 60))) || fail "could not work out the times: run check again"
  load_sets || fail "permission sets unread: run check again"
  for arn in $unread; do
    echo "permission set unread $arn"
    bad=1
  done
  if [ -z "$id" ]; then
    out=$(jq -n --arg n "$name" 'input.names | any(. == $n)' <<<"$held") && [ "$out" = true ] || fail "found no user $name, and no deny on that name; who lists the users"
  fi
  deny_too && ids=$(rows 'input.ids[]' <<<"$held") && names=$(rows 'input.names[]' <<<"$held") && times=$(rows 'input.times[]' <<<"$held") || fail "denies unread: run check again"
  while read -r arn label; do
    [ -n "$arn" ] || continue
    out=$(inline "$arn") && out=$(policy '. == with($h)' <<<"$out") || out=
    case $out in
    true) ;;
    false) echo "not denied in the permission set $label"; bad=1 ;;
    *) echo "permission set unread $label"; bad=1 ;;
    esac
  done <<<"$sets"
  for p in $PROFILES; do
    list=$(sso_roles "$p") && [ -n "$list" ] || { echo "Identity Center's roles unread in $p"; bad=1; list=; }
    for arn in $list; do
      for r in $ids; do refused "$p" "$arn" "user ID $r" "$r" none "$soon" || bad=1; done
      for r in $names; do refused "$p" "$arn" "$r" none "$r" "$soon" || bad=1; done
      [ -z "$times" ] || refused "$p" "$arn" "an older session" none none "$old" || bad=1
      out=$(decision "$p" "$arn" "$own" "$me" "$soon") || out=unread
      [[ $out =~ ^(allowed|implicitDeny)$ ]] || { echo "$p ${arn##*/}: you $out"; bad=1; }
    done
    list=$(chained_roles "$p") || { echo "roles unread in $p"; bad=1; list=; }
    for r in $list; do
      out=$(revoked "$p" "$r") && { [ "$out" = false ] || out=$(cutoff_on "$p" "$r"); } || out=
      case $out in
      "$cut") n=$((n + 1)) ;;
      '') echo "role unread $p $r"; bad=1 ;;
      *) echo "not revoked $p $r"; bad=1 ;;
      esac
    done
  done
  closed || bad=1
  if ! list=$(strangers); then
    echo "the other ways in are unread"
    bad=1
  elif [ -n "$list" ]; then
    echo "$list"
    bad=1
  fi
  log_group
  fresh=$((now - 1800))
  [ "$fresh" -ge "$cutoff" ] || fresh=$cutoff
  if out=$(trail "$cutoff" '' | report "$LIVE") && [[ $out == "seen "* ]]; then
    [ "${out%%$'\n'*}" = "seen 3" ] || { echo "$LATE"; bad=1; }
    [[ $out != *$'\n'* ]] || { echo "${out#*$'\n'}"; bad=1; }
  else
    echo "trail unread"
    bad=1
  fi
  [ -z "$bad" ] || fail "not ended"
  echo "ended, $n roles revoked, $(((now - cutoff) / 60)) minutes after the cut-off"
}

read_trail() {
  local since out
  clock
  [[ $1 =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] && since=$(jq -nr --arg t "$1" '$t | fromdateiso8601') && [[ $since =~ ^[0-9]+$ ]] && [ "$since" -le "$now" ] ||
    fail "since: give a past time such as 2026-12-21T00:00:00Z"
  log_group
  held=$NOBODY cutoff=0 fresh=$((now - 1800))
  out=$(trail "$since" central | report "$READ") && [[ $out == "seen "* ]] || fail "trail unread: run read again"
  [[ $out != *$'\n'* ]] || echo "${out#*$'\n'}"
  [ "${out%%$'\n'*}" = "seen 3" ] || fail "$LATE"
  echo "end of the trail since $1"
}

lift() {
  local arn label p r list out
  read_cutoff
  clock
  [ "$now" -ge $((cutoff + 87300)) ] || fail "too early: run it again in $((cutoff + 87300 - now)) seconds"
  soon=$(utc "$now") || fail "could not work out the time: run lift again"
  load_sets && [ -z "$unread" ] || fail "could not read the permission sets: run lift again"
  closed || fail "not lifted"
  held=$NOBODY
  while read -r arn label; do
    [ -n "$arn" ] || continue
    edit_set "$arn" "$label" || fail "could not lift in the permission set $label: run lift again"
    echo "lifted the permission set $label, in $count accounts"
  done <<<"$sets"
  for p in $PROFILES; do
    list=$(all_roles "$p") || fail "could not list the roles in $p: run lift again"
    for r in $list; do
      out=$(revoked "$p" "$r") || fail "could not read $p $r: run lift again"
      [ "$out" = true ] || continue
      again aws iam delete-role-policy --role-name "$r" --policy-name "$POLICY" --profile "$p" >/dev/null && out=$(again revoked "$p" "$r") && [ "$out" = false ] || fail "could not lift $p $r: run lift again"
    done
    echo "lifted the roles in $p"
  done
  echo "lifted"
}

main() {
  case "${1:-} $#" in
  "who 1" | "end 2" | "check 2" | "read 2" | "lift 1") ;;
  "end 3") [ "$3" = everyone ] || [ "$3" = gone ] || usage ;;
  *) usage ;;
  esac
  signin
  case $1 in
  who) who ;;
  end)
    target "$2"
    if [ "${3:-}" = gone ]; then
      [ -z "$id" ] || fail "$name is still a user, so nothing was changed: leave out gone"
    else
      [ -n "$id" ] || fail "Identity Center: found no user $name, so nothing was changed; who lists them"
    fi
    end_access "${3:-}"
    ;;
  check)
    target "$2"
    check
    ;;
  read) read_trail "$2" ;;
  lift) lift ;;
  esac
}

# An error from AWS names the account, so all output passes this mask.
main "$@" 2>&1 | sed -E 's/[0-9]{12}/ACCOUNT/g'
