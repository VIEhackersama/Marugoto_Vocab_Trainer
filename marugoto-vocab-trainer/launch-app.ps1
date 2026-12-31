param([switch]$NoBrowser)

$ErrorActionPreference = 'SilentlyContinue'
$ROOT = $PSScriptRoot
if (!$ROOT) {
    $ROOT = (Get-Location).Path
}
Set-Location $ROOT
try { [System.Net.ServicePointManager]::Expect100Continue = $false } catch {}

function Start-HiddenCommand($command, $directory, $logName) {
    $logDirectory = Join-Path $ROOT 'logs'
    New-Item -ItemType Directory -Path $logDirectory -Force -ErrorAction Stop | Out-Null
    $logPath = Join-Path $logDirectory $logName
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = 'cmd.exe'
    $startInfo.Arguments = "/d /c $command > `"$logPath`" 2>&1"
    $startInfo.WorkingDirectory = $directory
    $startInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $startInfo.CreateNoWindow = $true
    $startInfo.UseShellExecute = $false
    return [System.Diagnostics.Process]::Start($startInfo)
}

function Write-LauncherLog($message) {
    try {
        $logDirectory = Join-Path $ROOT 'logs'
        New-Item -ItemType Directory -Path $logDirectory -Force -ErrorAction Stop | Out-Null
        $logPath = Join-Path $logDirectory 'launcher.log'
        $timestamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $flat = ($message -replace "\r?\n", ' | ').Trim()
        [System.IO.File]::AppendAllText($logPath, "[$timestamp] $flat`r`n", [System.Text.Encoding]::UTF8)
    } catch {}
}

function Show-StartupError($message) {
    Write-LauncherLog $message
}

# Only stop process trees started by this launcher, never arbitrary port owners.
function Stop-OwnedProcessTree($process) {
    if (!$process -or $process.HasExited) { return }
    $stopInfo = New-Object System.Diagnostics.ProcessStartInfo
    $stopInfo.FileName = 'taskkill.exe'
    $stopInfo.Arguments = "/PID $($process.Id) /T /F"
    $stopInfo.CreateNoWindow = $true
    $stopInfo.UseShellExecute = $false
    $stopInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $stopProcess = [System.Diagnostics.Process]::Start($stopInfo)
    $stopProcess.WaitForExit()
}

function Open-AppBrowser {
    if (!$NoBrowser) { Start-Process 'http://localhost:5173' }
}

function Get-EpochMs([DateTime]$dt = (Get-Date)) {
    return [DateTimeOffset]::new($dt).ToUnixTimeMilliseconds()
}

function Get-BackoffSeconds([int]$attempt) {
    if ($attempt -le 1) { return 2 }
    if ($attempt -eq 2) { return 4 }
    if ($attempt -eq 3) { return 8 }
    if ($attempt -eq 4) { return 15 }
    return 30
}

function Get-BackendLogTail([int]$maxLines = 8, [int]$maxChars = 1400) {
    $logPath = Join-Path $ROOT 'logs\backend.log'
    if (!(Test-Path $logPath)) { return '' }

    $stream = $null
    $reader = $null
    $content = ''
    try {
        $stream = [System.IO.File]::Open($logPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8, $true)
        $content = $reader.ReadToEnd()
    } catch {
        return ''
    } finally {
        if ($reader) { $reader.Dispose() }
        elseif ($stream) { $stream.Dispose() }
    }

    if (!$content) { return '' }
    $lines = @($content -split "\r?\n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
    if ($lines.Count -eq 0) { return '' }

    $windowStart = [Math]::Max(0, $lines.Count - 40)
    $recent = @($lines[$windowStart..($lines.Count - 1)])
    $errorIndices = @()
    for ($i = 0; $i -lt $recent.Count; $i++) {
        if ($recent[$i] -match '(ERROR|Exception|Caused by|FAILED|BUILD FAILURE|FATAL|APPLICATION FAILED)') {
            $errorIndices += $i
        }
    }

    if ($errorIndices.Count -gt 0) {
        $firstErr = $errorIndices[0]
        $selected = @($recent[$firstErr..($recent.Count - 1)])
        if ($selected.Count -gt $maxLines) {
            $selected = @($selected[0..($maxLines - 1)])
        }
    } else {
        $start = [Math]::Max(0, $lines.Count - $maxLines)
        $selected = @($lines[$start..($lines.Count - 1)])
    }

    $joined = $selected -join "`n"
    if ($joined.Length -gt $maxChars) {
        $joined = $joined.Substring($joined.Length - $maxChars)
    }
    return $joined
}

