[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9][a-z0-9._-]+$')][string]$StorageBucket)
$ErrorActionPreference = 'Stop'
$state = Get-Content -LiteralPath "$PSScriptRoot/deployment.local.json" -Raw | ConvertFrom-Json
$projectId = $state.projectId
if ($projectId -notmatch '^[a-z][a-z0-9-]+$') { throw 'Invalid project.' }
$raw = & gcloud storage buckets describe "gs://$StorageBucket" "--project=$projectId" --format=json
if ($LASTEXITCODE -ne 0) { throw 'Could not read existing bucket policy.' }
$bucketConfig = ($raw -join "`n") | ConvertFrom-Json
$rules = @($bucketConfig.lifecycle_config.rule | Where-Object { $null -ne $_ })
$existing = @($rules | Where-Object { $_.action.type -eq 'Delete' -and $_.condition.age -eq 8 -and @($_.condition.matchesPrefix).Count -eq 1 -and $_.condition.matchesPrefix[0] -eq 'document-drafts/' })
if (-not $existing.Count) {
    $policy = @{ rule = @($rules) + @(@{ action = @{ type = 'Delete' }; condition = @{ age = 8; matchesPrefix = @('document-drafts/') } }) }
    $file = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($file, ($policy | ConvertTo-Json -Depth 15), (New-Object System.Text.UTF8Encoding($false)))
        & gcloud storage buckets update "gs://$StorageBucket" "--project=$projectId" "--lifecycle-file=$file" --quiet
        if ($LASTEXITCODE -ne 0) { throw 'Could not configure draft file cleanup.' }
    } finally { Remove-Item -LiteralPath $file -Force }
}
& gcloud firestore fields ttls update expireAt --collection-group=officeSessions "--project=$projectId" --enable-ttl --quiet --async
if ($LASTEXITCODE -ne 0) { throw 'Could not configure draft session expiry.' }
Write-Host 'Draft metadata expires after seven idle days; draft files are eligible for automatic deletion after eight days. Saved versions are outside this prefix.'
