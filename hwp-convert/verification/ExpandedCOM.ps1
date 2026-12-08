param([Parameter(Mandatory)][string]$SourceScript,[Parameter(Mandatory)][string]$Sample,[Parameter(Mandatory)][string]$OutputRoot,[Parameter(Mandatory)][string]$Label)
$ErrorActionPreference='Stop'
$root=Join-Path $OutputRoot $Label
[void][IO.Directory]::CreateDirectory($root)
$batch=Join-Path $root '한글 batch [A]';[void][IO.Directory]::CreateDirectory((Join-Path $batch 'sub'))
foreach($name in @('문서 [1].hwp','READONLY.HWP','sub\숨김 file.hwp')){[IO.File]::Copy($Sample,(Join-Path $batch $name))}
$readonly=Join-Path $batch 'READONLY.HWP';[IO.File]::SetAttributes($readonly,[IO.FileAttributes]::ReadOnly)
$hidden=Join-Path $batch 'sub\숨김 file.hwp';[IO.File]::SetAttributes($hidden,[IO.FileAttributes]::Hidden)
$before=@{};Get-ChildItem $batch -Recurse -Force -File | ForEach-Object {$before[$_.FullName]=(Get-FileHash -LiteralPath $_.FullName).Hash}
$results=[Collections.Generic.List[object]]::new()
function Run($name,$paths,$mode,$options,$exit,$converted,$skipped,$errors,$total){
 "START $Label $name"
 $params=@{Path=$paths;Mode=$mode;Confirm=$false;LogPath=(Join-Path $root ($name+'.log'))}
 foreach($k in $options.Keys){$params[$k]=$options[$k]}
 $out=@(& $SourceScript @params *>&1);$code=$LASTEXITCODE
 $out | Out-String -Width 300 | Set-Content (Join-Path $root ($name+'-console.log')) -Encoding UTF8
 $r=@($out | Where-Object {$_.PSObject.Properties['Converted']}) | Select-Object -Last 1
 if($code -ne $exit -or $r.Converted -ne $converted -or $r.SkippedExists -ne $skipped -or $r.Errors -ne $errors -or $r.Total -ne $total){throw "Unexpected result $name : $code; $($out -join ' ')"}
 if(($out -join ' ') -match '보안 모듈 미등록'){throw 'Module registration warning'}
 if(@(Get-ChildItem $root -Recurse -Force -Filter '.convert-hwp-*').Count){throw 'Temporary files remain'}
 $results.Add([pscustomobject]@{Name=$name;Exit=$code;Converted=$r.Converted;Skipped=$r.SkippedExists;Errors=$r.Errors;Total=$r.Total})
 $results.ToArray() | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $root 'results.json') -Encoding UTF8
 "PASS $Label $name"
}
try {
 Run 'recursive-duplicates-readonly-hidden' @($batch,(Join-Path $batch '문서 [1].hwp'),$batch) 'Hwp2Pdf' @{} 0 3 0 0 3
 Run 'norecurse-hwpx' $batch 'Hwp2Hwpx' @{NoRecurse=$true} 0 2 0 0 2
 Run 'hwpx-to-pdf' $batch 'Hwpx2Pdf' @{IfExists='Overwrite'} 0 2 0 0 2
 Run 'skip-batch' $batch 'Hwp2Pdf' @{} 0 0 3 0 3
 Run 'overwrite-batch' $batch 'Hwp2Pdf' @{IfExists='Overwrite'} 0 3 0 0 3
 $mixed=Join-Path $root 'mixed';[void][IO.Directory]::CreateDirectory($mixed)
 foreach($name in @('a.hwp','b.hwp')){[IO.File]::Copy($Sample,(Join-Path $mixed $name))}
 [void][IO.Directory]::CreateDirectory((Join-Path $mixed 'a.pdf'))
 Run 'output-directory-continues' $mixed 'Hwp2Pdf' @{} 1 1 0 1 2
 if(-not [IO.Directory]::Exists((Join-Path $mixed 'a.pdf'))){throw 'Directory removed'}
 $locked=Join-Path $mixed 'b.pdf';$oldHash=(Get-FileHash -LiteralPath $locked).Hash
 $lock=[IO.File]::Open($locked,'Open','ReadWrite','None')
 try {Run 'locked-output-preserved' (Join-Path $mixed 'b.hwp') 'Hwp2Pdf' @{IfExists='Overwrite'} 1 0 0 1 1}finally{$lock.Dispose()}
 if((Get-FileHash -LiteralPath $locked).Hash -ne $oldHash){throw 'Locked PDF changed'}
 Run 'after-error-retry' (Join-Path $mixed 'b.hwp') 'Hwp2Pdf' @{IfExists='Overwrite'} 0 1 0 0 1
 foreach($p in $before.Keys){if((Get-FileHash -LiteralPath $p).Hash -ne $before[$p]){throw "Source changed $p"}}
 'COMPLETE INPUTS_UNCHANGED=True'
}finally{[IO.File]::SetAttributes($readonly,[IO.FileAttributes]::Normal)}