[CmdletBinding()]
param(
    [ValidatePattern('^[a-z][a-z0-9-]+$')][string]$ProjectId = 'apply-ai-34486',
    [ValidatePattern('^[a-z0-9-]+$')][string]$Region = 'us-central1',
    [ValidatePattern('^[a-z0-9-]+$')][string]$Zone = 'us-central1-a',
    [ValidatePattern('^[a-z][a-z0-9-]{0,24}$')][string]$Name = 'applyai-docs',
    [ValidatePattern('^$|^(?=.{1,253}$)[a-z0-9]+([.-][a-z0-9]+)*\.[a-z]{2,}$')][string]$Hostname = '',
    [ValidatePattern('^sha256:[a-f0-9]{64}$')][string]$DocsDigest = 'sha256:ca17889f10b11141cc6441836aebdd2835cf3e1b49681b2fd6e155c94b7850b3',
    [ValidatePattern('^sha256:[a-f0-9]{64}$')][string]$CaddyDigest = 'sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b'
)

$ErrorActionPreference = 'Stop'
if (-not $Zone.StartsWith("$Region-")) { throw 'Zone must belong to Region.' }
Get-Command gcloud -ErrorAction Stop | Out-Null

function Invoke-Cloud([string[]]$Arguments) {
    & gcloud @Arguments "--project=$ProjectId" --quiet
    if ($LASTEXITCODE -ne 0) { throw "gcloud $($Arguments[0]) $($Arguments[1]) failed. See the error above." }
}
function Get-CloudJson([string[]]$Arguments) {
    $raw = Invoke-Cloud -Arguments ($Arguments + @('--format=json'))
    if ($raw) { return (($raw -join "`n") | ConvertFrom-Json) }
}

# Verify the selected human login before creating paid resources. A Firebase
# Admin JSON key is deliberately not used for provisioning or VM credentials.
$project = Get-CloudJson -Arguments @('projects', 'describe', $ProjectId)
$billing = Get-CloudJson -Arguments @('billing', 'projects', 'describe', $ProjectId)
if (-not $billing.billingEnabled) { throw "Billing is not enabled for $ProjectId. No VM was created." }
Write-Host "Deploying ONLYOFFICE Community to $ProjectId / $Zone. The VM, disk and IPv4 address are billable."
Invoke-Cloud -Arguments @('services', 'enable', 'compute.googleapis.com', 'secretmanager.googleapis.com', 'iam.googleapis.com', 'iap.googleapis.com')

$networkName = "$Name-vpc"
$subnetName = "$Name-subnet"
$secretName = "$Name-jwt"
$serviceAccount = "$Name-vm@$ProjectId.iam.gserviceaccount.com"
$docsImage = "onlyoffice/documentserver@$DocsDigest"
$caddyImage = "caddy@$CaddyDigest"

if (-not @(Get-CloudJson -Arguments @('iam', 'service-accounts', 'list', "--filter=email=$serviceAccount")).Count) {
    Invoke-Cloud -Arguments @('iam', 'service-accounts', 'create', "$Name-vm", '--display-name=ApplyAI document server')
}
if (-not @(Get-CloudJson -Arguments @('secrets', 'list', "--filter=name:$secretName")).Where({ ($_.name -split '/')[-1] -eq $secretName }).Count) {
    Invoke-Cloud -Arguments @('secrets', 'create', $secretName, '--replication-policy=automatic', '--labels=app=applyai,component=documents')
}
$versions = @(Get-CloudJson -Arguments @('secrets', 'versions', 'list', $secretName, '--filter=state=ENABLED', '--sort-by=~createTime', '--limit=1'))
if (-not $versions.Count) {
    $bytes = New-Object byte[] 32
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $secretFile = [System.IO.Path]::GetTempFileName()
    try {
        $random.GetBytes($bytes)
        $signingSecret = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
        [System.IO.File]::WriteAllText($secretFile, $signingSecret, (New-Object System.Text.UTF8Encoding($false)))
        Invoke-Cloud -Arguments @('secrets', 'versions', 'add', $secretName, "--data-file=$secretFile", '--format=none')
    } finally {
        $random.Dispose()
        $signingSecret = $null
        [Array]::Clear($bytes, 0, $bytes.Length)
        Remove-Item -LiteralPath $secretFile -Force
    }
    $versions = @(Get-CloudJson -Arguments @('secrets', 'versions', 'list', $secretName, '--filter=state=ENABLED', '--sort-by=~createTime', '--limit=1'))
}
$secretVersion = $versions[0].name
Invoke-Cloud -Arguments @('secrets', 'add-iam-policy-binding', $secretName, "--member=serviceAccount:$serviceAccount", '--role=roles/secretmanager.secretAccessor', '--condition=None', '--format=none')

