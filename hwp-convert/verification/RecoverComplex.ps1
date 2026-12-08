param([string]$Root,[string]$SourceScript,[string]$Label)
$ErrorActionPreference='Stop'
$dir=Join-Path $Root 'PS7\original'
$residue=Join-Path $Root 'PS7\timeout-residue';[void][IO.Directory]::CreateDirectory($residue)
foreach($f in Get-ChildItem $dir -Force -Filter '.convert-hwp-*'){
 try{$stream=[IO.File]::Open($f.FullName,'Open','ReadWrite','None');$stream.Dispose();[IO.File]::Move($f.FullName,(Join-Path $residue $f.Name))}catch{Write-Warning ('Could not archive residue: '+$_.Exception.Message)}
}
$out=@(& $SourceScript -Path $dir -Mode Hwpx2Pdf -IfExists Skip -LogPath (Join-Path $Root 'PS7\recovery.log') -Confirm:$false *>&1)
$exit=$LASTEXITCODE;$r=@($out | Where-Object {$_.PSObject.Properties['Converted']}) | Select-Object -Last 1
$out | Out-String -Width 300 | Set-Content (Join-Path $Root 'PS7\recovery-console.log') -Encoding UTF8
$r | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $Root 'PS7\recovery-result.json') -Encoding UTF8
if($exit -ne 0 -or $r.Errors -ne 0 -or ($r.Converted+$r.SkippedExists) -ne 4){throw 'Recovery failed'}
'COMPLETE RECOVERY'