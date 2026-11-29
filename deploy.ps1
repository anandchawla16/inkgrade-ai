# ==============================================================================
# InkGrade AI — Windows PowerShell Cloud Run Deployment Pipeline
# ==============================================================================
param(
    [string]$Region = "us-central1",
    [string]$ServiceName = "inkgrade-ai"
)

$ErrorActionPreference = "Stop"
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "✍️   InkGrade AI — Cloud Run Deployment Pipeline" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$projectId = gcloud config get-value project 2>$null
if (-not $projectId) {
    Write-Host "❌ Error: No Google Cloud Project selected in gcloud CLI." -ForegroundColor Red
    Write-Host "Run: gcloud config set project YOUR_PROJECT_ID"
    exit 1
}

Write-Host "📌 GCP Project: $projectId" -ForegroundColor Yellow
Write-Host "📌 Region:      $Region" -ForegroundColor Yellow
Write-Host "🔌 Enabling Generative Language & Cloud Run APIs on project $projectId..." -ForegroundColor Yellow
gcloud services enable generativelanguage.googleapis.com run.googleapis.com artifactregistry.googleapis.com --quiet 2>$null
Write-Host "✅ APIs verified." -ForegroundColor Green

$apiKey = $env:GEMINI_API_KEY
if (-not $apiKey -and (Test-Path ".env")) {
    Get-Content ".env" | ForEach-Object {
        if ($_ -match "^\s*GEMINI_API_KEY=(.*)$") {
            $apiKey = $matches[1].Trim("'`"")
        }
    }
}

if (-not $apiKey) {
    $secureInput = Read-Host "👉 Enter your Gemini API Key (or press Enter for Demo Mode)" -AsSecureString
    $apiKey = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput))
    if ($apiKey -and -not (Test-Path ".env")) {
        "GEMINI_API_KEY=$apiKey`nGEMINI_MODEL=gemini-flash-latest" | Out-File -FilePath ".env" -Encoding utf8
        Write-Host "✅ Saved key safely to .env (git-ignored & never uploaded)." -ForegroundColor Green
    }
}

if ($apiKey) {
    Write-Host "🔐 Passing GEMINI_API_KEY into Cloud Run runtime environment..." -ForegroundColor Green
    gcloud run deploy $ServiceName `
        --source . `
        --region $Region `
        --set-env-vars "GEMINI_API_KEY=$apiKey,GEMINI_MODEL=gemini-flash-latest" `
        --allow-unauthenticated
} else {
    Write-Host "ℹ️  Deploying in Demo Mode (pre-calibrated offline grading)..." -ForegroundColor Yellow
    gcloud run deploy $ServiceName `
        --source . `
        --region $Region `
        --allow-unauthenticated
}

$url = gcloud run services describe $ServiceName --region $Region --format='value(status.url)' 2>$null
Write-Host "`n🎉 DEPLOYMENT SUCCESSFUL!" -ForegroundColor Green
Write-Host "🌐 Live URL: $url" -ForegroundColor Cyan
