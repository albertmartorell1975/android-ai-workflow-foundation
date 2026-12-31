# Android AI Workflow Foundation - Safety Hook for Windows (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Alternative Choice: Native Windows alternative for environments without Node.js runtime installed.
#   (For the primary universal multi-platform Node.js hook, see block-rm-rf.template.js).
#
# Intercepts shell execution before it runs to strictly block:
# - Destructive deletions: rm -rf, rmdir /s /q, rmdir /s/q, rd /s /q, Remove-Item -Recurse -Force
# - Destructive Git resets: git reset --hard (including git -C <dir> ... and quoted Windows binaries)
# - Destructive Git cleans: git clean -f (including git -C <dir> ... and quoted Windows binaries)
# - Autonomous PR merges & token extraction: gh pr merge, gh auth token, gcloud auth print-*, macOS security find-*/dump-keychain, gpg --export-secret-*
# - Dangerous Git persistence/config execution: git -c core.{hooksPath,fsmonitor,sshCommand}=... and mutating git config on those keys or credential.helper
# - Destructive pushes: git push --force / --force-with-lease / -f / --mirror / +refspec / deleting main|master|develop
# - Project secret reads & exfiltration (default-deny): reading/printing/uploading local.properties, .env*
#   (excluding .env.{example,sample,template}), keystore.properties, keystores (*.jks, *.keystore, *.p12, *.pfx),
#   or service-account*.json (preserving safe local hydration)
# - Developer machine ($HOME / %USERPROFILE% / %APPDATA%) credentials & shell profiles (zero copy exemption):
#   ~/.gradle/gradle.properties, ~/.gradle/init.gradle*, ~/.gradle/init.d/* (preserving project-root gradle.properties),
#   ~/.ssh/*, SSH private keys, ~/.aws/*, ~/.config/gh/*, GitHub CLI/hosts.yml, ~/.config/gcloud/*, %APPDATA%\gcloud\*,
#   ~/.config/configstore/firebase-tools.json, ~/.android/adbkey & keystores, ~/.git-credentials, ~/.netrc, _netrc,
#   ~/.npmrc, ~/.pypirc, ~/.docker/config.json, ~/.kube/config, and shell startup profiles (~/.bashrc, ~/.zshrc,
#   ~/.bash_profile, ~/.zprofile, ~/.zshenv, ~/.profile, PowerShell $PROFILE).
# - Fail-closed on malformed JSON or non-object/array payloads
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

    if ($null -ne $Payload -and -not ($Payload -is [System.Array])) {
        $propNames = @($Payload.PSObject.Properties.Name)
        if ($propNames -contains "hook_event_name" -and ($Payload.hook_event_name -ceq "beforeShellExecution" -or $Payload.hook_event_name -ceq "preToolUse")) {
            return "cursor"
        }
        if (($propNames -contains "command") -and ($Payload.command -is [string]) -and -not ($propNames -contains "toolCall")) {
            return "cursor"
        }
        if (($propNames -contains "hook_event_name" -and $Payload.hook_event_name -ceq "BeforeTool") -or ($propNames -contains "toolCall")) {
            return "antigravity"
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
    if ($rawInput.TrimStart([char]0xFEFF).TrimStart().StartsWith("[")) {
        throw "Hook payload must be a JSON object."
    }
    $payload = ConvertFrom-Json $rawInput
    if ($null -eq $payload -or $payload -is [string] -or $payload -is [ValueType] -or $payload -is [System.Array]) {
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

# Strictly linear O(n) wrapper prefix (no nested ambiguous quantifiers)
$wrapperTokens = '(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+|\\?(?:(?:\/[\w.-]+)+\/)?(?:sudo(?:\s+-[EHnPpsv])?|command(?:\s+-[pVv])?|nohup|env(?:\s+-[i0]|\s+-u\s+\S+)?|nice(?:\s+-n\s+-?\d+)?|stdbuf(?:\s+-[ioe]\S+)?|timeout(?:\s+\d+[smhd]?)?|time(?:\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do|--)\s+)*'
$shellWrapperPrefix = "^[\s({]*${wrapperTokens}(?:(?:(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w.-]+[\\/])+)?(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z])(?:\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\s+[""'``]?[\s({]*)*${wrapperTokens}"
$gitGlobalOpts = '(?:(?:-[Cc](?:\s+|(?=\S))(?:"[^"]*"|''[^'']*''|\S+)|--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source|list-cmds)(?:=|\s+)(?:"[^"]*"|''[^'']*''|\S+)|--(?:no-pager|bare|literal-pathspecs|no-optional-locks|paginate|no-advice|no-replace-objects|no-lazy-fetch|exec-path|html-path|man-path|info-path)|-[pP])\s+)*'
$binPathPrefix = '(?:["''](?:\\|(?:\/[^"''`/]+)+\/|[A-Za-z]:[\\/](?:[^"''`\\/]+[\\/])+)?|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w .-]+[\\/])+)?)?'
$gitBinPrefix = "${binPathPrefix}git(?:\.exe)?[""']?"
$ghBinPrefix = "${binPathPrefix}gh(?:\.exe)?[""']?"

$gitSafeMetadataRe = "(?is)${shellWrapperPrefix}(${gitBinPrefix}\s+${gitGlobalOpts})(commit|tag|log|grep)\b(.*)$"
$gitResetHardRe = "(?i)${shellWrapperPrefix}${gitBinPrefix}\s+${gitGlobalOpts}reset\b[^;|&`n]*--hard\b"
$gitCleanForceRe = "(?i)${shellWrapperPrefix}${gitBinPrefix}\s+${gitGlobalOpts}clean\b[^;|&`n]*(?:-[a-zA-Z]*f|--force\b)"
$ghCmdRe = "(?i)${shellWrapperPrefix}${ghBinPrefix}(?:\s+(.*))?$"
$gcloudCmdRe = "(?i)${shellWrapperPrefix}${binPathPrefix}gcloud(?:\.exe|\.cmd|\.bat)?[""']?(?:\s+(.*))?$"
$macosSecurityCmdRe = "(?i)${shellWrapperPrefix}${binPathPrefix}security[""']?(?:\s+(.*))?$"
$gpgExportSecretRe = "(?i)${shellWrapperPrefix}${binPathPrefix}gpg2?(?:\.exe)?[""']?\b[^;|&`n]*--export-secret-(?:keys?|subkeys)\b"
$gitPrefixAndArgsRe = "(?i)${shellWrapperPrefix}${gitBinPrefix}\s+([\s\S]*)$"
$gitConfigCmdRe = "(?i)${shellWrapperPrefix}${gitBinPrefix}\s+${gitGlobalOpts}config\b(.*)$"
$dangerousGitConfigKeyRe = '(?i)^(?:core\.(?:hookspath|fsmonitor|sshcommand)|credential(?:\.[^=\s"'']+)?\.helper)$'
$gitPushCmdRe = "(?i)${shellWrapperPrefix}${gitBinPrefix}\s+${gitGlobalOpts}push\b(.*)$"
$rmPrefixRe = "(?i)${shellWrapperPrefix}${binPathPrefix}(?:rm|rmdir|rd|del|erase|remove-item|ri)(?:\.exe)?[""']?\b(.*)$"
$protectedRemoteBranchRe = '(?i)^(?:(?:refs/)?heads/)?(?:main|master|develop)$'

$secretPattern = '(?:local\.properties|keystore\.properties|\.env(?:\.(?!(?:example|sample|template)(?=$|[\s"''`);,|&><}\]]))[a-z0-9_.-]+)?|[^\s"''`(=@<,:;{/\\]*\.(?:jks|keystore|p12|pfx)|service-account[^\s"''`(=@<,:;{/\\]*\.json)'
$secretTargetRe = "(?i)(?:^|[\s""'``(=@<,:;{/\\])$secretPattern(?=$|[\s""'``);,|&><}\]])"
$secretRedirRe = "(?i)<\s*[""']?[^\s""'``]*?$secretPattern(?=$|[\s""'``);,|&><}\]])"

$homeRootPrefix = '(?:~|\$home|\$\{home\}|\$\{?env:home\}?|%userprofile%|\$\{?env:userprofile\}?|%appdata%|\$\{?env:appdata\}?|/root|/users/[^"''`/]+|/home/[^"''`/]+|[a-z]:/users/[^"''`/]+)'
$homeSensitiveParts = @(
    '(?:^|[\s"''`(=@<,:;{/])\.gradle/(?:gradle\.properties|init\.gradle(?:\.kts)?)(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.gradle/init\.d(?:/|$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.ssh(?:/|$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?!\.pub\b)(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.aws(?:/|$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.config/(?:gh|gcloud)(?:/|$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.config/configstore/firebase-tools\.json(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])(?:%appdata%|\$\{?env:appdata\}?|appdata/roaming)/gcloud(?:/|$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])github\s+cli/hosts\.yml(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])\.android/(?:adbkey|[^\s"''`/;,&|><]*\.(?:jks|keystore|p12|pfx))(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])(?:\.git-credentials|\.netrc|_netrc|\.pypirc|\.docker/config\.json|\.kube/config)(?=$|[\s"''`);,|&><}\]])',
    "(?:^|[\s""'``(=@<,:;{])$homeRootPrefix/\.npmrc(?=$|[\s""'``);,|&><}\]])",
    '(?:^|[\s"''`(=@<,:;{/])(?:\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.zshenv|\.profile)(?=$|[\s"''`);,|&><}\]])',
    '(?:^|[\s"''`(=@<,:;{/])(?:microsoft\.powershell_profile\.ps1|(?:windows)?powershell/profile\.ps1)(?=$|[\s"''`);,|&><}\]])',
    '(?<![a-z0-9_])\$(?:\{profile\}|profile(?:\.[a-z0-9_]+)?)(?=$|[\s"''`);,|&><}\]/])'
)
$homeSensitiveRe = "(?i)" + ([string]::Join("|", $homeSensitiveParts))

function Get-ShellTokens {
    param([string]$ArgsText)
    $list = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrWhiteSpace($ArgsText)) { return ,$list.ToArray() }
    $matchesCol = [regex]::Matches($ArgsText, '(?:"[^"]*"|''[^'']*''|[^\s"'']+)+')
    foreach ($m in $matchesCol) {
        $cleaned = ($m.Value -replace '^["''`]+|["''`]+$', '') -replace '["'']', ''
        if (-not [string]::IsNullOrEmpty($cleaned)) {
            $list.Add($cleaned)
        }
    }
    return ,$list.ToArray()
}

function ConvertTo-CollapsedPathText {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return "" }
    $out = $Text.Replace("\", "/")
    $out = $out -replace '(?<!:)/{2,}', '/'
    for ($i = 0; $i -lt 8; $i++) {
        $next = $out -replace '/\./', '/'
        $next = $next -replace '/(?!\.\.(?:/|$))[^/\s"''`(=@<,:;{]+/\.\.(?=/|$|[\s"''`);,|&><}\]])', ''
        if ($next -ceq $out) { break }
        $out = $next
    }
    return $out
}

$shellExecPayloadRe = "(?is)^[\s({]*${wrapperTokens}(?:(?:(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w.-]+[\\/])+)?(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z])(?:\s+(?:Bypass|RemoteSigned|Unrestricted))?)+|(?:eval|invoke-expression|iex)))\s+(.+)$"

function Get-PrecedingCharCount {
    param(
        [string]$Text,
        [int]$Index,
        [char]$Target
    )
    $count = 0
    for ($k = $Index - 1; $k -ge 0 -and $Text[$k] -eq $Target; $k--) {
        $count++
    }
    return $count
}

function Find-ClosedBacktickEnd {
    param(
        [string]$Text,
        [int]$StartIndex
    )
    $innerQuote = [char]0
    for ($k = $StartIndex + 1; $k -lt $Text.Length; $k++) {
        $c = $Text[$k]
        if ($c -eq '`' -and (((Get-PrecedingCharCount -Text $Text -Index $k -Target '\') % 2) -eq 0)) {
            if ($innerQuote -eq [char]0) { return $k }
            return -1
        }
        if ($innerQuote -eq "'") {
            if ($c -eq "'") { $innerQuote = [char]0 }
            continue
        }
        if ($innerQuote -eq '"') {
            if ($c -eq '"' -and (((Get-PrecedingCharCount -Text $Text -Index $k -Target '\') % 2) -eq 0)) {
                $innerQuote = [char]0
            }
            continue
        }
        if (($c -eq '"' -or $c -eq "'") -and (((Get-PrecedingCharCount -Text $Text -Index $k -Target '\') % 2) -eq 0)) {
            $innerQuote = $c
        }
    }
    return -1
}

function Get-BalancedCommandSub {
    param(
        [string]$Text,
        [int]$StartIndex,
        [int]$SubDepth = 0
    )
    $depth = 1
    $innerQuote = [char]0
    for ($j = $StartIndex + 2; $j -lt $Text.Length; $j++) {
        $c = $Text[$j]
        $nxt = if (($j + 1) -lt $Text.Length) { $Text[$j + 1] } else { [char]0 }

        if ($innerQuote -eq "'") {
            if ($c -eq "'") { $innerQuote = [char]0 }
            continue
        }
        if ($innerQuote -eq '"') {
            if ($c -eq '`') {
                $bs = Get-PrecedingCharCount -Text $Text -Index $j -Target '\'
                $bt = Get-PrecedingCharCount -Text $Text -Index $j -Target '`'
                if ((($bs % 2) -eq 0) -and (($bt % 2) -eq 0) -and ($nxt -eq '"' -or $nxt -eq '`')) {
                    $j++
                }
                continue
            }
            if ($c -eq '"') {
                if (((Get-PrecedingCharCount -Text $Text -Index $j -Target '\') % 2) -eq 0) {
                    $innerQuote = [char]0
                }
                continue
            }
            if ($c -eq '$' -and $nxt -eq '(') {
                if ($SubDepth -lt 16) {
                    $nested = Get-BalancedCommandSub -Text $Text -StartIndex $j -SubDepth ($SubDepth + 1)
                    $j = $nested.EndIndex
                } else {
                    $depth++
                    $j++
                }
                continue
            }
            continue
        }
        if ($c -eq '`') {
            $bs = Get-PrecedingCharCount -Text $Text -Index $j -Target '\'
            $bt = Get-PrecedingCharCount -Text $Text -Index $j -Target '`'
            if ((($bs % 2) -eq 0) -and (($bt % 2) -eq 0) -and ($nxt -eq '"' -or $nxt -eq "'" -or $nxt -eq '`')) {
                $j++
            }
            continue
        }
        if (($c -eq '"' -or $c -eq "'") -and (((Get-PrecedingCharCount -Text $Text -Index $j -Target '\') % 2) -eq 0)) {
            $innerQuote = $c
            continue
        }
        if ($c -eq '$' -and $nxt -eq '(') {
            if ($SubDepth -lt 16) {
                $nested = Get-BalancedCommandSub -Text $Text -StartIndex $j -SubDepth ($SubDepth + 1)
                $j = $nested.EndIndex
            } else {
                $depth++
                $j++
            }
            continue
        }
        if ($c -eq '(' -and (((Get-PrecedingCharCount -Text $Text -Index $j -Target '\') % 2) -eq 0)) {
            $depth++
            continue
        }
        if ($c -eq ')' -and (((Get-PrecedingCharCount -Text $Text -Index $j -Target '\') % 2) -eq 0)) {
            $depth--
            if ($depth -eq 0) {
                return @{ Inner = $Text.Substring($StartIndex + 2, $j - ($StartIndex + 2)); EndIndex = $j }
            }
        }
    }
    return @{ Inner = $Text.Substring($StartIndex + 2); EndIndex = $Text.Length - 1 }
}

function Remove-QuotedText {
    param([string]$Text)
    $sb = New-Object System.Text.StringBuilder
    $quote = [char]0
    $inBacktick = $false
    for ($i = 0; $i -lt $Text.Length; $i++) {
        $ch = $Text[$i]
        $next = if (($i + 1) -lt $Text.Length) { $Text[$i + 1] } else { [char]0 }

        if ($quote -eq "'") {
            if ($ch -eq "'") { $quote = [char]0 }
            continue
        }
        if ($quote -eq '"') {
            if ($ch -eq '`') {
                $bs = Get-PrecedingCharCount -Text $Text -Index $i -Target '\'
                $bt = Get-PrecedingCharCount -Text $Text -Index $i -Target '`'
                if (($bs % 2) -eq 1) {
                    continue
                }
                if ($inBacktick) {
                    $inBacktick = $false
                    continue
                }
                if ((($bt % 2) -eq 0) -and ($next -eq '"' -or $next -eq '`')) {
                    $i++
                    continue
                }
                $inBacktick = $true
                continue
            }
            if ($ch -eq '$' -and $next -eq '(') {
                $sub = Get-BalancedCommandSub -Text $Text -StartIndex $i -SubDepth 0
                $i = $sub.EndIndex
                continue
            }
            if ($ch -eq '"' -and (((Get-PrecedingCharCount -Text $Text -Index $i -Target '\') % 2) -eq 0)) {
                $quote = [char]0
                $inBacktick = $false
            }
            continue
        }
        if ($ch -eq '`') {
            $bs = Get-PrecedingCharCount -Text $Text -Index $i -Target '\'
            $bt = Get-PrecedingCharCount -Text $Text -Index $i -Target '`'
            if (($bs % 2) -eq 0) {
                $closeIdx = Find-ClosedBacktickEnd -Text $Text -StartIndex $i
                if ($closeIdx -ge 0) {
                    $i = $closeIdx
                    continue
                }
                if ((($bt % 2) -eq 0) -and ($next -eq '"' -or $next -eq "'" -or $next -eq '`')) {
                    [void]$sb.Append($ch)
                    [void]$sb.Append($next)
                    $i++
                    continue
                }
            }
        }
        if ($ch -eq '"' -or $ch -eq "'") {
            if (((Get-PrecedingCharCount -Text $Text -Index $i -Target '\') % 2) -eq 1) {
                [void]$sb.Append($ch)
                continue
            }
            $quote = $ch
            [void]$sb.Append(' ')
        } else {
            [void]$sb.Append($ch)
        }
    }
    return $sb.ToString()
}

function Split-CommandSegmentsRespectingQuotes {
    param(
        [string]$InputStr,
        [int]$Depth = 0
    )
    $parts = New-Object System.Collections.Generic.List[string]
    $cur = New-Object System.Text.StringBuilder
    $quote = [char]0
    $inBacktick = $false
    for ($i = 0; $i -lt $InputStr.Length; $i++) {
        $ch = $InputStr[$i]
        $next = if (($i + 1) -lt $InputStr.Length) { $InputStr[$i + 1] } else { [char]0 }

        if ($quote -eq "'") {
            [void]$cur.Append($ch)
            if ($ch -eq "'") { $quote = [char]0 }
            continue
        }
        if ($quote -eq '"') {
            if ($ch -eq '`') {
                $bs = Get-PrecedingCharCount -Text $InputStr -Index $i -Target '\'
                $bt = Get-PrecedingCharCount -Text $InputStr -Index $i -Target '`'
                if (($bs % 2) -eq 1) {
                    [void]$cur.Append($ch)
                    continue
                }
                if ($inBacktick) {
                    $inBacktick = $false
                    $piece = $cur.ToString().Trim()
                    if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
                    [void]$cur.Clear()
                    continue
                }
                if ((($bt % 2) -eq 0) -and ($next -eq '"' -or $next -eq '`')) {
                    [void]$cur.Append($ch)
                    [void]$cur.Append($next)
                    $i++
                    continue
                }
                $inBacktick = $true
                $piece = $cur.ToString().Trim()
                if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
                [void]$cur.Clear()
                continue
            }
            if ($ch -eq '"') {
                $bs = Get-PrecedingCharCount -Text $InputStr -Index $i -Target '\'
                [void]$cur.Append($ch)
                if (($bs % 2) -eq 0) {
                    $quote = [char]0
                    $inBacktick = $false
                }
                continue
            }
            if ($ch -eq '$' -and $next -eq '(') {
                $sub = Get-BalancedCommandSub -Text $InputStr -StartIndex $i -SubDepth 0
                if (-not [string]::IsNullOrWhiteSpace($sub.Inner)) {
                    if ($Depth -lt 8) {
                        foreach ($innerPart in (Split-CommandSegmentsRespectingQuotes -InputStr $sub.Inner -Depth ($Depth + 1))) {
                            $parts.Add($innerPart)
                        }
                    } else {
                        $parts.Add($sub.Inner.Trim())
                    }
                }
                $i = $sub.EndIndex
                continue
            }
            [void]$cur.Append($ch)
            continue
        }
        if ($ch -eq '`') {
            $bs = Get-PrecedingCharCount -Text $InputStr -Index $i -Target '\'
            $bt = Get-PrecedingCharCount -Text $InputStr -Index $i -Target '`'
            if (($bs % 2) -eq 1) {
                [void]$cur.Append($ch)
                continue
            }
            $closeIdx = Find-ClosedBacktickEnd -Text $InputStr -StartIndex $i
            if ($closeIdx -ge 0) {
                $piece = $cur.ToString().Trim()
                if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
                [void]$cur.Clear()
                $inner = $InputStr.Substring($i + 1, $closeIdx - ($i + 1))
                if (-not [string]::IsNullOrWhiteSpace($inner)) {
                    if ($Depth -lt 8) {
                        foreach ($innerPart in (Split-CommandSegmentsRespectingQuotes -InputStr $inner -Depth ($Depth + 1))) {
                            $parts.Add($innerPart)
                        }
                    } else {
                        $parts.Add($inner.Trim())
                    }
                }
                $i = $closeIdx
                continue
            }
            if ((($bt % 2) -eq 0) -and ($next -eq '"' -or $next -eq "'" -or $next -eq '`')) {
                [void]$cur.Append($ch)
                [void]$cur.Append($next)
                $i++
                continue
            }
            $piece = $cur.ToString().Trim()
            if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
            [void]$cur.Clear()
            continue
        }
        if ($ch -eq '"' -or $ch -eq "'") {
            if (((Get-PrecedingCharCount -Text $InputStr -Index $i -Target '\') % 2) -eq 1) {
                [void]$cur.Append($ch)
                continue
            }
            $quote = $ch
            [void]$cur.Append($ch)
            continue
        }
        if ($ch -eq ';' -or $ch -eq "`n" -or $ch -eq "`r") {
            $piece = $cur.ToString().Trim()
            if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
            [void]$cur.Clear()
            continue
        }
        if ($ch -eq '$' -and $next -eq '(') {
            $sub = Get-BalancedCommandSub -Text $InputStr -StartIndex $i -SubDepth 0
            if (-not [string]::IsNullOrWhiteSpace($sub.Inner)) {
                if ($Depth -lt 8) {
                    foreach ($innerPart in (Split-CommandSegmentsRespectingQuotes -InputStr $sub.Inner -Depth ($Depth + 1))) {
                        $parts.Add($innerPart)
                    }
                } else {
                    $parts.Add($sub.Inner.Trim())
                }
            }
            $i = $sub.EndIndex
            continue
        }
        if (($ch -eq '&' -and $next -eq '&') -or ($ch -eq '|' -and $next -eq '|')) {
            $piece = $cur.ToString().Trim()
            if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
            [void]$cur.Clear()
            $i++
            continue
        }
        if ($ch -eq '|') {
            $piece = $cur.ToString().Trim()
            if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
            [void]$cur.Clear()
            continue
        }
        if ($ch -eq '&') {
            $prev = if ($i -gt 0) { $InputStr[$i - 1] } else { [char]0 }
            if ($prev -ne '>' -and $next -ne '>') {
                $piece = $cur.ToString().Trim()
                if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
                [void]$cur.Clear()
                continue
            }
        }
        [void]$cur.Append($ch)
    }
    $lastPiece = $cur.ToString().Trim()
    if (-not [string]::IsNullOrWhiteSpace($lastPiece)) { $parts.Add($lastPiece) }
    return ,$parts.ToArray()
}

function Get-WrappedShellPayload {
    param([string]$Segment)
    if ([string]::IsNullOrWhiteSpace($Segment)) { return $null }
    if (-not ($Segment -match $shellExecPayloadRe)) { return $null }
    $body = ($Matches[1].Trim() -replace '[)}]+$', '').Trim()
    if ([string]::IsNullOrEmpty($body)) { return $null }
    if ($body.StartsWith('"') -and $body.EndsWith('"') -and $body.Length -ge 2) {
        return (($body.Substring(1, $body.Length - 2)) -replace '\\(["\\])', '$1').Trim()
    }
    if ($body.StartsWith("'") -and $body.EndsWith("'") -and $body.Length -ge 2) {
        return ($body.Substring(1, $body.Length - 2)).Trim()
    }
    return $null
}

function Test-GitSafeMetadataSegment {
    param([string]$Seg)
    $norm = ConvertTo-CollapsedPathText -Text $Seg
    if (-not ($norm -match $gitSafeMetadataRe)) { return $false }
    $gitPrefix = $Matches[1]
    $subcmd = $Matches[2].ToLowerInvariant()
    $trailingArgs = $Matches[3]

    $cleanedRedir = ((Remove-QuotedText -Text $norm) -replace '(?i)\b2>\s*/dev/null\b', '') -replace '\b[0-9]*>&[0-9]+\b', ''
    if ($cleanedRedir -match '(?:^|[^<])(?:[0-9]*>>?)|<') { return $false }

    if (($gitPrefix -match $homeSensitiveRe) -or ($gitPrefix -match $secretTargetRe)) { return $false }

    $tokens = Get-ShellTokens -ArgsText $trailingArgs
    foreach ($tok in $tokens) {
        if (($tok -match '(?i)^--(?:no-index|untracked|no-exclude-standard)$') -or
            ($tok -match '(?i)^--(?:file|template|pathspec-from-file|output)(?:=|$)')) {
            return $false
        }
        if (($subcmd -eq "commit" -or $subcmd -eq "tag") -and ($tok -cmatch '^-[a-zA-Z]*[Ft]')) {
            return $false
        }
        if (($subcmd -eq "grep") -and ($tok -cmatch '^-[a-zA-Z]*[uf]')) {
            return $false
        }
    }
    return $true
}

function Get-CliPositionalTokens {
    param(
        [string]$ArgsText,
        [string]$ValueFlagRe,
        [int]$MaxCount = 3
    )
    $tokens = Get-ShellTokens -ArgsText $ArgsText
    $pos = New-Object System.Collections.Generic.List[string]
    $afterDoubleDash = $false
    for ($i = 0; $i -lt $tokens.Count -and $pos.Count -lt $MaxCount; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") {
            $afterDoubleDash = $true
            continue
        }
        if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
            if ((-not $tok.Contains("=")) -and (-not [string]::IsNullOrEmpty($ValueFlagRe)) -and ($tok -match $ValueFlagRe)) {
                $i++
            }
            continue
        }
        $pos.Add($tok.ToLowerInvariant())
    }
    return ,$pos.ToArray()
}

function Test-BlockedExternalCliSegment {
    param([string]$Seg)
    if ($Seg -match $ghCmdRe) {
        $argsPart = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1] } else { "" }
        $pos = Get-CliPositionalTokens -ArgsText $argsPart -ValueFlagRe '(?i)^(?:-R|--repo|-h|--hostname|-q|--jq|-t|--template|-F|--body-file|-b|--body|-f|--field)$' -MaxCount 3
        if ($pos.Count -ge 2 -and $pos[0] -eq "pr" -and $pos[1] -eq "merge") {
            return "Blocked by Android AI Workflow Foundation safety hook: Autonomous 'gh pr merge' is strictly prohibited. Merging a Pull Request is exclusively reserved for human review on GitHub."
        }
        if ($pos.Count -ge 2 -and $pos[0] -eq "auth" -and $pos[1] -eq "token") {
            return "Blocked by Android AI Workflow Foundation safety hook: Executing 'gh auth token' is strictly prohibited to prevent printing GitHub authentication tokens into AI context."
        }
    }

    if ($Seg -match $gcloudCmdRe) {
        $argsPart = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1] } else { "" }
        $pos = Get-CliPositionalTokens -ArgsText $argsPart -ValueFlagRe '(?i)^(?:--project|--account|--configuration|--billing-project|--impersonate-service-account|--format|--verbosity|--filter|--flatten|--sort-by|--limit|--page-size|--universe-domain)$' -MaxCount 4
        if ($pos.Count -ge 2 -and $pos[0] -eq "auth" -and (
                $pos[1] -eq "print-access-token" -or
                $pos[1] -eq "print-identity-token" -or
                ($pos.Count -ge 3 -and $pos[1] -eq "application-default" -and $pos[2] -eq "print-access-token"))) {
            return "Blocked by Android AI Workflow Foundation safety hook: Executing 'gcloud auth print-access-token' / 'print-identity-token' is strictly prohibited to prevent leaking Google Cloud/Firebase tokens."
        }
    }

    if ($Seg -match $macosSecurityCmdRe) {
        $argsPart = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1] } else { "" }
        $pos = Get-CliPositionalTokens -ArgsText $argsPart -ValueFlagRe '(?i)^-p$' -MaxCount 2
        if ($pos.Count -ge 1 -and ($pos[0] -match '(?i)^(?:find-(?:generic|internet)-password|dump-keychain)$')) {
            return "Blocked by Android AI Workflow Foundation safety hook: Extracting secrets from macOS Keychain via 'security' is strictly prohibited."
        }
    }

    if ($Seg -match $gpgExportSecretRe) {
        return "Blocked by Android AI Workflow Foundation safety hook: Exporting GPG private keys via 'gpg --export-secret-*' is strictly prohibited."
    }

    return $null
}

function Test-DangerousGitConfig {
    param([string]$Seg)
    if ($Seg -match $gitPrefixAndArgsRe) {
        $gTokens = Get-ShellTokens -ArgsText $Matches[1]
        $gitGlobalValFlags = '^(?:-C|--git-dir|--work-tree|--namespace|--super-prefix|--exec-path|--attr-source|--list-cmds)$'
        for ($gi = 0; $gi -lt $gTokens.Count; $gi++) {
            $gt = $gTokens[$gi]
            if ($gt -eq "--") { break }
            if (($gt -ceq "-c") -or ($gt.StartsWith("-c", [System.StringComparison]::Ordinal) -and $gt.Length -gt 2)) {
                $cfgSpec = if ($gt -ceq "-c") { if (($gi + 1) -lt $gTokens.Count) { $gTokens[$gi + 1] } else { "" } } else { $gt.Substring(2) }
                if ($gt -ceq "-c") { $gi++ }
                $eqIdx = $cfgSpec.IndexOf("=")
                $key = if ($eqIdx -ge 0) { $cfgSpec.Substring(0, $eqIdx) } else { $cfgSpec }
                $key = $key.Trim()
                if ($key -match $dangerousGitConfigKeyRe) {
                    return "Blocked by Android AI Workflow Foundation safety hook: Passing dangerous Git config overrides ('-c' / '--config-env' for 'core.hooksPath', 'core.fsmonitor', 'core.sshCommand', or 'credential*.helper') is strictly prohibited."
                }
                continue
            }
            if (($gt -ceq "--config-env") -or ($gt.StartsWith("--config-env=", [System.StringComparison]::OrdinalIgnoreCase))) {
                $cfgSpec = if ($gt -ceq "--config-env") { if (($gi + 1) -lt $gTokens.Count) { $gTokens[$gi + 1] } else { "" } } else { $gt.Substring("--config-env=".Length) }
                if ($gt -ceq "--config-env") { $gi++ }
                $eqIdx = $cfgSpec.IndexOf("=")
                $key = if ($eqIdx -ge 0) { $cfgSpec.Substring(0, $eqIdx) } else { $cfgSpec }
                $key = $key.Trim()
                if ($key -match $dangerousGitConfigKeyRe) {
                    return "Blocked by Android AI Workflow Foundation safety hook: Passing dangerous Git config overrides ('-c' / '--config-env' for 'core.hooksPath', 'core.fsmonitor', 'core.sshCommand', or 'credential*.helper') is strictly prohibited."
                }
                continue
            }
            if ($gt.StartsWith("-")) {
                if ((-not $gt.Contains("=")) -and ($gt -cmatch $gitGlobalValFlags)) { $gi++ }
                continue
            }
            break
        }
    }
    if (-not ($Seg -match $gitConfigCmdRe)) {
        return $null
    }
    $tokens = Get-ShellTokens -ArgsText $Matches[1]
    $isReadOnly = $false
    $isExplicitWrite = $false
    $afterDoubleDash = $false
    $sawSubcmd = $false
    $positional = New-Object System.Collections.Generic.List[string]

    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") {
            $afterDoubleDash = $true
            continue
        }
        if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
            if ($tok -match '(?i)^(?:-l|--list|--get|--get-all|--get-regexp|--get-urlmatch|-h|--help)$') {
                $isReadOnly = $true
            } elseif ($tok -match '(?i)^(?:--add|--replace-all|--unset|--unset-all)$') {
                $isExplicitWrite = $true
            } elseif ($tok -match '(?i)^(?:-f|--file|--blob|--type|-t|--default|--comment|--value)$') {
                $i++
            }
            continue
        }
        if ((-not $afterDoubleDash) -and (-not $sawSubcmd) -and ($positional.Count -eq 0)) {
            if ($tok -match '(?i)^(?:get|list)$') {
                $isReadOnly = $true
                $sawSubcmd = $true
                continue
            }
            if ($tok -match '(?i)^(?:set|unset)$') {
                $isExplicitWrite = $true
                $sawSubcmd = $true
                continue
            }
        }
        $positional.Add($tok)
    }

    if ($isReadOnly -and (-not $isExplicitWrite)) {
        return $null
    }

    for ($idx = 0; $idx -lt $positional.Count; $idx++) {
        $key = $positional[$idx]
        if (($key -match $dangerousGitConfigKeyRe) -and ($isExplicitWrite -or ($idx -lt ($positional.Count - 1)))) {
            return "Blocked by Android AI Workflow Foundation safety hook: Modifying dangerous Git config key '$key' is strictly prohibited to prevent persistent hook or credential-helper hijacking."
        }
    }
    return $null
}

function Test-SafeHydrationDest {
    param([string]$RawDest)
    if ([string]::IsNullOrWhiteSpace($RawDest)) { return $false }
    $cleaned = ($RawDest.Trim() -replace '^["'']|["'']$', '')
    if ([string]::IsNullOrWhiteSpace($cleaned) -or ($cleaned -match $script:unsafeCopyDestRe)) { return $false }
    if ($cleaned.Contains("..") -or $cleaned.Contains(",")) { return $false }
    $norm = ConvertTo-CollapsedPathText -Text $cleaned
    if ($norm -match '(?:^|/)\.\.(?:/|$)') { return $false }
    if (-not ($norm -match '(?i)(?:^|/)\.worktrees/([^/]+)(/.*)?$')) { return $false }
    if ($Matches[1] -match '^\.\.?$') { return $false }
    $rest = if ($Matches.Count -gt 2 -and $null -ne $Matches[2]) { $Matches[2] } else { "" }
    if ([string]::IsNullOrEmpty($rest) -or $rest.EndsWith("/")) { return $true }
    $basename = $rest.Substring($rest.LastIndexOf("/") + 1)
    return ($basename -match $secretTargetRe)
}

function Test-ValidCopyDest {
    param([string]$StrippedCmd, [bool]$ForceWorktreeDest = $false)
    if (-not ($StrippedCmd -match '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b(.*)$')) {
        return $false
    }
    $tokens = Get-ShellTokens -ArgsText $Matches[1]
    $sources = New-Object System.Collections.Generic.List[string]
    $explicitDest = ""
    $afterDoubleDash = $false

    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") { $afterDoubleDash = $true; continue }
        if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
            if ($tok -match '(?i)^-des(?:t(?:i(?:n(?:a(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?(?::(.+))?$') {
                if ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1])) {
                    $explicitDest = $Matches[1]
                } else {
                    if (($i + 1) -lt $tokens.Count) { $explicitDest = $tokens[$i + 1] }
                    $i++
                }
            } elseif ($tok -match '(?i)^(?:-t|--target-directory)$') {
                if (($i + 1) -lt $tokens.Count) { $explicitDest = $tokens[$i + 1] }
                $i++
            } elseif ($tok -match '(?i)^--target-directory=(.+)$') {
                $explicitDest = $Matches[1]
            } elseif ($tok -cmatch '^-t(.+)$') {
                $explicitDest = $Matches[1]
            } elseif ($tok -match '(?i)^-p(?:a(?:t(?:h)?)?)?(?::(.+))?$') {
                if ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1])) {
                    $sources.Add($Matches[1])
                } else {
                    if (($i + 1) -lt $tokens.Count) { $sources.Add($tokens[$i + 1]) }
                    $i++
                }
            } elseif ($tok -match '(?i)^-(?:lp|li(?:t(?:e(?:r(?:a(?:l(?:p(?:a(?:t(?:h)?)?)?)?)?)?)?)?)?)(?::(.+))?$') {
                if ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1])) {
                    $sources.Add($Matches[1])
                } else {
                    if (($i + 1) -lt $tokens.Count) { $sources.Add($tokens[$i + 1]) }
                    $i++
                }
            } elseif ($tok -match '(?i)^-(?:ea|e(?:r(?:r(?:o(?:r(?:a(?:c(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?)?)?)(?::(.+))?$') {
                if (-not ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1]))) {
                    $i++
                }
            } elseif (($tok -cmatch '^-[npfvRLHP]+$') -or
                      ($tok -match '(?i)^--(?:no-clobber|force|preserve(?:=.*)?)$') -or
                      ($tok -match '(?i)^-f(?:o(?:r(?:c(?:e)?)?)?)?$')) {
                # Known safe hydration boolean flag
            } else {
                # Fail closed on unrecognized flags to prevent argument shifting
                return $false
            }
            continue
        }
        $sources.Add($tok)
    }

    $dest = $explicitDest
    $actualSources = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrEmpty($dest)) {
        if ($sources.Count -lt 2) { return $false }
        $dest = $sources[$sources.Count - 1]
        for ($k = 0; $k -lt ($sources.Count - 1); $k++) { $actualSources.Add($sources[$k]) }
    } else {
        if ($sources.Count -lt 1) { return $false }
        foreach ($src in $sources) { $actualSources.Add($src) }
    }

    if ([string]::IsNullOrWhiteSpace($dest) -or ($dest -match $script:unsafeCopyDestRe)) { return $false }
    $touchesSecret = $ForceWorktreeDest
    if (-not $touchesSecret) {
        foreach ($src in $actualSources) {
            if ($src -match $secretTargetRe) { $touchesSecret = $true; break }
        }
    }
    if ($touchesSecret) {
        return (Test-SafeHydrationDest -RawDest $dest)
    }
    return $true
}

$script:safeCopyCmdRe = '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b'
$script:unsafeCopyDestRe = '(?i)(?:^|\s)["'']?(?:\/dev\/(?:stdout|stderr|tty|fd\/\d+)|-)["'']?(?=$|\s)'
$script:safeCheckCmdRe = '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b)'
$script:psHydrationIfRe = '(?is)^\s*if\s*\(\s*([^)]+)\s*\)\s*\{\s*(.+?)(?:\s*\})?\s*$'
$script:safeHydrationLoopHeaderRe = '(?i)^\s*for\s+[A-Za-z_][A-Za-z0-9_]*\s+in\s+[^{}()<>]+$'
$script:safePsForeachPrefixRe = '(?is)^\s*foreach\s*\(\s*\$[A-Za-z_][A-Za-z0-9_]*\s+in\s+@\([^)]+\)\s*\)\s*(.*)$'
$script:safePsHydrationIfPrefixRe = '(?is)^\s*if\s*\(\s*(?:test-path\s+(?:["'']?\$[a-z_][a-z0-9_]*["'']?|"[a-z0-9_. /\\-]+"|''[a-z0-9_. /\\-]+''|[a-z0-9_./\\-]+)|\$lastexitcode\s+-eq\s+0)\s*\)\s*\{[\s\S]*$'
$script:safeHydrationStandaloneKwRe = '(?i)^(?:fi|done|do|else|true)$'
$script:safePsLoopIfHeaderRe = '(?i)^if\s*\(\s*(?:test-path\s+(?:["'']?\$[a-z_][a-z0-9_]*["'']?|"[a-z0-9_. /\\-]+"|''[a-z0-9_. /\\-]+''|[a-z0-9_./\\-]+)|\$lastexitcode\s+-eq\s+0)\s*\)$'
$script:safeHydrationCmdRe = '(?i)^(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b|cp\b|copy-item\b)'
$script:secretReason = "Blocked by Android AI Workflow Foundation safety hook: Reading, inspecting, or exfiltrating protected secret files (local.properties, .env*, keystore.properties, keystores, service-account*.json) via shell commands is prohibited."

function Test-SafeCopySeg {
    param([string]$Raw, [bool]$ForceWorktreeDest = $false)
    $withoutNull = (($Raw -replace '(?i)\b2>\s*/dev/null\b', '') -replace '\b[0-9]*>&[0-9]+\b', '').Trim()
    $stripped = if ((-not $withoutNull.Contains("{")) -and $withoutNull.EndsWith("}")) {
        $withoutNull.Substring(0, $withoutNull.Length - 1).Trim()
    } else {
        $withoutNull
    }
    if ($stripped -match '[{}()<>]') { return $false }
    return (($stripped -match $script:safeCopyCmdRe) -and (-not ($stripped -match $script:unsafeCopyDestRe)) -and (Test-ValidCopyDest -StrippedCmd $stripped -ForceWorktreeDest $ForceWorktreeDest))
}

function Test-SafeCheckSeg {
    param([string]$Raw)
    $withoutNull = (($Raw -replace '(?i)\b2>\s*/dev/null\b', '') -replace '\b[0-9]*>&[0-9]+\b', '').Trim()
    $stripped = if ($withoutNull.StartsWith("(") -and $withoutNull.EndsWith(")")) {
        $withoutNull.Substring(1, $withoutNull.Length - 2).Trim()
    } else {
        $withoutNull
    }
    if ($stripped -match '[{}()<>]') { return $false }
    return ($stripped -match $script:safeCheckCmdRe)
}

function Test-SafeHydrationWorktreeDir {
    param([string]$RawDest)
    if ([string]::IsNullOrWhiteSpace($RawDest)) { return $false }
    $cleaned = ($RawDest.Trim() -replace '^["'']|["'']$', '')
    if ([string]::IsNullOrWhiteSpace($cleaned) -or ($cleaned -match $script:unsafeCopyDestRe) -or ($cleaned -match $secretTargetRe)) { return $false }
    if ($cleaned.Contains("..") -or $cleaned.Contains(",")) { return $false }
    $norm = ConvertTo-CollapsedPathText -Text $cleaned
    if ($norm -match '(?:^|/)\.\.(?:/|$)') { return $false }
    if (-not ($norm -match '(?i)(?:^|/)\.worktrees/([^/]+)(/.*)?$')) { return $false }
    return (-not ($Matches[1] -match '^\.\.?$'))
}

function Test-SafeHydrationDirCmd {
    param([string]$StrippedCmd)
    if ($StrippedCmd -match '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*new-item\b(.*)$') {
        $tokens = Get-ShellTokens -ArgsText $Matches[1]
        $paths = New-Object System.Collections.Generic.List[string]
        $sawItemTypeDir = $false
        $afterDoubleDash = $false
        for ($i = 0; $i -lt $tokens.Count; $i++) {
            $tok = $tokens[$i]
            if ($tok -eq "--") { $afterDoubleDash = $true; continue }
            if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
                if ($tok -match '(?i)^-(?:it(?:e(?:m(?:t(?:y(?:p(?:e)?)?)?)?)?)?|type)(?::(.+))?$') {
                    $val = if ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1])) {
                        $Matches[1]
                    } else {
                        $i++
                        if ($i -lt $tokens.Count) { $tokens[$i] } else { "" }
                    }
                    if (-not ($val -match '(?i)^dir(?:ectory)?$')) { return $false }
                    $sawItemTypeDir = $true
                } elseif ($tok -match '(?i)^-p(?:a(?:t(?:h)?)?)?(?::(.+))?$') {
                    $val = if ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1])) {
                        $Matches[1]
                    } else {
                        $i++
                        if ($i -lt $tokens.Count) { $tokens[$i] } else { "" }
                    }
                    if ([string]::IsNullOrWhiteSpace($val)) { return $false }
                    $paths.Add($val)
                } elseif ($tok -match '(?i)^-(?:ea|e(?:r(?:r(?:o(?:r(?:a(?:c(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?)?)?)(?::(.+))?$') {
                    if (-not ($Matches.Count -gt 1 -and -not [string]::IsNullOrEmpty($Matches[1]))) { $i++ }
                } elseif ($tok -match '(?i)^-f(?:o(?:r(?:c(?:e)?)?)?)?$') {
                    # Known safe -Force flag
                } else {
                    # Fail closed on -Value, -Target, or any unrecognized parameter
                    return $false
                }
                continue
            }
            $paths.Add($tok)
        }
        if (-not $sawItemTypeDir -or $paths.Count -eq 0) { return $false }
        foreach ($p in $paths) {
            if (-not (Test-SafeHydrationWorktreeDir -RawDest $p)) { return $false }
        }
        return $true
    }

    if ($StrippedCmd -match '(?i)^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?mkdir\b(.*)$') {
        $tokens = Get-ShellTokens -ArgsText $Matches[1]
        $paths = New-Object System.Collections.Generic.List[string]
        $afterDoubleDash = $false
        for ($i = 0; $i -lt $tokens.Count; $i++) {
            $tok = $tokens[$i]
            if ($tok -eq "--") { $afterDoubleDash = $true; continue }
            if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
                if (($tok -cmatch '^-[pv]+$') -or ($tok -match '(?i)^--(?:parents|verbose)$')) {
                    continue
                }
                if ($tok -match '(?i)^(?:-m|--mode)$') {
                    $i++
                    continue
                }
                if ($tok -match '(?i)^(?:-m\S+|--mode=\S+)$') {
                    continue
                }
                return $false
            }
            $paths.Add($tok)
        }
        if ($paths.Count -eq 0) { return $false }
        foreach ($p in $paths) {
            if (-not (Test-SafeHydrationWorktreeDir -RawDest $p)) { return $false }
        }
        return $true
    }

    return $false
}

