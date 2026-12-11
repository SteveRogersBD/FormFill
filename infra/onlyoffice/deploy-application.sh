#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
hostname=$1
root=/opt/applyai-onlyoffice
source_dir=$root/application
echo '[applyai-docs] Building authenticated document application'
docker build -f "$source_dir/document-service/Dockerfile" -t applyai-documents:local "$source_dir"
docker build -f "$source_dir/document-service/Latex.Dockerfile" -t applyai-latex:local "$source_dir"
if [[ ! -f $root/application.env ]]; then
    echo '[applyai-docs] Write Supabase values to /opt/applyai-onlyoffice/application.env first.'
    exit 1
fi
chmod 600 "$root/application.env"
install -m 600 "$source_dir/infra/onlyoffice/compose.application.yaml" "$root/compose.application.yaml"
install -m 600 "$source_dir/infra/onlyoffice/Caddyfile" "$root/Caddyfile"
cd "$root"
docker compose -f compose.yaml -f compose.application.yaml config --quiet
docker compose -f compose.yaml -f compose.application.yaml up -d --wait --wait-timeout 90 latex-worker
docker compose -f compose.yaml -f compose.application.yaml up -d --wait --wait-timeout 180 document-service
docker compose -f compose.yaml -f compose.application.yaml exec -T document-service node document-service/scripts/check-store.mjs
docker compose -f compose.yaml -f compose.application.yaml exec -T document-service node --input-type=module -e '
  import { compileLatex } from "./document-service/latex-client.mjs";
  const pdf = await compileLatex(String.raw`\documentclass{article}\usepackage{parskip}\begin{document}\begin{itemize}\item ApplyAI compiler check.\end{itemize}\end{document}`);
  if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("Compiler did not return a PDF");
  console.log("[applyai-docs] LaTeX compiler returned a PDF");
'
docker compose -f compose.yaml -f compose.application.yaml up -d --force-recreate --wait --wait-timeout 180 proxy
health=$(curl --fail --silent --show-error --retry 8 --retry-all-errors --retry-delay 3 "https://$hostname/api/health")
if [[ $health != *'"ready":true'* ]]; then
    echo "[applyai-docs] The document store is not ready: $health"
    exit 1
fi
echo "[applyai-docs] $health"
echo '[applyai-docs] Hosted editor and authenticated document API deployed'
