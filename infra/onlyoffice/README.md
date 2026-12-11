# Self-hosted ONLYOFFICE and the document service

This runs ONLYOFFICE Docs Community Edition and ApplyAI's authenticated
document service in Docker. The service edits DOCX drafts, saves versions,
exports PDF and DOCX, and compiles LaTeX. It reads and writes Supabase Auth,
Postgres, and the private `resumes` storage bucket.

The earlier Google Cloud project (`apply-ai-34486`) is deleted. Its VM, the
hostname `docs-35-208-66-163.sslip.io`, and the Firebase service account in
`sa_creds.json` no longer work. The service now uses Supabase, like the Flask
API. The old PowerShell deployment scripts stay for a new Google Cloud project;
they are not needed for the Docker steps below.

## 1. Prepare Supabase

1. Apply `backend/migrations/012_office_sessions.sql` in the Supabase SQL
   Editor. It adds the private draft table.
2. Keep `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `backend/.env.local`.
   The document service reads the same values as the Flask API.

## 2. Run the stack on a laptop

Use Docker Desktop with Linux containers and at least 8 GB of memory for the
Docker engine. From the repository root:

```bash
docker compose -f infra/onlyoffice/compose.local.yaml up --build
```

The first start downloads the ONLYOFFICE image (about 2 GB) and takes several
minutes. Then check:

```bash
curl http://localhost:8080/api/health
docker compose -f infra/onlyoffice/compose.local.yaml exec -T document-service node document-service/scripts/check-store.mjs
```

`{"ready":true,"service":"applyai-documents"}` means the editor stack and the
Supabase store are both ready. The studio page only runs inside the extension
frame, which needs an `https` origin and a `chrome-extension://` parent. A
local stack is for the API checks above, not for the editor page. Stop it with:

```bash
docker compose -f infra/onlyoffice/compose.local.yaml down
```

The local stack uses plain HTTP on `127.0.0.1` only. It keeps one fixed
development signing secret. Do not use it on a public network.

## 3. Deploy on a Linux host with Docker

Use a host with 2 vCPU, 8 GB RAM and 60 GB disk. Point an `A` record at it.

```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
sudo usermod -aG docker "$USER"        # sign in again after this
git clone <repository> /opt/applyai
cd /opt/applyai
```

Create the two private environment files:

```bash
printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" | sudo tee /opt/applyai/infra/onlyoffice/onlyoffice.env
sudo chmod 600 infra/onlyoffice/onlyoffice.env
sudo cp infra/onlyoffice/application.env.example infra/onlyoffice/application.env
sudo nano infra/onlyoffice/application.env   # set the Supabase values and the origin
sudo chmod 600 infra/onlyoffice/application.env
```

Build the application images, then start the stack:

```bash
docker build -f document-service/Dockerfile -t applyai-documents:local .
docker build -f document-service/Latex.Dockerfile -t applyai-latex:local .
export DOCS_HOSTNAME=docs.example.com
export ONLYOFFICE_IMAGE=onlyoffice/documentserver@sha256:ca17889f10b11141cc6441836aebdd2835cf3e1b49681b2fd6e155c94b7850b3
export CADDY_IMAGE=caddy@sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b
docker compose -f infra/onlyoffice/compose.yaml -f infra/onlyoffice/compose.application.yaml up -d --wait
```

Check the running service:

```bash
docker compose -f infra/onlyoffice/compose.yaml -f infra/onlyoffice/compose.application.yaml exec -T document-service node document-service/scripts/check-store.mjs
curl https://docs.example.com/api/health
```

Caddy obtains the HTTPS certificate. Ports 80 and 443 must be open. The editor
container publishes no ports; only the proxy listens.

## Checks and logs

`document-service/scripts/check-store.mjs` proves the Supabase connection
without user data. It reads one table, writes and removes one temporary object,
and confirms that an invalid access token is rejected.

```bash
docker compose -f infra/onlyoffice/compose.yaml -f infra/onlyoffice/compose.application.yaml logs --tail=80 document-service
docker compose -f infra/onlyoffice/compose.yaml -f infra/onlyoffice/compose.application.yaml ps
```

The service logs one JSON line per event. It reports sizes, counts and status
codes. It never logs document text, prompts, access tokens or signing secrets.

## Security notes

- `SUPABASE_SECRET_KEY`, `JWT_SECRET` and `application.env` stay private and
  outside Git. `.dockerignore` also excludes `sa_creds.json` and `.env*` files.
- The service checks every Supabase access token before it reads or writes a
  file, and it only opens storage paths under that user's folder.
- ONLYOFFICE signs its requests. The proxy blocks `/example`, `/internal`,
  `/metrics` and `/info`.
- Expired drafts are removed with their files. Sessions expire after seven
  idle days.

## Google Cloud scripts (optional)

`deploy.ps1` creates a VM, a signing secret and reserved IP in a new Google
Cloud project. `deploy-application.ps1` copies the source, writes
`application.env` from `backend/.env.local`, builds the images and checks the
service. `status.ps1` repeats the public checks. These scripts need `gcloud`,
a billing account and a new project. The old project cannot be reused.

The software is available under AGPLv3. Review its terms before you distribute
it. A hosted VM, disk, address and network traffic are billable.

Official references: [Docker installation](https://helpcenter.onlyoffice.com/docs/installation/community/docker/installing/install),
[security checklist](https://helpcenter.onlyoffice.com/docs/configuration/securityguide),
[licensing](https://helpcenter.onlyoffice.com/docs/installation/community/faq),
[Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
