#!/usr/bin/env bash
# Build docs/out/zprava.{docx,html,pdf} from docs/zprava.md.
# Needs pandoc (or `pip install pypandoc_binary`) and Chrome/Chromium for the PDF.
set -euo pipefail
cd "$(dirname "$0")"
PANDOC=${PANDOC:-pandoc}
CHROME=${CHROME:-google-chrome}
mkdir -p out
"$PANDOC" zprava.md -o out/zprava.docx --resource-path=. 
"$PANDOC" zprava.md -o out/zprava.html --standalone --embed-resources --resource-path=. --css zprava.css \
  --metadata pagetitle="Obědy Olomouc"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="$PWD/out/zprava.pdf" "file://$PWD/out/zprava.html" 2>/dev/null
ls -la out