function Test-BackendHealth {
    try {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8080/api/lifecycle/status' -TimeoutSec 4 -ErrorAction Stop | Out-Null
        return $true
    } catch {
        return $false
    }
}

function Get-ViteSupervisorState([switch]$ConsumeRestart, [switch]$AsObserver) {
    $uri = 'http://localhost:5173/__app/supervisor/state'
    if (!$AsObserver) {
        $uri += '?role=supervisor'
        if ($ConsumeRestart) {
            $uri += '&consumeRestart=1'
        }
    }
    try {
        return Invoke-RestMethod -Uri $uri -TimeoutSec 4 -ErrorAction Stop
    } catch {
        return $null
    }
}

function Send-SupervisorStatus($state, $reason, $restartCount, $nextRetryAtMs, $lastErrorAtMs, $logTail) {
    $payload = @{
        state = [string]$state
        reason = if ($null -eq $reason) { '' } else { [string]$reason }
        restartCount = [int]$restartCount
        nextRetryAt = $nextRetryAtMs
        lastErrorAt = $lastErrorAtMs
        logTail = if ($null -eq $logTail) { '' } else { [string]$logTail }
    }
    $json = $payload | ConvertTo-Json -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    try {
        Invoke-RestMethod -Uri 'http://localhost:5173/__app/supervisor/status' -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 4 -ErrorAction Stop | Out-Null
        return $true
    } catch {
        return $false
    }
}

function Get-ExpectedViteState($backendState, [int]$restartCount, [int]$consecutiveStatusFailures) {
    if ($backendState -eq 'backoff') { return 'backoff' }
    if ($backendState -eq 'starting') {
        if ($restartCount -gt 0) { return 'restarting' }
        return 'starting'
    }
    if ($backendState -eq 'healthy' -and $consecutiveStatusFailures -ge 3) {
        return 'checking'
    }
    return 'healthy'
}

function Sync-SupervisorStatus($backendState, $lastReason, [int]$restartCount, $nextRetryAt, $lastErrorAt, $lastLogTail, [int]$consecutiveStatusFailures) {
    $expected = Get-ExpectedViteState $backendState $restartCount $consecutiveStatusFailures
    if ($expected -eq 'healthy') {
        return (Send-SupervisorStatus 'healthy' '' $restartCount $null $null '')
    }
    if ($expected -eq 'checking') {
        return (Send-SupervisorStatus 'checking' "Backend tạm thời không phản hồi (lần $consecutiveStatusFailures/5)..." $restartCount $null (Get-EpochMs) $lastLogTail)
    }
    if ($expected -eq 'backoff') {
        $retryMs = if ($nextRetryAt) { Get-EpochMs $nextRetryAt } else { $null }
        return (Send-SupervisorStatus 'backoff' $lastReason $restartCount $retryMs $lastErrorAt $lastLogTail)
    }
    if ($expected -eq 'restarting') {
        return (Send-SupervisorStatus 'restarting' $lastReason $restartCount $null $lastErrorAt $lastLogTail)
    }
    return (Send-SupervisorStatus 'starting' $lastReason $restartCount $null $null '')
}

