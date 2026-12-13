# Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
param(
  [ValidateSet("all", "backend", "web", "miniprogram", "content")]
  [string]$Scope = "all"
)

$ErrorActionPreference = "Stop"
$env:PYTHONDONTWRITEBYTECODE = "1"
$env:PYTHONUTF8 = "1"

$Root = Split-Path -Parent $PSScriptRoot
$PytestBaseTemp = Join-Path $Root ".tmp-pytest-check-all"

function Invoke-Step {
  param(
    [string]$Name,
    [scriptblock]$Action
  )

  Write-Host "==> $Name"
  try {
    & $Action
    Write-Host "OK: $Name"
  } catch {
    throw "FAILED: $Name`n$($_.Exception.Message)"
  }
}

function Invoke-Native {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$FilePath $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
  }
}

Push-Location $Root
try {
  if ($Scope -in @("all", "content")) {
    Invoke-Step "content schema and governance validation" {
      Invoke-Native "python" @("-B", "backend\scripts\validate_content.py")
    }
    Invoke-Step "risk rules bundle sync check" {
      Invoke-Native "python" @("-B", "backend\scripts\compile_risk_rules.py", "--check")
    }
    Invoke-Step "triage clusters bundle sync check" {
      Invoke-Native "python" @("-B", "backend\scripts\compile-triage-clusters.py", "--check")
    }
    Invoke-Step "phrase library sync check" {
      Invoke-Native "python" @("-B", "backend\scripts\build_phrase_library.py", "--check")
    }
    Invoke-Step "anti-AI-slop dual-client and content gate" {
      Invoke-Native "python" @("-B", "backend\scripts\check-anti-slop-gate.py", "--scope", "all")
    }
  }

  if ($Scope -in @("all", "miniprogram")) {
    Invoke-Step "design tokens sync check" {
      Invoke-Native "python" @("-B", "scripts\check_design_tokens.py")
    }
    Invoke-Step "miniprogram UI governance audit" {
      Invoke-Native "python" @("-B", "scripts\audit_miniprogram_ui_governance.py")
    }
    Invoke-Step "miniprogram structure audit" {
      Invoke-Native "python" @("-B", "backend\scripts\audit_miniprogram_frontend.py")
    }
    Invoke-Step "miniprogram JS and JSON assets" {
      Invoke-Native "python" @("-B", "backend\scripts\validate_miniprogram_assets.py")
    }
    Invoke-Step "miniprogram release gate (budget/LF/nesting/workshops)" {
      Invoke-Native "python" @("-B", "backend\scripts\check_miniprogram_release_gate.py")
    }
    if ($Scope -eq "miniprogram") {
      Invoke-Step "anti-AI-slop miniprogram gate" {
        Invoke-Native "python" @("-B", "backend\scripts\check-anti-slop-gate.py", "--scope", "miniprogram")
      }
      Invoke-Step "non-UI client engineering audit" {
        Invoke-Native "python" @("-B", "scripts\audit_non_ui_client_engineering.py")
      }
    }
  }

  if ($Scope -in @("all", "web")) {
    Invoke-Step "web typecheck" {
      Push-Location "apps\web"
      try {
        Invoke-Native "npm" @("run", "typecheck")
      } finally {
        Pop-Location
      }
    }
    Invoke-Step "web build" {
      Push-Location "apps\web"
      try {
        Invoke-Native "npm" @("run", "build")
      } finally {
        Pop-Location
      }
    }
    Invoke-Step "web public-2c isolation check" {
      Invoke-Native "python" @("-B", "backend\scripts\check_web_public_isolation.py")
    }
    Invoke-Step "web domain boundaries audit" {
      Invoke-Native "node" @("scripts\audit_web_domain_boundaries.mjs")
    }
    Invoke-Step "non-UI client engineering audit" {
      Invoke-Native "python" @("-B", "scripts\audit_non_ui_client_engineering.py")
    }
  }

  if ($Scope -in @("all", "backend")) {
    Invoke-Step "runtime architecture audit" {
      Invoke-Native "python" @("-B", "backend\scripts\audit_runtime_architecture.py")
    }
    Invoke-Step "local security and root docs hygiene scan" {
      Invoke-Native "python" @("-B", "backend\scripts\scan_task31_security.py")
    }
    if ($Scope -eq "backend") {
      Invoke-Step "non-UI client engineering audit" {
        Invoke-Native "python" @("-B", "scripts\audit_non_ui_client_engineering.py")
      }
    }
    Invoke-Step "backend pytest" {
      Push-Location "backend"
      try {
        Invoke-Native "python" @("-B", "-m", "pytest", "tests", "-q", "-p", "no:cacheprovider", "--basetemp=$PytestBaseTemp")
      } finally {
        Pop-Location
      }
    }
  }
} finally {
  if (Test-Path $PytestBaseTemp) {
    Remove-Item -Recurse -Force $PytestBaseTemp -ErrorAction SilentlyContinue
  }
  Pop-Location
}

Write-Host "All checks passed (scope=$Scope)."
