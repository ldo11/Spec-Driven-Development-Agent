<#
.SYNOPSIS
  Install Quality-app-skill into .agents/skills, .claude/skills, or a custom directory on Windows.
.EXAMPLE
  .\tools\install.ps1 -Target agents
  .\tools\install.ps1 -Dest C:\my-app\.agents\skills -Force
  .\tools\install.ps1 -Dest C:\my-app\.agents\skills -Check
#>
[CmdletBinding()]
param(
    [ValidateSet("agents", "claude", "all")]
    [string]$Target = "agents",
    [string]$Dest = "",
    [string]$Skills = "",
    [switch]$Force,
    [switch]$DryRun,
    [switch]$Check
)

$ErrorActionPreference = "Stop"
$ScriptPath = Join-Path $PSScriptRoot "install.py"
$PyArgs = @($ScriptPath, "--target", $Target)

if ($Dest -ne "") { $PyArgs += @("--dest", $Dest) }
if ($Skills -ne "") { $PyArgs += @("--skills", $Skills) }
if ($Force) { $PyArgs += "--force" }
if ($DryRun) { $PyArgs += "--dry-run" }
if ($Check) { $PyArgs += "--check" }

if (Get-Command python -ErrorAction SilentlyContinue) {
    & python @PyArgs
} elseif (Get-Command python3 -ErrorAction SilentlyContinue) {
    & python3 @PyArgs
} else {
    throw "Python 3 is required to run install.ps1. Install Python 3 and retry."
}
exit $LASTEXITCODE
