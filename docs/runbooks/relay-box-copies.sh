#!/usr/bin/env bash
# Searches fidant-poc in every Region for copies of the relay box and deletes nothing; relay-box-copies.md has the steps.
set -uo pipefail
export LC_ALL=C AWS_PAGER="" AWS_RETRY_MODE=standard AWS_MAX_ATTEMPTS=4 AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true
unset AWS_ENDPOINT_URL

ATONCE=12
HOME_REGION=eu-north-1
LIGHTSAIL="instance-snapshots disk-snapshots instances disks export-records"
EC2="images image-bin ebs-snapshots ebs-snapshot-bin volumes volume-bin ec2-instances"
PLACES="$LIGHTSAIL auto-snapshots $EC2 copy-calls region-switches"
COPY_CALLS="CreateInstanceSnapshot CreateDiskSnapshot EnableAddOn CopySnapshot ExportSnapshot CreateInstancesFromSnapshot CreateDiskFromSnapshot CreateCloudFormationStack RunInstances CreateImage CopyImage CreateSnapshot CreateSnapshots CreateVolume CreateStoreImageTask ExportImage CreateInstanceExportTask ModifySnapshotAttribute ModifyImageAttribute"

[ $# = 0 ] || { echo "usage: bash $0" >&2; exit 2; }
for tool in aws jq xargs; do
  command -v "$tool" >/dev/null || { echo "Not searched: $tool is not installed." >&2; exit 2; }
done
umask 077
dir=$(mktemp -d "${TMPDIR:-/tmp}/relay-box-copies.XXXXXX") && [ -d "$dir" ] || exit 2
export dir

# An error text can name the caller and the account, so only its code is printed when it has one.
reason() {
  local code
  code=$(sed -n 's/.*An error occurred (\([A-Za-z0-9.]*\)).*/\1/p' "$1" | head -n 1)
  [ -n "$code" ] || code=$(grep -v '^[[:space:]]*$' "$1" | head -n 1 | sed -E 's/arn:[^ ]*/ARN/g; s/[^ ]+@[^ ]+/ADDRESS/g; s/[0-9]{12}/ACCOUNT/g' | cut -c1-160)
  printf '%s\n' "${code:-no answer}"
}

ask() {
  local out=$1
  shift
  aws "$@" --output json --cli-connect-timeout 5 --cli-read-timeout 20 >"$out" 2>"$out.err" </dev/null && jq -e 'type == "object"' "$out" >/dev/null 2>"$out.err"
}

# Writes <job>.ok, one line per item and a last line "end", only after every page was read; a job without that line counts as failed.
search() {
  local region=$1 place=$2 name=${3:-} profile=fidant-poc key each=. row next="" token page rows="" nl=$'\n'
  local job=$dir/$1.$2.${3:-}
  set --
  case $place in
  instance-snapshots) key=instanceSnapshots row='.name, .fromInstanceName, .createdAt'; set -- lightsail get-instance-snapshots ;;
  disk-snapshots) key=diskSnapshots row='.name, (.fromInstanceName // .fromDiskName), .createdAt'; set -- lightsail get-disk-snapshots ;;
  auto-snapshots) key=autoSnapshots row='.date, $name, .createdAt'; set -- lightsail get-auto-snapshots --resource-name "$name" ;;
  instances) key=instances row='.name, .blueprintId, .createdAt'; set -- lightsail get-instances ;;
  disks) key=disks row='.name, .attachedTo, .createdAt'; set -- lightsail get-disks ;;
  export-records) key=exportSnapshotRecords row='.name, .sourceInfo.fromResourceName, .createdAt'; set -- lightsail get-export-snapshot-records ;;
  images) key=Images row='.ImageId, .Name, .CreationDate'; set -- ec2 describe-images --owners self --include-deprecated --include-disabled ;;
  image-bin) key=Images row='.ImageId, .Name, .RecycleBinEnterTime'; set -- ec2 list-images-in-recycle-bin ;;
  ebs-snapshots) key=Snapshots row='.SnapshotId, .VolumeId, .StartTime'; set -- ec2 describe-snapshots --owner-ids self ;;
  ebs-snapshot-bin) key=Snapshots row='.SnapshotId, .VolumeId, .RecycleBinEnterTime'; set -- ec2 list-snapshots-in-recycle-bin ;;
  volumes) key=Volumes row='.VolumeId, .SnapshotId, .CreateTime'; set -- ec2 describe-volumes --include-managed-resources ;;
  volume-bin) key=Volumes row='.VolumeId, .SnapshotId, .RecycleBinEnterTime'; set -- ec2 list-volumes-in-recycle-bin ;;
  ec2-instances) key=Reservations each='.Instances[]' row='.InstanceId, .ImageId, .LaunchTime'; set -- ec2 describe-instances --include-managed-resources ;;
  copy-calls) key=Events each='.CloudTrailEvent | fromjson | select(.errorCode == null)' row='.eventName, (.userIdentity.sessionContext.sessionIssuer.arn // .userIdentity.arn // .userIdentity.invokedBy // .userIdentity.type // "-" | gsub("[0-9]{12}"; "ACCOUNT")), .eventTime'; set -- cloudtrail lookup-events --lookup-attributes "AttributeKey=EventName,AttributeValue=$name" ;;
  region-switches) key=Events profile=$name each='.CloudTrailEvent | fromjson | select(.errorCode == null)' row='(.requestParameters | .RegionName? // .regionName? // "-"), $name, .eventTime'; set -- cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=DisableRegion ;;
  *) return ;;
  esac
  while :; do
    if ! ask "$job.json" "$@" ${next:+--next-token "$next"} --profile "$profile" --region "$region"; then
      reason "$job.json.err" >"$job.why"
      return
    fi
    # The live relay box and its own system disk are the only things expected here. The last line, "next", shows that jq got to the end.
    page=$(jq -r --arg key "$key" --arg region "$region" --arg place "$place" --arg name "$name" --arg live "$live" --arg home "$HOME_REGION" '
      . as $page
      | (if (.[$key] | type) != "array" then error("no list") else .[$key][] end | '"$each"'
      | select(($live != "" and $region == $home and (($place == "instances" and .name == $live) or ($place == "disks" and .isSystemDisk == true and .attachedTo == $live))) | not)
      | [$region, '"$row"'] | map(. // "-" | tostring | gsub("[[:cntrl:]]"; " ")) | "found   \($place)  " + join("  ")),
      "next \($page | .NextToken // .nextToken // .nextPageToken // "")"' "$job.json" 2>/dev/null) || page=""
    token=${page##*"$nl"}
    if [ "${token#next }" = "$token" ]; then
      echo "unreadable answer" >"$job.why"
      return
    fi
    rows=$rows${page%"$token"}
    token=${token#next }
    [ -n "$token" ] || break
    if [ "$place" != volume-bin ] || [ "$token" = "$next" ]; then
      echo "not every page was read" >"$job.why"
      return
    fi
    next=$token
  done
  printf '%send\n' "$rows" >"$job.ok"
}

# What xargs or a job in it fails to do leaves no <job>.ok, so its exit status adds nothing.
run_jobs() {
  printf '%s\n' "$@" | xargs -P "$ATONCE" -L 1 "$BASH" -c 'search "$@"' _
}

clean_up() {
  rm -r "$dir" 2>/dev/null
  [ ! -e "$dir" ] || echo "Delete $dir by hand: it holds the raw answers."
}

stop() {
  echo "Result: NOT KNOWN. Nothing was searched: $1"
  clean_up
  exit 2
}

ask "$dir/me" sts get-caller-identity --profile fidant-poc --region "$HOME_REGION" || stop "the sign-in to fidant-poc failed ($(reason "$dir/me.err")). Run: aws sso login --sso-session fidant"
account=$(jq -er .Account "$dir/me") || stop "the sign-in's answer is unreadable"

ask "$dir/ec2" ec2 describe-regions --all-regions --profile fidant-poc --region "$HOME_REGION" || stop "the list of Regions failed ($(reason "$dir/ec2.err"))"
ask "$dir/ls" lightsail get-regions --profile fidant-poc --region "$HOME_REGION" || stop "the list of Lightsail Regions failed ($(reason "$dir/ls.err"))"
on=$(jq -r '.Regions[] | select(.OptInStatus != "not-opted-in") | .RegionName' "$dir/ec2") &&
  off=$(jq -r '.Regions[] | select(.OptInStatus == "not-opted-in") | .RegionName' "$dir/ec2") &&
  boxes=$(jq -r --arg off "$off" '($off | split("\n")) as $off | .regions[].name | select(. as $name | $off | index([$name]) | not)' "$dir/ls") || stop "the lists of Regions are unreadable"
for region in "$HOME_REGION" us-east-1; do
  grep -qxF "$region" <<<"$on" && grep -qxF "$region" <<<"$boxes" || stop "the lists of Regions lack $region"
done

boundary=UNKNOWN
arn="arn:aws:iam::$account:policy/fidant-deploy-boundary"
if ask "$dir/policy" iam get-policy --policy-arn "$arn" --profile fidant-poc && version=$(jq -er .Policy.DefaultVersionId "$dir/policy") && ask "$dir/version" iam get-policy-version --policy-arn "$arn" --version-id "$version" --profile fidant-poc; then
  boundary=$(jq -r '
    ["GetInstanceAccessDetails", "DownloadDefaultKeyPair", "CreateInstanceSnapshot", "CreateDiskSnapshot", "CreateInstancesFromSnapshot", "CreateDiskFromSnapshot", "CopySnapshot", "ExportSnapshot"] as $calls
    | [.PolicyVersion.Document.Statement[]? | select(.Effect == "Deny" and .Resource == "*" and .Condition == null) | .Action | if type == "array" then .[] else . end] as $denied
    | if all($calls[]; . as $call | $denied | index("lightsail:" + $call)) then "denied" else "NOT DENIED" end' "$dir/version" 2>/dev/null) || boundary=UNKNOWN
fi

live="" why=""
if ask "$dir/ip" lightsail get-static-ip --static-ip-name fidant-relay-sto-ip --profile fidant-poc --region "$HOME_REGION" && ask "$dir/stack" cloudformation describe-stack-resources --stack-name FidantApp --profile fidant-poc --region "$HOME_REGION"; then
  live=$(jq -r '.staticIp.attachedTo // empty' "$dir/ip")
  made=$(jq -r '.StackResources[]? | select(.ResourceType == "AWS::Lightsail::Instance") | .PhysicalResourceId | select(startswith("fidant-relay-sto-"))' "$dir/stack")
  [ -n "$live" ] && [ "$live" = "$made" ] || { live=""; why="the static IP is not on the box that FidantApp made"; }
else
  why="the live box could not be read"
fi
export live HOME_REGION
export -f ask reason search

jobs=()
for place in $LIGHTSAIL; do for region in $boxes; do jobs+=("$region $place"); done; done
for place in $EC2; do for region in $on; do jobs+=("$region $place"); done; done
for call in $COPY_CALLS; do for region in $on; do jobs+=("$region copy-calls $call"); done; done
for profile in fidant-poc fidant-mgmt; do jobs+=("us-east-1 region-switches $profile"); done

echo "Searching every Region that is on:" $on
echo "Regions that are off, not searched:" ${off:-none}
echo "Regions without Lightsail are searched for the rest. $ATONCE calls at a time."
run_jobs "${jobs[@]}"

# Automatic snapshots are listed per box and disk, so a Region whose boxes or disks are unread stays unread here too.
second=()
for region in $boxes; do
  if [ -e "$dir/$region.instances..ok" ] && [ -e "$dir/$region.disks..ok" ] &&
    names=$(jq -rs 'if length == 2 then .[] else error("not two lists") end | (.instances // .disks)[].name' "$dir/$region.instances..json" "$dir/$region.disks..json" 2>/dev/null); then
    for name in $names; do second+=("$region auto-snapshots $name"); done
  else
    jobs+=("$region auto-snapshots")
    echo "its boxes or disks are unread" >"$dir/$region.auto-snapshots..why"
  fi
done
if [ ${#second[@]} -gt 0 ]; then
  jobs+=("${second[@]}")
  run_jobs "${second[@]}"
fi

if [ -n "$live" ]; then
  if made=$(jq -er --arg live "$live" '.instances[] | select(.name == $live) | .createdAt' "$dir/$HOME_REGION.instances..json" 2>/dev/null); then
    echo "The relay box is $live, made $made."
  else
    why="when the relay box was made could not be read"
  fi
fi
echo
summary="" copies=0 failures=0
for place in $PLACES; do
  count=0 failed=0 found=0
  for job in "${jobs[@]}"; do
    region=${job%% *} name=${job#* }
    [ "${name%% *}" = "$place" ] || continue
    name=${name#"$place"} name=${name# }
    count=$((count + 1))
    rows=$(cat "$dir/$region.$place.$name.ok" 2>/dev/null) || rows=""
    if [ "${rows##*$'\n'}" = end ]; then
      lines=${rows//[!$'\n']/}
      found=$((found + ${#lines}))
      printf '%s' "${rows%end}"
    else
      echo "failed  $place  $region  ${name:+$name  }$(cat "$dir/$region.$place.$name.why" 2>/dev/null || echo "no answer")"
      failed=$((failed + 1))
    fi
  done
  copies=$((copies + found))
  if [ "$count" = 0 ]; then
    failures=$((failures + 1))
    summary+="$place: UNKNOWN, nothing was asked"$'\n'
  elif [ "$failed" -gt 0 ]; then
    failures=$((failures + failed))
    summary+="$place: UNKNOWN, $failed of $count calls failed, $found found"$'\n'
  elif [ "$found" -gt 0 ]; then
    summary+="$place: FOUND $found"$'\n'
  else
    summary+="$place: none"$'\n'
  fi
done

echo
echo "boundary: $boundary"
echo "relay box: ${why:-known}"
echo "$summary"
echo "${#jobs[@]} searches in $SECONDS seconds."
clean_up
if [ "$failures" -gt 0 ] || [ "$boundary" = UNKNOWN ] || [ -n "$why" ]; then
  echo "Result: NOT KNOWN. Something above could not be read, so run it again. $copies found so far."
  exit 2
elif [ "$copies" -gt 0 ]; then
  echo "Result: FOUND $copies. Nothing was deleted."
  exit 1
elif [ "$boundary" != denied ]; then
  echo "Result: NOT DONE. No copy found, but a deploy job can still make one."
  exit 1
fi
echo "Result: clean"
