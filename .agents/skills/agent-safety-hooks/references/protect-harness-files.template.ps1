# Android AI Workflow Foundation - Protected Harness Files Guard Hook for Windows (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Alternative Choice: Native Windows alternative for environments without Node.js runtime installed.
#   (For the primary universal multi-platform Node.js hook, see protect-harness-files.template.js).
#
# Prevents subagent worktrees (.worktrees/{impl,val,doc,wt}-*) from mutating protected harness, hook,
# CI workflow, or governance files (.agents/, .claude/, .cursor/, .github/workflows/, AGENTS.md,
# CONSTRAINTS.md) without affecting root workspace or Parallel Wave worktrees (.worktrees/<feature-id>).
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

function Normalize-PosixPath {
    param([string]$InputPath)
    if ([string]::IsNullOrWhiteSpace($InputPath)) { return "" }
    $p = $InputPath.Replace("\", "/")
    $prefix = ""
    if ($p -match '^([a-zA-Z]:)(/.*)?$') {
        $prefix = $Matches[1].ToLowerInvariant()
        $p = if ($Matches[2]) { $Matches[2] } else { "/" }
    }
    $isAbs = $p.StartsWith("/")
    $parts = $p.Split("/", [System.StringSplitOptions]::RemoveEmptyEntries)
    $stack = New-Object System.Collections.Generic.List[string]
    foreach ($part in $parts) {
        if ($part -eq ".") { continue }
        if ($part -eq "..") {
            if ($stack.Count -gt 0 -and $stack[$stack.Count - 1] -ne "..") {
                $stack.RemoveAt($stack.Count - 1)
            } elseif (-not $isAbs) {
                $stack.Add("..")
            }
        } else {
            $stack.Add($part)
        }
    }
    $joined = [string]::Join("/", $stack)
    if ($isAbs) {
        return "$prefix/$joined"
    }
    return "$prefix$joined"
}

function Test-IsAbsolutePosix {
    param([string]$P)
    return ($P.StartsWith("/") -or $P -match '^[a-zA-Z]:/')
}

function New-WorktreeContext {
    param([string]$RawWt)
    $wtRoot = (Normalize-PosixPath $RawWt).TrimEnd("/")
    $lowerWt = $wtRoot.ToLowerInvariant()
    $idx = $lowerWt.LastIndexOf("/.worktrees/")
    $repoRoot = ""
    if ($idx -ge 0) {
        $repoRoot = $wtRoot.Substring(0, $idx)
        if ([string]::IsNullOrEmpty($repoRoot)) { $repoRoot = "/" }
    }
    return @{ WorktreeRoot = $wtRoot; RepoRoot = $repoRoot }
}

function Find-WorktreeContext {
    param(
        [string[]]$PathSources,
        [string]$CommandLine
    )
    foreach ($src in $PathSources) {
        if ([string]::IsNullOrWhiteSpace($src)) { continue }
        $norm = $src.Replace("\", "/").Trim()
        if ($norm -match '(?i)^(.*(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/]+)(?:\/|$)') {
            return (New-WorktreeContext -RawWt $Matches[1])
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($CommandLine)) {
        $normCmd = $CommandLine.Replace("\", "/")
        if ($normCmd -match '(?i)["'']([^"''`]*?(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/"''`]+)(?=\/|["''])') {
            return (New-WorktreeContext -RawWt $Matches[1])
        }
        if ($normCmd -match '(?i)(?:^|[\s"''`(=;,])([^\s"''`(=;,]*\.worktrees\/(?:impl|val|doc|wt)-[^/\s"''`(=;,]+)(?=\/|[\s"''`);,|&><}]|$)') {
            return (New-WorktreeContext -RawWt $Matches[1])
        }
    }
    return $null
}

function Get-RelativeToBase {
    param([string]$Base, [string]$Target)
    $normTarget = (Normalize-PosixPath $Target).TrimEnd("/")
    $lowerTarget = $normTarget.ToLowerInvariant()
    if ([string]::IsNullOrEmpty($Base)) {
        if (Test-IsAbsolutePosix $normTarget) { return $null }
        return ($normTarget -replace '^\./+', '')
    }
    $normBase = (Normalize-PosixPath $Base).TrimEnd("/")
    $lowerBase = $normBase.ToLowerInvariant()
    if ($lowerBase -eq "/") {
        if ($lowerTarget.StartsWith("/")) { return $normTarget.Substring(1) }
        return $null
    }
    if ($lowerTarget -eq $lowerBase) { return "" }
    if ($lowerTarget.StartsWith("$lowerBase/")) {
        return $normTarget.Substring($normBase.Length + 1)
    }
    return $null
}

function Test-ProtectedRelativePath {
    param([string]$Rel)
    if ([string]::IsNullOrWhiteSpace($Rel)) { return $false }
    $clean = ($Rel.Replace("\", "/") -replace '^\./+', '').TrimEnd("/").ToLowerInvariant()
    return (
        $clean -eq "agents.md" -or
        $clean -eq "constraints.md" -or
        $clean -eq ".agents" -or $clean.StartsWith(".agents/") -or
        $clean -eq ".claude" -or $clean.StartsWith(".claude/") -or
        $clean -eq ".cursor" -or $clean.StartsWith(".cursor/") -or
        $clean -eq ".github/workflows" -or $clean.StartsWith(".github/workflows/")
    )
}

function Test-ProtectedTargetPath {
    param([string]$RawPath, [string]$Cwd, [hashtable]$Ctx)
    if ([string]::IsNullOrWhiteSpace($RawPath)) { return $false }
    $normRaw = $RawPath.Replace("\", "/").Trim()
    if (Test-IsAbsolutePosix $normRaw) {
        $resolved = Normalize-PosixPath $normRaw
    } elseif (-not [string]::IsNullOrWhiteSpace($Cwd)) {
        $resolved = Normalize-PosixPath ("$(Normalize-PosixPath $Cwd)/$normRaw")
    } else {
        $resolved = Normalize-PosixPath $normRaw
    }

    if (Test-ProtectedRelativePath (Get-RelativeToBase -Base $Ctx.WorktreeRoot -Target $resolved)) { return $true }
    if (Test-ProtectedRelativePath (Get-RelativeToBase -Base $Ctx.RepoRoot -Target $resolved)) { return $true }
    if ([string]::IsNullOrWhiteSpace($Cwd) -and -not (Test-IsAbsolutePosix $normRaw)) {
        $stripped = $normRaw -replace '^(?:\.\./)+', ''
        if (Test-ProtectedRelativePath $stripped) { return $true }
    }
    return $false
}

function Split-PipesRespectingQuotes {
    param([string]$InputStr)
    $parts = New-Object System.Collections.Generic.List[string]
    $cur = New-Object System.Text.StringBuilder
    $quote = [char]0
    for ($i = 0; $i -lt $InputStr.Length; $i++) {
        $ch = $InputStr[$i]
        if ($quote -ne [char]0) {
            [void]$cur.Append($ch)
            $prevIsEsc = ($i -gt 0 -and $InputStr[$i - 1] -eq '\')
            if ($ch -eq $quote -and -not $prevIsEsc) { $quote = [char]0 }
            continue
        }
        if ($ch -eq '"' -or $ch -eq "'") {
            $quote = $ch
            [void]$cur.Append($ch)
        } elseif ($ch -eq '|') {
            $piece = $cur.ToString().Trim()
            if (-not [string]::IsNullOrWhiteSpace($piece)) { $parts.Add($piece) }
            [void]$cur.Clear()
        } else {
            [void]$cur.Append($ch)
        }
    }
    $lastPiece = $cur.ToString().Trim()
    if (-not [string]::IsNullOrWhiteSpace($lastPiece)) { $parts.Add($lastPiece) }
    return ,$parts.ToArray()
}

function Get-LeadingTokens {
    param([string]$InputStr, [int]$MaxCount = 2)
    $tokens = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrWhiteSpace($InputStr)) { return ,$tokens.ToArray() }
    $matchesCol = [regex]::Matches($InputStr, '"([^"]*)"|''([^'']*)''|(\S+)')
    foreach ($m in $matchesCol) {
        if ($tokens.Count -ge $MaxCount) { break }
        $val = if ($m.Groups[1].Success) { $m.Groups[1].Value } elseif ($m.Groups[2].Success) { $m.Groups[2].Value } else { $m.Groups[3].Value }
        $tokens.Add($val.ToLowerInvariant())
    }
    return ,$tokens.ToArray()
}

function Test-GitIgnoredInWorktree {
    param([string]$RawOut, [string]$Cwd, [hashtable]$Ctx)
    $baseDir = if ($null -ne $Ctx -and $Ctx.WorktreeRoot) { $Ctx.WorktreeRoot } else { "" }
    if ([string]::IsNullOrWhiteSpace($baseDir)) { return $null }
    $gitMarker = Join-Path $baseDir ".git"
    if (-not (Test-Path -LiteralPath $gitMarker)) { return $null }
    $runCwd = if (-not [string]::IsNullOrWhiteSpace($Cwd) -and (Test-Path -LiteralPath $Cwd)) { $Cwd } else { $baseDir }
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = "git"
        $psi.Arguments = "check-ignore -q -- `"$($RawOut.Replace('"', '\"'))`""
        $psi.WorkingDirectory = $runCwd
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $p = [System.Diagnostics.Process]::Start($psi)
        $p.WaitForExit()
        return ($p.ExitCode -eq 0)
    } catch {
        return $false
    }
}

function Test-SafeArtifactOutputPath {
    param([string]$RawOut, [string]$Cwd, [hashtable]$Ctx)
    if ([string]::IsNullOrEmpty($RawOut)) { return $false }
    if ($RawOut -cne $RawOut.Trim()) { return $false }
    $slashNorm = $RawOut.Replace("\", "/")
    $lowerRaw = $slashNorm.ToLowerInvariant()

    if (-not $lowerRaw.Contains("..")) {
        $collapsedTemp = (Normalize-PosixPath $slashNorm).ToLowerInvariant()
        if ($collapsedTemp.StartsWith("/tmp/") -or
            $collapsedTemp -eq "/tmp" -or
            $collapsedTemp.StartsWith("/var/tmp/") -or
            $collapsedTemp.StartsWith("/private/tmp/") -or
            $collapsedTemp.StartsWith("/var/folders/") -or
            $collapsedTemp.StartsWith("c:/windows/temp/") -or
            ($collapsedTemp -match '^[a-z]:/users/[^/]+/appdata/local/temp(?:/|$)') -or
            ($lowerRaw -match '^(?:\$env:(?:temp|tmp)|%(?:temp|tmp)%|\$\{?(?:tmpdir|temp|tmp)\}?)($|/)')) {
            return $true
        }
    }

    $collapsed = (Normalize-PosixPath $slashNorm).ToLowerInvariant()
    if ($collapsed.StartsWith("..")) { return $false }
    if (-not ($collapsed -match '(?:^|/)build/outputs(?:/|$)')) { return $false }

    $relFromWt = if ($null -ne $Ctx -and $Ctx.WorktreeRoot) { Get-RelativeToBase -Base $Ctx.WorktreeRoot -Target $collapsed } else { $null }
    $checkRel = if ($null -ne $relFromWt) { $relFromWt } else { $collapsed }
    if ($checkRel -match '(?i)^(?:\./)?(?:docs|tests|scripts|\.agents|\.claude|\.cursor|\.github)/') { return $false }

    $gitIgnored = Test-GitIgnoredInWorktree -RawOut $RawOut -Cwd $Cwd -Ctx $Ctx
    if ($gitIgnored -eq $false) { return $false }

    return $true
}

function Test-AndroidCliPolicy {
    param([string]$NormSeg, [string]$Cwd, [hashtable]$Ctx)
    $androidCmdRe = '(?i)^(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:sudo|command|nohup|env(?:\s+[A-Za-z_][A-Za-z0-9_]*=[^\s]+)*|busybox|if|then|elif|else|do)\s+)*(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[a-zA-Z]+|\/[cC])\s+["'']?\s*)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:["''](?:\\|(?:\/[^"''`/]+)+\/|[A-Za-z]:\/(?:[^"''`/]+\/)+)?android(?:\.exe|\.cmd|\.bat)?["'']|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?android(?:\.exe|\.cmd|\.bat)?)(?:\s+(?:--sdk(?:=|\s+)(?:"[^"]*"|''[^'']*''|\S+)|-v|--verbose))*\s+(["'']?[a-z-]+["'']?)(?:\s+(.*))?$'
    if (-not ($NormSeg -match $androidCmdRe)) {
        return $null
    }

    $subcmd = ($Matches[1] -replace '^["'']|["'']$', '').ToLowerInvariant()
    $rest = if ($Matches.Count -gt 2 -and $null -ne $Matches[2]) { $Matches[2].Trim() } else { "" }
    $lead = Get-LeadingTokens -InputStr $rest -MaxCount 2
    $action1 = if ($lead.Count -ge 1) { $lead[0] } else { "" }
    $action2 = if ($lead.Count -ge 2) { $lead[1] } else { "" }

    if ($subcmd -eq "signals" -or $subcmd -eq "auth") {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android $subcmd'. Production Crashlytics telemetry and Google authentication are reserved for the main agent in the root workspace."
    }

    if ($rest -match '(?i)(?:^|\s)(?:-h|--help)(?=\s|$)') {
        return $null
    }

    $outputFlagRe = '(?i)(?:^|\s)(?:--output|-o)(?:=|\s+)(?:"([^"]+)"|''([^'']+)''|([^\s;|&><]+))'

    if ($subcmd -eq "profiler") {
        if ($action1 -eq "heapdump") {
            return "Blocked by Android AI Workflow Foundation harness protection hook: Standalone 'android profiler heapdump' is disabled in subagent worktrees to prevent large binary dumps. Use 'android profiler leakcanary' with '--output=app/build/outputs/profiler/leakcanary' instead."
        }
        $isLeakStart = ($action1 -eq "leakcanary" -and $action2 -eq "start")
        $isTraceCapture = ($action1 -eq "systemtrace" -and $action2 -ne "prepare")
        if ($isLeakStart -or $isTraceCapture) {
            $outVal = ""
            if ($rest -match $outputFlagRe) {
                $outVal = if ($Matches[1]) { $Matches[1] } elseif ($Matches[2]) { $Matches[2] } else { $Matches[3] }
            }
            if (-not (Test-SafeArtifactOutputPath -RawOut $outVal -Cwd $Cwd -Ctx $Ctx)) {
                return "Blocked by Android AI Workflow Foundation harness protection hook: 'android profiler' captures in subagent worktrees must specify '--output' / '-o' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
            }
        }
        return $null
    }

    if ($subcmd -eq "preview" -and $action1 -eq "render") {
        if ($rest -match $outputFlagRe) {
            $outVal = if ($Matches[1]) { $Matches[1] } elseif ($Matches[2]) { $Matches[2] } else { $Matches[3] }
            if (-not (Test-SafeArtifactOutputPath -RawOut $outVal -Cwd $Cwd -Ctx $Ctx)) {
                return "Blocked by Android AI Workflow Foundation harness protection hook: 'android preview render' with '-o' / '--output' in subagent worktrees must target a git-ignored 'build/outputs/...' directory or OS temp directory (or omit '-o' to use the default temp dir)."
            }
        }
        return $null
    }

    return $null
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
    $reason = "Blocked by Android AI Workflow Foundation harness protection hook (fail-closed): Malformed JSON payload received on stdin."
    [Console]::Error.WriteLine($reason)
    Write-HookResponse -Provider $provider -BlockReason $reason
    if ($provider -eq "claude" -or $provider -eq "cursor") {
        exit 2
    }
    exit 0
}

$provider = Resolve-Provider -ScriptPath $PSCommandPath -Payload $payload

$toolInput = Get-NestedProp $payload "tool_input"
$toolCall = Get-NestedProp $payload "toolCall"
$toolCallArgs = Get-NestedProp $toolCall "args"

$cwdCandidates = @(
    (Get-NestedProp $payload "cwd"),
    (Get-NestedProp $payload "workspace_root"),
    (Get-NestedProp $payload "workspaceRoot"),
    (Get-NestedProp $toolInput "cwd"),
    (Get-NestedProp $toolCallArgs "Cwd")
)
$cwd = ""
foreach ($c in $cwdCandidates) {
    if ($c -is [string] -and -not [string]::IsNullOrWhiteSpace($c)) { $cwd = $c; break }
}

$rawTargets = @(
    (Get-NestedProp $toolInput "file_path"),
    (Get-NestedProp $toolInput "path"),
    (Get-NestedProp $toolInput "target_file"),
    (Get-NestedProp $toolCallArgs "Path"),
    (Get-NestedProp $toolCallArgs "TargetFile"),
    (Get-NestedProp $toolCallArgs "path"),
    (Get-NestedProp $toolCallArgs "file_path"),
    (Get-NestedProp $payload "file_path"),
    (Get-NestedProp $payload "path")
)
$targetPaths = @()
foreach ($t in $rawTargets) {
    if ($t -is [string] -and -not [string]::IsNullOrWhiteSpace($t)) { $targetPaths += $t }
}

$cmdCandidates = @(
    (Get-NestedProp $toolInput "command"),
    (Get-NestedProp $toolInput "CommandLine"),
    (Get-NestedProp $toolCallArgs "CommandLine"),
    (Get-NestedProp $toolCallArgs "command"),
    (Get-NestedProp $payload "command")
)
$commandLine = ""
foreach ($c in $cmdCandidates) {
    if ($c -is [string] -and -not [string]::IsNullOrWhiteSpace($c)) { $commandLine = $c; break }
}

$pathSources = @($cwd) + $targetPaths
$ctx = Find-WorktreeContext -PathSources $pathSources -CommandLine $commandLine

if ($null -eq $ctx) {
    Write-HookResponse -Provider $provider -BlockReason $null
    exit 0
}

$blockReason = $null

foreach ($tp in $targetPaths) {
    if (Test-ProtectedTargetPath -RawPath $tp -Cwd $cwd -Ctx $ctx) {
        $blockReason = "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc}-*) must not modify protected harness file '$tp'."
        break
    }
}

if ([string]::IsNullOrWhiteSpace($blockReason) -and -not [string]::IsNullOrWhiteSpace($commandLine)) {
    $protectedTextRe = '(?i)(?:^|[\s"''`(=<>:,;{/])(?:\.\.\/)*(?:(?:\.agents|\.claude|\.cursor|\.github\/workflows)(?:\/|$|[\s"''`);,|&><}])|(?:agents\.md|constraints\.md)(?=$|[\s"''`);,|&><}]))'
    $safeHelperRe = '(?i)^\s*(?:["''](?:(?:\/[^"''`/]+)+\/|[A-Za-z]:\/(?:[^"''`/]+\/)+)?node(?:\.exe)?["'']|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?node(?:\.exe)?)\s+(?:["''](?:[^"''`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs["'']|(?:[^\s"''`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs)(?=$|\s)(.*)$'
    $mutatingVerbs = 'tee|rm|mv|cp|install|chmod|touch|truncate|dd|ln|patch|del|erase|rd|rmdir|cmd|set-content|add-content|out-file|remove-item|move-item|copy-item|new-item|clear-content|rename-item|sc|ac|ri|mi|ni|node|python|python3|py|ruby|perl|pwsh|powershell|bash|sh|zsh'
    $mutatingCmdRe = "(?i)(?:^|[|({]\s*)(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:sudo|command|nohup|env(?:\s+[A-Za-z_][A-Za-z0-9_]*=[^\s]+)*|busybox|if|then|elif|else|do)\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:[""'](?:\\|(?:\/[^""'``/]+)+\/|[A-Za-z]:\/(?:[^""'``/]+\/)+)?(?:$mutatingVerbs)(?:\.exe)?[""']|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?(?:$mutatingVerbs)(?:\.exe)?)(?=$|[\s""'``(/])"
    $inplaceEditRe = '(?i)(?:^|[|({]\s*)(?:(?:sudo|command|env)\s+)*(?:sed|perl)(?:\.exe)?(?:\s+.*?)?\s+-[a-zA-Z]*i'
    $gitMutateRe = '(?i)\bgit(?:\s+(?:-[A-Za-z]\s+\S+|--[a-z-]+(?:=\S+)?))*\s+(?:apply\b|restore\b|rm\b|mv\b|checkout\s+(?:[^\s;|&]+\s+)?--(?=\s|$))'

    $segments = $commandLine -split '(?:;|\|\||&&|(?<!>)&(?!>)|\r?\n)'
    foreach ($rawSeg in $segments) {
        $seg = $rawSeg.Trim()
        if ([string]::IsNullOrWhiteSpace($seg)) { continue }
        $normSeg = $seg.Replace("\", "/")

        foreach ($pipedCmd in (Split-PipesRespectingQuotes -InputStr $normSeg)) {
            $androidCliBlock = Test-AndroidCliPolicy -NormSeg $pipedCmd -Cwd $cwd -Ctx $ctx
            if (-not [string]::IsNullOrWhiteSpace($androidCliBlock)) {
                $blockReason = $androidCliBlock
                break
            }
        }
        if (-not [string]::IsNullOrWhiteSpace($blockReason)) { break }

        $refsProtected = ($normSeg -match $protectedTextRe)
        if (-not $refsProtected) {
            foreach ($tok in ($normSeg -split '[\s"''`(=<>:,;{}]+')) {
                if (Test-ProtectedTargetPath -RawPath $tok -Cwd $cwd -Ctx $ctx) {
                    $refsProtected = $true
                    break
                }
            }
        }
        if (-not $refsProtected) { continue }

        $withoutNullRedir = $normSeg -replace '(?i)\b2>\s*/dev/null\b', ''
        $hasRedir = ($withoutNullRedir -match '(?:^|[^<])(?:[0-9]*>>?)')
        $hasSinglePipe = ($normSeg -match '(?<!\|)\|(?!\|)')

        if ((-not $hasRedir) -and (-not $hasSinglePipe) -and ($normSeg -match $safeHelperRe)) {
            $trailing = $Matches[1].Trim()
            $trailingRefsProtected = ($trailing -match $protectedTextRe)
            if (-not $trailingRefsProtected) {
                foreach ($tok in ($trailing -split '[\s"''`(=<>:,;{}]+')) {
                    if (Test-ProtectedTargetPath -RawPath $tok -Cwd $cwd -Ctx $ctx) {
                        $trailingRefsProtected = $true
                        break
                    }
                }
            }
            if (-not $trailingRefsProtected) {
                continue
            }
        }

        if ($hasRedir -or ($normSeg -match $mutatingCmdRe) -or ($normSeg -match $inplaceEditRe) -or ($normSeg -match $gitMutateRe)) {
            $blockReason = "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc}-*) must not mutate protected governance, hook, or CI workflow files."
            break
        }
    }
}

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
