# Self-hosted ONLYOFFICE on Google Cloud

This deploys ONLYOFFICE Docs Community Edition and ApplyAI's authenticated document backend on one Compute Engine VM. The extension's DOCX studio uses private Firebase document access, signed callbacks, version saving and PDF export. See [the feature guide](../../RESUME_EDITOR.md).

## Current deployment

Deployed on 2026-11-30: [document service](https://docs-35-208-66-163.sslip.io), [health check](https://docs-35-208-66-163.sslip.io/healthcheck), [application health](https://docs-35-208-66-163.sslip.io/api/health). Private sessions, DOCX/PDF saving, source authorization, typing, PDF preview, and one live Gemini edit/review/Undo were checked using synthetic data. Live external application uploads remain a manual check.

## Resources

- Project: `apply-ai-34486`; region/zone: `us-central1` / `us-central1-a`.
- VM: `applyai-docs`, Ubuntu 24.04, `e2-standard-2` (2 vCPUs, 8 GB RAM).
- Persistent boot disk: 60 GB balanced disk. Docker database/cache and HTTPS certificates are stored in named volumes on this disk. The disk is retained if the VM is explicitly deleted; no automatic backup is configured yet.
- Reserved regional Standard Tier external IPv4 address, a dedicated VPC/subnet, public TCP 80/443, and SSH restricted to Google's IAP range.
- Caddy terminates HTTPS and proxies WebSockets to ONLYOFFICE. The editor container has no directly published ports.
- The signing key is stored in Secret Manager. The VM identity can read this secret and has roles/datastore.user on the project and roles/storage.objectAdmin on this Firebase bucket for the authenticated backend. No service-account JSON key is installed. The backend verifies Firebase ID tokens and restricts access to per-user document paths.
- ONLYOFFICE Community 10.0 and Caddy 2 images are pinned by digest in `deploy.ps1`; updates require a deliberate digest change. Repeated deployment retains an existing VM and refuses incompatible settings. It does not silently upgrade or rewrite a running service.

The software is available under AGPLv3. Review its requirements for the integrated application before distributing it. The VM, storage, IP address and network traffic are billable even though the Community software has no subscription. This configuration is not within Google Cloud's small free VM allowance.

## Deploy from PowerShell

```powershell
gcloud auth login cd43641@truman.edu
.\infra\onlyoffice\deploy.ps1
.\infra\onlyoffice\deploy-application.ps1
.\infra\onlyoffice\configure-draft-cleanup.ps1 -StorageBucket apply-ai-34486.firebasestorage.app
```

Without `-Hostname`, the script creates `docs-<reserved-ip-with-hyphens>.sslip.io`. This public DNS service supplies a demo hostname without a domain purchase; Caddy obtains a trusted certificate for it. Availability depends on that DNS provider and certificate issuance limits. Use an owned domain for a permanent service. To use one on a fresh deployment, pass `-Hostname docs.example.com` and point its DNS A record to the reserved IP. Do not delete/recreate a live server just to change its hostname; plan that migration separately.

The first boot installs Docker and downloads the pinned image, so allow several minutes. Nonsecret deployment details are written to ignored `deployment.local.json`. The JWT is never written there or printed. The startup script retrieves it using the VM's identity and writes a root-only local environment file. Do not run commands that print `onlyoffice.env`, Docker environment variables or the expanded Compose configuration into shared logs.

## Check and diagnose

```powershell
.\infra\onlyoffice\status.ps1
gcloud compute ssh applyai-docs --project=apply-ai-34486 --zone=us-central1-a --tunnel-through-iap --command="sudo tail -n 60 /var/log/applyai-onlyoffice-startup.log"
gcloud compute ssh applyai-docs --project=apply-ai-34486 --zone=us-central1-a --tunnel-through-iap --command="sudo docker compose --project-directory /opt/applyai-onlyoffice ps"
```

The status command checks trusted HTTPS, `/healthcheck` returning `true`, the editor JavaScript endpoint, and rejection of unsigned conversion requests. It uses a public sample URL, not an applicant's resume. Public `/example`, `/internal`, `/metrics` and `/info` routes are blocked by the proxy. Private-address and cloud-metadata downloads are disabled in ONLYOFFICE. The server does not expose a public sample file manager.

For a real conversion check without any applicant data, copy `check_conversion.py` onto the VM and run it with `sudo python3`. It reads the root-only signing key locally, converts ONLYOFFICE's public sample DOCX into PDF, checks the download origin and PDF header, and logs only the outcome and byte count. It never prints keys, tokens or signed download URLs.

If boot failed after a transient package/network/IAM issue, inspect the startup log first. To rerun the installed startup script:

```powershell
gcloud compute ssh applyai-docs --project=apply-ai-34486 --zone=us-central1-a --tunnel-through-iap --command="sudo google_metadata_script_runner startup"
```

Stop the VM when the demo is not needed:

```powershell
gcloud compute instances stop applyai-docs --project=apply-ai-34486 --zone=us-central1-a
gcloud compute instances start applyai-docs --project=apply-ai-34486 --zone=us-central1-a
```

Stopping ends VM compute charges, but retained disk and reserved IP charges continue. Deletion protection is enabled. This repository deliberately does not automatically delete disks, secrets, networks or an existing deployment.

## Application operations

The remote editor script runs in the hosted /studio/ page. The parent extension passes a signed, document-scoped configuration through an origin/source/channel-checked message exchange. Firebase ID tokens are used in direct API authorization headers. Source capabilities and callbacks have separate expiring signatures, callback JWTs are verified, stale editor keys are ignored, and export fetches are restricted to this server's cache paths. AI revisions patch validated OOXML text with stale-source checks; no paid Automation API is used.

The application deploy script packages source, builds the pinned Node image on the VM and updates the backend/proxy. It excludes .env.local, local dependencies and service-account JSON keys. Reboot startup includes compose.application.yaml when present; the local image and root-only configuration persist on the disk.

Backend logs:

```powershell
gcloud compute ssh applyai-docs --project=apply-ai-34486 --zone=us-central1-a --tunnel-through-iap --command="sudo docker compose --project-directory /opt/applyai-onlyoffice -f /opt/applyai-onlyoffice/compose.yaml -f /opt/applyai-onlyoffice/compose.application.yaml logs --tail=60 document-service"
```

Firestore TTL expires officeSessions.expireAt after seven idle days. Storage lifecycle deletion is restricted to document-drafts/ at eight days; existing lifecycle rules are preserved. Saved documents/ and resumes/ objects are retained. An owned domain and a backup policy remain production follow-ups.

Official references: [Docker installation](https://helpcenter.onlyoffice.com/docs/installation/community/docker/installing/install), [security checklist](https://helpcenter.onlyoffice.com/docs/configuration/securityguide), [licensing](https://helpcenter.onlyoffice.com/docs/installation/community/faq), [IAP SSH](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
