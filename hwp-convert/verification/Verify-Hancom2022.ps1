<#
 한글 2022 실기기 검증(agent-memory projects/docwork/docs/hancom2022-windows-verification.md 2.2 자동 검사, 2.3 판정).
 manifest 항목마다 별도 powershell.exe(STA)에서 COM 검사를 하고, 제한 시간을 넘으면
 그 프로세스와 그 실행이 띄운 Hwp.exe(이전에 없던 것, 부모가 svchost인 COM 실행)만 끝낸다.
 암호는 입력하지 않는다(Open 인자 고정). 암호 확인은 수동 항목이다.

 powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Verify-Hancom2022.ps1 [-Only P1-01a,P1-02a-hwpx]
 결과: output/hancom2022-verify/<yyyyMMdd>/ 의 <ID>.json·<ID>.pdf·<ID>.hancom.hwpx·summary.md
#>
param(
 [string[]]$Only,
 [int]$TimeoutSeconds = 120,
 [string]$FixtureDir,
 [string]$OutDir,
 [switch]$Worker,
 [string]$Id
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if (-not $FixtureDir) { $FixtureDir = Join-Path $repo 'output\hancom2022-verify\fixtures' }
if (-not $OutDir) { $OutDir = Join-Path $repo ('output\hancom2022-verify\' + (Get-Date -Format yyyyMMdd)) }
$OpenArgs = 'forceopen:true;suspendpassword:true'
$manifest = Get-Content -LiteralPath (Join-Path $FixtureDir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json

function Get-Sha([string]$s) {
 ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s)))).Replace('-', '').ToLower()
}
function Squash([string]$s) { $s -replace '\s', '' }