if (-not @(Get-CloudJson -Arguments @('compute', 'networks', 'list', "--filter=name=$networkName")).Count) {
    Invoke-Cloud -Arguments @('compute', 'networks', 'create', $networkName, '--subnet-mode=custom')
}
if (-not @(Get-CloudJson -Arguments @('compute', 'networks', 'subnets', 'list', "--filter=name=$subnetName")).Count) {
    Invoke-Cloud -Arguments @('compute', 'networks', 'subnets', 'create', $subnetName, "--network=$networkName", "--region=$Region", '--range=10.73.0.0/24', '--enable-private-ip-google-access')
}
if (-not @(Get-CloudJson -Arguments @('compute', 'firewall-rules', 'list', "--filter=name=$Name-web")).Count) {
    Invoke-Cloud -Arguments @('compute', 'firewall-rules', 'create', "$Name-web", "--network=$networkName", '--allow=tcp:80,tcp:443', '--source-ranges=0.0.0.0/0', "--target-tags=$Name")
}
if (-not @(Get-CloudJson -Arguments @('compute', 'firewall-rules', 'list', "--filter=name=$Name-iap-ssh")).Count) {
    Invoke-Cloud -Arguments @('compute', 'firewall-rules', 'create', "$Name-iap-ssh", "--network=$networkName", '--allow=tcp:22', '--source-ranges=35.235.240.0/20', "--target-tags=$Name")
}

$addresses = @(Get-CloudJson -Arguments @('compute', 'addresses', 'list', "--filter=name=$Name-ip"))
if (-not $addresses.Count) {
    Invoke-Cloud -Arguments @('compute', 'addresses', 'create', "$Name-ip", "--region=$Region", '--network-tier=STANDARD')
    $addresses = @(Get-CloudJson -Arguments @('compute', 'addresses', 'list', "--filter=name=$Name-ip"))
}
if (($addresses[0].region -split '/')[-1] -ne $Region) { throw 'Existing address is in a different region.' }
$ipAddress = $addresses[0].address
if (-not $Hostname) {
    # Public wildcard DNS for the hackathon; no registrar account is needed.
    # Replace this with an owned domain for a permanent production deployment.
    $Hostname = "docs-$($ipAddress.Replace('.', '-')).sslip.io"
}

$metadata = "enable-oslogin=TRUE,block-project-ssh-keys=TRUE,onlyoffice-hostname=$Hostname,onlyoffice-image=$docsImage,onlyoffice-caddy-image=$caddyImage,onlyoffice-secret-version=$secretVersion"
$metadataFiles = "startup-script=$PSScriptRoot/startup.sh,onlyoffice-compose=$PSScriptRoot/compose.yaml,onlyoffice-caddy=$PSScriptRoot/Caddyfile"
$instances = @(Get-CloudJson -Arguments @('compute', 'instances', 'list', "--filter=name=$Name"))
if ($instances.Count) {
    $existing = $instances[0]
    $existingConfig = @{}
    foreach ($item in $existing.metadata.items) { $existingConfig[$item.key] = $item.value }
    if (($existing.zone -split '/')[-1] -ne $Zone -or $existingConfig['onlyoffice-hostname'] -ne $Hostname -or $existingConfig['onlyoffice-image'] -ne $docsImage -or $existingConfig['onlyoffice-caddy-image'] -ne $caddyImage -or $existingConfig['onlyoffice-secret-version'] -ne $secretVersion) {
        throw 'An existing VM has different settings. Inspect it before performing an explicit migration or upgrade.'
    }
    Write-Host "Existing VM retained ($($existing.status))."
} else {
    Invoke-Cloud -Arguments @('compute', 'instances', 'create', $Name, "--zone=$Zone", '--machine-type=e2-standard-2', '--image-family=ubuntu-2404-lts-amd64', '--image-project=ubuntu-os-cloud', '--boot-disk-size=60GB', '--boot-disk-type=pd-balanced', '--no-boot-disk-auto-delete', "--network=$networkName", "--subnet=$subnetName", "--address=$ipAddress", '--network-tier=STANDARD', "--tags=$Name", "--service-account=$serviceAccount", '--scopes=https://www.googleapis.com/auth/cloud-platform', "--metadata=$metadata", "--metadata-from-file=$metadataFiles", '--shielded-secure-boot', '--shielded-vtpm', '--shielded-integrity-monitoring', '--labels=app=applyai,component=documents', '--deletion-protection')
}

$state = [ordered]@{
    projectId = $ProjectId
    projectNumber = $project.projectNumber
    zone = $Zone
    instance = $Name
    hostname = $Hostname
    url = "https://$Hostname"
    address = $ipAddress
    secretVersion = $secretVersion
    docsImage = $docsImage
    caddyImage = $caddyImage
}
$state | ConvertTo-Json | Set-Content -LiteralPath "$PSScriptRoot/deployment.local.json" -Encoding UTF8
Write-Host "Created deployment configuration: $PSScriptRoot/deployment.local.json (no secret values)."
Write-Host "Allow several minutes for image download and HTTPS setup. Health: https://$Hostname/healthcheck"
Write-Host "Logs: gcloud compute ssh $Name --project=$ProjectId --zone=$Zone --tunnel-through-iap --command='sudo tail -n 60 /var/log/applyai-onlyoffice-startup.log'"
