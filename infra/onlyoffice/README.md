# Self-hosted ONLYOFFICE on Google Cloud

This deploys ONLYOFFICE Docs Community Edition in Docker on one Compute Engine VM. It is the document-service foundation for the DOCX resume and cover-letter editor. It does not yet replace the extension's Tiptap editor or implement Firebase document download/save callbacks. The extension, Firebase rules, AI prompts and current saved resumes are unchanged.

## Current deployment

Deployed on 2026-11-30: [document service](https://docs-35-208-66-163.sslip.io), [health check](https://docs-35-208-66-163.sslip.io/healthcheck). Trusted HTTPS, the editor browser API and unsigned-request rejection were verified. A signed conversion of ONLYOFFICE's public sample DOCX produced a downloadable 140,563-byte PDF over HTTPS; no applicant data was used. The extension production build also passed. These checks cover the document service, not interactive editing, Firebase callbacks or application uploads.

## Resources

- Project: `apply-ai-34486`; region/zone: `us-central1` / `us-central1-a`.
- VM: `applyai-docs`, Ubuntu 24.04, `e2-standard-2` (2 vCPUs, 8 GB RAM).
- Persistent boot disk: 60 GB balanced disk. Docker database/cache and HTTPS certificates are stored in named volumes on this disk. The disk is retained if the VM is explicitly deleted; no automatic backup is configured yet.
- Reserved regional Standard Tier external IPv4 address, a dedicated VPC/subnet, public TCP 80/443, and SSH restricted to Google's IAP range.
- Caddy terminates HTTPS and proxies WebSockets to ONLYOFFICE. The editor container has no directly published ports.
- An automatically generated 256-bit signing key is stored in Secret Manager. A dedicated VM identity can read only this secret; it has no Firebase Storage or Firestore roles. No service-account JSON key is installed.
- ONLYOFFICE Community 10.0 and Caddy 2 images are pinned by digest in `deploy.ps1`; updates require a deliberate digest change. Repeated deployment retains an existing VM and refuses incompatible settings. It does not silently upgrade or rewrite a running service.

The software is available under AGPLv3. Review its requirements for the integrated application before distributing it. The VM, storage, IP address and network traffic are billable even though the Community software has no subscription. This configuration is not within Google Cloud's small free VM allowance.

## Deploy from PowerShell

```powershell
gcloud auth login cd43641@truman.edu
.\infra\onlyoffice\deploy.ps1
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

## Next integration stage

The remote ONLYOFFICE script must run in our hosted editor page, not as remotely loaded JavaScript in a Manifest V3 extension page. An authenticated backend must issue short-lived, document-scoped signed editor configurations and source-download URLs; validate ONLYOFFICE callbacks; and save DOCX/PDF versions to private Firebase Storage. Signing keys remain on the backend. Current Storage rules accept PDF only and have not been loosened. Saving, PDF export, resume selection and application uploads must be connected before calling the DOCX editor a usable extension feature.

Official references: [Docker installation](https://helpcenter.onlyoffice.com/docs/installation/community/docker/installing/install), [security checklist](https://helpcenter.onlyoffice.com/docs/configuration/securityguide), [licensing](https://helpcenter.onlyoffice.com/docs/installation/community/faq), [IAP SSH](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
