[CmdletBinding()]
param([ValidatePattern('^$|^[a-z0-9][a-z0-9._-]+$')][string]$StorageBucket = '')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$state = Get-Content -LiteralPath "$PSScriptRoot/deployment.local.json" -Raw | ConvertFrom-Json
$projectId = $state.projectId; $zone = $state.zone; $instance = $state.instance; $hostname = $state.hostname
foreach ($value in @($projectId, $zone, $instance, $hostname)) { if ($value -notmatch '^[a-z0-9.-]+$') { throw 'Invalid local deployment state.' } }
if (-not $StorageBucket) {
    $setting = Get-Content -LiteralPath "$root/.env.local" | Where-Object { $_ -match '^VITE_FIREBASE_STORAGE_BUCKET=' } | Select-Object -First 1
    $StorageBucket = ($setting -split '=', 2)[1].Trim().Trim('"').Trim("'")
}
if ($StorageBucket -notmatch '^[a-z0-9][a-z0-9._-]+$') { throw 'Pass the Firebase Storage bucket name with -StorageBucket.' }
function Cloud([string[]]$Arguments) {
    & gcloud @Arguments "--project=$projectId" --quiet
    if ($LASTEXITCODE -ne 0) { throw "gcloud $($Arguments[0]) $($Arguments[1]) failed." }
}
$identity = "$instance-vm@$projectId.iam.gserviceaccount.com"
Cloud -Arguments @('projects', 'add-iam-policy-binding', $projectId, "--member=serviceAccount:$identity", '--role=roles/datastore.user', '--condition=None', '--format=none')
Cloud -Arguments @('storage', 'buckets', 'add-iam-policy-binding', "gs://$StorageBucket", "--member=serviceAccount:$identity", '--role=roles/storage.objectAdmin', '--format=none')
$archive = Join-Path ([System.IO.Path]::GetTempPath()) "applyai-documents-$([guid]::NewGuid().ToString('N')).tar.gz"
try {
    & tar.exe -czf $archive --exclude=node_modules --exclude=.env --exclude='.env.*' -C $root .dockerignore document-service src/profile.ts src/resumeDocument.ts infra/onlyoffice/compose.application.yaml infra/onlyoffice/Caddyfile infra/onlyoffice/deploy-application.sh
    if ($LASTEXITCODE -ne 0) { throw 'Could not package document-service source.' }
    Cloud -Arguments @('compute', 'scp', $archive, "${instance}:/tmp/applyai-documents.tar.gz", "--zone=$zone", '--tunnel-through-iap')
    Cloud -Arguments @('compute', 'ssh', $instance, "--zone=$zone", '--tunnel-through-iap', "--command=sudo mkdir -p /opt/applyai-onlyoffice/application && sudo tar -xzf /tmp/applyai-documents.tar.gz --no-same-owner -C /opt/applyai-onlyoffice/application && sudo bash /opt/applyai-onlyoffice/application/infra/onlyoffice/deploy-application.sh $projectId $StorageBucket $hostname")
    Cloud -Arguments @('compute', 'instances', 'add-metadata', $instance, "--zone=$zone", "--metadata-from-file=startup-script=$PSScriptRoot/startup.sh,onlyoffice-caddy=$PSScriptRoot/Caddyfile")
} finally { Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue }
Write-Host "Application ready: https://$hostname/studio/ (opened securely by the extension)."
