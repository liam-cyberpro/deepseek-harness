#!/bin/bash
# overlay.test.sh: overlay.sh on made-up folders only. Exit 0 = the refusals below refuse before they write, and a good copy gets the packages.
set -uo pipefail
unset CDPATH GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX GIT_OBJECT_DIRECTORY
O=$(cd "$(dirname "$0")" && pwd -P)/overlay.sh
T=$(mktemp -d) || exit 1
case "$T" in /?*) ;; *) exit 1;; esac
[ -d "$T" ] && ! [ "$T" -ef "$PWD" ] && [ -z "$(ls -A "$T")" ] || exit 1
T=$(cd "$T" && pwd -P) || exit 1
trap 'rm -rf "$T"' EXIT
bad=0; n=0
A=lib/node_modules/@deepseek-ai/dsh; M=$A/node_modules/@deepseek-ai; PK="ui-layout ui-sidebar ui-settings ui-settings-general ui-conversation ui-input-trigger"
named() { echo "{\"name\": \"@deepseek-ai/dsh-client-$1\"}"; }
shell_named() { echo '{"name": "@deepseek-ai/dsh-web-frontend"}'; }
version() {
  mkdir -p "$1/$A"; echo '{"version": "9.9.9"}' > "$1/$A/package.json"
  for p in $PK; do mkdir -p "$1/$M/dsh-client-$p/lib"; echo old > "$1/$M/dsh-client-$p/lib/client.js"; named "$p" > "$1/$M/dsh-client-$p/package.json"; done
  mkdir -p "$1/$M/dsh-web-frontend/dist/assets"; echo old > "$1/$M/dsh-web-frontend/dist/index.html"; echo old > "$1/$M/dsh-web-frontend/dist/assets/index-old.js"; shell_named > "$1/$M/dsh-web-frontend/package.json"
}
clone() {
  for p in $PK; do mkdir -p "$1/packages/client/$p/lib"; echo new > "$1/packages/client/$p/lib/client.js"; named "$p" > "$1/packages/client/$p/package.json"; done
  mkdir -p "$1/apps/web/dist/assets" "$1/apps/web/dist/preview"; echo new > "$1/apps/web/dist/index.html"; echo new > "$1/apps/web/dist/assets/index-new.js"; echo new > "$1/apps/web/dist/preview.html"; echo new > "$1/apps/web/dist/preview/x"; shell_named > "$1/apps/web/package.json"
}
fresh() { n=$((n + 1)); C="$T/c$n"; version "$C"; }
sums() { find "$T/v" -type f | sort | xargs shasum | shasum; }
# check NAME EXIT WORDS COPY [LAUNCHER] [CLONE]: WORDS = what it must say, so a case cannot pass by another refusal
check() {
  local name=$1 want=$2 words=$3 copy=$4 rc
  "$O" "${6:-$T/clone}" "$copy" "${5:-$T/launcher}" > "$T/out" 2>&1; rc=$?
  if [ $rc != "$want" ] || ! grep -qF -- "$words" "$T/out"; then echo "BAD $name: exit $rc, $(cat "$T/out")"; bad=1
  elif [ "$want" = 2 ] && [ -d "$copy/$M" ] && grep -rqs new "$copy/$M"; then echo "BAD $name: wrote first"; bad=1
  else echo "ok  $name"; fi
}
clone "$T/clone"
git -C "$T/clone" init -q; git -C "$T/clone" add .
git -C "$T/clone" -c user.name=t -c user.email=t@t -c core.hooksPath=/dev/null commit -qm t
version "$T/v/live"; echo '{"live": 1}' > "$T/v/live/DEUS-OVERLAY.json"
printf 'x=1\nDSH_VERSION_DIR="%s"\n' "$T/v/live" > "$T/launcher"
before=$(sums)

live="is the live version"
check "the live folder" 2 "$live" "$T/v/live"
if [ "$T/v/LIVE" -ef "$T/v/live" ]; then check "the live folder in capitals" 2 "$live" "$T/v/LIVE"; else echo "--  capitals: this disk tells them apart"; fi
check "inside it" 2 "$live" "$T/v/live/lib"
version "$T/outer"; mkdir "$T/outer/live"; echo "DSH_VERSION_DIR=\"$T/outer/live\"" > "$T/l5"; check "a folder that holds it" 2 "holds the live version" "$T/outer" "$T/l5"
ln -s "$T/v/live" "$T/tolive"; check "a link to it" 2 "$live" "$T/tolive"
check "no copy" 2 "no copy at" ""

