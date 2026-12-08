param([string]$Root,[string]$SourceScript,[string]$Label,[switch]$ValidateOnly)
$ErrorActionPreference='Stop'
function Get-TestHash([string]$path){$stream=[IO.File]::OpenRead($path);$sha=[Security.Cryptography.SHA256]::Create();try{return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')}finally{$sha.Dispose();$stream.Dispose()}}
$engineRoot=Join-Path $Root $Label
$hwpRoot=Join-Path $engineRoot 'hwp';$originalRoot=Join-Path $engineRoot 'original';$snapshot=Join-Path $engineRoot 'hwp-pdf'
foreach($d in @($hwpRoot,$originalRoot,$snapshot)){[void][IO.Directory]::CreateDirectory($d)}
$manifest=Get-Content (Join-Path $Root 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if(-not $ValidateOnly){foreach($doc in $manifest){[IO.File]::Copy((Join-Path $Root ('reference\'+$doc.id+'.hwp')),(Join-Path $hwpRoot ($doc.id+'.hwp')));[IO.File]::Copy($doc.copy,(Join-Path $originalRoot ($doc.id+'.hwpx')))}}
$results=@()
$caseList=if($ValidateOnly){@()}else{@('Hwp2Pdf','Hwp2Hwpx','RoundtripPdf','OriginalHwpxPdf')}
foreach($case in $caseList){
 $mode=switch($case){'RoundtripPdf'{'Hwpx2Pdf'};'OriginalHwpxPdf'{'Hwpx2Pdf'};default{$case}}
 $path=if($case -eq 'OriginalHwpxPdf'){$originalRoot}else{$hwpRoot}
 'START='+$Label+'/'+$case
 $timer=[Diagnostics.Stopwatch]::StartNew()
 $out=@(& $SourceScript -Path $path -Mode $mode -IfExists Overwrite -LogPath (Join-Path $engineRoot ($case+'.log')) -Confirm:$false *>&1);$code=$LASTEXITCODE;$timer.Stop()
 $out | Out-String -Width 300 | Set-Content (Join-Path $engineRoot ($case+'-console.log')) -Encoding UTF8
 $r=@($out | Where-Object {$_.PSObject.Properties['Converted']}) | Select-Object -Last 1
 if($code -ne 0 -or $r.Converted -ne 4 -or $r.Errors -ne 0){throw "Batch failed $case : $($out -join ' ')"}
 if(($out -join ' ') -match '보안 모듈 미등록'){throw 'Security module warning'}
 if($case -eq 'Hwp2Pdf'){Get-ChildItem $hwpRoot -Filter '*.pdf' | ForEach-Object {[IO.File]::Copy($_.FullName,(Join-Path $snapshot $_.Name))}}
 $results+=[pscustomobject]@{Case=$case;Converted=$r.Converted;Errors=$r.Errors;Seconds=$timer.Elapsed.TotalSeconds}
 $results | ConvertTo-Json | Set-Content (Join-Path $engineRoot 'results.json') -Encoding UTF8
 'PASS='+$Label+'/'+$case
}
foreach($doc in $manifest){
 if((Get-TestHash $doc.path) -ne $doc.sha256){throw 'Original modified'}
 if((Get-TestHash (Join-Path $hwpRoot ($doc.id+'.hwp'))) -ne (Get-TestHash (Join-Path $Root ('reference\'+$doc.id+'.hwp')))){throw 'Input copy modified'}
}
if(@(Get-ChildItem $engineRoot -Recurse -Force -Filter '.convert-hwp-*').Count){throw 'Temporary files remain'}
'COMPLETE ORIGINALS_UNCHANGED=True'