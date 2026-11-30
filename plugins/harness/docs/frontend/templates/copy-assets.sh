#!/usr/bin/env bash
# Server side of frontend-cd.yml: puts one frontend release live. Keep it in DEPLOY_DIR on the server
# (default, managed by hand) or in the repo as deploy/copy-assets.sh (see frontend-cd.yml).
# Copies /dist out of the files-only image into web/<target>/releases/<tag> and swaps the relative
# symlink web/<target>/current to it atomically. Mount the whole web/ dir into nginx (not current/ itself:
# a mount pins the symlink's target at container start) and serve /srv/web/<target>/current.
# Keeps the last KEEP releases. Roll back by hand: ln -sfn releases/<older tag> web/<target>/current.new
# && mv -Tf web/<target>/current.new web/<target>/current
set -euo pipefail
target=$1 ref=$2 keep=${KEEP:-5}
tag=${ref##*:}
dir=web/$target
rel=$dir/releases/$tag

docker pull -q "$ref" > /dev/null
mkdir -p "$dir/releases"
if [ ! -d "$rel" ]; then
  tmp=$(mktemp -d "$dir/releases/.tmp.XXXXXX")
  chmod 755 "$tmp"
  docker run --rm -v "$PWD/$tmp:/out" "$ref" cp -a /dist/. /out/
  mv "$tmp" "$rel"
fi
touch "$rel" # cp -a copied the image's build time; pruning orders by deploy time
ln -sfn "releases/$tag" "$dir/current.new"
mv -Tf "$dir/current.new" "$dir/current"
echo "$target -> $tag"

# Prune old releases, never the live one.
ls -1t "$dir/releases" | tail -n +"$((keep + 1))" | while read -r old; do
  [ "$dir/releases/$old" -ef "$dir/current" ] || rm -rf "${dir:?}/releases/$old"
done
