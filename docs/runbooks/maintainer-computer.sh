#!/usr/bin/env bash
# Ends an exposed maintainer's AWS access in all three accounts; the runbook says when to run each mode.
set -euo pipefail

PROFILES="fidant-mgmt fidant-poc fidant-dns"
POLICY=FidantRevokeOlderSessions
me=

usage() {
  echo "usage: bash $0 who | end <username> [everyone] | check <username> | read <username> <since> | lift <username>"
  exit 1
}

fail() {
  echo "$1"
  exit 1
}

central() { aws "$@" --profile fidant-mgmt --region eu-north-1; }
admin() { central sso-admin "$@" --instance-arn "$instance"; }
people() { central identitystore "$@" --identity-store-id "$store"; }
utc() { jq -nr --argjson s "$1" '$s | todate'; }

again() {
  local _
  for _ in 1 2 3 4; do
    "$@" && return 0
    sleep "${PAUSE:-3}"
  done
  "$@"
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
    case $p in
    fidant-mgmt) mgmt=$account ;;
    fidant-poc) poc=$account ;;
    fidant-dns) dns=$account ;;
    esac
  done
  [ "$(central organizations describe-organization --query Organization.MasterAccountId --output text)" = "$mgmt" ] ||
    fail "sign-in: the profile fidant-mgmt is not in the management account"
  out=$(central sso-admin list-instances --output json | jq -r --arg a "$mgmt" '[.Instances[] | select(.OwnerAccountId == $a)] | select(length == 1) | .[0] | [.InstanceArn, .IdentityStoreId] | @tsv') && [ -n "$out" ] ||
    fail "Identity Center: could not find the organization's instance"
  read -r instance store <<<"$out"
  echo "signed in as $me"
}

id_of() {
  people get-user-id --alternate-identifier "$(jq -nc --arg u "$1" '{UniqueAttribute: {AttributePath: "userName", AttributeValue: $u}}')" --query UserId --output text
}

target() {
  own=$(id_of "$me") || fail "Identity Center: could not find your own user, $me"
  id=$(id_of "$1") || fail "Identity Center: found no user $1; who lists them"
  name=$(people describe-user --user-id "$id" --query UserName --output text) || fail "Identity Center: could not read the user $1"
  [[ -n $id && $id != "$own" && $name != "$me" ]] || fail "$1 is your own user, so nothing was changed"
  [[ $name =~ ^[A-Za-z0-9_+=,.@-]+$ ]] || fail "the username $1 has a character that the policy can't take literally"
}

sets() { admin list-permission-sets --query 'PermissionSets[]' --output json | jq -r '.[]'; }
set_name() { admin describe-permission-set --permission-set-arn "$1" --query PermissionSet.Name --output text; }

inline() {
  admin get-inline-policy-for-permission-set --permission-set-arn "$1" --output json |
    jq -c '.InlinePolicy // "" | if . == "" then {Version: "2012-10-17", Statement: []} else fromjson | .Statement |= ([.] | flatten) end'
}

EDIT='
  def held($sid; $op; $key): [.Statement[] | select(.Sid == $sid) | .Condition[$op][$key]] | flatten;
  def deny($sid; $op; $key; $values): if $values == [] then [] else [{Sid: $sid, Effect: "Deny", Action: "*", Resource: "*", Condition: {($op): {($key): $values}}}] end;
  held("FidantDenyExposedId"; "StringEquals"; "identitystore:userId") as $ids
  | held("FidantDenyExposedName"; "StringLike"; "aws:userid") as $names
  | held("FidantDenyExposedOlder"; "DateLessThan"; "aws:TokenIssueTime") as $times
  | ["*:\($name)"] as $n
  | .Statement |= map(select(.Sid // "" | startswith("FidantDenyExposed") | not))
  | .Statement += if $add then
      deny("FidantDenyExposedId"; "StringEquals"; "identitystore:userId"; $ids + [$id] | unique)
      + deny("FidantDenyExposedName"; "StringLike"; "aws:userid"; $names + $n | unique)
      + deny("FidantDenyExposedOlder"; "DateLessThan"; "aws:TokenIssueTime"; if $older == "" then $times else [$older] end)
    else
      deny("FidantDenyExposedId"; "StringEquals"; "identitystore:userId"; $ids - [$id])
      + deny("FidantDenyExposedName"; "StringLike"; "aws:userid"; $names - $n)
    end'

settled() {
  local status _
  for _ in $(seq 60); do
    status=$("$@") || return 1
    case $status in
    SUCCEEDED) return 0 ;;
    FAILED) return 1 ;;
    esac
    sleep "${PAUSE:-2}"
  done
  return 1
}