function Test-SafeHydrationClause {
    param([string]$RawClause)
    $withoutNull = (($RawClause -replace '(?i)\b2>\s*/dev/null\b', '') -replace '\b[0-9]*>&[0-9]+\b', '').Trim()
    if ([string]::IsNullOrWhiteSpace($withoutNull)) { return $true }
    if ($withoutNull -match $script:safeHydrationStandaloneKwRe) { return $true }
    if ($withoutNull -match $script:safePsLoopIfHeaderRe) { return $true }

    $stripped = ($withoutNull -replace '(?i)^(?:\s*(?:if|then|elif|else|do)\s+)+', '').Trim()
    if ([string]::IsNullOrWhiteSpace($stripped)) { return $true }
    if ($stripped -match $script:safeHydrationStandaloneKwRe) { return $true }
    if ($stripped -match $script:safePsLoopIfHeaderRe) { return $true }
    if (($stripped -match '[{}()<>]') -or ($stripped -match $script:unsafeCopyDestRe)) { return $false }
    if ($stripped -match $script:safeCopyCmdRe) {
        return (Test-ValidCopyDest -StrippedCmd $stripped -ForceWorktreeDest $true)
    }
    if (Test-SafeHydrationDirCmd -StrippedCmd $stripped) {
        return $true
    }
    return ($stripped -match $script:safeHydrationCmdRe)
}

