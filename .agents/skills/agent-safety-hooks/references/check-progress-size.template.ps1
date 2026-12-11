# Android AI Workflow Foundation - PROGRESS.md Compact Live-Board Size Guard Hook (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Single Responsibility: Enforces the compact live-board budget (80 lines / 4 KB [4,096 bytes])
#   on PROGRESS.md before allowing any git commit, preventing verbose session diaries from
#   accumulating dead context across AI sessions.
$ErrorActionPreference = "Stop"

$MAX_LINES = 80
$MAX_SIZE_BYTES = 4096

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

$rawInput = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($rawInput)) {
    $provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $null
    Write-HookResponse -Provider $provider -BlockReason $null
    exit 0
}

$payload = $null
try {
    $payload = ConvertFrom-Json $rawInput
    if ($null -eq $payload -or $payload -is [string] -or $payload -is [ValueType]) {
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

        if ($trimmed -match '(?i)\bgit\b(?:\s+(?:-[A-Za-z](?:\s+(?:"[^"]+"|''[^'']+''|\S+))?|--[a-z-]+(?:=(?:"[^"]+"|''[^'']+''|\S+))?))*\s+commit\b') {
            $targetDir = $payloadCwd
            if ($trimmed -match '(?i)\bgit\s+(?:.*?\s+)?-C\s+(?:"([^"]+)"|''([^'']+)''|([^\s;|&]+))') {
                $gitCDir = if ($Matches[1]) { $Matches[1] } elseif ($Matches[2]) { $Matches[2] } else { $Matches[3] }
                if (-not [string]::IsNullOrWhiteSpace($gitCDir)) {
                    $targetDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($payloadCwd, $gitCDir))
                }
            }

            foreach ($cand in @("PROGRESS.md", "progress.md")) {
                $fullPath = [System.IO.Path]::Combine($targetDir, $cand)
                if (Test-Path -LiteralPath $fullPath) {
                    $item = Get-Item -LiteralPath $fullPath
                    $rawContent = [System.IO.File]::ReadAllText($fullPath)
                    $normContent = $rawContent.Replace("`r`n", "`n").TrimEnd("`n")
                    $lines = if ([string]::IsNullOrEmpty($normContent)) { 0 } else { $normContent.Split("`n").Length }
                    if ($lines -gt $MAX_LINES -or $item.Length -gt $MAX_SIZE_BYTES) {
                        $sizeKb = [math]::Round($item.Length / 1024, 1)
                        $blockReason = "Blocked by Android AI Workflow Foundation progress size hook: '$cand' is $lines lines and $($item.Length) bytes ($sizeKb KB), which exceeds the compact live-board hard cap of $MAX_LINES lines / 4 KB ($MAX_SIZE_BYTES bytes). Please compact '$cand' (keep Current State, Active Handoff, and the last 5 Recent Milestones; rely on git log and validation-report.md for history) before committing."
                        break
                    }
                }
            }
            if ($blockReason) { break }
        }
    }
}

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
