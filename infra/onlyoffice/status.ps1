[CmdletBinding()]
param([string]$Url = '')

$ErrorActionPreference = 'Stop'
if (-not $Url) {
    $stateFile = Join-Path $PSScriptRoot 'deployment.local.json'
    if (-not (Test-Path -LiteralPath $stateFile)) { throw 'Run deploy.ps1 first, or pass -Url https://your-document-server.' }
    $Url = (Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json).url
}
$endpoint = [uri]$Url
if ($endpoint.Scheme -ne 'https' -or $endpoint.UserInfo -or $endpoint.AbsolutePath -ne '/' -or $endpoint.Query -or $endpoint.Fragment) {
    throw 'Use an HTTPS origin without a path, credentials, query or fragment.'
}
$Url = $Url.TrimEnd('/')
Write-Host "[applyai-docs] Checking $Url"

$health = Invoke-WebRequest -Uri "$Url/healthcheck" -UseBasicParsing -TimeoutSec 30
if ($health.StatusCode -ne 200 -or $health.Content.Trim() -ne 'true') { throw 'Document service is not healthy.' }
Write-Host '[applyai-docs] HTTPS and document-service health: OK'

$api = Invoke-WebRequest -Uri "$Url/web-apps/apps/api/documents/api.js" -UseBasicParsing -TimeoutSec 30
if ($api.StatusCode -ne 200 -or $api.Content -notmatch 'DocsAPI') { throw 'Editor browser API did not load.' }
Write-Host '[applyai-docs] Editor browser API: OK'

# A public example only, with deliberately no JWT. A running but unprotected
# converter must not be reported as a successful deployment.
$payload = @{
    async = $false
    filetype = 'docx'
    outputtype = 'pdf'
    key = "unsigned-check-$([guid]::NewGuid().ToString('N'))"
    url = 'https://static.onlyoffice.com/assets/docs/samples/demo.docx'
} | ConvertTo-Json
$conversion = Invoke-RestMethod -Uri "$Url/converter" -Method Post -Body $payload -ContentType 'application/json' -Headers @{ Accept = 'application/json' } -TimeoutSec 30
if ($conversion.error -ne -8) { throw 'Unsigned conversion was not rejected with invalid-token error -8. Inspect JWT settings.' }
Write-Host '[applyai-docs] Unsigned conversion correctly rejected: OK'
$application = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 30
if ($application.ready -ne $true -or $application.service -ne 'applyai-documents') { throw 'The authenticated document application is unavailable.' }
Write-Host '[applyai-docs] Authenticated document application health: OK'
Write-Host '[applyai-docs] Server checks passed. Use the studio to verify editing and version saving.'