provision() {
  local request
  count=$(admin list-accounts-for-provisioned-permission-set --permission-set-arn "$1" --query 'AccountIds[]' --output json | jq length) || return 1
  [ "$count" != 0 ] || return 0
  request=$(again admin provision-permission-set --permission-set-arn "$1" --target-type ALL_PROVISIONED_ACCOUNTS --query PermissionSetProvisioningStatus.RequestId --output text) || return 1
  settled admin describe-permission-set-provisioning-status --provision-permission-set-request-id "$request" --query PermissionSetProvisioningStatus.Status --output text
}

# The statements go beside whatever inline policy the permission set already has, because a put replaces all of it.
edit_set() {
  local before after
  before=$(inline "$1") || return 1
  after=$(jq -c --arg id "$id" --arg name "$name" --arg older "$3" --argjson add "$2" "$EDIT" <<<"$before") || return 1
  if [ "$(jq '.Statement | length' <<<"$after")" != 0 ]; then
    again admin put-inline-policy-to-permission-set --permission-set-arn "$1" --inline-policy "$after" || return 1
  elif [ "$before" != "$after" ]; then
    again admin delete-inline-policy-from-permission-set --permission-set-arn "$1" || return 1
  fi
  provision "$1" && [ "$(inline "$1" | jq -cS .)" = "$(jq -cS . <<<"$after")" ]
}

memberships() {
  people list-group-memberships-for-member --member-id "UserId=$id" --output json | jq -r '.GroupMemberships[] | [.MembershipId, .GroupId] | @tsv'
}

assignments() {
  admin list-account-assignments-for-principal --principal-id "$id" --principal-type USER --output json |
    jq -r --arg id "$id" '.AccountAssignments[] | select(.PrincipalType == "USER" and .PrincipalId == $id) | [.AccountId, .PermissionSetArn] | @tsv'
}

unassign() {
  local request
  request=$(again admin delete-account-assignment --target-id "$1" --target-type AWS_ACCOUNT --permission-set-arn "$2" --principal-type USER --principal-id "$id" --query AccountAssignmentDeletionStatus.RequestId --output text) || return 1
  settled admin describe-account-assignment-deletion-status --account-assignment-deletion-request-id "$request" --query AccountAssignmentDeletionStatus.Status --output text
}

# Every role that a signed-in principal could assume, so a session chained from the exposed sign-in is one of theirs.
chained_roles() {
  aws iam list-roles --output json --profile "$1" | jq -r '
    [.Roles[]
    | select(.Path | startswith("/aws-reserved/") or startswith("/aws-service-role/") | not)
    | select([.AssumeRolePolicyDocument.Statement] | flatten | any(.Effect == "Allow" and (.Principal == "*" or (.Principal | type == "object" and has("AWS")))))
    | .RoleName] | sort_by(. == "OrganizationAccountAccessRole") | .[]'
}

older_than() { jq -nc --arg t "$1" '{Version: "2012-10-17", Statement: [{Effect: "Deny", Action: ["*"], Resource: ["*"], Condition: {DateLessThan: {"aws:TokenIssueTime": $t}}}]}'; }
cutoff_on() { aws iam get-role-policy --role-name "$2" --policy-name "$POLICY" --query 'PolicyDocument.Statement[0].Condition.DateLessThan."aws:TokenIssueTime"' --output text --profile "$1"; }

revoke() {
  again aws iam put-role-policy --role-name "$2" --policy-name "$POLICY" --policy-document "$(older_than "$3")" --profile "$1" &&
    [ "$(cutoff_on "$1" "$2")" = "$3" ]
}