function Start-BackendProcess {
    try {
        $srcExams = Join-Path $ROOT 'public\exams\library'
        $dstExams = Join-Path $ROOT 'backend\data\exams'
        if (Test-Path $srcExams) {
            New-Item -ItemType Directory -Path $dstExams -Force -ErrorAction Stop | Out-Null
            Get-ChildItem -Path $srcExams -Filter '*.json' -File -ErrorAction SilentlyContinue | ForEach-Object {
                $target = Join-Path $dstExams $_.Name
                if (!(Test-Path $target) -or $_.LastWriteTimeUtc -gt (Get-Item $target).LastWriteTimeUtc -or $_.Length -ne (Get-Item $target).Length) {
                    Copy-Item -Path $_.FullName -Destination $target -Force -ErrorAction SilentlyContinue
                }
            }
        }
    } catch {}
    return Start-HiddenCommand 'mvnw.cmd spring-boot:run' (Join-Path $ROOT 'backend') 'backend.log'
}

function Should-KeepAlive($viteState, $firstConnectionDeadline) {
    if ($viteState.allTabsClosed) { return $false }
    if (!$viteState.hasConnected -and (Get-Date) -gt $firstConnectionDeadline) { return $false }
    return $true
}

function Should-RestartBackendNow($viteState) {
    if ($null -eq $viteState) { return $true }
    if ($viteState.activeTabs -gt 0) { return $true }
    if (!$viteState.hasConnected) { return $true }
    return $false
}

function Get-ProcessExitCode($process) {
    if (!$process) { return '?' }
    try {
        if ($process.HasExited) { return $process.ExitCode }
    } catch {}
    return '?'
}

# 1. Kiểm tra môi trường (Java 24 & Node.js/npm)
$javaCmd = Get-Command java -ErrorAction SilentlyContinue
if (!$javaCmd) {
    Show-StartupError "Không tìm thấy Java trên máy tính.`nVui lòng cài đặt Java 24 và thử lại."
    exit 1
}

$npmCmd = Get-Command npm -ErrorAction SilentlyContinue
if (!$npmCmd) {
    Show-StartupError "Không tìm thấy Node.js / npm trên máy tính.`nVui lòng cài đặt Node.js và thử lại."
    exit 1
}

