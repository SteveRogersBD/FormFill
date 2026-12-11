[CmdletBinding()]
param([string]$Url = 'http://localhost:8080')

$ErrorActionPreference = 'Stop'
$endpoint = [uri]$Url
if (($endpoint.Scheme -ne 'https' -and !($endpoint.Scheme -eq 'http' -and $endpoint.IsLoopback)) -or $endpoint.UserInfo -or $endpoint.AbsolutePath -ne '/' -or $endpoint.Query -or $endpoint.Fragment) {
    throw 'Use an HTTPS origin or HTTP loopback origin without a path, credentials, query or fragment.'
}
$Url = $Url.TrimEnd('/')
Write-Host "[applyai-docs] Checking $Url"

$health = Invoke-WebRequest -Uri "$Url/healthcheck" -UseBasicParsing -TimeoutSec 30
if ($health.StatusCode -ne 200 -or $health.Content.Trim() -ne 'true') { throw 'Document service is not healthy.' }
Write-Host '[applyai-docs] ONLYOFFICE health: OK'

$api = Invoke-WebRequest -Uri "$Url/web-apps/apps/api/documents/api.js" -UseBasicParsing -TimeoutSec 30
if ($api.StatusCode -ne 200 -or $api.Content -notmatch 'DocsAPI') { throw 'Editor browser API did not load.' }
Write-Host '[applyai-docs] Editor browser API: OK'

$word = Invoke-WebRequest -Uri "$Url/web-apps/apps/documenteditor/main/index.html" -UseBasicParsing -TimeoutSec 30
if ($word.StatusCode -ne 200 -or $word.Content -notmatch '<html\b') { throw 'The Word editor page did not load.' }
Write-Host '[applyai-docs] Word editor page: OK'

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
if ($application.latex -ne $true) { throw 'The LaTeX worker is unavailable. Check the latex-worker container and the shared socket.' }
Write-Host '[applyai-docs] LaTeX worker health: OK'
Write-Host '[applyai-docs] Server checks passed. Use the studio to verify editing and version saving.'
