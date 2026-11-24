#!/bin/sh
# Build and score the three evaluation apps (simple, medium, complex). Usage: eval/run.sh [app ...] [--syntax-only | --prepared]
# Default: the research's cached DerivedData indexes. --prepared: the index `portage-graph prepare` recorded in <app>/.portage.
# Writes eval/out/<app>/{graph,claims}.ndjson and eval/out/<app>/score.json; prints the score tables.
set -e
cd "$(dirname "$0")/.."
R=$(cd ../research && pwd -P)
MODE=index
APPS=""
for a in "$@"; do case "$a" in --syntax-only) MODE=syntax ;; --prepared) MODE=prepared ;; *) APPS="$APPS $a" ;; esac; done
[ -z "$APPS" ] && APPS="countries icecubes kickstarter"
for app in $APPS; do
  case $app in
    countries)   ROOT=$R/ios-apps/clean-architecture-swiftui; STORE=$R/ios-discovery/.derived/countries ;;
    icecubes)    ROOT=$R/discovery-3/apps/icecubes;           STORE=$R/discovery-3/cache/icecubes/DerivedData ;;
    kickstarter) ROOT=$R/discovery-3/apps/kickstarter;        STORE=$R/discovery-3/cache/kickstarter/DerivedData ;;
  esac
  OUT=eval/out/$app${MODE:+-$MODE}
  [ "$MODE" = index ] && OUT=eval/out/$app
  IDX=""; [ "$MODE" = index ] && IDX="--index $STORE"; [ "$MODE" = syntax ] && IDX="--no-recorded-index"
  /usr/bin/time -l npx tsx src/cli/main.ts build --root "$ROOT" $IDX --out "$OUT" --json > "$OUT.build.json" 2> "$OUT.build.log" || { tail -20 "$OUT.build.log"; exit 1; }
  grep -E 'real|maximum resident' "$OUT.build.log" | tr -s ' ' | sed "s/^/$app: /"
  python3 -I eval/score.py $app "$OUT/graph.ndjson" --json "$OUT/score.json"
done
