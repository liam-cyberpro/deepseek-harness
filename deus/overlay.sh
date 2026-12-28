#!/bin/bash
# overlay.sh CLONE COPY [LAUNCHER]: puts the built packages of this DSH branch into a COPY of an installed DSH version. Every check comes before the first write.
# LAUNCHER (default ~/.local/share/dsh/dsh-wrapper.sh) names the live version folder in exactly one line: DSH_VERSION_DIR="/plain/path".
# Refuses: the live folder (or no launcher, or no such line), a link in the package parts on either side or at the manifest, a hard link in the copy, a package of another name, a clone that is not
# built. Leaves DEUS-OVERLAY.json in the copy: base version, commit, and the checksums of each package's lib/client.js and lib/index.js, and of the page shell's index.html (it names its
# files by their content). The page shell (apps/web, installed as dsh-web-frontend) goes along without its preview page, as in a release. Test: overlay.test.sh
set -euo pipefail
unset CDPATH
no() { echo "refused: $1" >&2; exit 2; }
real() { [ -n "$1" ] && [ -d "$1" ] || return 1; (cd "$1" && pwd -P); }
# within A B: A is B or lies inside it. By the folders themselves, not by their text: a Mac's disk takes any letter case for the same folder
within() { local d=$1; while :; do [ "$d" -ef "$2" ] && return 0; [ "$d" != / ] || return 1; d=$(dirname "$d"); done; }
[ $# -ge 2 ] || no "usage: overlay.sh CLONE COPY [LAUNCHER]"
B=$(real "$1") || no "no clone at '$1'"
C=$(real "$2") || no "no copy at '$2'"
LAUNCHER=${3:-$HOME/.local/share/dsh/dsh-wrapper.sh}
[ -f "$LAUNCHER" ] || no "no launcher at $LAUNCHER, so the live folder is not known"
LINE=$(sed -n 's/^DSH_VERSION_DIR="\([^"$`]*\)"$/\1/p' "$LAUNCHER")
[ -n "$LINE" ] && [ "$(grep -c 'DSH_VERSION_DIR=' "$LAUNCHER")" -eq 1 ] || no "$LAUNCHER does not name one live folder"
LIVE=$(real "$LINE") || no "the live folder $LINE is not there"
! within "$C" "$LIVE" || no "$C is the live version"
! within "$LIVE" "$C" || no "$C holds the live version"
A="$C/lib/node_modules/@deepseek-ai/dsh"; M="$A/node_modules/@deepseek-ai"
[ "$(real "$M")" = "$M" ] || no "no DSH of its own in $C"
PK="ui-layout ui-sidebar ui-settings ui-settings-general ui-conversation ui-input-trigger web-shell"
# where P is: its folder in the clone, its installed name, the parts that go along, the file that proves it is built
place() {
  case $1 in
    web-shell) S="$B/apps/web"; NAME=dsh-web-frontend; PARTS="dist src"; BUILT=dist/index.html;;
    *) S="$B/packages/client/$1"; NAME=dsh-client-$1; PARTS="lib src locale README.md README.zh.md README.i18n.yaml"; BUILT=lib/client.js;;
  esac
  D="$M/$NAME"
}
for p in $PK; do
  place "$p"
  [ -f "$S/$BUILT" ] || no "$p is not built in $B"
  [ "$(real "$D")" = "$D" ] || no "$D is missing or a link"
  for j in "$S/package.json" "$D/package.json"; do grep -q "\"name\": \"@deepseek-ai/$NAME\"" "$j" || no "$j is another package"; done
  for f in $PARTS; do
    for q in "$S/$f" "$D/$f"; do
      [ -e "$q" ] || [ -L "$q" ] || continue
      found=$(find "$q" -type l -print) || no "cannot read $q"
      [ -z "$found" ] || no "a link in $q"
    done
    [ -e "$D/$f" ] || continue
    found=$(find "$D/$f" -type f -links +1 -print) || no "cannot read $D/$f"
    [ -z "$found" ] || no "a hard link in $D/$f"
  done
done
N="$C/DEUS-OVERLAY.json"
[ ! -L "$N" ] || no "$N is a link"
if [ -e "$N" ]; then
  found=$(find "$N" -type f -links 1 -print) || no "cannot read $N"
  [ -n "$found" ] || no "$N is a hard link or no file"
fi
[ ! -e "$N.new" ] && [ ! -L "$N.new" ] || no "$N.new is in the way"
COMMIT=$(git -C "$B" rev-parse HEAD 2>/dev/null) || no "$B is no git clone"
DIRTY=$(git -C "$B" status --porcelain) || no "cannot read the state of $B"
BASE=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$A/package.json" 2>/dev/null) || no "no version in $A/package.json"
command -v rsync > /dev/null || no "no rsync"

for p in $PK; do
  place "$p"
  for f in $PARTS; do
    [ ! -e "$S/$f" ] || rsync -a --delete --exclude tsconfig.tsbuildinfo --exclude /dist/preview --exclude /dist/preview.html "$S/$f" "$D/"
  done
done
python3 - "$N" "$M" "$BASE" "$COMMIT" "$DIRTY" $PK <<'P'
import hashlib, json, os, sys
out, m, base, commit, dirty, *pk = sys.argv[1:]
files = {}
for p in pk:
    name = 'dsh-web-frontend' if p == 'web-shell' else f'dsh-client-{p}'
    for f in ('lib/client.js', 'lib/index.js', 'dist/index.html'):
        q = f'{m}/{name}/{f}'
        if os.path.exists(q):
            files[f'{name}/{f}'] = hashlib.sha256(open(q, 'rb').read()).hexdigest()
with open(out + '.new', 'x') as f:
    json.dump({'base': base, 'commit': commit, 'dirty': bool(dirty), 'files': files}, f, indent=1)
os.replace(out + '.new', out)
P
echo "overlay in $C"