# ---------- 문서 하나(자식 프로세스) ----------
if ($Worker) {
 $m = $manifest.fixtures | Where-Object id -eq $Id
 $src = Join-Path $FixtureDir $m.file
 $fmt = if ($m.file -like '*.hwpx') { 'HWPX' } else { 'HWP' }
 $jsonPath = Join-Path $OutDir "$Id.json"
 $r = [ordered]@{ id = $Id; file = $m.file; format = $fmt; stage = 'create'; seconds = [ordered]@{}; error = $null }
 $sw = [Diagnostics.Stopwatch]::StartNew()
 function Save-Result { $r | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $jsonPath -Encoding UTF8 }
 # 단계마다 걸린 시간을 남기고 저장해 두면 timeout 때 멈춘 단계가 보인다.
 function Mark([string]$next) { $r.seconds[$r.stage] = [math]::Round($sw.Elapsed.TotalSeconds, 2); $sw.Restart(); $r.stage = $next; Save-Result }
 function Read-Doc($path, $format) {
  $o = [ordered]@{ open = [bool]$hwp.Open($path, $format, $OpenArgs) }
  if ($o.open) {
   $o.pages = [int]$hwp.PageCount
   $o.text = [string]$hwp.GetTextFile('UNICODE', '')
  }
  $o
 }
 Save-Result
 $hwp = $null
 try {
  $hwp = New-Object -ComObject HWPFrame.HwpObject
  Mark 'register'
  $r.registerModule = [bool]$hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModuleExample')
  try { $hwp.XHwpWindows.Item(0).Visible = $false } catch { }
  Mark 'open'
  $d = Read-Doc $src $fmt
  $r.open = $d.open
  if ($d.open) {
   $text = $d.text
   $r.pages = $d.pages
   $r.textLength = $text.Length
   $r.textSha256 = Get-Sha $text
   $r.textMissing = @($m.expect.textIncludes | Where-Object { -not $text.Contains($_) -and -not (Squash $text).Contains((Squash $_)) })
   $r.textNormalizedOnly = @($m.expect.textIncludes | Where-Object { -not $text.Contains($_) -and (Squash $text).Contains((Squash $_)) })
   $r.textExcludedFound = @($m.expect.textExcludes | Where-Object { $text.Contains($_) })

   Mark 'ctrl'
   $ids = @(); $c = $hwp.HeadCtrl
   while ($c) { $ids += [string]$c.CtrlID; $c = $c.Next }
   $r.ctrlIds = $ids
   # 필드 차례(%toc)처럼 CtrlID가 빈 컨트롤이 있다. 빈 키는 PS 5.1 ConvertFrom-Json이 못 읽는다.
   $counts = [ordered]@{}; foreach ($g in ($ids | Group-Object | Sort-Object Name)) { $counts[$(if ($g.Name) { $g.Name } else { '(빈 값)' })] = $g.Count }
   $r.ctrlCounts = $counts
   $r.ctrlMissing = @($m.expect.ctrlIds | Where-Object { $ids -notcontains $_ })

   Mark 'savePdf'
   $pdf = Join-Path $OutDir "$Id.pdf"
   $r.savePdf = [bool]$hwp.SaveAs($pdf, 'PDF', '')
   $r.pdfExists = Test-Path -LiteralPath $pdf
   Mark 'saveHwpx'
   $copy = Join-Path $OutDir "$Id.hancom.hwpx"
   $r.saveHwpx = [bool]$hwp.SaveAs($copy, 'HWPX', '')

   Mark 'roundtrip'
   $hwp.Clear(1)
   $rt = Read-Doc $copy 'HWPX'
   $r.roundtrip = [ordered]@{ open = $rt.open }
   if ($rt.open) {
    $r.roundtrip.pages = $rt.pages
    $r.roundtrip.textSha256 = Get-Sha $rt.text
    $r.roundtrip.textSame = ($rt.text -ceq $text)
    $r.roundtrip.textSameIgnoringWhitespace = ((Squash $rt.text) -ceq (Squash $text))
   }

   Mark 'pdfMarkers'
   $py = Join-Path $repo '.venv\Scripts\python.exe'
   if ($r.pdfExists -and (Test-Path -LiteralPath $py)) {
    $pagesJson = Join-Path $OutDir "$Id.pdftext.json"
    & $py -I -c "import sys,json;from pypdf import PdfReader;json.dump([p.extract_text() or '' for p in PdfReader(sys.argv[1]).pages],open(sys.argv[2],'w',encoding='utf-8'),ensure_ascii=False)" $pdf $pagesJson
    if ($LASTEXITCODE -ne 0) { throw "pypdf 추출 실패($LASTEXITCODE)" }
    # PS 5.1의 ConvertFrom-Json은 배열을 한 개체로 내보내므로 변수에 받은 뒤 @()로 감싼다.
    $pageTexts = Get-Content -LiteralPath $pagesJson -Raw -Encoding UTF8 | ConvertFrom-Json
    $pageTexts = @($pageTexts)
    $r.pdfPages = $pageTexts.Count
    # PDF 글자에서는 표식이 뒷글자와 붙어 나온다(MP-ALLFX-…). manifest에 나오는 표식 이름으로만 찾는다.
    $names = @($manifest.fixtures | ForEach-Object { $_.expect.pdfPageMarkers.PSObject.Properties } | ForEach-Object { $_.Value } | Select-Object -Unique | Sort-Object Length -Descending)
    $pattern = ($names | ForEach-Object { [regex]::Escape($_) }) -join '|'
    $found = [ordered]@{}
    for ($i = 0; $i -lt $pageTexts.Count; $i++) { $found["$($i + 1)"] = @([regex]::Matches((Squash $pageTexts[$i]), $pattern) | ForEach-Object Value | Select-Object -Unique) }
    $r.pdfMarkersFound = $found
    $missing = @()
    foreach ($p in $m.expect.pdfPageMarkers.PSObject.Properties) {
     foreach ($mk in $p.Value) { if (@($found[$p.Name]) -notcontains $mk) { $missing += "$($p.Name):$mk" } }
    }
    $r.pdfMarkerMissing = $missing
   } else {
    $r.pdfMarkers = 'manual'
   }
  }
  Mark 'quit'
 } catch {
  $r.error = "[$($r.stage)] " + $_.Exception.Message
 } finally {
  if ($hwp) { try { $hwp.Clear(1) } catch { }; try { $hwp.Quit() } catch { } }
  if (-not $r.error) { Mark 'done' } else { Save-Result }
 }
 exit 0
}

# ---------- 전체 실행 ----------
function Get-OurHwp($before) {
 @(Get-CimInstance Win32_Process -Filter "Name='Hwp.exe'" | Where-Object {
   $before -notcontains $_.ProcessId -and (Get-Process -Id $_.ParentProcessId -ErrorAction SilentlyContinue).Name -eq 'svchost' })
}

