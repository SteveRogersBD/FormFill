#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
exec > >(tee -a /var/log/applyai-onlyoffice-startup.log) 2>&1
trap 'echo "[applyai-docs] Startup failed at line ${LINENO}; inspect this log before retrying."' ERR
exec 9>/var/lock/applyai-onlyoffice-startup.lock
flock -n 9 || exit 0

echo "[applyai-docs] Starting document service setup at $(date -Is)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl python3
install -m 0755 -d /etc/apt/keyrings
curl --fail --silent --show-error --retry 5 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# The VM image is Ubuntu 24.04; the signed repository supplies Docker and Compose.
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable\n' "$(dpkg --print-architecture)" > /etc/apt/sources.list.d/docker.list
apt-get update -qq
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

if [[ ! -f /var/swap.applyai ]]; then
    fallocate -l 4G /var/swap.applyai
    chmod 600 /var/swap.applyai
    mkswap /var/swap.applyai
fi
if ! swapon --show=NAME --noheadings | grep -Fxq /var/swap.applyai; then
    swapon /var/swap.applyai
fi
grep -Fq '/var/swap.applyai none swap sw 0 0' /etc/fstab || printf '/var/swap.applyai none swap sw 0 0\n' >> /etc/fstab

metadata() {
    curl --fail --silent --show-error --retry 5 -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/$1"
}

install -m 0700 -d /opt/applyai-onlyoffice
cd /opt/applyai-onlyoffice
metadata instance/attributes/onlyoffice-compose > compose.yaml
metadata instance/attributes/onlyoffice-caddy > Caddyfile
printf '\n' >> Caddyfile
DOCS_HOSTNAME=$(metadata instance/attributes/onlyoffice-hostname)
ONLYOFFICE_IMAGE=$(metadata instance/attributes/onlyoffice-image)
CADDY_IMAGE=$(metadata instance/attributes/onlyoffice-caddy-image)
SECRET_VERSION=$(metadata instance/attributes/onlyoffice-secret-version)
export DOCS_HOSTNAME ONLYOFFICE_IMAGE CADDY_IMAGE SECRET_VERSION

# Fetch with the VM identity. Neither the secret nor a service-account key is in
# instance metadata, source control, serial output, or a shell command argument.
python3 - <<'PY'
import base64
import json
import os
import re
import urllib.request

request = urllib.request.Request(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    headers={'Metadata-Flavor': 'Google'},
)
with urllib.request.urlopen(request, timeout=30) as response:
    access_token = json.load(response)['access_token']
request = urllib.request.Request(
    'https://secretmanager.googleapis.com/v1/' + os.environ['SECRET_VERSION'] + ':access',
    headers={'Authorization': 'Bearer ' + access_token},
)
with urllib.request.urlopen(request, timeout=30) as response:
    secret = base64.b64decode(json.load(response)['payload']['data']).decode('ascii')
if not re.fullmatch(r'[a-f0-9]{64}', secret):
    raise ValueError('Expected a 256-bit hexadecimal signing secret')
with open('onlyoffice.env', 'w', encoding='utf-8') as output:
    output.write('JWT_SECRET=' + secret + '\n')
with open('.env', 'w', encoding='utf-8') as output:
    for key in ('DOCS_HOSTNAME', 'ONLYOFFICE_IMAGE', 'CADDY_IMAGE'):
        value = os.environ[key]
        if '\n' in value or '\r' in value:
            raise ValueError('Invalid deployment configuration')
        output.write(key + '=' + value + '\n')
PY
chmod 600 .env onlyoffice.env

echo "[applyai-docs] Pulling pinned images; the first download can take several minutes"
compose_args=(-f compose.yaml)
if [[ -f compose.application.yaml ]]; then
    compose_args+=(-f compose.application.yaml)
fi
docker compose "${compose_args[@]}" config --quiet
# The optional application image is built locally during deploy-application.
docker compose "${compose_args[@]}" pull documentserver proxy
docker compose "${compose_args[@]}" up -d --wait --wait-timeout 900
curl --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 5 --connect-timeout 10 --max-time 30 "https://${DOCS_HOSTNAME}/healthcheck"
echo
echo "[applyai-docs] Ready: https://${DOCS_HOSTNAME} at $(date -Is)"
