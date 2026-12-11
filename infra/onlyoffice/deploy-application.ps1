[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$stateFile = Join-Path $PSScriptRoot 'deployment.local.json'
if (Test-Path -LiteralPath $stateFile) {
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    $projectId = $state.projectId; $zone = $state.zone; $instance = $state.instance; $hostname = $state.hostname
} else {
    # Local deployment state is ignored by Git. Recover the hostname from the existing VM on a fresh checkout.
    $projectId = (Get-Content -LiteralPath "$root/.firebaserc" -Raw | ConvertFrom-Json).projects.default
    $zone = 'us-central1-a'
    $instance = 'applyai-docs'
    $raw = & gcloud compute instances describe $instance "--project=$projectId" "--zone=$zone" --format=json --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the existing document VM. Check Google Cloud login and project access.' }
    $vm = ($raw -join "`n") | ConvertFrom-Json
    $hostname = ($vm.metadata.items | Where-Object { $_.key -eq 'onlyoffice-hostname' }).value
}
foreach ($value in @($projectId, $zone, $instance, $hostname)) { if ($value -notmatch '^[a-z0-9.-]+$') { throw 'Invalid local deployment state.' } }

# Supabase settings come from the same file the Flask API uses. They are copied
# to the VM in a private file, never printed or passed as command arguments.
$settings = @{}
foreach ($line in Get-Content -LiteralPath "$root/backend/.env.local") {
    if ($line -match '^\s*(SUPABASE_URL|SUPABASE_SECRET_KEY|STORAGE_BUCKET)\s*=\s*(.+)$') {
        $settings[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
}
if (-not $settings['SUPABASE_URL'] -or -not $settings['SUPABASE_SECRET_KEY']) {
    throw 'Set SUPABASE_URL and SUPABASE_SECRET_KEY in backend/.env.local first.'
}
$bucket = if ($settings['STORAGE_BUCKET']) { $settings['STORAGE_BUCKET'] } else { 'resumes' }

function Cloud([string[]]$Arguments) {
    & gcloud @Arguments "--project=$projectId" --quiet
    if ($LASTEXITCODE -ne 0) { throw "gcloud $($Arguments[0]) $($Arguments[1]) failed." }
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) "applyai-documents-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $work | Out-Null
$archive = Join-Path $work 'source.tar.gz'
$environment = Join-Path $work 'application.env'
try {
    & tar.exe -czf $archive --exclude=node_modules --exclude=.env --exclude='.env.*' -C $root .dockerignore document-service src/profile.ts src/resumeDocument.ts infra/onlyoffice/compose.application.yaml infra/onlyoffice/Caddyfile infra/onlyoffice/deploy-application.sh
    if ($LASTEXITCODE -ne 0) { throw 'Could not package document-service source.' }
    @(
        "SUPABASE_URL=$($settings['SUPABASE_URL'])"
        "SUPABASE_SECRET_KEY=$($settings['SUPABASE_SECRET_KEY'])"
        "STORAGE_BUCKET=$bucket"
        "PUBLIC_ORIGIN=https://$hostname"
    ) | Set-Content -LiteralPath $environment -Encoding ascii
    Cloud -Arguments @('compute', 'scp', $archive, "${instance}:/tmp/applyai-documents.tar.gz", "--zone=$zone", '--tunnel-through-iap')
    Cloud -Arguments @('compute', 'scp', $environment, "${instance}:/tmp/applyai-application.env", "--zone=$zone", '--tunnel-through-iap')
    Cloud -Arguments @('compute', 'ssh', $instance, "--zone=$zone", '--tunnel-through-iap', "--command=sudo mkdir -p /opt/applyai-onlyoffice/application && sudo tar -xzf /tmp/applyai-documents.tar.gz --no-same-owner -C /opt/applyai-onlyoffice/application && sudo install -m 600 /tmp/applyai-application.env /opt/applyai-onlyoffice/application.env && rm -f /tmp/applyai-application.env /tmp/applyai-documents.tar.gz && sudo bash /opt/applyai-onlyoffice/application/infra/onlyoffice/deploy-application.sh $hostname")
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Application ready: https://$hostname/studio/ (opened securely by the extension)."