read_cutoff() {
  local t
  t=$(cutoff_on fidant-dns OrganizationAccountAccessRole) && cutoff=$(jq -nr --arg t "$t" '$t | fromdateiso8601') ||
    fail "cut-off: OrganizationAccountAccessRole in fidant-dns holds no $POLICY; run end first"
}

end_access() {
  local bad='' older='' arn label list a b p r n
  cutoff=$(($(date +%s) + 600))
  [ "$1" != everyone ] || older=$(utc "$cutoff")
  list=$(sets) && [ -n "$list" ] || { echo "FAILED to list the permission sets"; bad=1; }
  for arn in $list; do
    label=$(set_name "$arn") || label=$arn
    if edit_set "$arn" true "$older"; then echo "denied $name in the permission set $label, in $count accounts"; else echo "FAILED to deny in the permission set $label"; bad=1; fi
  done
  list=$(memberships) || { echo "FAILED to list the groups"; bad=1; }
  while IFS=$'\t' read -r a b; do
    [ -n "$a" ] || continue
    label=$(people describe-group --group-id "$b" --query DisplayName --output text) || label=$b
    if people delete-group-membership --membership-id "$a"; then echo "removed $name from the group $label"; else echo "FAILED to remove from the group $label"; bad=1; fi
  done <<<"$list"
  list=$(assignments) || { echo "FAILED to list the assignments"; bad=1; }
  while IFS=$'\t' read -r a b; do
    [ -n "$a" ] || continue
    label=$(set_name "$b") || label=$b
    if unassign "$a" "$b"; then echo "removed $name's own assignment of $label in one account"; else echo "FAILED to remove an assignment of $label"; bad=1; fi
  done <<<"$list"
  for p in $PROFILES; do
    n=0
    list=$(chained_roles "$p") || { echo "FAILED to list the roles in $p"; bad=1; }
    for r in $list; do
      if revoke "$p" "$r" "$(utc "$cutoff")"; then n=$((n + 1)); else echo "FAILED to revoke $p $r"; bad=1; fi
    done
    echo "revoked $n roles in $p"
  done
  [ "$(date +%s)" -lt $((cutoff - 120)) ] || { echo "FAILED to finish before the cut-off"; bad=1; }
  [ -z "$bad" ] || fail "not done: run end again"
  echo "done, cut-off $(utc "$cutoff")"
}

log_group() {
  group=$(central cloudformation describe-stacks --stack-name FidantWatch --query "Stacks[0].Outputs[?OutputKey=='LogGroupName'].OutputValue | [0]" --output text) &&
    [[ -n $group && $group != None ]] || fail "trail: could not read FidantWatch's log group"
}

events() {
  central logs filter-log-events --log-group-name "$group" --start-time "$(($1 * 1000))" --filter-pattern "$2" --query 'events[].message' --output json | jq -c '.[] | fromjson'
}

exposed_pattern() { echo "{ (\$.userIdentity.principalId = \"*:$name\") || (\$.userIdentity.onBehalfOf.userId = \"$id\") }"; }
CHAINED='{ ($.userIdentity.sessionContext.sessionIssuer.userName = "OrganizationAccountAccessRole") || ($.userIdentity.sessionContext.sessionIssuer.userName = "cdk-*") }'
CENTRAL='{ ($.userIdentity.type = "Root") || ($.userIdentity.type = "IAMUser") || ($.eventName = "AssumeRoot") || ($.eventName = "AssumeRoleWithWebIdentity") || ($.eventSource = "sso.amazonaws.com") || ($.eventSource = "sso-directory.amazonaws.com") || ($.eventSource = "identitystore.amazonaws.com") || ($.eventSource = "organizations.amazonaws.com") || ($.eventSource = "account.amazonaws.com") }'