function Get-Verdict($m, $r) {
 $fail = @(); $check = @()
 if ($r.timeout) { return @('timeout', @("제한 시간 ${TimeoutSeconds}초 초과(단계 $($r.stage))")) }
 if ($r.error) { $fail += "오류 $($r.error)" }
 elseif ($r.stage -ne 'done') { $fail += "worker 미완료(단계 $($r.stage))" }
 if ($null -eq $r.open) { $fail += 'open 결과 없음' }
 if ($null -ne $r.open -and $r.open -ne $m.expect.open) { $fail += "open=$($r.open)(기대 $($m.expect.open))" }
 if ($r.open -and $m.expect.open) {
  $tol = if ($m.expect.pagesTolerance) { [int]$m.expect.pagesTolerance } else { 0 }
  if ([math]::Abs($r.pages - $m.expect.pages) -gt $tol) { $fail += "쪽 $($r.pages)(기대 $($m.expect.pages))" }
  if (@($r.textMissing).Count) { $fail += "글자 없음 $(@($r.textMissing) -join ', ')" }
  if (@($r.textNormalizedOnly).Count) { $check += "공백 차이로만 일치 $(@($r.textNormalizedOnly) -join ', ')" }
  if (@($r.textExcludedFound).Count) { $fail += "있으면 안 되는 글자 $(@($r.textExcludedFound) -join ', ')" }
  if (@($r.ctrlMissing).Count) { $check += "CtrlID 없음 $(@($r.ctrlMissing) -join ', ')(실측 $(($r.ctrlCounts.PSObject.Properties | ForEach-Object { "$($_.Name)×$($_.Value)" }) -join ' '))" }
  if ($null -ne $r.savePdf -and -not ($r.savePdf -and $r.pdfExists)) { $fail += 'PDF 저장 실패' }
  if ($null -ne $r.saveHwpx -and -not $r.saveHwpx) { $fail += 'HWPX 저장 실패' }
  if ($r.roundtrip) {
   if (-not $r.roundtrip.open) { $fail += '한글 저장 HWPX 열기 실패' }
   else {
    if ($r.roundtrip.pages -ne $r.pages) { $fail += "왕복 쪽 $($r.roundtrip.pages)(원본 $($r.pages))" }
    if (-not $r.roundtrip.textSame) {
     if ($r.roundtrip.textSameIgnoringWhitespace) { $check += '왕복 글자 공백만 다름' } else { $fail += '왕복 글자 다름' }
    }
   }
  }
  if ($r.pdfMarkers -eq 'manual') { $check += 'PDF 표식 수동 확인(pypdf 없음)' }
  elseif (@($r.pdfMarkerMissing).Count) { $fail += "PDF 표식 없음 $(@($r.pdfMarkerMissing) -join ', ')" }
 }
 if ($fail.Count) { return @('실패', ($fail + $check)) }
 if ($check.Count) { return @('확인 필요', $check) }
 @('통과', @())
}