$supervisorMutex = New-Object System.Threading.Mutex($false, 'Local\MarugotoVocabTrainerSupervisor')
$ownsMutex = $false
try {
    try {
        $ownsMutex = $supervisorMutex.WaitOne(0)
    } catch [System.Threading.AbandonedMutexException] {
        $ownsMutex = $true
    }

    if (!$ownsMutex) {
        # Another launch-app.ps1 supervisor is already starting or running.
        $waitDeadline = (Get-Date).AddSeconds(15)
        while ((Get-Date) -lt $waitDeadline) {
            if ($null -ne (Get-ViteSupervisorState -AsObserver)) { break }
            Start-Sleep -Milliseconds 500
        }
        if (!(Test-BackendHealth)) {
            try {
                Invoke-RestMethod -Uri 'http://localhost:5173/__app/supervisor/restart' -Method Post -TimeoutSec 2 -ErrorAction Stop | Out-Null
            } catch {}
        }
        Open-AppBrowser
        exit 0
    }

# 2. Kiểm tra nếu ứng dụng đã đang chạy sẵn
$backendUp = Test-BackendHealth

$existingState = Get-ViteSupervisorState -AsObserver
$frontendUp = ($null -ne $existingState)
if (!$frontendUp) {
    try {
        Invoke-WebRequest -Uri 'http://localhost:5173' -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop | Out-Null
        $frontendUp = $true
    } catch {}
}

if ($backendUp -and $frontendUp) {
    Open-AppBrowser
    exit 0
}

if ($frontendUp -and !$backendUp) {
    $existingState = Get-ViteSupervisorState -AsObserver
    if ($existingState -and $existingState.managedBySupervisor) {
        try {
            Invoke-RestMethod -Uri 'http://localhost:5173/__app/supervisor/restart' -Method Post -TimeoutSec 2 -ErrorAction Stop | Out-Null
        } catch {}
        Open-AppBrowser
        exit 0
    }
}

# 3. Cài đặt node_modules nếu chưa có
if (!(Test-Path (Join-Path $ROOT "node_modules"))) {
    $npmProc = Start-HiddenCommand 'npm install' $ROOT 'npm-install.log'
    $npmProc.WaitForExit()
    if ($npmProc.ExitCode -ne 0) {
        Show-StartupError "Không cài được thư viện frontend.`nXem logs/npm-install.log."
        exit 1
    }
}

# 4. Khởi động Vite Frontend dev server trước để hiển thị trạng thái backend trên UI
$frontendProc = $null
if (!$frontendUp) {
    $frontendProc = Start-HiddenCommand 'npm run dev' $ROOT 'frontend.log'
}

# Đợi Vite sẵn sàng (tối đa 30s)
$deadlineVite = (Get-Date).AddSeconds(30)
$frontendReady = $false
while ((Get-Date) -lt $deadlineVite) {
    if ($frontendProc -and $frontendProc.HasExited) { break }
    $probe = Get-ViteSupervisorState -AsObserver
    if ($null -ne $probe) {
        $frontendReady = $true
        break
    }
    Start-Sleep -Milliseconds 500
}

if (!$frontendReady) {
    Stop-OwnedProcessTree $frontendProc
    Show-StartupError "Frontend không khởi động được.`nXem logs/frontend.log."
    exit 1
}

# 5. Khởi động Spring Boot Backend chạy nền (hoàn toàn ẩn cửa sổ, không hiện pop-up lỗi)
$backendProc = $null
$backendState = 'healthy'
$backendHealthySince = $null
$backendStartDeadline = $null
$restartCount = 0
$nextRetryAt = Get-Date
$lastReason = ''
$lastErrorAt = $null
$lastLogTail = ''

if (!$backendUp) {
    $backendProc = Start-BackendProcess
    $backendState = 'starting'
    $backendStartDeadline = (Get-Date).AddMinutes(2)
    Send-SupervisorStatus 'starting' 'Đang khởi động máy chủ backend...' 0 $null $null ''

    $initialWait = (Get-Date).AddSeconds(12)
    while ((Get-Date) -lt $initialWait) {
        if ($backendProc -and $backendProc.HasExited) {
            $lastLogTail = Get-BackendLogTail
            $exitCode = Get-ProcessExitCode $backendProc
            $backendProc = $null
            $restartCount = 1
            $delay = Get-BackoffSeconds 1
            $nextRetryAt = (Get-Date).AddSeconds($delay)
            $lastReason = "Backend không khởi động được (mã thoát $exitCode)."
            $lastErrorAt = Get-EpochMs
            $backendState = 'backoff'
            Send-SupervisorStatus 'backoff' $lastReason $restartCount (Get-EpochMs $nextRetryAt) $lastErrorAt $lastLogTail
            break
        }
        if (Test-BackendHealth) {
            $backendState = 'healthy'
            $backendHealthySince = Get-Date
            Send-SupervisorStatus 'healthy' '' 0 $null $null ''
            break
        }
        Start-Sleep -Milliseconds 500
    }
} else {
    $backendState = 'healthy'
    $backendHealthySince = Get-Date
    Send-SupervisorStatus 'healthy' '' 0 $null $null ''
}

# 6. Tự động bật tab trình duyệt mặc định (ngay cả khi backend đang khởi động hoặc lỗi)
Open-AppBrowser

# 7. Vòng lặp giám sát (Supervisor loop):
# - Giữ frontend sống và tự khởi động lại backend với backoff chừng nào còn tab mở.
# - Chỉ tắt cả hai khi tab cuối đã đóng hết thời gian chờ 15s (reload grace period).
$firstConnectionDeadline = (Get-Date).AddMinutes(5)
$consecutiveStatusFailures = 0
$consecutiveViteFailures = 0
$frontendRestartCount = 0

while ($true) {
    $sleepSeconds = if ($backendState -eq 'healthy') { 2 } else { 1 }
    Start-Sleep -Seconds $sleepSeconds

    if ($frontendProc -and $frontendProc.HasExited) {
        $feExit = Get-ProcessExitCode $frontendProc
        $frontendProc = $null
        if ($null -ne (Get-ViteSupervisorState -AsObserver)) {
            # Port 5173 is still served by an existing Vite process; keep supervising silently.
            continue
        }
        if ($frontendRestartCount -ge 3) {
            Write-LauncherLog "Frontend đã dừng ngoài dự kiến quá 3 lần (mã thoát $feExit). Dừng trình giám sát."
            break
        }
        $frontendRestartCount++
        Write-LauncherLog "Frontend dừng ngoài dự kiến (mã thoát $feExit). Đang tự khởi động lại ($frontendRestartCount/3)..."
        $frontendProc = Start-HiddenCommand 'npm run dev' $ROOT 'frontend.log'
        $feDeadline = (Get-Date).AddSeconds(20)
        $feRecovered = $false
        while ((Get-Date) -lt $feDeadline) {
            if ($frontendProc -and $frontendProc.HasExited) { break }
            if ($null -ne (Get-ViteSupervisorState -AsObserver)) {
                $feRecovered = $true
                break
            }
            Start-Sleep -Milliseconds 500
        }
        if (!$feRecovered) {
            Write-LauncherLog "Không thể khởi động lại frontend. Xem logs/frontend.log."
            break
        }
        Sync-SupervisorStatus $backendState $lastReason $restartCount $nextRetryAt $lastErrorAt $lastLogTail $consecutiveStatusFailures | Out-Null
        continue
    }

    $viteState = Get-ViteSupervisorState -ConsumeRestart
    if ($null -eq $viteState) {
        $consecutiveViteFailures++
        if ($consecutiveViteFailures -ge 10) { break }
        continue
    }
    $consecutiveViteFailures = 0

    if (!(Should-KeepAlive $viteState $firstConnectionDeadline)) {
        break
    }

    $reportedViteState = if ($viteState.backend) { [string]$viteState.backend.state } else { '' }
    $expectedViteState = Get-ExpectedViteState $backendState $restartCount $consecutiveStatusFailures
    if ($reportedViteState -ne $expectedViteState) {
        Sync-SupervisorStatus $backendState $lastReason $restartCount $nextRetryAt $lastErrorAt $lastLogTail $consecutiveStatusFailures | Out-Null
    }

    if ($viteState.restartRequested) {
        if ($backendState -eq 'backoff') {
            $nextRetryAt = Get-Date
        } elseif ($backendState -eq 'starting' -or $consecutiveStatusFailures -gt 0) {
            $lastLogTail = Get-BackendLogTail
            Stop-OwnedProcessTree $backendProc
            $backendProc = $null
            $consecutiveStatusFailures = 0
            $restartCount++
            $lastReason = 'Khởi động lại theo yêu cầu từ giao diện.'
            $backendState = 'backoff'
            $nextRetryAt = Get-Date
        } elseif ($backendState -eq 'healthy') {
            if (Test-BackendHealth) {
                Send-SupervisorStatus 'healthy' '' $restartCount $null $null '' | Out-Null
            } else {
                $lastLogTail = Get-BackendLogTail
                Stop-OwnedProcessTree $backendProc
                $backendProc = $null
                $consecutiveStatusFailures = 0
                $restartCount++
                $lastReason = 'Khởi động lại theo yêu cầu từ giao diện.'
                $backendState = 'backoff'
                $nextRetryAt = Get-Date
            }
        }
    }

    if ($backendState -eq 'healthy') {
        if ($backendProc -and $backendProc.HasExited) {
            $lastLogTail = Get-BackendLogTail
            $exitCode = Get-ProcessExitCode $backendProc
            $backendProc = $null
            $consecutiveStatusFailures = 0
            $restartCount++
            $delay = Get-BackoffSeconds $restartCount
            $nextRetryAt = (Get-Date).AddSeconds($delay)
            $lastReason = "Backend đã dừng ngoài dự kiến (mã thoát $exitCode)."
            $lastErrorAt = Get-EpochMs
            $backendState = 'backoff'
            Send-SupervisorStatus 'backoff' $lastReason $restartCount (Get-EpochMs $nextRetryAt) $lastErrorAt $lastLogTail
        } elseif (Test-BackendHealth) {
            if ($consecutiveStatusFailures -gt 0) {
                $consecutiveStatusFailures = 0
                Send-SupervisorStatus 'healthy' '' $restartCount $null $null ''
            }
            if ($restartCount -gt 0 -and $backendHealthySince -and ((Get-Date) - $backendHealthySince).TotalSeconds -ge 30) {
                $restartCount = 0
                Send-SupervisorStatus 'healthy' '' 0 $null $null ''
            }
        } else {
            $consecutiveStatusFailures++
            if ($consecutiveStatusFailures -ge 3 -and $consecutiveStatusFailures -lt 5) {
                Send-SupervisorStatus 'checking' "Backend tạm thời không phản hồi (lần $consecutiveStatusFailures/5)..." $restartCount $null (Get-EpochMs) $lastLogTail
            }
            if ($consecutiveStatusFailures -ge 5) {
                $lastLogTail = Get-BackendLogTail
                Stop-OwnedProcessTree $backendProc
                $backendProc = $null
                $consecutiveStatusFailures = 0
                $restartCount++
                $delay = Get-BackoffSeconds $restartCount
                $nextRetryAt = (Get-Date).AddSeconds($delay)
                $lastReason = 'Backend không phản hồi sau 5 lần kiểm tra.'
                $lastErrorAt = Get-EpochMs
                $backendState = 'backoff'
                Send-SupervisorStatus 'backoff' $lastReason $restartCount (Get-EpochMs $nextRetryAt) $lastErrorAt $lastLogTail
            }
        }
    } elseif ($backendState -eq 'backoff') {
        if ((Get-Date) -ge $nextRetryAt -and (Should-RestartBackendNow $viteState)) {
            $backendProc = Start-BackendProcess
            $backendState = 'starting'
            $backendStartDeadline = (Get-Date).AddMinutes(2)
            Send-SupervisorStatus 'restarting' $lastReason $restartCount $null $lastErrorAt $lastLogTail
        }
    } elseif ($backendState -eq 'starting') {
        if ($backendProc -and $backendProc.HasExited) {
            $lastLogTail = Get-BackendLogTail
            $exitCode = Get-ProcessExitCode $backendProc
            $backendProc = $null
            $restartCount++
            $delay = Get-BackoffSeconds $restartCount
            $nextRetryAt = (Get-Date).AddSeconds($delay)
            $lastReason = "Khởi động backend thất bại (mã thoát $exitCode)."
            $lastErrorAt = Get-EpochMs
            $backendState = 'backoff'
            Send-SupervisorStatus 'backoff' $lastReason $restartCount (Get-EpochMs $nextRetryAt) $lastErrorAt $lastLogTail
        } elseif (Test-BackendHealth) {
            $backendState = 'healthy'
            $backendHealthySince = Get-Date
            $consecutiveStatusFailures = 0
            $lastReason = ''
            Send-SupervisorStatus 'healthy' '' $restartCount $null $null ''
        } elseif ((Get-Date) -gt $backendStartDeadline) {
            $lastLogTail = Get-BackendLogTail
            Stop-OwnedProcessTree $backendProc
            $backendProc = $null
            $restartCount++
            $delay = Get-BackoffSeconds $restartCount
            $nextRetryAt = (Get-Date).AddSeconds($delay)
            $lastReason = 'Backend khởi động quá thời gian chờ (120 giây).'
            $lastErrorAt = Get-EpochMs
            $backendState = 'backoff'
            Send-SupervisorStatus 'backoff' $lastReason $restartCount (Get-EpochMs $nextRetryAt) $lastErrorAt $lastLogTail
        }
    }
}

# 8. Dọn dẹp process con do launcher này tạo.
Stop-OwnedProcessTree $frontendProc
Stop-OwnedProcessTree $backendProc
} finally {
    if ($ownsMutex -and $supervisorMutex) {
        try { $supervisorMutex.ReleaseMutex() } catch {}
    }
    if ($supervisorMutex) {
        try { $supervisorMutex.Dispose() } catch {}
    }
}

exit 0
