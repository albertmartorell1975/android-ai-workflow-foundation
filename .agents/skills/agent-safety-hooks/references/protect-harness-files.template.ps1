# Android AI Workflow Foundation - Protected Harness Files Guard Hook for Windows (PowerShell)
#
# PURPOSE & PLATFORM COMPATIBILITY:
# - Language: PowerShell (.ps1). Windows-native implementation using built-in PowerShell engine.
# - Target Providers: Windows environments with Claude Code, Gemini / Antigravity, or Cursor.
# - Alternative Choice: Native Windows alternative for environments without Node.js runtime installed.
#   (For the primary universal multi-platform Node.js hook, see protect-harness-files.template.js).
#
# Enforces two deterministic security layers:
# 1. Unconditionally blocks file-edit tools (root workspace and worktrees) from mutating sensitive
#    developer-machine ($HOME / %USERPROFILE% / %APPDATA%) credentials and shell profiles
#    (~/.gradle/gradle.properties, ~/.gradle/init.gradle*, ~/.gradle/init.d/*, ~/.ssh/*, ~/.aws/*,
#    ~/.config/gh/*, GitHub CLI/hosts.yml, ~/.config/gcloud/*, %APPDATA%\gcloud\*,
#    ~/.config/configstore/firebase-tools.json, ~/.android/adbkey & keystores, ~/.git-credentials,
#    ~/.netrc, _netrc, ~/.npmrc, ~/.pypirc, ~/.docker/config.json, ~/.kube/config,
#    ~/.bashrc, ~/.zshrc, ~/.bash_profile, ~/.zprofile, ~/.zshenv, ~/.profile, PowerShell profiles).
# 2. Inside subagent worktrees (.worktrees/{impl,val,doc,wt}-*), prevents mutating protected harness, hook,
#    CI workflow, or governance files (.agents/, .claude/, .cursor/, .github/workflows/, AGENTS.md,
#    CONSTRAINTS.md), enforces Android CLI worktree boundaries (signals/auth/skills/update, sdk install/update/remove,
#    emulator remove/delete, profiler heapdump, and profiler/preview/screen capture outputs), blocks raw outbound
#    network/transfer tools (curl, wget, Invoke-WebRequest/iwr, Invoke-RestMethod/irm, certutil, bitsadmin,
#    nc/ncat/netcat/socat, scp, sftp, rsync, ftp, tftp, ssh), external cloud/secret/installer CLIs (gh, git push,
#    git config --global/--system, firebase deploy/delete/auth:export, gcloud, aws, az, op, security, cmdkey,
#    npx/npm install|publish/pnpm/yarn/pip/brew/winget/choco), and full environment dumps (env, printenv,
#    Get-ChildItem Env:) without affecting root workspace or Parallel Wave worktrees (.worktrees/<feature-id>).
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

function Find-WorktreeContextInCommand {
    param(
        [string]$CommandLine,
        [int]$Depth = 0
    )
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $null }
    $enterRe = '(?i)^[\s({]*(?:cd|pushd|set-location|sl|push-location)\b[^\r\n;|&]*(?:["'']([^"''`]*?(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/"''`]+)(?:\/[^"''`]*)?["'']|([^\s"''`(=;,]*\.worktrees\/(?:impl|val|doc|wt)-[^/\s"''`(=;,]+)(?:\/[^\s"''`(=;,]*)?)'
    $segments = Split-CommandSegmentsRespectingQuotes -InputStr $CommandLine
    foreach ($rawSeg in $segments) {
        $seg = $rawSeg.Trim()
        if ([string]::IsNullOrWhiteSpace($seg)) { continue }
        $normSeg = (Remove-PosixCommandEscapes -Text $seg).Replace("\", "/")
        if ($normSeg -match $enterRe) {
            $wt = if ($Matches[1]) { $Matches[1] } else { $Matches[2] }
            return (New-WorktreeContext -RawWt $wt)
        }
        if ($Depth -lt 2) {
            $inner = Get-WrappedShellPayload -Segment (Remove-PosixCommandEscapes -Text $seg)
            if (-not [string]::IsNullOrWhiteSpace($inner)) {
                $innerCtx = Find-WorktreeContextInCommand -CommandLine $inner -Depth ($Depth + 1)
                if ($null -ne $innerCtx) { return $innerCtx }
            }
        }
    }
    return $null
}

