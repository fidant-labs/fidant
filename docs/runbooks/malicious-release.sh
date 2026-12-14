#!/usr/bin/env bash
# Takes a bad release off fidant.se and cleans up after it; the runbook says when to run each mode.
set -euo pipefail
export AWS_PAGER=

REPO=fidant-labs/fidant
here=$(dirname "$0")
WORKER="self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) await caches.delete(k); await self.registration.unregister(); for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url); })()));"
account=
hint=

usage() {
  echo "usage: bash $0 try | stop | check <run id> | clean <run id> | lift <run id> | restore fidant.eu|fidant.org | down-code" >&2
  exit 1
}

fail() {
  echo "$1" >&2
  [ -z "$hint" ] || echo "$hint" >&2
  exit 1
}

# An access error names the account, so no aws call prints its stderr.
cf() { aws cloudfront "$@" --profile fidant-poc --region us-east-1 2>/dev/null; }
s3() { aws s3api "$@" --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account" 2>/dev/null; }

down_code() {
  cat <<EOF
const WORKER = "$WORKER";
function handler(event) {
  if (event.context.eventType === "viewer-response") {
    return event.response;
  }
  const headers = {
    "strict-transport-security": { value: "max-age=31536000; includeSubDomains" },
    "cache-control": { value: "no-store" },
    "x-fidant-down": { value: "1" },
  };
  const worker = event.request.headers["service-worker"];
  if (worker && worker.value === "script") {
    headers["content-type"] = { value: "text/javascript; charset=utf-8" };
    return { statusCode: 200, statusDescription: "OK", headers: headers, body: { encoding: "text", data: WORKER } };
  }
  headers["content-type"] = { value: "text/plain; charset=utf-8" };
  return {
    statusCode: 503,
    statusDescription: "Service Unavailable",
    headers: headers,
    body: { encoding: "text", data: "fidant.se is down while we fix a problem.\nfidant.se är nere medan vi åtgärdar ett problem.\n" },
  };
}
EOF
}

signin() {
  local out arn role
  [ -z "$account" ] || return 0
  out=$(aws sts get-caller-identity --profile fidant-poc --region us-east-1 --query '[Account, Arn]' --output text 2>/dev/null) ||
    fail "sign-in: the profile fidant-poc has no session; run aws sso login --sso-session fidant"
  read -r account arn <<<"$out"
  role=${arn#*:assumed-role/}
  role=${role%%/*}
  [[ $account =~ ^[0-9]{12}$ && $role == AWSReservedSSO_* ]] || fail "sign-in: the profile fidant-poc is not a maintainer's own sign-in"
  bucket=fidant-pages-$account-eu-north-1
  echo "signed in as ${role%_*}"
}

settled() {
  local status
  status=$(aws cloudformation describe-stacks --stack-name FidantPages --profile fidant-poc --region us-east-1 --query 'Stacks[0].StackStatus' --output text 2>/dev/null) ||
    fail "FidantPages: could not read its status"
  case $status in
  *_IN_PROGRESS) fail "FidantPages: it is $status, and its deploy can publish over this; run this again once it has settled" ;;
  esac
}

site() {
  settled
  id=$(aws cloudformation describe-stacks --stack-name FidantPages --profile fidant-poc --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='SiteDistributionId'].OutputValue | [0]" --output text 2>/dev/null) &&
    [[ $id =~ ^E[0-9A-Z]{12,14}$ ]] || fail "fidant.se distribution: could not read FidantPages's SiteDistributionId output"
  echo "fidant.se distribution $id"
}

zone() {
  settled
  id=$(cf list-distributions --query "DistributionList.Items[?contains(Aliases.Items || \`[]\`, '$1')].Id | [0]" --output text) &&
    [[ $id =~ ^E[0-9A-Z]{12,14}$ ]] || fail "$1 distribution: no distribution has the name $1"
  echo "$1 distribution $id"
}

function_of() {
  local arn
  arn=$(cf get-distribution-config --id "$1" --query "DistributionConfig.DefaultCacheBehavior.FunctionAssociations.Items[?EventType=='viewer-request'].FunctionARN | [0]" --output text) ||
    fail "$2 function: could not read the distribution"
  fn=${arn##*/}
  [[ $fn =~ ^[A-Za-z0-9_-]{1,64}$ && $fn != None ]] || fail "$2 function: the distribution has no viewer-request function"
  echo "$2 function $fn"
}

describe() {
  local out
  out=$(cf describe-function --name "$1" --stage DEVELOPMENT --output json) || fail "$2: could not read the function"
  etag=$(jq -r .ETag <<<"$out")
  config=$(jq -c .FunctionSummary.FunctionConfig <<<"$out")
  [[ $etag =~ ^[A-Z0-9]+$ && $config == "{"* ]] || fail "$2: unexpected answer about the function"
}

put_dev() {
  describe "$1" "$3"
  cf update-function --name "$1" --if-match "$etag" --function-config "$config" --function-code "fileb://$2" >/dev/null ||
    fail "$3: could not put the code in the function's DEVELOPMENT stage"
  describe "$1" "$3"
}

publish() {
  cf publish-function --name "$1" --if-match "$etag" >/dev/null || fail "$2: could not publish the function"
  published=$SECONDS
}

code() {
  cf get-function --name "$1" --stage "$2" "$3" >/dev/null || fail "$4: could not read the function's $2 code"
}

main_code() {
  git -C "$here" fetch -q origin main || fail "main's edge code: could not fetch origin"
  mkdir -p "$dir/main/src" "$dir/main/edge"
  git -C "$here" show refs/remotes/origin/main:apps/infra/src/edge-code.ts >"$dir/main/src/edge-code.ts" &&
    git -C "$here" show refs/remotes/origin/main:apps/infra/edge/site.js >"$dir/main/edge/site.js" &&
    node --input-type=module -e 'const { edgeFunctionCode } = await import(process.argv[1]); process.stdout.write(edgeFunctionCode);' \
      "$dir/main/src/edge-code.ts" >"$dir/main.js" || fail "main's edge code: could not build it"
}

live_is_main() {
  code "$1" LIVE "$dir/live-$1.js" "$1"
  cmp -s "$dir/live-$1.js" "$dir/main.js"
}

event() {
  printf '{"version":"1.0","context":{"eventType":"viewer-request"},"viewer":{"ip":"192.0.2.1"},"request":{"method":"GET","uri":"%s","querystring":{},"headers":{"host":{"value":"%s"}%s},"cookies":{}}}' "$1" "$2" "$3"
}

tested() {
  local e out c max=0
  event / "$2" "" >"$dir/page.json"
  event /signals.json "$2" "" >"$dir/signals.json"
  event /sw.js "$2" ',"service-worker":{"value":"script"}' >"$dir/worker.json"
  for e in page signals worker; do
    out=$(cf test-function --name "$1" --if-match "$etag" --stage DEVELOPMENT --event-object "fileb://$dir/$e.json" --output json) ||
      { echo "$2: test-function failed on the $e event" >&2; return 1; }
    jq -e --arg e "$e" --arg w "$WORKER" '.TestResult.FunctionOutput | fromjson | .response
      | if $e == "worker" then .statusCode == 200 and (.headers["content-type"].value | startswith("text/javascript"))
          and ((.body | if type == "object" then .data else . end) == $w)
        else .statusCode == 503 and .headers["x-fidant-down"].value == "1" end' <<<"$out" >/dev/null 2>&1 ||
      { echo "$2: the down code gave the $e event a wrong answer" >&2; return 1; }
    c=$(jq -r .TestResult.ComputeUtilization <<<"$out")
    [[ $c =~ ^[0-9]+$ ]] || { echo "$2: test-function gave no compute utilization for the $e event" >&2; return 1; }
    [ "$c" -le "$max" ] || max=$c
  done
  echo "down code answers 503 and the worker (compute $max)"
}

poll() {
  local step=$1 start=$SECONDS
  shift
  until "$@"; do
    [ $((SECONDS - start)) -lt 900 ] || fail "$step: not seen within 15 minutes"
    sleep 5
  done
}

answers() { [ "$(curl -s --max-time 10 "${@:2}")" = "$1" ]; }
worker_at() { curl -s --max-time 10 -H 'service-worker: script' "$1" | cmp -s - "$dir/worker.js"; }
served() { curl -s --max-time 10 https://fidant.se/ | cmp -s - "$web/pages/index.html"; }

down() {
  down_code >"$dir/down.js"
  printf '%s' "$WORKER" >"$dir/worker.js"
  put_dev "$2" "$dir/down.js" "$3"
  tested "$2" "$3" || fail "$3: the down code failed its test, so nothing was published"
  publish "$2" "$3"
  poll "$3 down" answers "503 1" -o /dev/null -w '%{http_code} %header{x-fidant-down}' "https://$3/"
  echo "$3 down after $((SECONDS - published)) s"
  poll "$3 worker" worker_at "https://$3/sw.js"
  echo "$3 answers the worker"
  cf wait distribution-deployed --id "$1" >/dev/null || fail "$3: the distribution did not finish deploying within 35 minutes"
  echo "$3 deployed after $((SECONDS - published)) s"
}

restore_zone() {
  put_dev "$1" "$dir/main.js" "$2"
  publish "$1" "$2"
  poll "$2 redirect" answers "301 https://fidant.se/x" -o /dev/null -w '%{http_code} %{redirect_url}' "https://$2/x"
  echo "$2 redirects again after $((SECONDS - published)) s"
  live_is_main "$1" || fail "$2 live: the live code is not main's"
  echo "$2 live restored"
}

gate() {
  local out run sha status conclusion tip
  out=$(gh run list --repo "$REPO" --workflow release.yml --branch production --limit 1 --json databaseId,headSha,status,conclusion \
    --jq '.[0] | "\(.databaseId) \(.headSha) \(.status) \(.conclusion)"') || fail "release run: could not list the release runs"
  read -r run sha status conclusion <<<"$out"
  [ "$run" = "$1" ] || fail "release run: $1 is not the newest release run on production"
  git -C "$here" fetch -q origin production || fail "release run: could not fetch origin"
  tip=$(git -C "$here" rev-parse refs/remotes/origin/production)
  [ "$sha" = "$tip" ] || fail "release run: run $1 released $sha, but production is at $tip"
  [ "$status $conclusion" = "completed success" ] || fail "release run: run $1 is $status $conclusion, not completed success"
  web=$dir/web
  gh run download "$1" --repo "$REPO" --name web --dir "$web" >/dev/null 2>&1 ||
    fail "release run: could not download run $1's web build, which is kept one day; re-run that release as the runbook says, then this"
  echo "run $1 is production's newest release, and its web build is here"
}

survey() {
  local md5
  md5=$(printf '%s' "$WORKER" | openssl dgst -md5 -r | cut -d' ' -f1)
  s3 list-objects-v2 --bucket "$bucket" --query 'Contents[].[Key, ETag]' --output json >"$dir/listing.json" ||
    fail "bucket: could not list its keys"
  (cd "$web" && find . -type f -print0) | jq -Rs 'split("\u0000") | map(select(. != "") | ltrimstr("./"))' >"$dir/build.json" ||
    fail "bucket: could not list the build's files"
  jq -s --slurpfile build "$dir/build.json" --arg w "\"$md5\"" '(add // []) as $listed
    | ($build[0] | map({key: ., value: true}) | from_entries) as $want
    | ($listed | map({key: .[0], value: true}) | from_entries) as $have
    | [$listed[] | select($want[.[0]] | not)] as $lacked
    | {extras: [$lacked[] | select(.[1] != $w) | .[0]],
       workers: ([$lacked[] | select(.[1] == $w)] | length),
       missing: ([$build[0][] | select($have[.] | not)] | length)}' "$dir/listing.json" >"$dir/state.json" ||
    fail "bucket: could not compare its keys with the build"
}

report() {
  jq -r '.extras[] | @json' "$dir/state.json"
  extras=$(jq '.extras | length' "$dir/state.json")
  echo "extras: $extras workers: $(jq .workers "$dir/state.json")"
}

try() {
  local ok=yes newest expired out
  signin
  site
  function_of "$id" fidant.se
  main_code
  live_is_main "$fn" || fail "fidant.se live: the live code is not main's, so the try stops"
  echo "fidant.se live matches main"

  down_code >"$dir/down.js"
  put_dev "$fn" "$dir/down.js" "fidant.se DEVELOPMENT"
  tested "$fn" fidant.se || ok=
  if answers "200 " -o /dev/null -w '%{http_code} %header{x-fidant-down}' https://fidant.se/; then
    echo "fidant.se still serves its pages"
  else
    echo "fidant.se: / did not answer 200 without x-fidant-down" >&2
    ok=
  fi
  put_dev "$fn" "$dir/live-$fn.js" "fidant.se DEVELOPMENT"
  code "$fn" DEVELOPMENT "$dir/development.js" "fidant.se DEVELOPMENT"
  cmp -s "$dir/development.js" "$dir/live-$fn.js" || fail "fidant.se DEVELOPMENT: it does not hold the live code again"
  echo "fidant.se DEVELOPMENT restored"
  [ -n "$ok" ] || fail "the try stopped at the down code's test on fidant.se"

  zone fidant.org
  function_of "$id" fidant.org
  live_is_main "$fn" || fail "fidant.org live: the live code is not main's, so the try does not touch it"
  hint="to put fidant.org back: bash $0 restore fidant.org"
  down "$id" "$fn" fidant.org
  restore_zone "$fn" fidant.org
  hint=

  newest=$(gh run list --repo "$REPO" --workflow release.yml --branch production --limit 1 --json databaseId --jq '.[0].databaseId') ||
    fail "release run: could not list the release runs"
  expired=$(gh api "repos/$REPO/actions/runs/$newest/artifacts" --jq '[.artifacts[] | select(.name == "web") | .expired][0]') ||
    fail "release run: could not read run $newest's artifacts"
  if [ "$expired" = false ]; then
    check "$newest"
  elif [ "$expired" = true ]; then
    echo "skipped the bucket check: run $newest's web build is over a day old"
  else
    echo "skipped the bucket check: run $newest has no web build"
  fi

  if out=$(bash "$0" clean 1 2>&1); then
    fail "clean 1: it did not refuse"
  fi
  case $out in
  *"not the newest release run"*) echo "clean 1 refused" ;;
  *) fail "clean 1: it refused for another reason: $out" ;;
  esac
}

stop() {
  signin
  site
  function_of "$id" fidant.se
  code "$fn" LIVE "$dir/fidant.se-live.js" "fidant.se live"
  echo "saved fidant.se's live code in $dir/fidant.se-live.js"
  down "$id" "$fn" fidant.se
}

check() {
  gate "$1"
  signin
  survey
  report
}

clean() {
  local key batch errors puts=0 deletes=0
  gate "$1"
  signin
  site
  survey
  [ "$(jq .missing "$dir/state.json")" = 0 ] || fail "bucket: it lacks files of run $1's build, so nothing is deleted"
  s3 get-object --bucket "$bucket" --key pages/index.html "$dir/front.html" >/dev/null || fail "bucket: could not read pages/index.html"
  cmp -s "$dir/front.html" "$web/pages/index.html" || fail "bucket: its pages/index.html is not run $1's, so nothing is deleted"
  echo "the bucket holds run $1's build"

  printf '%s' "$WORKER" >"$dir/worker.js"
  jq -j '.extras[] | select(endswith(".js") and (startswith("assets/") | not)) | . + "\u0000"' "$dir/state.json" >"$dir/scripts"
  while IFS= read -r -d '' key; do
    s3 put-object --bucket "$bucket" --key "$key" --body "$dir/worker.js" --content-type "text/javascript; charset=utf-8" \
      --cache-control "max-age=0, s-maxage=86400" >/dev/null || fail "clean: could not put the worker at $(jq -n --arg k "$key" '$k')"
    puts=$((puts + 1))
  done <"$dir/scripts"
  echo "put the worker at $puts keys"

  jq -c '[.extras[] | select(endswith(".js") and (startswith("assets/") | not) | not)]
    | range(0; length; 1000) as $i | {Objects: (.[$i:$i + 1000] | map({Key: .})), Quiet: true}' "$dir/state.json" >"$dir/batches"
  while IFS= read -r batch; do
    printf '%s' "$batch" >"$dir/batch.json"
    errors=$(s3 delete-objects --bucket "$bucket" --delete "file://$dir/batch.json" --query 'length(Errors || `[]`)' --output text) &&
      [ "$errors" = 0 ] || fail "clean: a delete failed; run check to see what is left"
    deletes=$((deletes + $(jq '.Objects | length' <<<"$batch")))
  done <"$dir/batches"
  echo "deleted $deletes keys, whose versions stay under delete markers"

  inv=$(cf create-invalidation --distribution-id "$id" --paths '/*' --query Invalidation.Id --output text) &&
    [ -n "$inv" ] && [ "$inv" != None ] || fail "clean: could not invalidate fidant.se; run clean again"
  cf wait invalidation-completed --distribution-id "$id" --id "$inv" >/dev/null || fail "clean: invalidation $inv was not seen to complete; run clean again"
  echo "invalidated every path of the fidant.se distribution"

  survey
  report
  [ "$extras" = 0 ] || fail "clean: the bucket still holds files the build lacks"
}

lift() {
  gate "$1"
  signin
  site
  survey
  report
  [ "$extras" = 0 ] || fail "lift: the bucket still holds files the build lacks; run clean first"
  function_of "$id" fidant.se
  main_code
  put_dev "$fn" "$dir/main.js" fidant.se
  publish "$fn" fidant.se
  live_is_main "$fn" || fail "fidant.se live: the live code is not main's"
  echo "fidant.se live matches main"
  poll "fidant.se served" served
  echo served
  cf wait distribution-deployed --id "$id" >/dev/null || fail "fidant.se: the distribution did not finish deploying within 35 minutes"
  echo "fidant.se deployed after $((SECONDS - published)) s"
}

restore() {
  signin
  zone "$1"
  function_of "$id" "$1"
  main_code
  restore_zone "$fn" "$1"
}

case ${1-} in
down-code)
  down_code
  exit 0
  ;;
try | stop) ;;
check | clean | lift) [[ ${2-} =~ ^[0-9]+$ ]] || usage ;;
restore) [[ ${2-} == fidant.eu || ${2-} == fidant.org ]] || usage ;;
*) usage ;;
esac
dir=$(mktemp -d)
"$1" "${2-}"
