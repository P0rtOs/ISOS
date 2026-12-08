param([string]$BaseUrl = 'http://localhost:8280')
$ErrorActionPreference = 'Stop'
$script:BudgetBaseUrl = $BaseUrl.TrimEnd('/')

function Invoke-BudgetApi {
    param([string]$Method, [string]$Path, $Body = $null)
    $parameters = @{ Uri = "$script:BudgetBaseUrl$Path"; Method = $Method; TimeoutSec = 10; UseBasicParsing = $true }
    if ($null -ne $Body) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 10 -Compress))
    }
    Invoke-RestMethod @parameters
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
    Invoke-BudgetApi POST '/api/users' @{ name = 'BudgetFlow Lab'; email = "lab-$([guid]::NewGuid())@example.com" }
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
