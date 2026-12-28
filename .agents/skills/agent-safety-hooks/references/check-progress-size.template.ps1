# Android AI Workflow Foundation - PROGRESS.md Compact Live-Board Size Guard Hook (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Single Responsibility: Enforces the compact live-board budget (80 lines / 4 KB [4,096 bytes])
#   on PROGRESS.md before allowing any git commit, using a linear O(n) argument scanner (zero ReDoS)
#   and checking the staged index blob (`git show :PROGRESS.md`) for standard commits.
$ErrorActionPreference = "Stop"

$MAX_LINES = 80
$MAX_SIZE_BYTES = 4096
$CANDIDATES = @("PROGRESS.md", "progress.md")
$TARGET_LOWER = "progress.md"

$GIT_GLOBAL_VALUE_FLAGS = @("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--exec-path")
$GIT_COMMIT_VALUE_FLAGS = @("-m", "--message", "-F", "--file", "-c", "--reedit-message", "-C", "--reuse-message", "--fixup", "--squash", "-t", "--template", "--author", "--date", "--cleanup", "-u", "--untracked-files", "-S", "--gpg-sign", "--trailer", "--pathspec-from-file")
$CMD_WRAPPERS = @("sudo", "env", "command", "nohup", "busybox")

function Resolve-Provider {
    param([string]$ScriptPath, $Payload)
    $norm = ""
    if ($ScriptPath) {
        $norm = $ScriptPath.Replace("\", "/").ToLowerInvariant()
    }
    if ($norm.Contains("/.claude/hooks/")) { return "claude" }
    if ($norm.Contains("/.cursor/hooks/")) { return "cursor" }
    if ($norm.Contains("/.agents/hooks/")) { return "antigravity" }

    if ($null -ne $Payload) {
        $propNames = @($Payload.PSObject.Properties.Name)
        if ($propNames -contains "hook_event_name" -and ($Payload.hook_event_name -ceq "beforeShellExecution" -or $Payload.hook_event_name -ceq "preToolUse")) {
            return "cursor"
        }
        if (($propNames -contains "command") -and -not ($propNames -contains "toolCall")) {
            return "cursor"
        }
        if (($propNames -contains "hook_event_name" -and $Payload.hook_event_name -ceq "PreToolUse") -or
            ($propNames -contains "tool_name") -or
            ($propNames -contains "tool_input")) {
            return "claude"
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($env:CLAUDE_PROJECT_DIR)) {
        return "claude"
    }
    return "antigravity"
}

function Write-HookResponse {
    param([string]$Provider, [string]$BlockReason)
    if ($Provider -eq "claude") {
        if (-not [string]::IsNullOrWhiteSpace($BlockReason)) {
            $resp = @{
                hookSpecificOutput = @{
                    hookEventName            = "PreToolUse"
                    permissionDecision       = "deny"
                    permissionDecisionReason = $BlockReason
                }
            }
            [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 4))
        }
        return
    }
    if ($Provider -eq "cursor") {
        if (-not [string]::IsNullOrWhiteSpace($BlockReason)) {
            $resp = @{
                permission    = "deny"
                user_message  = $BlockReason
                agent_message = $BlockReason
            }
        } else {
            $resp = @{ permission = "allow" }
        }
        [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress))
        return
    }
    if (-not [string]::IsNullOrWhiteSpace($BlockReason)) {
        $resp = @{ decision = "deny"; reason = $BlockReason }
    } else {
        $resp = @{ decision = "allow" }
    }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress))
}

function Get-NestedProp {
    param($Obj, [string]$Name)
    if ($null -eq $Obj) { return $null }
    if ($Obj.PSObject.Properties.Name -contains $Name) {
        return $Obj.$Name
    }
    return $null
}

function Split-ArgsLinear {
    param([string]$Segment)
    $tokens = New-Object System.Collections.Generic.List[string]
    $sb = New-Object System.Text.StringBuilder
    $quote = [char]0
    $inToken = $false

    for ($idx = 0; $idx -lt $Segment.Length; $idx++) {
        $ch = $Segment[$idx]
        if ($quote -ne [char]0) {
            if ($ch -eq $quote) {
                $quote = [char]0
            } elseif ($ch -eq '\' -and $quote -eq '"' -and ($idx + 1) -lt $Segment.Length -and $Segment[$idx + 1] -eq '"') {
                $idx++
                [void]$sb.Append('"')
            } else {
                [void]$sb.Append($ch)
            }
            continue
        }
        if ($ch -eq '"' -or $ch -eq "'") {
            $quote = $ch
            $inToken = $true
            continue
        }
        if ([char]::IsWhiteSpace($ch)) {
            if ($inToken) {
                $tokens.Add($sb.ToString())
                [void]$sb.Clear()
                $inToken = $false
            }
            continue
        }
        [void]$sb.Append($ch)
        $inToken = $true
    }
    if ($inToken) {
        $tokens.Add($sb.ToString())
    }
    return ,$tokens.ToArray()
}