fresh
one="does not name one live folder"
check "no launcher" 2 "no launcher at" "$C" "$T/none"
echo 'exec x' > "$T/l1"; check "a launcher with no line" 2 "$one" "$C" "$T/l1"
echo 'DSH_VERSION_DIR="$HOME/x"' > "$T/l2"; check "a line to expand" 2 "$one" "$C" "$T/l2"
cat "$T/launcher" "$T/launcher" > "$T/l3"; check "two lines" 2 "$one" "$C" "$T/l3"
{ cat "$T/launcher"; echo "  export DSH_VERSION_DIR=/other"; } > "$T/l6"; check "a line that changes it later" 2 "$one" "$C" "$T/l6"
echo "DSH_VERSION_DIR=\"$T/gone\"" > "$T/l4"; check "a live folder that is gone" 2 "is not there" "$C" "$T/l4"
clone "$T/plain"; check "no git clone" 2 "is no git clone" "$C" "$T/launcher" "$T/plain"
mkdir -p "$T/unbuilt/packages/client/ui-layout"; named ui-layout > "$T/unbuilt/packages/client/ui-layout/package.json"; check "a clone not built" 2 "is not built" "$C" "$T/launcher" "$T/unbuilt"
cp -R "$T/clone" "$T/linked"; ln -s /etc "$T/linked/packages/client/ui-conversation/lib/out"; check "a link in the clone" 2 "a link in" "$C" "$T/launcher" "$T/linked"
clone "$T/nomenu"; rm -rf "$T/nomenu/packages/client/ui-input-trigger/lib"; check "the input trigger package not built" 2 "ui-input-trigger is not built" "$C" "$T/launcher" "$T/nomenu"

clone "$T/noshell"; rm -rf "$T/noshell/apps/web/dist"; check "the page shell not built" 2 "web-shell is not built" "$C" "$T/launcher" "$T/noshell"
fresh; ln -s /etc "$C/$M/dsh-web-frontend/dist/out"; check "a link in the page shell" 2 "a link in" "$C"
fresh; ln -s "$T/v/live" "$C/$M/dsh-client-ui-conversation/lib/out"; check "a link in the last package" 2 "a link in" "$C"
fresh; ln -s /nowhere "$C/$M/dsh-client-ui-conversation/locale"; check "a link to nowhere" 2 "a link in" "$C"
fresh; ln -f "$T/v/live/$M/dsh-client-ui-sidebar/lib/client.js" "$C/$M/dsh-client-ui-sidebar/lib/client.js"; check "a hard link to a live file" 2 "a hard link in" "$C"
fresh; ln "$T/v/live/DEUS-OVERLAY.json" "$C/DEUS-OVERLAY.json"; check "a hard link to the live manifest" 2 "is a hard link" "$C"
fresh; ln -s "$T/v/live/DEUS-OVERLAY.json" "$C/DEUS-OVERLAY.json"; check "a link to the live manifest" 2 "is a link" "$C"
fresh; ln -s "$T/v/live/DEUS-OVERLAY.json" "$C/DEUS-OVERLAY.json.new"; check "a link where the new manifest goes" 2 "is in the way" "$C"
fresh; named other > "$C/$M/dsh-client-ui-settings/package.json"; check "another package" 2 "is another package" "$C"
fresh; echo '{}' > "$C/$A/package.json"; check "a copy with no version" 2 "no version in" "$C"

fresh; echo '{"old": 1}' > "$C/DEUS-OVERLAY.json"
check "a good copy" 0 "overlay in" "$C"
check "the same copy again" 0 "overlay in" "$C"
if ! { [ "$(cat "$C/$M/dsh-client-ui-conversation/lib/client.js")" = new ] && grep -q '"base": "9.9.9"' "$C/DEUS-OVERLAY.json" && grep -q '"dirty": false' "$C/DEUS-OVERLAY.json"; }; then echo "BAD the good copy is not right"; bad=1; fi
[ "$(cat "$C/$M/dsh-client-ui-input-trigger/lib/client.js")" = new ] || { echo "BAD the good copy lacks the input trigger package"; bad=1; }
grep -q '"dsh-client-ui-input-trigger/lib/client.js"' "$C/DEUS-OVERLAY.json" || { echo "BAD DEUS-OVERLAY.json does not list the input trigger package"; bad=1; }
S="$C/$M/dsh-web-frontend/dist"
{ [ "$(cat "$S/index.html")" = new ] && [ -f "$S/assets/index-new.js" ] && [ ! -e "$S/assets/index-old.js" ] && [ ! -e "$S/preview.html" ] && [ ! -e "$S/preview" ]; } || { echo "BAD the good copy has not the new page shell, or carries an old or preview file"; bad=1; }
grep -q '"dsh-web-frontend/dist/index.html"' "$C/DEUS-OVERLAY.json" || { echo "BAD DEUS-OVERLAY.json does not list the page shell"; bad=1; }
[ "$before" = "$(sums)" ] || { echo "BAD the live folder changed"; bad=1; }
exit $bad