function Test-SafeHydrationLoopCmd {
    param([string[]]$AllSegs)
    foreach ($r in $AllSegs) {
        $s = $r.Trim()
        if ([string]::IsNullOrWhiteSpace($s)) { continue }
        if ($s -match $script:safeHydrationLoopHeaderRe) { continue }

        $bodyToCheck = $s
        if ($s -match $script:safePsForeachPrefixRe) {
            $bodyToCheck = $Matches[1].Trim()
            if ([string]::IsNullOrWhiteSpace($bodyToCheck)) { continue }
        }

        foreach ($rawClause in ($bodyToCheck -split '[{}]')) {
            $clause = $rawClause.Trim()
            if ([string]::IsNullOrWhiteSpace($clause)) { continue }
            if (-not (Test-SafeHydrationClause -RawClause $clause)) {
                return $false
            }
        }
    }
    return $true
}

function Test-CommandSafety {
    param([string]$CmdLine, [int]$Depth = 0)
    if ([string]::IsNullOrWhiteSpace($CmdLine)) { return $null }

    $segments = Split-CommandSegmentsRespectingQuotes -InputStr $CmdLine

    foreach ($seg in $segments) {
        $trimmed = $seg.Trim()
        if ([string]::IsNullOrWhiteSpace($trimmed)) { continue }

        # 4b. Dangerous Git config persistence/execution overrides (must run BEFORE safe-metadata skip
        # so `git -c core.hooksPath=/tmp/evil commit -m test` is denied while commit message text stays safe)
        $gitConfigBlock = Test-DangerousGitConfig -Seg $trimmed
        if (-not [string]::IsNullOrWhiteSpace($gitConfigBlock)) { return $gitConfigBlock }

        if (Test-GitSafeMetadataSegment -Seg $trimmed) { continue }

        if ($Depth -lt 2) {
            $inner = Get-WrappedShellPayload -Segment $trimmed
            if (-not [string]::IsNullOrWhiteSpace($inner)) {
                $innerBlock = Test-CommandSafety -CmdLine $inner -Depth ($Depth + 1)
                if (-not [string]::IsNullOrWhiteSpace($innerBlock)) { return $innerBlock }
            }
        }

        # 1. Destructive recursive forced deletion (rm -rf, rmdir /s /q, rmdir /s/q, rd /s /q, Remove-Item -Recurse -Force)
        if ($trimmed -match $rmPrefixRe) {
            $tokens = Get-ShellTokens -ArgsText $Matches[1]
            $hasRecursive = $false
            $hasForce = $false
            foreach ($tok in $tokens) {
                if ($tok -eq "--") { break }
                if ($tok -cmatch '^-[fiIrRvdP]+$') {
                    $flags = $tok.Substring(1)
                    if ($flags -match '[rR]') { $hasRecursive = $true }
                    if ($flags -match '[fF]') { $hasForce = $true }
                } elseif ($tok -match '(?i)^(?:/[a-zA-Z])+$') {
                    $lower = $tok.ToLowerInvariant()
                    if ($lower.Contains("/s")) { $hasRecursive = $true }
                    if ($lower.Contains("/q")) { $hasForce = $true }
                } elseif (($tok -match '(?i)^--recursive$') -or ($tok -match '(?i)^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::\$true)?$')) {
                    $hasRecursive = $true
                } elseif (($tok -match '(?i)^--force$') -or ($tok -match '(?i)^-f(?:o(?:r(?:c(?:e)?)?)?)?(?::\$true)?$')) {
                    $hasForce = $true
                }
                if ($hasRecursive -and $hasForce) {
                    return "Blocked by Android AI Workflow Foundation safety hook: Executing recursive forced deletion ('rm -rf', 'rmdir /s /q', 'Remove-Item -Recurse -Force') is strictly prohibited to prevent accidental data loss."
                }
            }
        }

        # 2. git reset --hard (including git -C <dir> ... and quoted binaries)
        if ($trimmed -match $gitResetHardRe) {
            return "Blocked by Android AI Workflow Foundation safety hook: Executing 'git reset --hard' is strictly prohibited because it can permanently discard uncommitted changes. Please manage Git state cleanly or ask the user."
        }

        # 3. git clean -f (including git -C <dir> ... and quoted binaries)
        if ($trimmed -match $gitCleanForceRe) {
            return "Blocked by Android AI Workflow Foundation safety hook: Executing 'git clean -f' (forced untracked removal) is strictly prohibited."
        }

        # 4. Autonomous PR merge & explicit CLI credential/token extraction (flag-order agnostic)
        $externalCliBlock = Test-BlockedExternalCliSegment -Seg $trimmed
        if (-not [string]::IsNullOrWhiteSpace($externalCliBlock)) { return $externalCliBlock }

        # 5. Destructive git push (--force, --force-with-lease, -f, --mirror, +refspec, deleting main|master|develop)
        if ($trimmed -match $gitPushCmdRe) {
            $pushTokens = Get-ShellTokens -ArgsText $Matches[1]
            $pushValueFlagRe = '(?i)^(?:--push-option|--repo|--receive-pack|--exec)$'
            $afterDoubleDash = $false
            $sawDeleteFlag = $false
            $refArgs = New-Object System.Collections.Generic.List[string]
            for ($pi = 0; $pi -lt $pushTokens.Count; $pi++) {
                $tok = $pushTokens[$pi]
                if ((-not $afterDoubleDash) -and ($tok -eq "--")) { $afterDoubleDash = $true; continue }
                if (-not $afterDoubleDash) {
                    if ($tok -match $pushValueFlagRe) {
                        $pi++
                        continue
                    }
                    if ($tok -match '(?i)^--force(?:-(?:with-lease|if-includes)(?:=.*)?)?$') {
                        return "Blocked by Android AI Workflow Foundation safety hook: Executing force push ('git push --force', '--force-with-lease', or '--force-if-includes') is strictly prohibited."
                    }
                    if ($tok -match '(?i)^--mirror$') {
                        return "Blocked by Android AI Workflow Foundation safety hook: Executing 'git push --mirror' is strictly prohibited because it overwrites all remote refs."
                    }
                    if ($tok -cmatch '^-[a-zA-Z0-9]') {
                        $flags = $tok.Substring(1)
                        $consumesNext = $false
                        for ($fi = 0; $fi -lt $flags.Length; $fi++) {
                            $ch = $flags[$fi]
                            if ($ch -ceq 'f') {
                                return "Blocked by Android AI Workflow Foundation safety hook: Executing force push ('git push -f') is strictly prohibited."
                            }
                            if ($ch -ceq 'd') { $sawDeleteFlag = $true }
                            if ($ch -ceq 'o') {
                                $consumesNext = ($fi -eq ($flags.Length - 1))
                                break
                            }
                            if ($ch -notmatch '[a-zA-Z0-9]') {
                                break
                            }
                        }
                        if ($consumesNext) { $pi++ }
                        continue
                    }
                    if ($tok -match '(?i)^--delete$') { $sawDeleteFlag = $true; continue }
                    if ($tok.StartsWith("-")) { continue }
                }
                if ($tok -match '^\+\S+') {
                    return "Blocked by Android AI Workflow Foundation safety hook: Executing force-update refspec push ('$tok') is strictly prohibited."
                }
                if ($tok.StartsWith(":")) {
                    $targetRef = $tok.Substring(1) -replace '^["'']+|["'']+$', ''
                    if ($targetRef -match $protectedRemoteBranchRe) {
                        return "Blocked by Android AI Workflow Foundation safety hook: Deleting protected remote branch ('$tok') is strictly prohibited."
                    }
                }
                $refArgs.Add($tok)
            }
            if ($sawDeleteFlag) {
                $startIdx = if ($refArgs.Count -ge 2) { 1 } else { 0 }
                for ($ri = $startIdx; $ri -lt $refArgs.Count; $ri++) {
                    $ref = $refArgs[$ri]
                    if ($ref -match $protectedRemoteBranchRe) {
                        return "Blocked by Android AI Workflow Foundation safety hook: Deleting protected remote branch ('$ref') via 'git push --delete' is strictly prohibited."
                    }
                }
            }
        }
    }

    # 6. Developer Machine ($HOME / %USERPROFILE% / %APPDATA%) Credential & Shell Profile Protection (zero copy exemption)
    foreach ($seg in $segments) {
        $trimmed = $seg.Trim()
        if ([string]::IsNullOrWhiteSpace($trimmed)) { continue }
        if (Test-GitSafeMetadataSegment -Seg $trimmed) { continue }
        $normSeg = ConvertTo-CollapsedPathText -Text $trimmed
        if ($normSeg -match $homeSensitiveRe) {
            return "Blocked by Android AI Workflow Foundation safety hook: Accessing, copying, deleting, or modifying developer-machine (`$HOME / %USERPROFILE% / %APPDATA%) credentials or shell startup profiles is strictly prohibited."
        }
    }

    # 7. Project Secret-Read / Exfiltration Prevention (default-deny; preserves safe local hydration)
    if ($CmdLine -match $secretTargetRe) {
        $unquoted = Remove-QuotedText -Text $CmdLine
        if (($unquoted -match '(?<!\|)\|(?!\|)') -or ($CmdLine -match $secretRedirRe)) {
            return $script:secretReason
        }
        foreach ($s in $segments) {
            $t = $s.Trim()
            if ([string]::IsNullOrWhiteSpace($t) -or -not ($t -match $secretTargetRe)) {
                continue
            }
            if (Test-GitSafeMetadataSegment -Seg $t) {
                continue
            }
            if ($t -match $script:psHydrationIfRe) {
                $cond = $Matches[1].Trim()
                $body = $Matches[2].Trim()
                $condSafe = (-not ($cond -match '[{}()<>]')) -and ($cond -match $script:safeCheckCmdRe)
                $bodyClean = ($body -replace '(?i)\b2>\s*/dev/null\b', '').Trim()
                $bodyNoUnsafe = -not ($bodyClean -match '[{}()<>]')
                $bodyIsSafeCopy = $bodyNoUnsafe -and (Test-SafeCopySeg -Raw $body)
                $bodyIsSafeNonSecret = $bodyNoUnsafe -and (-not ($body -match $secretTargetRe)) -and (($body -match '(?i)^\s*true\b') -or (Test-SafeHydrationDirCmd -StrippedCmd $body))
                if ($condSafe -and ($bodyIsSafeCopy -or $bodyIsSafeNonSecret)) {
                    continue
                }
                if (($t -match $script:safePsHydrationIfPrefixRe) -and (Test-SafeHydrationLoopCmd -AllSegs $segments)) {
                    continue
                }
                return $script:secretReason
            }
            if (Test-SafeCopySeg -Raw $t) {
                continue
            }
            if (Test-SafeCheckSeg -Raw $t) {
                continue
            }
            if ((($t -match $script:safeHydrationLoopHeaderRe) -or ($t -match $script:safePsForeachPrefixRe) -or ($t -match $script:safePsHydrationIfPrefixRe)) -and (Test-SafeHydrationLoopCmd -AllSegs $segments)) {
                continue
            }
            return $script:secretReason
        }
    }

    return $null
}

$blockReason = Test-CommandSafety -CmdLine $command -Depth 0

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
