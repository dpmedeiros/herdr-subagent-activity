#!/bin/sh
# Installs or removes the herdr-subagent-activity layout and its sheet-side-subagent-activity mod in a Herdr home.
# Plain POSIX sh, for Linux and macOS. Run ./install.sh --help for the options.

MOD=sheet-side-subagent-activity
LAYOUT=herdr-subagent-activity
MOD_FILES="agents.js main.js menus.js mod.json sidebar.js spaces.js"

usage() {
  cat <<EOF
Usage: ./install.sh [--force]
       ./install.sh --uninstall
       ./install.sh --help

Installs the $LAYOUT layout and the $MOD mod into your Herdr home
(\$HERDR_APP_HOME, or ~/.config/herdr-app), checks the mod, and switches to the layout.

  --force      replace installed copies that differ from this repository
  --uninstall  remove the layout, the mod and the layout's saved clicks
  --help, -h   show this help
EOF
}

fail() {
  echo "install.sh: $*" >&2
  exit 1
}

usage_error() {
  usage >&2
  exit 2
}

has_herdr_app() {
  command -v herdr-app >/dev/null 2>&1
}

# Whether the path is there, a dangling link included.
exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

# The files of a mod folder other than the two that `herdr-app check` generates and the Finder's .DS_Store, sorted.
listing() {
  ls -A "$1" | grep -v -x -e gpui-kit.d.ts -e jsconfig.json -e .DS_Store | LC_ALL=C sort
}

# Whether the installed mod holds the repository's six files and nothing else.
mod_matches() {
  [ -d "$dest_mod" ] || return 1
  for file in $MOD_FILES; do
    cmp -s "$src_mod/$file" "$dest_mod/$file" || return 1
  done
  [ "$(listing "$dest_mod")" = "$(printf '%s\n' $MOD_FILES | LC_ALL=C sort)" ]
}

layout_matches() {
  cmp -s "$src_layout" "$dest_layout"
}

# The staging folder holds the new copies until both are made, so that a failed copy leaves the old ones alone.
stage_mod() {
  mkdir "$stage/mod" || return 1
  for file in $MOD_FILES; do
    cp "$src_mod/$file" "$stage/mod/$file" || return 1
  done
}

stage_layout() {
  cp "$src_layout" "$stage/layout.json"
}

# The backup folder holds the old items while the new ones are moved in. Only a finished install deletes it.
make_backup() {
  if [ -z "$backup" ]; then
    backup=$(mktemp -d "$herdr_home/.install-backup.XXXXXX") || return 1
  fi
}

# Moves the old item into the backup folder, then the staged one into its place. An old item is never put back.
replace_item() {
  if exists "$2"; then
    make_backup && mv "$2" "$backup/$3" || return 1
  fi
  if exists "$2"; then
    echo "install.sh: $2 is still there after its old copy was moved away." >&2
    return 1
  fi
  mv "$1" "$2"
}

delete_backup() {
  if [ -n "$backup" ] && ! rm -rf "$backup"; then
    echo "install.sh: the install is done, but could not delete the backup of the old copies at $backup" >&2
  fi
  backup=
}

# Runs on every exit. The staging folder holds only new copies. A backup folder that still holds something is kept.
cleanup() {
  if [ -n "$stage" ]; then
    rm -rf "$stage"
  fi
  if [ -n "$backup" ] && ! rmdir "$backup" 2>/dev/null; then
    echo "install.sh: the previous copies may be in $backup. Run ./install.sh --force again to finish the update." >&2
  fi
  return 0
}

interrupted() {
  echo "install.sh: interrupted." >&2
  exit 1
}

# Names the installed items that are there but differ from the repository.
differing_items() {
  if exists "$dest_mod" && ! mod_matches; then
    echo "  $dest_mod"
  fi
  if exists "$dest_layout" && ! layout_matches; then
    echo "  $dest_layout"
  fi
}

switch_layout() {
  request="{\"name\":\"$LAYOUT\"}"
  if herdr-app do layout.switch "$request"; then
    echo "Switched to the $LAYOUT layout."
  else
    echo "Installed, but could not switch (is a Herdr window open?). Switch with:"
    echo "  herdr-app do layout.switch '$request'"
    echo "or choose it in Herdr's Settings."
  fi
}