if (Get-Process Hwp -ErrorAction SilentlyContinue) {
 Write-Host '실행 중인 Hwp.exe가 있어 시작하지 않음(끄지 않음).'
 exit 4
}
[void][IO.Directory]::CreateDirectory($OutDir)
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
$ids = @($Only | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
$items = @($manifest.fixtures | Where-Object { -not $ids.Count -or $ids -contains $_.id })

# 공통 지침 8절: 이 프로세스가 사는 동안만 시스템 절전 방지(화면 꺼짐·잠금은 그대로). 프로세스가 끝나면 풀린다.
Add-Type -Namespace DocworkVerify -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[void][DocworkVerify.Power]::SetThreadExecutionState([uint32]2147483649)  # ES_CONTINUOUS|ES_SYSTEM_REQUIRED
$rows = @()
try {
 foreach ($m in $items) {
  $before = @(Get-Process Hwp -ErrorAction SilentlyContinue | ForEach-Object Id)
  $jsonPath = Join-Path $OutDir "$($m.id).json"
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList @(
   '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"",
   '-Worker', '-Id', $m.id, '-FixtureDir', "`"$FixtureDir`"", '-OutDir', "`"$OutDir`"")
  $timedOut = -not $p.WaitForExit($TimeoutSeconds * 1000)
  $killed = @()
  if ($timedOut) {
   Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
   foreach ($h in (Get-OurHwp $before)) { Stop-Process -Id $h.ProcessId -Force -ErrorAction SilentlyContinue; $killed += $h.ProcessId }
  } else {
   for ($i = 0; $i -lt 20 -and @(Get-OurHwp $before).Count; $i++) { Start-Sleep -Milliseconds 500 }
   foreach ($h in (Get-OurHwp $before)) { Stop-Process -Id $h.ProcessId -Force -ErrorAction SilentlyContinue; $killed += $h.ProcessId }
  }
  $watch.Stop()
  $r = if (Test-Path -LiteralPath $jsonPath) { Get-Content -LiteralPath $jsonPath -Raw -Encoding UTF8 | ConvertFrom-Json } else { [pscustomobject]@{ id = $m.id; stage = 'start' } }
  $v = Get-Verdict $m (Add-Member -InputObject $r -NotePropertyName timeout -NotePropertyValue $timedOut -Force -PassThru)
  $r | Add-Member -Force -NotePropertyMembers ([ordered]@{
    totalSeconds = [math]::Round($watch.Elapsed.TotalSeconds, 1); hwpKilled = $killed; verdict = $v[0]; reasons = @($v[1]) })
  $r | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $jsonPath -Encoding UTF8
  $rows += [pscustomobject]@{ m = $m; r = $r }
  Write-Host ("{0,-14} {1,-6} {2,5}s {3}" -f $m.id, $r.verdict, $r.totalSeconds, ($r.reasons -join '; '))
 }
} finally {
 [void][DocworkVerify.Power]::SetThreadExecutionState([uint32]2147483648)  # ES_CONTINUOUS만: 해제
}

# ---------- summary.md ----------
function Cell($s) { ([string]$s).Replace('|', '\|') }
$out = @("# 한글 2022 자동 검사 결과", '',
 "- 실행: $(Get-Date -Format 'yyyy-MM-dd HH:mm') · $env:COMPUTERNAME · 한글 $((Get-Item 'C:\Program Files (x86)\HNC\Office 2022\HOffice120\Bin\Hwp.exe' -ErrorAction SilentlyContinue).VersionInfo.FileVersion)",
 "- 기준: agent-memory projects/docwork/docs/hancom2022-windows-verification.md 2.2·2.3, manifest $($manifest.created), 제한 시간 ${TimeoutSeconds}초",
 ("- 판정 수: " + ((@('통과', '실패', '확인 필요', 'timeout') | ForEach-Object { $k = $_; "$k $(@($rows | Where-Object { $_.r.verdict -eq $k }).Count)" }) -join ' · ')),
 '- CtrlID 불일치는 확인 필요로 두고 실패로 세지 않음. manual 항목은 manual-checklist.md에서 사람이 판정.', '',
 '| ID | 판정 | open | 쪽 | 왕복 쪽·글자 | CtrlID 실측 | PDF 표식(쪽:표식) | 초 | 사유 |', '|---|---|---|---|---|---|---|---|---|')
foreach ($x in $rows) {
 $r = $x.r
 $rt = if ($r.roundtrip) { "$($r.roundtrip.pages)·$(if ($r.roundtrip.textSame) { '같음' } elseif ($r.roundtrip.textSameIgnoringWhitespace) { '공백만 다름' } else { '다름' })" } else { '' }
 $ctrl = if ($r.ctrlCounts) { ($r.ctrlCounts.PSObject.Properties | ForEach-Object { "$($_.Name)×$($_.Value)" }) -join ' ' } else { '' }
 $mk = if ($r.pdfMarkersFound) { ($r.pdfMarkersFound.PSObject.Properties | Where-Object { @($_.Value).Count } | ForEach-Object { "$($_.Name):$(@($_.Value) -join '+')" }) -join ' ' } else { '' }
 $out += "| $($r.id) | $($r.verdict) | $($r.open) | $($r.pages)/$($x.m.expect.pages) | $rt | $(Cell $ctrl) | $mk | $($r.totalSeconds) | $(Cell ($r.reasons -join '; ')) |"
}
$out | Set-Content -LiteralPath (Join-Path $OutDir 'summary.md') -Encoding UTF8
Write-Host "결과: $OutDir"
