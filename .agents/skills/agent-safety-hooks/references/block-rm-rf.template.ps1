# Android AI Workflow Foundation - Safety Hook for Windows (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Alternative Choice: Native Windows alternative for environments without Node.js runtime installed.
#   (For the primary universal multi-platform Node.js hook, see block-rm-rf.template.js).
#
# Intercepts shell execution before it runs to strictly block:
# - Destructive deletions: rm -rf, rmdir /s /q
# - Destructive Git resets: git reset --hard
# - Destructive Git cleans: git clean -f
# - Autonomous PR merges: gh pr merge (must always be human-approved)
# - Destructive force pushes: git push --force / -f
# - Secret reads & exfiltration: reading/printing/uploading local.properties, .env*, keystore.properties,
#   keystores (*.jks, *.keystore, *.p12, *.pfx), or service-account*.json (preserving safe local hydration)
# - Fail-closed on malformed JSON payloads
$ErrorActionPreference = "Stop"

function Resolve-Provider {
    param(
        [string]$ScriptPath,
        $Payload
    )
    $norm = ""
    if ($ScriptPath) {
        $norm = $ScriptPath.Replace("\", "/").ToLowerInvariant()
    }
    if ($norm.Contains("/.claude/hooks/")) { return "claude" }
    if ($norm.Contains("/.cursor/hooks/")) { return "cursor" }
    if ($norm.Contains("/.agents/hooks/")) { return "antigravity" }

    if ($null -ne $Payload) {
        $propNames = @($Payload.PSObject.Properties.Name)
        if ($propNames -contains "hook_event_name" -and $Payload.hook_event_name -ceq "preToolUse") {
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
    param(
        [string]$Provider,
        [string]$BlockReason
    )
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
    $reason = "Blocked by Android AI Workflow Foundation safety hook (fail-closed): Malformed JSON payload received on stdin."
    [Console]::Error.WriteLine($reason)
    Write-HookResponse -Provider $provider -BlockReason $reason
    if ($provider -eq "claude" -or $provider -eq "cursor") {
        exit 2
    }
    exit 0
}

$provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $payload

$command = $null
if ($payload.PSObject.Properties.Name -contains "tool_input" -and $null -ne $payload.tool_input) {
    if ($payload.tool_input.PSObject.Properties.Name -contains "command") { $command = $payload.tool_input.command }
    if ([string]::IsNullOrWhiteSpace($command) -and ($payload.tool_input.PSObject.Properties.Name -contains "CommandLine")) { $command = $payload.tool_input.CommandLine }
}
if ([string]::IsNullOrWhiteSpace($command) -and ($payload.PSObject.Properties.Name -contains "toolCall") -and $null -ne $payload.toolCall -and $null -ne $payload.toolCall.args) {
    if ($payload.toolCall.args.PSObject.Properties.Name -contains "CommandLine") { $command = $payload.toolCall.args.CommandLine }
    if ([string]::IsNullOrWhiteSpace($command) -and ($payload.toolCall.args.PSObject.Properties.Name -contains "command")) { $command = $payload.toolCall.args.command }
}
if ([string]::IsNullOrWhiteSpace($command) -and ($payload.PSObject.Properties.Name -contains "command")) {
    $command = $payload.command
}

if ([string]::IsNullOrWhiteSpace($command)) {
    Write-HookResponse -Provider $provider -BlockReason $null
    exit 0
}

$blockReason = $null
$segments = $command -split '(?:;|\|\||&&|\||&|\r?\n|`|\$\()'

foreach ($seg in $segments) {
    $trimmed = $seg.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) { continue }

    # 1. rm -rf or rmdir /s /q (including shell wrappers like bash -c)
    if ($trimmed -match '(?i)^\s*(?:(?:sudo|command|nohup|env|busybox)\s+)*(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[a-zA-Z]+|\/[cC])\s+["'']?\s*)*(?:\\|(?:\/[\w.-]+)+\/)?(?:rm|rmdir|del)\b(.*)$') {
        $argsPart = $Matches[1]
        $hasRecursive = ($argsPart -match '(?i)(?:^|\s)-[a-zA-Z]*[rR]' -or $argsPart -match '(?i)--recursive' -or $argsPart -match '(?i)(?:^|\s)\/[sS](?:\s|$)')
        $hasForce = ($argsPart -match '(?i)(?:^|\s)-[a-zA-Z]*f' -or $argsPart -match '(?i)--force' -or $argsPart -match '(?i)(?:^|\s)-fo(?:rce)?\b' -or $argsPart -match '(?i)(?:^|\s)\/[qQ](?:\s|$)')
        if ($hasRecursive -and $hasForce) {
            $blockReason = "Blocked by Android AI Workflow Foundation safety hook: Executing 'rm -rf' (recursive forced deletion) is strictly prohibited to prevent accidental data loss."
            break
        }
    }

    # 2. git reset --hard
    if ($trimmed -match '(?i)\bgit\s+reset\s+--hard\b') {
        $blockReason = "Blocked by Android AI Workflow Foundation safety hook: Executing 'git reset --hard' is strictly prohibited because it can permanently discard uncommitted changes. Please manage Git state cleanly or ask the user."
        break
    }

    # 3. git clean -f
    if ($trimmed -match '(?i)\bgit\s+clean\s+-[a-zA-Z]*f' -or $trimmed -match '(?i)\bgit\s+clean\s+.*--force\b') {
        $blockReason = "Blocked by Android AI Workflow Foundation safety hook: Executing 'git clean -f' (forced untracked removal) is strictly prohibited."
        break
    }

    # 4. gh pr merge
    if ($trimmed -match '(?i)\bgh\s+pr\s+merge\b') {
        $blockReason = "Blocked by Android AI Workflow Foundation safety hook: Autonomous 'gh pr merge' is strictly prohibited. Merging a Pull Request is exclusively reserved for human review on GitHub."
        break
    }

    # 5. git push --force
    if ($trimmed -match '(?i)\bgit\s+push\s+.*(?:--force\b|-f\b)') {
        $blockReason = "Blocked by Android AI Workflow Foundation safety hook: Executing force push ('git push --force' or '-f') is strictly prohibited."
        break
    }
}

# 6. Secret-Read / Exfiltration Prevention
if ([string]::IsNullOrWhiteSpace($blockReason)) {
    $secretPattern = '(?:local\.properties|keystore\.properties|\.env(?:\.(?:local|development|staging|production|[a-z0-9_-]+\.local))?|[^\s"''`(=@<,:;{/\\]*\.(?:jks|keystore|p12|pfx)|service-account[^\s"''`(=@<,:;{/\\]*\.json)'
    $secretTargetRe = "(?i)(?:^|[\s""'``(=@<,:;{/\\])$secretPattern(?=$|[\s""'``);,|&><}\]])"
    $secretRedirRe = "(?i)<\s*[""']?[^\s""'``]*?$secretPattern(?=$|[\s""'``);,|&><}\]])"
    $blockedSecretVerbs = 'cat|tac|nl|od|xxd|hexdump|strings|type|get-content|gc|head|tail|less|more|bat|grep|egrep|fgrep|rg|ag|findstr|select-string|sls|awk|gawk|sed|cut|sort|uniq|tr|base64|certutil|curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|scp|rsync|nc|ncat|gh|node|python|python3|py|perl|ruby|pwsh|powershell|sh|bash|zsh|cmd|source'
    $blockedSecretCmdRe = "(?i)^\s*(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:sudo|command|nohup|env(?:\s+[A-Za-z_][A-Za-z0-9_]*=[^\s]+)*|busybox|if|then|elif|else|do)\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*\(?\s*(?:[""'](?:\\|(?:\/[^""'``/]+)+\/|[A-Za-z]:[\\/](?:[^""'``\\/]+[\\/])+)?(?:$blockedSecretVerbs)(?:\.exe)?[""'](?=$|[\s""'``(/])|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w .-]+[\\/])+)?(?:$blockedSecretVerbs)(?:\.exe)?(?=$|[\s""'``(/])|\.(?=\s))"
    $safeCopyCmdRe = '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b'
    $unsafeCopyDestRe = '(?i)(?:^|\s)["'']?(?:\/dev\/(?:stdout|stderr|tty|fd\/\d+)|-)["'']?(?=$|\s)'
    $safeCheckCmdRe = '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*\(?\s*(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b)'
    $psHydrationIfRe = '(?is)^\s*if\s*\(\s*([^)]+)\s*\)\s*\{\s*(.+?)(?:\s*\})?\s*$'
    $secretReason = "Blocked by Android AI Workflow Foundation safety hook: Reading, inspecting, or exfiltrating protected secret files (local.properties, .env*, keystore.properties, keystores, service-account*.json) via shell commands is prohibited."

    if ($command -match $secretTargetRe) {
        if ($command -match '(?<!\|)\|(?!\|)' -or $command -match $secretRedirRe) {
            $blockReason = $secretReason
        } else {
            $secretSegs = $command -split '(?:;|\|\||&&|(?<!>)&(?!>)|\r?\n|`|\$\()'
            foreach ($s in $secretSegs) {
                $t = $s.Trim()
                if ([string]::IsNullOrWhiteSpace($t) -or -not ($t -match $secretTargetRe)) {
                    continue
                }
                if ($t -match $psHydrationIfRe) {
                    $cond = $Matches[1].Trim()
                    $body = $Matches[2].Trim()
                    $condSafe = ($cond -match $safeCheckCmdRe) -and (-not $cond.Contains("{")) -and (-not ($cond -match '(?<!\|)\|(?!\|)'))
                    $bodyIsSafeCopy = (-not ($body -match '(?<!\|)\|(?!\|)')) -and ($body -match $safeCopyCmdRe) -and (-not ($body -match $unsafeCopyDestRe))
                    $bodyIsNonSecretSafe = (-not ($body -match '(?<!\|)\|(?!\|)')) -and (-not ($body -match $secretTargetRe)) -and (-not ($body -match $blockedSecretCmdRe))
                    if ($condSafe -and ($bodyIsSafeCopy -or $bodyIsNonSecretSafe)) {
                        continue
                    }
                    $blockReason = $secretReason
                    break
                }
                if ($t -match $safeCopyCmdRe) {
                    if ($t -match $unsafeCopyDestRe) {
                        $blockReason = $secretReason
                        break
                    }
                    continue
                }
                if ((-not $t.Contains("{")) -and ($t -match $safeCheckCmdRe)) {
                    continue
                }
                if ($t -match $blockedSecretCmdRe) {
                    $blockReason = $secretReason
                    break
                }
            }
        }
    }
}

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