function Parse-GitCommitSegment {
    param([string]$Segment, [string]$BaseCwd)
    $tokens = Split-ArgsLinear -Segment $Segment
    $i = 0

    while ($i -lt $tokens.Length) {
        $tok = $tokens[$i]
        if ($tok -match '^[A-Za-z_][A-Za-z0-9_]*=') {
            $i++
            continue
        }
        $lower = ([System.IO.Path]::GetFileName($tok.Replace("\", "/"))).ToLowerInvariant() -replace '\.exe$', ''
        if ($CMD_WRAPPERS -contains $lower) {
            $i++
            continue
        }
        break
    }

    if ($i -ge $tokens.Length) { return $null }
    $bin = ([System.IO.Path]::GetFileName($tokens[$i].Replace("\", "/"))).ToLowerInvariant()
    if ($bin -ne "git" -and $bin -ne "git.exe") { return $null }
    $i++

    $targetDir = [System.IO.Path]::GetFullPath($BaseCwd)
    $subcommand = ""

    while ($i -lt $tokens.Length) {
        $tok = $tokens[$i]
        if ($tok -ceq "--") {
            $i++
            if ($i -lt $tokens.Length) {
                $subcommand = $tokens[$i].ToLowerInvariant()
                $i++
            }
            break
        }
        if ($tok -ceq "-C") {
            if (($i + 1) -lt $tokens.Length) {
                $targetDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($targetDir, $tokens[$i + 1]))
                $i += 2
            } else {
                $i++
            }
            continue
        }
        if ($tok.StartsWith("-C") -and $tok.Length -gt 2) {
            $targetDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($targetDir, $tok.Substring(2)))
            $i++
            continue
        }
        if ($tok -ceq "--work-tree" -and ($i + 1) -lt $tokens.Length) {
            $targetDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($targetDir, $tokens[$i + 1]))
            $i += 2
            continue
        }
        if ($tok.StartsWith("--work-tree=")) {
            $targetDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($targetDir, $tok.Substring(12)))
            $i++
            continue
        }
        if ($GIT_GLOBAL_VALUE_FLAGS -ccontains $tok) {
            if (($i + 1) -lt $tokens.Length) { $i += 2 } else { $i++ }
            continue
        }
        if ($tok.StartsWith("-")) {
            $i++
            continue
        }
        $subcommand = $tok.ToLowerInvariant()
        $i++
        break
    }

    if ($subcommand -ne "commit") { return $null }

    $useWorkingTree = $false
    $afterDoubleDash = $false
    while ($i -lt $tokens.Length) {
        $tok = $tokens[$i]
        if ($afterDoubleDash) {
            $leaf = ([System.IO.Path]::GetFileName($tok.Replace("\", "/"))).ToLowerInvariant()
            if ($leaf -eq $TARGET_LOWER) { $useWorkingTree = $true }
            $i++
            continue
        }
        if ($tok -ceq "--") {
            $afterDoubleDash = $true
            $i++
            continue
        }
        if ($tok -ceq "--all" -or $tok -ceq "--include" -or $tok -ceq "--only") {
            $useWorkingTree = $true
            $i++
            continue
        }
        if ($tok.StartsWith("-") -and -not $tok.StartsWith("--")) {
            $flags = $tok.Substring(1)
            if ($flags -cmatch '[aio]') { $useWorkingTree = $true }
            if ($GIT_COMMIT_VALUE_FLAGS -ccontains $tok -and ($i + 1) -lt $tokens.Length) {
                $i += 2
                continue
            }
            $i++
            continue
        }
        if ($GIT_COMMIT_VALUE_FLAGS -ccontains $tok) {
            if (($i + 1) -lt $tokens.Length) { $i += 2 } else { $i++ }
            continue
        }
        if ($tok.StartsWith("--")) {
            $i++
            continue
        }
        $leaf = ([System.IO.Path]::GetFileName($tok.Replace("\", "/"))).ToLowerInvariant()
        if ($leaf -eq $TARGET_LOWER) { $useWorkingTree = $true }
        $i++
    }

    return @{ TargetDir = $targetDir; UseWorkingTree = $useWorkingTree }
}

function Read-EffectiveBytes {
    param([string]$TargetDir, [string]$Candidate, [bool]$UseWorkingTree)
    if (-not $UseWorkingTree) {
        try {
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = "git"
            $psi.Arguments = "-C `"$TargetDir`" show :$Candidate"
            $psi.UseShellExecute = $false
            $psi.RedirectStandardOutput = $true
            $psi.RedirectStandardError = $true
            $psi.CreateNoWindow = $true
            $proc = [System.Diagnostics.Process]::Start($psi)
            $ms = New-Object System.IO.MemoryStream
            $proc.StandardOutput.BaseStream.CopyTo($ms)
            $proc.WaitForExit()
            if ($proc.ExitCode -eq 0) {
                return ,$ms.ToArray()
            }
        } catch {
            # Fall back to working tree
        }
    }

    $fullPath = [System.IO.Path]::Combine($TargetDir, $Candidate)
    if (Test-Path -LiteralPath $fullPath) {
        try {
            return ,[System.IO.File]::ReadAllBytes($fullPath)
        } catch {
            return $null
        }
    }
    return $null
}

$rawInput = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($rawInput)) {
    $provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $null
    Write-HookResponse -Provider $provider -BlockReason $null
    exit 0
}

$payload = $null
try {
    if (-not $rawInput.TrimStart().StartsWith("{")) {
        throw "Hook payload must be a JSON object."
    }
    $payload = ConvertFrom-Json $rawInput
    if ($null -eq $payload -or $payload -is [string] -or $payload -is [ValueType] -or $payload -is [System.Array]) {
        throw "Hook payload must be a JSON object."
    }
} catch {
    $provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $null
    $reason = "Blocked by Android AI Workflow Foundation progress size hook (fail-closed): Malformed JSON payload received on stdin."
    [Console]::Error.WriteLine($reason)
    Write-HookResponse -Provider $provider -BlockReason $reason
    if ($provider -eq "claude" -or $provider -eq "cursor") { exit 2 }
    exit 0
}

$provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $payload
$toolInput = Get-NestedProp $payload "tool_input"
$toolCall = Get-NestedProp $payload "toolCall"
$toolArgs = Get-NestedProp $toolCall "args"

$command = Get-NestedProp $toolInput "command"
if ([string]::IsNullOrWhiteSpace($command)) { $command = Get-NestedProp $toolInput "CommandLine" }
if ([string]::IsNullOrWhiteSpace($command)) { $command = Get-NestedProp $toolArgs "CommandLine" }
if ([string]::IsNullOrWhiteSpace($command)) { $command = Get-NestedProp $toolArgs "command" }
if ([string]::IsNullOrWhiteSpace($command)) { $command = Get-NestedProp $payload "command" }

$payloadCwd = Get-NestedProp $payload "cwd"
if ([string]::IsNullOrWhiteSpace($payloadCwd)) { $payloadCwd = Get-NestedProp $payload "workspace_root" }
if ([string]::IsNullOrWhiteSpace($payloadCwd)) { $payloadCwd = Get-NestedProp $payload "workspaceRoot" }
if ([string]::IsNullOrWhiteSpace($payloadCwd)) { $payloadCwd = Get-NestedProp $toolInput "cwd" }
if ([string]::IsNullOrWhiteSpace($payloadCwd)) { $payloadCwd = Get-NestedProp $toolArgs "Cwd" }
if ([string]::IsNullOrWhiteSpace($payloadCwd)) { $payloadCwd = (Get-Location).Path }

$blockReason = $null
if (-not [string]::IsNullOrWhiteSpace($command)) {
    $segments = $command -split '(?:;|\|\||&&|\||&|\r?\n)'
    foreach ($seg in $segments) {
        $trimmed = $seg.Trim()
        if ([string]::IsNullOrWhiteSpace($trimmed)) { continue }

        $commitInfo = Parse-GitCommitSegment -Segment $trimmed -BaseCwd $payloadCwd
        if ($null -eq $commitInfo) { continue }

        foreach ($cand in $CANDIDATES) {
            $bytes = Read-EffectiveBytes -TargetDir $commitInfo.TargetDir -Candidate $cand -UseWorkingTree $commitInfo.UseWorkingTree
            if ($null -eq $bytes) { continue }

            $rawContent = [System.Text.Encoding]::UTF8.GetString($bytes)
            $normContent = $rawContent.Replace("`r`n", "`n").TrimEnd("`n")
            $lines = if ([string]::IsNullOrEmpty($normContent)) { 0 } else { $normContent.Split("`n").Length }
            if ($lines -gt $MAX_LINES -or $bytes.Length -gt $MAX_SIZE_BYTES) {
                $sizeKb = [math]::Round($bytes.Length / 1024, 1)
                $blockReason = "Blocked by Android AI Workflow Foundation progress size hook: '$cand' is $lines lines and $($bytes.Length) bytes ($sizeKb KB), which exceeds the compact live-board hard cap of $MAX_LINES lines / 4 KB ($MAX_SIZE_BYTES bytes). Please compact '$cand' (keep Current State, Active Handoff, and the last 5 Recent Milestones; rely on git log and validation-report.md for history) before committing."
            }
            break
        }
        if ($blockReason) { break }
    }
}

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