function Find-WorktreeContext {
    param(
        [string[]]$PathSources,
        [string]$CommandLine,
        [bool]$HasExplicitWorkspace
    )
    foreach ($src in $PathSources) {
        if ([string]::IsNullOrWhiteSpace($src)) { continue }
        $norm = $src.Replace("\", "/").Trim()
        if ($norm -match '(?i)^(.*(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/]+)(?:\/|$)') {
            return (New-WorktreeContext -RawWt $Matches[1])
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($CommandLine)) {
        if ($HasExplicitWorkspace) {
            return (Find-WorktreeContextInCommand -CommandLine $CommandLine -Depth 0)
        }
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
            if ($ch -eq $quote) {
                if ($quote -eq "'") {
                    $quote = [char]0
                } else {
                    $bs = 0
                    for ($k = $i - 1; $k -ge 0 -and $InputStr[$k] -eq '\'; $k--) { $bs++ }
                    if (($bs % 2) -eq 0) { $quote = [char]0 }
                }
            }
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
            ($lowerRaw -match '^(?:\$\{?env:(?:temp|tmp)\}?|%(?:temp|tmp)%|\$\{?(?:tmpdir|temp|tmp)\}?)($|/)')) {
            return $true
        }
    }

    $collapsed = (Normalize-PosixPath $slashNorm).ToLowerInvariant()
    if ($collapsed.StartsWith("..")) { return $false }
    if (-not ($collapsed -match '(?:^|/)build/outputs(?:/|$)')) { return $false }

    $relFromWt = if ($null -ne $Ctx -and $Ctx.WorktreeRoot) { Get-RelativeToBase -Base $Ctx.WorktreeRoot -Target $collapsed } else { $null }
    if ((Test-IsAbsolutePosix $collapsed) -and $null -ne $Ctx -and $Ctx.WorktreeRoot -and (Test-IsAbsolutePosix $Ctx.WorktreeRoot) -and $null -eq $relFromWt) {
        return $false
    }
    $checkRel = if ($null -ne $relFromWt) { $relFromWt } else { $collapsed }
    if ($checkRel -match '(?i)^(?:\./)?(?:docs|tests|scripts|\.agents|\.claude|\.cursor|\.github)/') { return $false }

    $gitIgnored = Test-GitIgnoredInWorktree -RawOut $RawOut -Cwd $Cwd -Ctx $Ctx
    if ($gitIgnored -eq $false) { return $false }

    return $true
}

# Strictly linear O(n) wrapper prefix (shared by Android CLI and subagent network/remote guards)
$script:WrapperTokens = '(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+|\\?(?:(?:\/[\w.-]+)+\/)?(?:sudo(?:\s+-[EHnPpsv])?|command(?:\s+-[pVv])?|nohup|env(?:\s+-[i0]|\s+-u\s+\S+)?|nice(?:\s+-n\s+-?\d+)?|stdbuf(?:\s+-[ioe]\S+)?|timeout(?:\s+\d+[smhd]?)?|time(?:\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do|--)\s+)*'
$script:NonEnvWrapperTokens = '(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+|\\?(?:(?:\/[\w.-]+)+\/)?(?:sudo(?:\s+-[EHnPpsv])?|command(?:\s+-[pVv])?|nohup|nice(?:\s+-n\s+-?\d+)?|stdbuf(?:\s+-[ioe]\S+)?|timeout(?:\s+\d+[smhd]?)?|time(?:\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do)\s+)*'
$script:SubagentWrapperPrefix = "^[\s({]*$($script:WrapperTokens)(?:(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w.-]+\/)+)?(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z])(?:\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\s+[""'``]?[\s({]*)*$($script:WrapperTokens)"
$script:NonEnvSubagentWrapperPrefix = "^[\s({]*$($script:NonEnvWrapperTokens)(?:(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w.-]+\/)+)?(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z])(?:\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\s+[""'``]?[\s({]*)*$($script:NonEnvWrapperTokens)"
$script:BinPathPrefix = '(?:["''](?:\\|(?:\/[^"''`/]+)+\/|[A-Za-z]:\/(?:[^"''`/]+\/)+)?|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?)'
$script:GitGlobalOpts = '(?:(?:-[Cc](?:\s+|(?=\S))(?:"[^"]*"|''[^'']*''|\S+)|--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source|list-cmds)(?:=|\s+)(?:"[^"]*"|''[^'']*''|\S+)|--(?:no-pager|bare|literal-pathspecs|no-optional-locks|paginate|no-advice|no-replace-objects|no-lazy-fetch|exec-path|html-path|man-path|info-path)|-[pP])\s+)*'

function Remove-PosixCommandEscapes {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return "" }
    return ($Text -replace '(^|[\s({])\\(?=[A-Za-z])', '$1')
}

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

function Test-UnquotedOutputRedirection {
    param([string]$Segment)
    $unquoted = ((Remove-QuotedText -Text $Segment) -replace '(?i)\b2>\s*/dev/null\b', '') -replace '\b[0-9]*>&[0-9]+\b', ''
    return ($unquoted -match '(?:^|[^<])(?:[0-9]*>>?)')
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

function Get-ShellTokens {
    param([string]$ArgsText)
    $list = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrWhiteSpace($ArgsText)) { return ,$list.ToArray() }
    $matchesCol = [regex]::Matches($ArgsText, '(?:"[^"]*"|''[^'']*''|[^\s"'']+)+')
    foreach ($m in $matchesCol) {
        $cleaned = ($m.Value -replace '^["''`]+|["''`]+$', '') -replace '["'']', ''
        if (-not [string]::IsNullOrEmpty($cleaned)) { $list.Add($cleaned) }
    }
    return ,$list.ToArray()
}

function Get-CliPositionalTokens {
    param([string]$ArgsText, [string]$ValueFlagRe, [int]$MaxCount = 3)
    $tokens = Get-ShellTokens -ArgsText $ArgsText
    $pos = New-Object System.Collections.Generic.List[string]
    $afterDoubleDash = $false
    for ($i = 0; $i -lt $tokens.Count -and $pos.Count -lt $MaxCount; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") { $afterDoubleDash = $true; continue }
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

function Test-GitSafeMetadataSegment {
    param([string]$RawSegment)
    $norm = (Remove-PosixCommandEscapes -Text $RawSegment).Replace("\", "/")
    $gitMetaRe = "(?is)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)git(?:\.exe)?[""']?\s+$($script:GitGlobalOpts)(commit|tag|log|grep)\b(.*)$"
    if (-not ($norm -match $gitMetaRe)) { return $false }
    if (Test-UnquotedOutputRedirection -Segment $RawSegment) { return $false }
    $subcmd = $Matches[1].ToLowerInvariant()
    $trailingArgs = $Matches[2]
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

function Get-AllOutputFlagValues {
    param([string]$Rest)
    $vals = New-Object System.Collections.Generic.List[string]
    if ([string]::IsNullOrWhiteSpace($Rest)) { return ,$vals.ToArray() }
    $flagMatches = [regex]::Matches($Rest, '(?i)(?:^|\s)(?:--output(?:=|\s+)|-o(?:=|\s+|(?=\S)))(?:"([^"]+)"|''([^'']+)''|([^\s;|&><]+))')
    foreach ($m in $flagMatches) {
        $v = if ($m.Groups[1].Success) { $m.Groups[1].Value } elseif ($m.Groups[2].Success) { $m.Groups[2].Value } else { $m.Groups[3].Value }
        $vals.Add($v)
    }
    return ,$vals.ToArray()
}

function Get-WrappedShellPayload {
    param([string]$Segment)
    if ([string]::IsNullOrWhiteSpace($Segment)) { return $null }
    $shellPayloadRe = "(?is)^[\s({]*$($script:WrapperTokens)(?:(?:(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w.-]+[\\/])+)?(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z])(?:\s+(?:Bypass|RemoteSigned|Unrestricted))?)+|(?:eval|invoke-expression|iex)))\s+(.+)$"
    if (-not ($Segment -match $shellPayloadRe)) { return $null }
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

function Test-AndroidCliPolicy {
    param([string]$NormSeg, [string]$Cwd, [hashtable]$Ctx)
    $androidBaseRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)android(?:\.exe|\.cmd|\.bat)?[""']?(?:\s+(.*))?$"
    if (-not ($NormSeg -match $androidBaseRe)) {
        return $null
    }

    $rawArgs = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1].Trim() } else { "" }
    if ([string]::IsNullOrWhiteSpace($rawArgs)) { return $null }

    $rawTokens = Get-ShellTokens -ArgsText $rawArgs
    $tokens = New-Object System.Collections.Generic.List[string]
    foreach ($rt in $rawTokens) {
        $ct = $rt -replace '[)}]+$', ''
        if (-not [string]::IsNullOrEmpty($ct)) { $tokens.Add($ct) }
    }
    $androidValFlagRe = '(?i)^(?:--sdk|--device|-d|-s|--serial|--package|--apk|--apks|--channel|--output|-o|--screenshot|--string|--format|--firebase-app|--avd|--profile|--duration)$'

    $subcmd = ""
    $subIdx = -1
    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") { continue }
        if ($tok.StartsWith("-")) {
            if ((-not $tok.Contains("=")) -and ($tok -match $androidValFlagRe)) { $i++ }
            continue
        }
        if ($tok -match '^[a-zA-Z][a-zA-Z0-9-]*$') {
            $subcmd = $tok.ToLowerInvariant()
            $subIdx = $i
            break
        }
    }
    if ([string]::IsNullOrEmpty($subcmd)) { return $null }

    $actions = New-Object System.Collections.Generic.List[string]
    for ($i = $subIdx + 1; $i -lt $tokens.Count -and $actions.Count -lt 2; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") { continue }
        if ($tok.StartsWith("-")) {
            if ((-not $tok.Contains("=")) -and ($tok -match $androidValFlagRe)) { $i++ }
            continue
        }
        $actions.Add($tok.ToLowerInvariant())
    }
    $action1 = if ($actions.Count -ge 1) { $actions[0] } else { "" }
    $action2 = if ($actions.Count -ge 2) { $actions[1] } else { "" }
    $rest = $rawArgs

    if ($subcmd -eq "signals" -or $subcmd -eq "auth") {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android $subcmd'. Production Crashlytics telemetry and Google authentication are reserved for the main agent in the root workspace."
    }

    if ($rest -match '(?i)(?:^|\s)(?:-h|--help)(?=\s|$)') {
        return $null
    }

    if ($subcmd -eq "skills" -or $subcmd -eq "update") {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android $subcmd'. Skill management and global Android CLI updates are reserved for the main agent in the root workspace."
    }

    if ($subcmd -eq "sdk" -and ($action1 -match '^(?:install|update|remove|uninstall)$')) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not mutate global Android SDK packages via 'android sdk $action1'."
    }

    if ($subcmd -eq "emulator" -and ($action1 -match '^(?:remove|delete)$')) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not delete developer AVDs via 'android emulator $action1'."
    }

    if ($subcmd -eq "screen" -and $action1 -eq "capture") {
        $outVals = Get-AllOutputFlagValues -Rest $rest
        $hasUnsafe = ($outVals.Count -eq 0)
        foreach ($ov in $outVals) {
            if (-not (Test-SafeArtifactOutputPath -RawOut $ov -Cwd $Cwd -Ctx $Ctx)) { $hasUnsafe = $true; break }
        }
        if ($hasUnsafe) {
            return "Blocked by Android AI Workflow Foundation harness protection hook: 'android screen capture' in subagent worktrees must specify '-o' / '--output' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
        }
        return $null
    }

    if ($subcmd -eq "profiler") {
        if ($action1 -eq "heapdump") {
            return "Blocked by Android AI Workflow Foundation harness protection hook: Standalone 'android profiler heapdump' is disabled in subagent worktrees to prevent large binary dumps. Use 'android profiler leakcanary' with '--output=app/build/outputs/profiler/leakcanary' instead."
        }
        $isLeakStart = ($action1 -eq "leakcanary" -and $action2 -eq "start")
        $isTraceCapture = ($action1 -eq "systemtrace" -and $action2 -ne "prepare")
        if ($isLeakStart -or $isTraceCapture) {
            $outVals = Get-AllOutputFlagValues -Rest $rest
            $hasUnsafe = ($outVals.Count -eq 0)
            foreach ($ov in $outVals) {
                if (-not (Test-SafeArtifactOutputPath -RawOut $ov -Cwd $Cwd -Ctx $Ctx)) { $hasUnsafe = $true; break }
            }
            if ($hasUnsafe) {
                return "Blocked by Android AI Workflow Foundation harness protection hook: 'android profiler' captures in subagent worktrees must specify '--output' / '-o' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
            }
        }
        return $null
    }

    if ($subcmd -eq "preview" -and $action1 -eq "render") {
        $outVals = Get-AllOutputFlagValues -Rest $rest
        foreach ($ov in $outVals) {
            if (-not (Test-SafeArtifactOutputPath -RawOut $ov -Cwd $Cwd -Ctx $Ctx)) {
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

function Get-StringArrayProp {
    param($Obj, [string]$Name)
    $val = Get-NestedProp $Obj $Name
    $out = @()
    if ($null -eq $val) { return ,$out }
    foreach ($item in @($val)) {
        if ($item -is [string] -and -not [string]::IsNullOrWhiteSpace($item)) {
            $out += $item
        }
    }
    return ,$out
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

$workspaceArrayPaths = @()
$workspaceArrayPaths += (Get-StringArrayProp $payload "workspacePaths")
$workspaceArrayPaths += (Get-StringArrayProp $payload "workspace_roots")
$workspaceArrayPaths += (Get-StringArrayProp $payload "workspaceRoots")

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
if ([string]::IsNullOrWhiteSpace($cwd) -and $workspaceArrayPaths.Count -gt 0) {
    $cwd = $workspaceArrayPaths[0]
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

function Test-SensitiveHostFilePath {
    param([string]$RawPath, [string]$Cwd)
    if ([string]::IsNullOrWhiteSpace($RawPath)) { return $false }
    $slashRaw = $RawPath.Replace("\", "/").Trim().TrimEnd("/")
    if ([string]::IsNullOrWhiteSpace($slashRaw)) { return $false }

    $homeRootPrefix = '(?:~|\$home|\$\{home\}|\$\{?env:home\}?|%userprofile%|\$\{?env:userprofile\}?|%appdata%|\$\{?env:appdata\}?|/root|/users/[^"''`/]+|/home/[^"''`/]+|[a-z]:/users/[^"''`/]+)'
    $hostFileParts = @(
        '(?:^|/)\.gradle/(?:gradle\.properties|init\.gradle(?:\.kts)?)$',
        '(?:^|/)\.gradle/init\.d(?:/|$)',
        '(?:^|/)\.ssh(?:/|$)',
        '(?:^|/)(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)$',
        '(?:^|/)\.aws(?:/|$)',
        '(?:^|/)\.config/(?:gh|gcloud)(?:/|$)',
        '(?:^|/)\.config/configstore/firebase-tools\.json$',
        '(?:^|/)\.config/git/config$',
        '(?:^|/)(?:%appdata%|\$\{?env:appdata\}?|appdata/roaming)/gcloud(?:/|$)',
        '(?:^|/)github\s+cli/hosts\.yml$',
        '(?:^|/)\.android/(?:adbkey|[^/]+\.(?:jks|keystore|p12|pfx))$',
        '(?:^|/)(?:\.gitconfig|\.git-credentials|\.netrc|_netrc|\.pypirc|\.docker/config\.json|\.kube/config)$',
        "^$homeRootPrefix/\.npmrc$",
        '(?:^|/)(?:\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.zshenv|\.profile)$',
        '(?:^|/)(?:microsoft\.powershell_profile\.ps1|(?:windows)?powershell/profile\.ps1)$',
        '^\$(?:\{profile\}|profile(?:\.[a-z0-9_]+)?)$'
    )
    $hostFileRe = "(?i)" + ([string]::Join("|", $hostFileParts))

    $candidates = @($slashRaw, (Normalize-PosixPath $slashRaw).TrimEnd("/"))
    if (-not [string]::IsNullOrWhiteSpace($Cwd) -and
        -not (Test-IsAbsolutePosix $slashRaw) -and
        -not ($slashRaw -match '(?i)^(?:~|\$home|\$\{home\}|\$\{?env:(?:home|userprofile|appdata)\}?|%userprofile%|%appdata%|\$profile|\$\{profile\})')) {
        $joined = (Normalize-PosixPath ("$(Normalize-PosixPath $Cwd)/$slashRaw")).TrimEnd("/")
        $candidates += $joined
    }

    foreach ($cand in $candidates) {
        if ($cand -match $hostFileRe) { return $true }
    }
    return $false
}

function Test-FullEnvDumpCommand {
    param([string]$PipedCmd)
    $psEnvDumpRe = "(?i)$($script:NonEnvSubagentWrapperPrefix)(?:get-childitem|gci|ls|dir|get-item|gi)(?:\.exe)?\s+(?:(?:-path|-literalpath)\s+)?[""']?env:(?:[/\\]?\*|[/\\])?[""']?(?=$|[\s""'``()}])"
    if ($PipedCmd -match $psEnvDumpRe) {
        return $true
    }

    $envCmdRe = "(?i)$($script:NonEnvSubagentWrapperPrefix)$($script:BinPathPrefix)(env|printenv)(?:\.exe)?[""']?(?:\s+(.*))?$"
    if (-not ($PipedCmd -match $envCmdRe)) {
        return $false
    }

    $bin = $Matches[1].ToLowerInvariant()
    $rawArgs = if ($Matches.Count -gt 2 -and $null -ne $Matches[2]) { ($Matches[2] -replace '[""'')}\s]+$', '').Trim() } else { "" }
    if ([string]::IsNullOrWhiteSpace($rawArgs)) {
        return $true
    }

    $tokens = Get-ShellTokens -ArgsText $rawArgs

    if ($bin -eq "printenv") {
        $afterDoubleDash = $false
        for ($i = 0; $i -lt $tokens.Count; $i++) {
            $tok = $tokens[$i]
            if ($tok -eq "--") { $afterDoubleDash = $true; continue }
            if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) { continue }
            if ($tok -match '^[0-9]*(?:>>?|<)$') { $i++; continue }
            if ($tok -match '^[0-9]*(?:>>?|<)') { continue }
            return $false
        }
        return $true
    }

    $afterDoubleDash = $false
    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $tok = $tokens[$i]
        if ($tok -eq "--") { $afterDoubleDash = $true; continue }
        if ((-not $afterDoubleDash) -and $tok.StartsWith("-")) {
            if ($tok -match '(?i)^(?:-u|--unset|-C|--chdir|-S|--split-string)$') { $i++ }
            continue
        }
        if ((-not $afterDoubleDash) -and ($tok -match '^[A-Za-z_][A-Za-z0-9_]*=')) { continue }
        if ($tok -match '^[0-9]*(?:>>?|<)$') { $i++; continue }
        if ($tok -match '^[0-9]*(?:>>?|<)') { continue }
        return $false
    }
    return $true
}

function Test-SubagentNetworkAndRemotePolicy {
    param([string]$PipedCmd)
    $netRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|certutil|bitsadmin|nc|ncat|netcat|socat|scp|sftp|rsync|ftp|tftp|ssh)(?:\.exe)?[""']?(?=$|[\s""'``()])"
    if ($PipedCmd -match $netRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run outbound network/transfer command '$($Matches[1])'."
    }

    $cloudRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)(gcloud|aws|az|op|security|cmdkey)(?:\.exe|\.cmd|\.bat)?[""']?(?=$|[\s""'``()])"
    if ($PipedCmd -match $cloudRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run cloud or OS secret-manager CLI '$($Matches[1])'."
    }

    $firebaseCmdRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)firebase(?:-tools)?(?:\.exe|\.cmd|\.bat)?[""']?(?:\s+(.*))?$"
    if ($PipedCmd -match $firebaseCmdRe) {
        $argsPart = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1] } else { "" }
        $pos = Get-CliPositionalTokens -ArgsText $argsPart -ValueFlagRe '(?i)^(?:-P|--project|--config|--token|--account|--only|--except|-m|--message)$' -MaxCount 2
        if ($pos.Count -ge 1 -and ($pos[0] -match '(?i)^(?:deploy|firestore:delete|database:remove|functions:delete|hosting:disable|auth:export|login|logout|apps:sdkconfig)$')) {
            return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run remote or destructive Firebase CLI operations."
        }
    }

    $pkgInstallerRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)(npx|pnpm|yarn|pip|pip3|brew|winget|choco)(?:\.exe|\.cmd|\.bat)?[""']?(?=$|[\s""'``()])"
    if ($PipedCmd -match $pkgInstallerRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run external package installer or remote runner '$($Matches[1])'."
    }

    $npmCmdRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)npm(?:\.exe|\.cmd|\.bat)?[""']?(?:\s+(.*))?$"
    if ($PipedCmd -match $npmCmdRe) {
        $argsPart = if ($Matches.Count -gt 1 -and $null -ne $Matches[1]) { $Matches[1] } else { "" }
        $pos = Get-CliPositionalTokens -ArgsText $argsPart -ValueFlagRe '(?i)^(?:--prefix|-C|--registry|--loglevel|--cache|--userconfig|--globalconfig|--workspace|-w)$' -MaxCount 2
        if ($pos.Count -ge 1 -and ($pos[0] -match '(?i)^(?:install|i|ci|add|publish|exec|x|update|up|upgrade|uninstall|rm|remove|login|adduser|token)$')) {
            return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run mutating or remote 'npm' commands."
        }
    }

    $ghRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)gh(?:\.exe)?[""']?(?=$|[\s""'``()])"
    if ($PipedCmd -match $ghRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run GitHub CLI ('gh')."
    }

    $gitPushRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)git(?:\.exe)?[""']?\s+$($script:GitGlobalOpts)push(?=$|[\s""'``()])"
    if ($PipedCmd -match $gitPushRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'git push'."
    }

    $gitGlobalCfgRe = "(?i)$($script:SubagentWrapperPrefix)$($script:BinPathPrefix)git(?:\.exe)?[""']?\s+$($script:GitGlobalOpts)config\b[^;|&`n]*(?:--global|--system|(?:--file|-f)(?:=|\s+)[^\s;|&]*(?:\.gitconfig|\.config/git/config))(?=$|[\s""'``()])"
    if ($PipedCmd -match $gitGlobalCfgRe) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not modify global or system Git configuration ('git config --global/--system')."
    }

    if (Test-FullEnvDumpCommand -PipedCmd $PipedCmd) {
        return "Blocked by Android AI Workflow Foundation harness protection hook: Dumping the entire process environment ('env', 'printenv', 'Get-ChildItem Env:') inside subagent worktrees is prohibited to prevent leaking exported shell tokens."
    }

    return $null
}

