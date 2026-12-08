param([string]$BaseUrl = 'http://localhost:8280')
. (Join-Path $PSScriptRoot 'common.ps1') -BaseUrl $BaseUrl
$user = New-DemoUser
$null = Invoke-BudgetApi POST '/api/budgets' @{ userId = $user.id; month = '2026-10'; totalLimit = '1000.00'; currency = 'UAH' }
$operation = Invoke-BudgetApi POST '/api/transactions' @{
    userId = $user.id; type = 'expense'; amount = '850.00'; currency = 'UAH'; categoryId = 'food'; date = '2026-10-22'; description = 'Lab demo: groceries'
}
$result = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
    param($s) $s.budget.spent -eq '850.00' -and $s.summary.totalExpenses -eq '850.00' -and $s.notifications.Count -eq 1
}
$output = @{ user = $user; transaction = $operation; state = $result }
$runtime = Join-Path (Split-Path $PSScriptRoot -Parent) '.runtime'
$null = New-Item -ItemType Directory -Path $runtime -Force
$json = $output | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText((Join-Path $runtime 'demo-state.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host 'Demo passed: 850.00 UAH / 1000.00 UAH = 85.00%; one 80% notification.'
Write-Output $json
