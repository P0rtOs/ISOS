param(
    [string]$BaseUrl = 'http://localhost:8080'
)

# Load HTTP requests, polling and test-data helpers.
. (Join-Path $PSScriptRoot 'common.ps1') -BaseUrl $BaseUrl

$month = '2026-10'
$budgetLimit = '1000.00'
$expenseAmount = '850.00'

# 1. Prepare an isolated user and monthly budget.
Write-Host '[1/4] Creating a user and a 1000.00 UAH budget...'
$user = New-DemoUser

$budgetRequest = @{
    userId = $user.id
    month = $month
    totalLimit = $budgetLimit
    currency = 'UAH'
}
$null = Invoke-BudgetApi -Method POST -Path '/api/budgets' -Body $budgetRequest

# 2. Register one expense through the API Gateway.
Write-Host '[2/4] Registering an 850.00 UAH expense...'
$expenseRequest = @{
    userId = $user.id
    type = 'expense'
    amount = $expenseAmount
    currency = 'UAH'
    categoryId = 'food'
    date = '2026-10-22'
    description = 'Lab demo: groceries'
}
$operation = Invoke-BudgetApi -Method POST -Path '/api/transactions' -Body $expenseRequest

# 3. RabbitMQ consumers update their databases asynchronously.
# Poll for at most 30 seconds; a timeout fails the demonstration.
Write-Host '[3/4] Waiting for Budget, Analytics and Notification...'
$fetchState = {
    Get-DemoState -UserId $user.id -Month $month
}
$matchesExpectedState = {
    param($state)

    $budgetIsCorrect = (
        $state.budget.spent -eq '850.00' -and
        $state.budget.remaining -eq '150.00' -and
        $state.budget.usagePercent -eq '85.00'
    )
    $analyticsIsCorrect = (
        $state.summary.transactionCount -eq 1 -and
        $state.summary.totalExpenses -eq '850.00' -and
        $state.summary.totalIncome -eq '0.00'
    )
    $notificationIsCorrect = (
        $state.notifications.Count -eq 1 -and
        $state.notifications[0].threshold -eq 80 -and
        $state.notifications[0].eventType -eq 'BudgetThresholdReached'
    )

    return $budgetIsCorrect -and $analyticsIsCorrect -and $notificationIsCorrect
}
$result = Wait-BudgetState -Fetch $fetchState -Condition $matchesExpectedState -TimeoutSeconds 30

# 4. Save the actual API responses as evidence for the lab report.
Write-Host '[4/4] Saving the verified result...'
$output = @{
    user = $user
    transaction = $operation
    state = $result
}
$runtime = Join-Path (Split-Path $PSScriptRoot -Parent) '.runtime'
$null = New-Item -ItemType Directory -Path $runtime -Force
$outputPath = Join-Path $runtime 'demo-state.json'
$json = $output | ConvertTo-Json -Depth 12
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($outputPath, $json, $utf8)

Write-Host 'Demo passed: 850.00 UAH / 1000.00 UAH = 85.00%; one 80% notification.'
Write-Host "Evidence: $outputPath"
Write-Output $json