# The folder's real path, empty when it is not there.
physical() {
  (CDPATH= cd -P -- "$1" 2>/dev/null && pwd -P)
}

# Herdr's mods or layouts folder must not be the repository's own, or the install would change the repository.
refuse_shared_folders() {
  for name in mods layouts; do
    ours=$(physical "$repo/$name")
    if [ -n "$ours" ] && [ "$(physical "$herdr_home/$name")" = "$ours" ]; then
      fail "$herdr_home/$name is this repository's $name folder. Use a Herdr home of its own."
    fi
  done
}

do_install() {
  has_herdr_app || fail "herdr-app is not on the PATH. Install Herdr first."
  herdr-app check "$src_mod" || fail "herdr-app check rejected the mod. Nothing was installed."

  differing=$(differing_items)
  if [ -n "$differing" ] && [ "$force" = 0 ]; then
    fail "these installed copies differ from this repository:
$differing
Run ./install.sh --force to replace them. This discards any edits made to the installed copies."
  fi

  trap cleanup EXIT
  trap interrupted INT TERM HUP
  mkdir -p "$herdr_home" || fail "could not create $herdr_home."
  stage=$(mktemp -d "$herdr_home/.install.XXXXXX") || fail "could not create a staging folder in $herdr_home."
  mod_matches || stage_mod || fail "could not copy the mod. The installed items were not changed."
  layout_matches || stage_layout || fail "could not copy the layout. The installed items were not changed."
  mkdir -p "$herdr_home/mods" "$herdr_home/layouts" || fail "could not create the folders in $herdr_home."
  mod_matches || replace_item "$stage/mod" "$dest_mod" mod || fail "could not replace the mod."
  layout_matches || replace_item "$stage/layout.json" "$dest_layout" layout.json || fail "could not replace the layout."
  delete_backup
  echo "Installed the mod and the layout in $herdr_home."
  switch_layout
}

# Whether Herdr shows the layout now: by its status when that answers, else by the last layout it saved.
layout_is_active() {
  pattern="\"layout\"[[:space:]]*:[[:space:]]*\"$LAYOUT\""
  if has_herdr_app && status=$(herdr-app status 2>/dev/null); then
    printf '%s\n' "$status" | grep -q "$pattern"
  else
    grep -q "$pattern" "$herdr_home/shared.json" 2>/dev/null
  fi
}

# Removing the layout while it is shown would leave the window on a layout that is gone.
leave_active_layout() {
  has_herdr_app && herdr-app do layout.switch '{"name":"main"}' ||
    fail "Herdr is showing the $LAYOUT layout. Open Herdr, switch to another layout, then run" \
      "./install.sh --uninstall again. Nothing was removed."
}

do_uninstall() {
  if ! exists "$dest_mod" && ! exists "$dest_layout" && ! exists "$dest_clicks"; then
    echo "Nothing to uninstall: the mod and the layout are not installed in $herdr_home."
    return 0
  fi
  if layout_is_active; then
    leave_active_layout
  fi
  rm -rf "$dest_mod" "$dest_layout" "$dest_clicks" || fail "could not remove everything. Check $herdr_home."
  echo "Removed the mod, the layout and its saved clicks from $herdr_home."
}

force=0
uninstall=0
help=0
for arg in "$@"; do
  case $arg in
    --force) force=1 ;;
    --uninstall) uninstall=1 ;;
    --help | -h) help=1 ;;
    *) usage_error ;;
  esac
done
if [ "$help" = 1 ] && [ "$#" -ne 1 ]; then
  usage_error
fi
if [ "$force" = 1 ] && [ "$uninstall" = 1 ]; then
  usage_error
fi
if [ "$help" = 1 ]; then
  usage
  exit 0
fi

repo=$(CDPATH= cd -P -- "$(dirname -- "$0")" && pwd -P) || fail "cannot find the folder of this script."
herdr_home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
src_mod=$repo/mods/$MOD
src_layout=$repo/layouts/$LAYOUT.json
dest_mod=$herdr_home/mods/$MOD
dest_layout=$herdr_home/layouts/$LAYOUT.json
dest_clicks=$herdr_home/layouts/.state/$LAYOUT.json
stage=
backup=

refuse_shared_folders

if [ "$uninstall" = 1 ]; then
  do_uninstall
else
  do_install
fi