# Unconditional host protection: never allow file-edit tools to mutate $HOME credentials or shell profiles
foreach ($tp in $targetPaths) {
    if (Test-SensitiveHostFilePath -RawPath $tp -Cwd $cwd) {
        Write-HookResponse -Provider $provider -BlockReason "Blocked by Android AI Workflow Foundation harness protection hook: Modifying developer-machine credential or shell startup file '$tp' via AI file-edit tools is strictly prohibited."
        exit 0
    }
}

$hasExplicitWorkspace = (-not [string]::IsNullOrWhiteSpace($cwd)) -or ($workspaceArrayPaths.Count -gt 0)
$pathSources = @($cwd) + $workspaceArrayPaths + $targetPaths
$ctx = Find-WorktreeContext -PathSources $pathSources -CommandLine $commandLine -HasExplicitWorkspace $hasExplicitWorkspace

if ($null -eq $ctx) {
    Write-HookResponse -Provider $provider -BlockReason $null
    exit 0
}

$blockReason = $null

foreach ($tp in $targetPaths) {
    if (Test-ProtectedTargetPath -RawPath $tp -Cwd $cwd -Ctx $ctx) {
        $blockReason = "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not modify protected harness file '$tp'."
        break
    }
}

function Test-ProtectedCommand {
    param([string]$CmdLine, [string]$Cwd, [hashtable]$Ctx, [int]$Depth = 0)
    if ([string]::IsNullOrWhiteSpace($CmdLine)) { return $null }

    $protectedTextRe = '(?i)(?:^|[\s"''`(=<>:,;{/])(?:\.\.\/)*(?:(?:\.agents|\.claude|\.cursor|\.github\/workflows)(?:\/|$|[\s"''`);,|&><}])|(?:agents\.md|constraints\.md)(?=$|[\s"''`);,|&><}]))'
    $safeHelperRe = '(?i)^\s*(?:["''](?:(?:\/[^"''`/]+)+\/|[A-Za-z]:\/(?:[^"''`/]+\/)+)?node(?:\.exe)?["'']|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?node(?:\.exe)?)\s+(?:["''](?:[^"''`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs["'']|(?:[^\s"''`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs)(?=$|\s)(.*)$'
    $mutatingVerbs = 'tee|rm|mv|cp|copy|xcopy|robocopy|move|ren|rename|install|chmod|touch|truncate|dd|ln|patch|del|erase|rd|rmdir|cmd|set-content|add-content|out-file|remove-item|move-item|copy-item|new-item|clear-content|rename-item|set-item|sc|ac|ri|mi|ni|cpi|clc|rni|si|node|python|python3|py|ruby|perl|pwsh|powershell|bash|sh|zsh'
    $mutatingCmdRe = "(?i)(?:^|[|({]\s*)$($script:WrapperTokens)$($script:BinPathPrefix)(?:$mutatingVerbs)(?:\.exe)?[""']?(?=$|[\s""'``()])"
    $inplaceEditRe = "(?i)(?:^|[|({]\s*)$($script:WrapperTokens)$($script:BinPathPrefix)(?:sed|perl)(?:\.exe)?[""']?(?:\s+.*?)?\s+(?:-[a-zA-Z]*i|--in-place(?:=|\b))"
    $gitMutateRe = "(?i)(?:^|[|({]\s*)$($script:WrapperTokens)$($script:BinPathPrefix)git(?:\.exe)?[""']?\s+$($script:GitGlobalOpts)(?:apply|restore|rm|mv|reset|checkout)\b"

    $segments = Split-CommandSegmentsRespectingQuotes -InputStr $CmdLine
    foreach ($rawSeg in $segments) {
        $seg = $rawSeg.Trim()
        if ([string]::IsNullOrWhiteSpace($seg)) { continue }

        # Split pipes on RAW segment BEFORE normalizing backslashes so escaped quotes (\") stay intact
        $rawPipedList = Split-PipesRespectingQuotes -InputStr $seg
        foreach ($rawPipedCmd in $rawPipedList) {
            if (Test-GitSafeMetadataSegment -RawSegment $rawPipedCmd) { continue }
            $pipedCmd = (Remove-PosixCommandEscapes -Text $rawPipedCmd).Replace("\", "/")
            if ($Depth -lt 2) {
                $innerPayload = Get-WrappedShellPayload -Segment (Remove-PosixCommandEscapes -Text $rawPipedCmd)
                if (-not [string]::IsNullOrWhiteSpace($innerPayload)) {
                    $innerBlock = Test-ProtectedCommand -CmdLine $innerPayload -Cwd $Cwd -Ctx $Ctx -Depth ($Depth + 1)
                    if (-not [string]::IsNullOrWhiteSpace($innerBlock)) { return $innerBlock }
                }
            }
            $androidCliBlock = Test-AndroidCliPolicy -NormSeg $pipedCmd -Cwd $Cwd -Ctx $Ctx
            if (-not [string]::IsNullOrWhiteSpace($androidCliBlock)) { return $androidCliBlock }
            $netOrRemoteBlock = Test-SubagentNetworkAndRemotePolicy -PipedCmd $pipedCmd
            if (-not [string]::IsNullOrWhiteSpace($netOrRemoteBlock)) { return $netOrRemoteBlock }
        }

        if ($rawPipedList.Count -eq 1 -and (Test-GitSafeMetadataSegment -RawSegment $seg)) { continue }

        $normSeg = (Remove-PosixCommandEscapes -Text $seg).Replace("\", "/")
        $refsProtected = ($normSeg -match $protectedTextRe)
        if (-not $refsProtected) {
            foreach ($tok in ($normSeg -split '[\s"''`(=<>:,;{}]+')) {
                if (Test-ProtectedTargetPath -RawPath $tok -Cwd $Cwd -Ctx $Ctx) {
                    $refsProtected = $true
                    break
                }
            }
        }
        if (-not $refsProtected) { continue }

        $hasRedir = Test-UnquotedOutputRedirection -Segment $seg
        $hasSinglePipe = ($rawPipedList.Count -gt 1)

        if ((-not $hasRedir) -and (-not $hasSinglePipe) -and ($normSeg -match $safeHelperRe)) {
            $trailing = $Matches[1].Trim()
            $trailingRefsProtected = ($trailing -match $protectedTextRe)
            if (-not $trailingRefsProtected) {
                foreach ($tok in ($trailing -split '[\s"''`(=<>:,;{}]+')) {
                    if (Test-ProtectedTargetPath -RawPath $tok -Cwd $Cwd -Ctx $Ctx) {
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
            return "Blocked by Android AI Workflow Foundation harness protection hook: Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not mutate protected governance, hook, or CI workflow files."
        }
    }

    return $null
}

if ([string]::IsNullOrWhiteSpace($blockReason) -and -not [string]::IsNullOrWhiteSpace($commandLine)) {
    $blockReason = Test-ProtectedCommand -CmdLine $commandLine -Cwd $cwd -Ctx $ctx -Depth 0
}

Write-HookResponse -Provider $provider -BlockReason $blockReason
exit 0