LIVE='
  def n: . // "" | gsub("[-:]|\\.[0-9]+"; "");
  ($cutoff | todate | n) as $c
  | select(.errorCode == null and (.eventName | IN("GetCallerIdentity", "Logout") | not) and (.eventTime | n) >= $c)
  | ((.userIdentity.principalId // "" | endswith(":" + $name)) or .userIdentity.onBehalfOf.userId == $id) as $exposed
  | select($exposed or (.userIdentity.sessionContext.attributes.creationDate | n | (test("^[0-9]{8}T[0-9]{6}Z$") | not) or . < $c))
  | ["live", .eventTime, .awsRegion, .eventSource, .eventName, (if $exposed then $name else .userIdentity.sessionContext.sessionIssuer.userName end)] | @tsv'

decision() {
  aws iam simulate-principal-policy --policy-source-arn "$2" --action-names iam:CreateUser --context-entries "ContextKeyName=identitystore:userId,ContextKeyValues=$3,ContextKeyType=string" --query 'EvaluationResults[0].EvalDecision' --output text --profile "$1"
}

check() {
  local bad='' arn p r list out theirs yours now status n=0
  read_cutoff
  now=$(date +%s)
  [ "$now" -ge $((cutoff + 900)) ] || fail "too early: run it again in $((cutoff + 900 - now)) seconds"
  list=$(sets) && [ -n "$list" ] || { echo "permission sets unread"; bad=1; }
  for arn in $list; do
    inline "$arn" | jq -e --arg id "$id" --arg n "*:$name" '[.Statement[] | select(.Effect == "Deny" and .Action == "*" and .Resource == "*") | .Condition] | any(.StringEquals["identitystore:userId"] // [] | index([$id])) and any(.StringLike["aws:userid"] // [] | index([$n]))' >/dev/null ||
      { echo "not denied in the permission set $(set_name "$arn")"; bad=1; }
  done
  for p in $PROFILES; do
    list=$(aws iam list-roles --path-prefix /aws-reserved/sso.amazonaws.com/ --query 'Roles[].Arn' --output json --profile "$p" | jq -r '.[]') && [ -n "$list" ] || { echo "Identity Center's roles unread in $p"; bad=1; }
    for arn in $list; do
      theirs=$(decision "$p" "$arn" "$id") || theirs=unread
      yours=$(decision "$p" "$arn" "$own") || yours=unread
      [[ $theirs == explicitDeny && $yours =~ ^(allowed|implicitDeny)$ ]] || { echo "$p ${arn##*/}: $name $theirs, $me $yours"; bad=1; }
    done
    list=$(chained_roles "$p") || { echo "roles unread in $p"; bad=1; }
    for r in $list; do
      if [ "$(cutoff_on "$p" "$r")" = "$(utc "$cutoff")" ]; then n=$((n + 1)); else echo "not revoked $p $r"; bad=1; fi
    done
  done
  out=$(memberships) && [ -z "$out" ] || { echo "$name is in a group"; bad=1; }
  out=$(assignments) && [ -z "$out" ] || { echo "$name has an assignment"; bad=1; }
  status=$(people describe-user --user-id "$id" --query UserStatus --output text) || status=unread
  [ "$status" = DISABLED ] || { echo "$name is $status, not DISABLED"; bad=1; }
  log_group
  out=$({ events "$cutoff" "$(exposed_pattern)" && events "$cutoff" "$CHAINED"; } | jq -r --arg name "$name" --arg id "$id" --argjson cutoff "$cutoff" "$LIVE") || { echo "trail unread"; bad=1; }
  [ -z "$out" ] || { sort -u <<<"$out"; bad=1; }
  [ -z "$bad" ] || fail "not ended"
  echo "ended, $n roles revoked, $(((now - cutoff) / 60)) minutes after the cut-off"
}

READ='
  def account: {($mgmt): "MGMT", ($dns): "DNS", ($poc): "POC"}[. // ""] // "OTHER";
  def issuer: .userIdentity.sessionContext.sessionIssuer.userName // "";
  def is($n; $i): (.userIdentity.principalId // "" | endswith(":" + $n)) or .userIdentity.onBehalfOf.userId == $i;
  def who: if is($name; $id) then $name elif is($me; $own) then $me
    else [(issuer | select(. != "")), .userIdentity.userName, .userIdentity.invokedBy, .userIdentity.type] | map(values) | .[0] // "-" end;
  def named: .eventName | IN("AssumeRole", "AssumeRoleWithSAML", "AssumeRoleWithWebIdentity", "AssumeRoot", "ConsoleLogin", "GetRoleCredentials", "GetSecretValue", "BatchGetSecretValue", "GetInstanceAccessDetails", "DownloadDefaultKeyPair");
  def on: .requestParameters | if type == "object" then [.roleArn, .roleName, .userName, .secretId, .stackName, .functionName, .bucketName, .principalId, .name] | map(strings) | .[0] // "-" else "-" end;
  [.[] | select(issuer | test("^cdk-.*-cfn-exec-role-") | not)] | unique_by(.eventID) | sort_by(.eventTime)
  | (.[] | select(.readOnly != true or named) | [.eventTime, (.recipientAccountId | account), .awsRegion, .eventSource, .eventName, who, on, (.errorCode // "ok")] | @tsv),
    ([.[] | select(.readOnly == true and (named | not) and (is($name; $id) or issuer == "OrganizationAccountAccessRole"))]
      | group_by([.recipientAccountId, .eventSource, .eventName])[] | ["reads", (.[0].recipientAccountId | account), .[0].eventSource, .[0].eventName, length] | @tsv)'

read_trail() {
  local since
  [[ $1 =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] && since=$(jq -nr --arg t "$1" '$t | fromdateiso8601') && [ "$since" -le "$(date +%s)" ] ||
    fail "since: give a past time such as 2026-12-21T00:00:00Z"
  log_group
  { events "$since" "$(exposed_pattern)" && events "$since" "$CHAINED" && events "$since" "$CENTRAL"; } |
    jq -rs --arg name "$name" --arg id "$id" --arg me "$me" --arg own "$own" --arg mgmt "$mgmt" --arg dns "$dns" --arg poc "$poc" "$READ" ||
    fail "trail unread"
  echo "end of the trail since $1"
}

lift() {
  local arn label p r list held now left=0
  read_cutoff
  now=$(date +%s)
  [ "$now" -ge $((cutoff + 87300)) ] || fail "too early: run it again in $((cutoff + 87300 - now)) seconds"
  [ "$(people describe-user --user-id "$id" --query UserStatus --output text)" = DISABLED ] || fail "$name is not disabled"
  list=$(memberships) && [ -z "$list" ] && list=$(assignments) && [ -z "$list" ] || fail "$name still has a group or an assignment"
  list=$(sets) && [ -n "$list" ] || fail "could not list the permission sets"
  for arn in $list; do
    label=$(set_name "$arn") || label=$arn
    edit_set "$arn" false "" || fail "could not lift in the permission set $label; run lift again"
    echo "lifted $name in the permission set $label, in $count accounts"
    held=$(inline "$arn" | jq '[.Statement[] | select(.Sid // "" | startswith("FidantDenyExposed"))] | length') || fail "could not read the permission set $label; run lift again"
    left=$((left + held))
  done
  [ "$left" = 0 ] || fail "another user is still denied, so the roles stay revoked: run lift for that user"
  for p in $PROFILES; do
    list=$(chained_roles "$p") || fail "could not list the roles in $p; run lift again"
    for r in $list; do
      held=$(aws iam list-role-policies --role-name "$r" --query "contains(PolicyNames, '$POLICY')" --output text --profile "$p") || fail "could not read $p $r; run lift again"
      [ "$held" = True ] || continue
      aws iam delete-role-policy --role-name "$r" --policy-name "$POLICY" --profile "$p" || fail "could not lift $p $r; run lift again"
    done
    echo "lifted the roles in $p"
  done
  echo "lifted"
}

main() {
  case "${1:-} $#" in
  "who 1" | "end 2" | "check 2" | "read 3" | "lift 2") ;;
  "end 3") [ "$3" = everyone ] || usage ;;
  *) usage ;;
  esac
  signin
  [ "$1" = who ] || target "$2"
  case $1 in
  who) people list-users --query 'Users[].[UserName, UserStatus]' --output json | jq -r --arg me "$me" '.[] | . + (if .[0] == $me then ["you"] else [] end) | @tsv' ;;
  end) end_access "${3:-}" ;;
  check) check ;;
  read) read_trail "$3" ;;
  lift) lift ;;
  esac
}

# An error from AWS names the account, so all output passes this mask.
main "$@" 2>&1 | sed -E 's/[0-9]{12}/ACCOUNT/g'
