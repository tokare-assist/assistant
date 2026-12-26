#!/usr/bin/env bash
# 出す前のテスト。どれか1つでも落ちたら止まる
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d)
( cd worker
  npx --yes esbuild src/index.js --bundle --format=esm --loader:.user.js=text --outfile="$out/worker.js" --log-level=warning
  # テストも同じ形でまとめてから走らせる(画面のスクリプトを文字として読み込むため)
  npx --yes esbuild test/*.test.mjs --bundle --platform=node --format=esm --loader:.user.js=text --outdir="$out/t" --out-extension:.js=.mjs --log-level=warning )
node --test "$out"/t/*.test.mjs
python3 -m pytest -q tests
