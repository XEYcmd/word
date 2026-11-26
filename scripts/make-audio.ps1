# Generate bundled English pronunciation for every word in audio/words.json.
# Windows only (System.Speech + Microsoft Zira). Output: audio/mp3/0000.mp3 ...
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-audio.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$root = Split-Path -Parent $PSScriptRoot
$wordsFile = Join-Path $root 'audio\words.json'
$outDir = Join-Path $root 'audio\mp3'
$ffmpeg = Join-Path $root 'node_modules\ffmpeg-static\ffmpeg.exe'

if (-not (Test-Path $wordsFile)) { throw "Missing audio/words.json. Run: node scripts/export-audio-words.mjs" }
if (-not (Test-Path $ffmpeg)) { throw "Missing ffmpeg-static. Run: npm install" }

$words = Get-Content $wordsFile -Raw -Encoding UTF8 | ConvertFrom-Json
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SelectVoice('Microsoft Zira Desktop')
$synth.Rate = 0
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)

$total = $words.Count
$done = 0
$sw = [System.Diagnostics.Stopwatch]::StartNew()
for ($i = 0; $i -lt $total; $i++) {
  $name = '{0:D4}' -f $i
  $mp3 = Join-Path $outDir "$name.mp3"
  $wav = Join-Path $outDir "$name.wav"
  if ((Test-Path $mp3) -and ((Get-Item $mp3).Length -gt 500)) {
    $done++
    continue
  }

  $text = [string]$words[$i]
  $synth.SetOutputToWaveFile($wav, $fmt)
  $synth.Speak($text)
  $synth.SetOutputToNull()

  & $ffmpeg -hide_banner -loglevel error -y -i $wav -codec:a libmp3lame -b:a 32k -ar 22050 -ac 1 $mp3
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg failed at $name ($text)" }
  Remove-Item $wav -Force

  $done++
  if ($done % 100 -eq 0) {
    Write-Host ("{0}/{1}  {2:N1}s" -f $done, $total, $sw.Elapsed.TotalSeconds)
  }
}

$synth.Dispose()
Write-Host ("Done: {0}/{1} in {2:N1}s" -f $done, $total, $sw.Elapsed.TotalSeconds)
