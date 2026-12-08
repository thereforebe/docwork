param([string]$Engine,[string]$Label,[string]$SourceScript)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\output\hwp-convert'))) ('timeout-'+$Label+'-'+(Get-Date -Format yyyyMMdd-HHmmss))
[void][IO.Directory]::CreateDirectory($root)
$target=Join-Path $root 'Convert-Hwp.ps1'
[IO.File]::WriteAllText($target,[IO.File]::ReadAllText($SourceScript).Replace('Global\ConvertHwpPs1SingleInstance',('Local\HwpTimeout_'+[guid]::NewGuid().ToString('N'))),[Text.UTF8Encoding]::new($true))
$rows=@()
foreach($stage in @('Create','Register','Open','Save','Clear','Quit')){
 $dir=Join-Path $root $stage;[void][IO.Directory]::CreateDirectory($dir)
 [IO.File]::WriteAllText((Join-Path $dir 'input.hwp'),'original')
 [IO.File]::WriteAllText((Join-Path $dir 'input.pdf'),'prior')
 $args=@('-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $PSScriptRoot 'TimeoutCase.ps1')+'"'),'-SourceScript',('"'+$target+'"'),'-Root',('"'+$dir+'"'),'-Stage',$stage)
 $p=Start-Process $Engine -WindowStyle Hidden -ArgumentList $args -PassThru -RedirectStandardOutput (Join-Path $dir 'stdout.log') -RedirectStandardError (Join-Path $dir 'stderr.log')
 try {
  $deadline=(Get-Date).AddSeconds(25)
  while(-not (Test-Path -LiteralPath (Join-Path $dir 'blocked.txt')) -and -not $p.HasExited -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 200}
  if(-not (Test-Path -LiteralPath (Join-Path $dir 'blocked.txt'))){throw "Stage not reached: $stage"}
  $watch=[Diagnostics.Stopwatch]::StartNew();$exited=$p.WaitForExit(5000);$watch.Stop()
  if(-not $exited){$p.Kill();$p.WaitForExit()}
  $row=[pscustomobject]@{Stage=$stage;ReturnedWithin5Seconds=$exited;ExternalTermination=(-not $exited);WaitSeconds=$watch.Elapsed.TotalSeconds;SourcePreserved=([IO.File]::ReadAllText((Join-Path $dir 'input.hwp')) -eq 'original');Output=[IO.File]::ReadAllText((Join-Path $dir 'input.pdf'));TemporaryFiles=@(Get-ChildItem $dir -Force -Filter '.convert-hwp-*').Count}
  $rows+=$row;$rows | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $root 'results.json') -Encoding UTF8
  $row | ConvertTo-Json -Compress
 }finally{if(-not $p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}
}
$recovery=Join-Path $root 'Recovery';[void][IO.Directory]::CreateDirectory($recovery);[IO.File]::WriteAllText((Join-Path $recovery 'input.hwp'),'original')
& $Engine -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'TimeoutCase.ps1') -SourceScript $target -Root $recovery -Stage None | Out-File (Join-Path $recovery 'stdout.log')
if($LASTEXITCODE -ne 0){throw 'Recovery failed'}
'RECOVERY=PASS ROOT='+$root