param([string]$BaseUrl = 'http://localhost:8480')
$ErrorActionPreference = 'Stop'
$script:BudgetBaseUrl = $BaseUrl.TrimEnd('/')
$script:BudgetTokens = @{}
$script:BudgetOwners = @{}
$script:BudgetCurrentUser = $null

function Get-BudgetHeaders {
    param([string]$UserId)
    if (-not $UserId -or -not $script:BudgetTokens.ContainsKey($UserId)) { $UserId = $script:BudgetCurrentUser }
    if ($UserId) { return @{ Authorization = "Bearer $($script:BudgetTokens[$UserId])" } }
    return @{}
}

function Invoke-BudgetApi {
    param([string]$Method, [string]$Path, $Body = $null)
    $candidate = $null
    if ($null -ne $Body -and $Body.userId) { $candidate = [string]$Body.userId }
    elseif ($Path -match '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}') { $candidate = $Matches[0] }
    $owner = if ($candidate -and $script:BudgetTokens.ContainsKey($candidate)) { $candidate } elseif ($candidate) { $script:BudgetOwners[$candidate] }
    $parameters = @{ Uri = "$script:BudgetBaseUrl$Path"; Method = $Method; TimeoutSec = 10; UseBasicParsing = $true; Headers = (Get-BudgetHeaders $owner) }
    if ($null -ne $Body) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 10 -Compress))
    }
    $result = Invoke-RestMethod @parameters
    if (-not $owner) { $owner = $script:BudgetCurrentUser }
    foreach ($id in @($result.id, $result.transactionId, $result.sagaId)) { if ($id) { $script:BudgetOwners[[string]$id] = $owner } }
    return $result
}

function Wait-BudgetState {
    param([scriptblock]$Fetch, [scriptblock]$Condition, [int]$TimeoutSeconds = 30)
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $last = $null
    do {
        $last = & $Fetch
        if (& $Condition $last) { return $last }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for asynchronous state: $($last | ConvertTo-Json -Depth 10 -Compress)"
}

function New-DemoUser {
    $projectRoot = Split-Path $PSScriptRoot -Parent
    Push-Location $projectRoot
    try {
        $identity = (& node scripts/security/login-fixture.mjs) | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0) { throw 'Real browser PKCE test identity login failed' }
        $script:BudgetCurrentUser = [string]$identity.profile.id
        $script:BudgetTokens[$script:BudgetCurrentUser] = $identity.accessToken
        return $identity.profile
    } finally { Pop-Location }
}

function Get-DemoState {
    param([string]$UserId, [string]$Month = '2026-10')
    @{
        budget = Invoke-BudgetApi GET "/api/budgets/$UserId/$Month"
        summary = Invoke-BudgetApi GET "/api/analytics/summary?userId=$UserId&month=$Month"
        notifications = @(Invoke-BudgetApi GET "/api/notifications?userId=$UserId&month=$Month" | ForEach-Object { $_ })
    }
}

function Assert-Budget {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}
