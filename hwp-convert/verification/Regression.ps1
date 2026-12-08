param([string]$SourceScript)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\output\hwp-convert'))) ('regression-'+$PSVersionTable.PSEdition+'-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$targetScript=Join-Path $root 'Convert-Hwp.ps1'
$source=[IO.File]::ReadAllText($SourceScript).Replace('Global\ConvertHwpPs1SingleInstance',('Local\ConvertHwpTest_'+[guid]::NewGuid().ToString('N')))
[IO.File]::WriteAllText($targetScript,$source,[Text.UTF8Encoding]::new($true))
$global:Scenario='normal'; $global:ComCalls=0; $global:Window=[pscustomobject]@{Visible=$false}; $global:FinalPath=''
function Get-CimInstance { return $null }
function New-Object {
 param($ComObject)
 $global:ComCalls++
 $windows=[pscustomobject]@{}
 $windows | Add-Member ScriptMethod Item {param($i) return $global:Window}
 $obj=[pscustomobject]@{XHwpWindows=$windows}
 $obj | Add-Member ScriptMethod RegisterModule {param($a,$b) return $true}
 $obj | Add-Member ScriptMethod Open {param($a,$b,$c) $global:LastOpenArgs=$c; $global:LastSource=$a; $global:LastOpenFormat=$b; if($global:Scenario -eq 'openfail'){return $false}; return $true}
 $obj | Add-Member ScriptMethod SaveAs {
  param($a,$b,$c)
  [IO.File]::WriteAllText($a,'converted')
  if($global:Scenario -eq 'savefail'){return $false}
  if($global:Scenario -eq 'empty'){[IO.File]::WriteAllText($a,'')}
  if($global:Scenario -eq 'sourcechanged'){[IO.File]::WriteAllText($global:LastSource,'changed')}
  if($global:Scenario -eq 'readonly'){[IO.File]::SetAttributes($global:LastSource,[IO.FileAttributes]::ReadOnly)}
  if($global:Scenario -eq 'race'){[IO.File]::WriteAllText($global:FinalPath,'external')}
  return $true
 }
 $obj | Add-Member ScriptMethod Clear {param($a) if($global:Scenario -eq 'clearfail'){throw 'injected clear failure'}}
 $obj | Add-Member ScriptMethod Quit {}
 return $obj
}
$script:Passed=0
function Assert($ok,$message){if(-not $ok){throw "ASSERT: $message"}}
function Run($name,[scriptblock]$body){$global:Scenario='normal'; & $body; $script:Passed++; "PASS $name"}
function Invoke-Conversion($file,$extra=@{}) {
 $args=@{Path=$file;Mode='Hwp2Pdf';Confirm=$false}
 foreach($key in $extra.Keys){$args[$key]=$extra[$key]}
 $script:Output=@(& $targetScript @args *>&1)
 $script:Code=$LASTEXITCODE
 $script:Result=@($script:Output | Where-Object {$_ -is [pscustomobject] -and $_.PSObject.Properties['Converted']}) | Select-Object -Last 1
}
$file=Join-Path $root 'one.hwp'; [IO.File]::WriteAllText($file,'original')
$dest=Join-Path $root 'one.pdf'; $global:FinalPath=$dest
Run 'BOM and parse' {
 $b=[IO.File]::ReadAllBytes($SourceScript); Assert ([BitConverter]::ToString($b[0..2]) -eq 'EF-BB-BF') 'BOM'
 $t=$null;$e=$null;[void][Management.Automation.Language.Parser]::ParseFile($SourceScript,[ref]$t,[ref]$e);Assert ($e.Count -eq 0) 'parse'
}
Run 'WhatIf no log or COM' {
 $calls=$global:ComCalls; $log=Join-Path $root 'logs\run.log'
 Invoke-Conversion $file @{WhatIf=$true;LogPath=$log}
 Assert ($script:Code -eq 0) 'exit'; Assert (-not [IO.Directory]::Exists((Join-Path $root 'logs'))) 'log directory'
 Assert ($global:ComCalls -eq $calls) 'COM'
}
Run 'Log collision preserves input' {
 Invoke-Conversion $file @{WhatIf=$true;LogPath=$file}
 Assert ($script:Code -eq 2) 'exit'; Assert ([IO.File]::ReadAllText($file) -eq 'original') 'input preserved'
}
Run 'Relative paths and literal brackets' {
 $bracket=Join-Path $root '[sample].hwp';[IO.File]::WriteAllText($bracket,'original')
 Push-Location $root
 try {Invoke-Conversion '.\[sample].hwp' @{WhatIf=$true};Assert ($script:Code -eq 0) 'relative path'} finally {Pop-Location}
}
Run 'Invalid path and invalid log parent' {
 Invoke-Conversion 'bad|path' @{WhatIf=$true};Assert ($script:Code -eq 2) 'invalid path'
 Invoke-Conversion $file @{LogPath=(Join-Path $file 'log.txt')};Assert ($script:Code -eq 2) 'invalid log parent'
}
Run 'Confirm noninteractive cannot save' {
 $calls=$global:ComCalls
 Invoke-Conversion $file @{Confirm=$true}
 Assert (-not [IO.File]::Exists($dest)) 'saved before confirmation';Assert ($calls -eq $global:ComCalls) 'COM before confirmation'
}
Run 'New conversion and visible window' {
 Invoke-Conversion $file @{ShowWindow=$true}
 Assert ($script:Code -eq 0) ('exit: '+($script:Output -join ' '));Assert ($script:Result.Converted -eq 1) 'converted count'
 Assert ($global:Window.Visible) 'visible';Assert ([IO.File]::ReadAllText($dest) -eq 'converted') 'content'
}
Run 'Existing Skip avoids COM' {
 $calls=$global:ComCalls;Invoke-Conversion $file
 Assert ($script:Code -eq 0 -and $script:Result.SkippedExists -eq 1) 'skip';Assert ($calls -eq $global:ComCalls) 'COM'
}
Run 'Failed overwrite preserves existing result' {
 [IO.File]::WriteAllText($dest,'existing');$global:Scenario='savefail'
 Invoke-Conversion $file @{IfExists='Overwrite'}
 Assert ($script:Code -eq 1) 'failure exit';Assert ([IO.File]::ReadAllText($dest) -eq 'existing') 'existing preserved'
 Assert (@(Get-ChildItem -LiteralPath $root -Filter '.convert-hwp-*' -Force).Count -eq 0) 'temp cleanup'
}
Run 'Successful overwrite and hidden window' {
 Invoke-Conversion $file @{IfExists='Overwrite'}
 Assert ($script:Code -eq 0) ('overwrite: '+($script:Output -join ' '));Assert ([IO.File]::ReadAllText($dest) -eq 'converted') 'replaced'
 Assert (-not $global:Window.Visible) 'hidden'
}
Run 'Skip race preserves competing output' {
 [IO.File]::Delete($dest);$global:Scenario='race';Invoke-Conversion $file
 Assert ($script:Code -eq 0 -and $script:Result.SkippedExists -eq 1) 'race skip';Assert ([IO.File]::ReadAllText($dest) -eq 'external') 'external preserved'
}
Run 'Clear failure retains converted count' {
 $global:Scenario='clearfail';Invoke-Conversion $file @{IfExists='Overwrite'}
 Assert ($script:Code -eq 1 -and $script:Result.Converted -eq 1 -and $script:Result.Errors -eq 1) 'clear accounting'
}
Run 'Open failure is reported' {
 $global:Scenario='openfail';Invoke-Conversion $file @{IfExists='Overwrite'};Assert ($script:Code -eq 1) 'open fail'
}
Run 'Scan errors survive all exit branches' {
 function Get-ChildItem { [CmdletBinding()]param($LiteralPath,[switch]$File,[switch]$Force,$Filter,[switch]$Recurse) Write-Error 'scan failure'; if($global:ReturnFile){Get-Item -LiteralPath $file} }
 $global:ReturnFile=$false;Invoke-Conversion $root @{WhatIf=$true};Assert ($script:Code -eq 1) 'empty scan'
 $global:ReturnFile=$true;Invoke-Conversion $root @{WhatIf=$true};Assert ($script:Code -eq 1) 'whatif scan'
 Invoke-Conversion $root;Assert ($script:Code -eq 1) 'skip scan'
}
Run 'Hidden files and NoRecurse' {
 $dir=Join-Path $root 'scan';[void][IO.Directory]::CreateDirectory((Join-Path $dir 'sub'))
 $hidden=Join-Path $dir 'hidden.hwp';[IO.File]::WriteAllText($hidden,'source');[IO.File]::SetAttributes($hidden,[IO.FileAttributes]::Hidden)
 [IO.File]::WriteAllText((Join-Path $dir 'sub\child.hwp'),'source')
 Invoke-Conversion $dir @{WhatIf=$true};Assert ($script:Result.Total -eq 2) 'recursive hidden'
 Invoke-Conversion $dir @{WhatIf=$true;NoRecurse=$true};Assert ($script:Result.Total -eq 1) 'no recurse'
}
Run 'Other conversion modes' {
 foreach($mode in @('Hwp2Hwpx','Hwpx2Pdf')) {
  $inputPath=if($mode -eq 'Hwp2Hwpx'){$file}else{Join-Path $root 'one.hwpx'}
  $out=@(& $targetScript -Path $inputPath -Mode $mode -IfExists Overwrite -Confirm:$false *>&1)
  Assert ($LASTEXITCODE -eq 0) ($mode+': '+($out -join ' '))
 }
}
Run 'Log creation and scan error recording' {
 $log=Join-Path $root 'validlogs\run.log';Invoke-Conversion $file @{LogPath=$log}
 Assert ($script:Code -eq 0 -and [IO.File]::ReadAllText($log).Contains('SKIP-EXISTS')) 'log output'
}
Add-Type -TypeDefinition @"
using System;
using System.Threading;
public static class MutexFixture {
 public static Mutex Handle;
 public static Thread Worker;
 public static ManualResetEvent Ready = new ManualResetEvent(false);
 public static ManualResetEvent Done = new ManualResetEvent(false);
 public static void Start(string name, bool abandon) {
  Ready.Reset(); Done.Reset();
  Worker = new Thread(() => { Handle = new Mutex(false, name); Handle.WaitOne(); Ready.Set(); if (!abandon) {Done.WaitOne(); Handle.ReleaseMutex();} });
  Worker.IsBackground = true; Worker.Start(); Ready.WaitOne(); if(abandon) Worker.Join();
 }
 public static void Stop() {Done.Set(); Worker.Join(); Handle.Dispose();}
}
"@
$mutexName=[regex]::Match($source,"Local\\ConvertHwpTest_[a-f0-9]+").Value
Run 'Busy mutex returns environment error' {
 $calls=$global:ComCalls;[MutexFixture]::Start($mutexName,$false)
 try {Invoke-Conversion $file @{IfExists='Overwrite'};Assert ($script:Code -eq 4 -and $global:ComCalls -eq $calls) 'busy mutex'}
 finally {[MutexFixture]::Stop()}
}
Run 'Abandoned mutex recovers and releases ownership' {
 [MutexFixture]::Start($mutexName,$true)
 try {Invoke-Conversion $file @{IfExists='Overwrite'};Assert ($script:Code -eq 0) ('abandoned mutex: '+($script:Output -join ' '))}
 finally {[MutexFixture]::Stop()}
 Invoke-Conversion $file @{IfExists='Overwrite'};Assert ($script:Code -eq 0) 'next run'
}
Run 'HWP input format override in both output modes' {
 foreach($mode in @('Hwp2Pdf','Hwp2Hwpx')) {
  Invoke-Conversion $file @{Mode=$mode;HwpFormatName='HWPML2X';IfExists='Overwrite'}
  Assert ($script:Code -eq 0 -and $global:LastOpenFormat -eq 'HWPML2X') 'format override'
 }
}
Run 'Default HWP input format remains HWP' {
 Invoke-Conversion $file @{IfExists='Overwrite'}
 Assert ($script:Code -eq 0 -and $global:LastOpenFormat -eq 'HWP') 'default format'
}
Run 'Default preserves source' {
 Assert ([IO.File]::ReadAllText($file) -eq 'original') 'default removed source'
}
Run 'DeleteSource success in all modes and literal brackets' {
 foreach($mode in @('Hwp2Pdf','Hwp2Hwpx','Hwpx2Pdf')) {
  $ext=if($mode -eq 'Hwpx2Pdf'){'.hwpx'}else{'.hwp'}
  $input=Join-Path $root ("delete[$mode]"+$ext);[IO.File]::WriteAllText($input,'original')
  Invoke-Conversion $input @{Mode=$mode;DeleteSource=$true}
  Assert ($script:Code -eq 0 -and $script:Result.Converted -eq 1 -and $script:Result.DeletedSource -eq 1) ('delete accounting: '+($script:Output -join ' '))
  Assert (-not [IO.File]::Exists($input)) 'source retained'
  $outputExt=if($mode -eq 'Hwp2Hwpx'){'.hwpx'}else{'.pdf'}
  Assert ([IO.File]::ReadAllText([IO.Path]::ChangeExtension($input,$outputExt)) -eq 'converted') 'output missing'
 }
}
Run 'DeleteSource skips existing and WhatIf' {
 $input=Join-Path $root 'delete-plan.hwp';[IO.File]::WriteAllText($input,'original')
 Invoke-Conversion $input @{DeleteSource=$true;WhatIf=$true}
 Assert ($script:Code -eq 0 -and [IO.File]::Exists($input)) 'WhatIf deleted'
 Assert (($script:Output -join ' ') -match 'WOULD-DELETE') 'missing deletion plan'
 [IO.File]::WriteAllText([IO.Path]::ChangeExtension($input,'.pdf'),'existing')
 Invoke-Conversion $input @{DeleteSource=$true;WhatIf=$true}
 Assert (($script:Output -join ' ') -notmatch 'WOULD-DELETE') 'Skip plans deletion'
 Invoke-Conversion $input @{DeleteSource=$true}
 Assert ($script:Result.SkippedExists -eq 1 -and $script:Result.DeletedSource -eq 0 -and [IO.File]::Exists($input)) 'Skip deleted'
}
Run 'DeleteSource retains failed conversions and clear failures' {
 foreach($scenario in @('openfail','savefail','empty','clearfail')) {
  $input=Join-Path $root ("delete-fail-$scenario.hwp");[IO.File]::WriteAllText($input,'original')
  $global:Scenario=$scenario
  Invoke-Conversion $input @{DeleteSource=$true}
  Assert ($script:Code -eq 1 -and $script:Result.DeletedSource -eq 0) "$scenario accounting"
  Assert ([IO.File]::ReadAllText($input) -eq 'original') "$scenario removed original"
 }
}
Run 'DeleteSource retains race skip' {
 $input=Join-Path $root 'delete-race.hwp';[IO.File]::WriteAllText($input,'original')
 $global:FinalPath=[IO.Path]::ChangeExtension($input,'.pdf');$global:Scenario='race'
 Invoke-Conversion $input @{DeleteSource=$true}
 Assert ($script:Code -eq 0 -and $script:Result.SkippedExists -eq 1 -and [IO.File]::Exists($input)) 'race deleted original'
}
Run 'DeleteSource detects modified source' {
 $input=Join-Path $root 'delete-changed.hwp';[IO.File]::WriteAllText($input,'original')
 $global:Scenario='sourcechanged';Invoke-Conversion $input @{DeleteSource=$true}
 Assert ($script:Code -eq 1 -and $script:Result.Converted -eq 1 -and $script:Result.DeletedSource -eq 0) 'changed accounting'
 Assert ([IO.File]::ReadAllText($input) -eq 'changed') 'changed source deleted'
}
Run 'DeleteSource deletion failure keeps result' {
 $input=Join-Path $root 'delete-readonly.hwp';[IO.File]::WriteAllText($input,'original')
 $global:Scenario='readonly'
 try {
  Invoke-Conversion $input @{DeleteSource=$true}
  Assert ($script:Code -eq 1 -and $script:Result.Converted -eq 1 -and $script:Result.DeletedSource -eq 0) 'delete failure accounting'
  Assert ([IO.File]::ReadAllText($input) -eq 'original') 'readonly source lost'
  Assert ([IO.File]::ReadAllText([IO.Path]::ChangeExtension($input,'.pdf')) -eq 'converted') 'result lost'
 } finally { [IO.File]::SetAttributes($input,[IO.FileAttributes]::Normal) }
}
Run 'DeleteSource after successful overwrite' {
 $input=Join-Path $root 'delete-overwrite.hwp';[IO.File]::WriteAllText($input,'original')
 [IO.File]::WriteAllText([IO.Path]::ChangeExtension($input,'.pdf'),'existing')
 Invoke-Conversion $input @{DeleteSource=$true;IfExists='Overwrite'}
 Assert ($script:Code -eq 0 -and $script:Result.DeletedSource -eq 1 -and -not [IO.File]::Exists($input)) 'overwrite did not delete'
 Assert ([IO.File]::ReadAllText([IO.Path]::ChangeExtension($input,'.pdf')) -eq 'converted') 'overwrite failed'
}
Run 'DeleteSource honors declined deletion' {
 $input=Join-Path $root 'delete-declined.hwp';[IO.File]::WriteAllText($input,'original')
 $originalTarget=$targetScript
 $targetScript=Join-Path $root 'declined-delete.ps1'
 $modified=$source.Replace('$PSCmdlet.ShouldProcess($item.Source, ''변환 완료 원본 영구 삭제'')','$false')
 Assert ($modified -ne $source) 'deletion gate injection missing'
 [IO.File]::WriteAllText($targetScript,$modified,[Text.UTF8Encoding]::new($true))
 try {
  Invoke-Conversion $input @{DeleteSource=$true}
  Assert ($script:Code -eq 0 -and $script:Result.Converted -eq 1 -and $script:Result.SkippedDeclined -eq 1) 'decline accounting'
  Assert ([IO.File]::Exists($input) -and $script:Result.DeletedSource -eq 0) 'declined deletion ignored'
 } finally { $targetScript=$originalTarget }
}
Run 'Automatic HWPML mixed input formats' {
 $xml=Join-Path $root 'automatic.hwp';[IO.File]::WriteAllText($xml,'<?xml version="1.0"?><!DOCTYPE HWPML [<!ENTITY nbsp "&#160;">]><HWPML Version="2.1"><HEAD/></HWPML>')
 foreach($mode in @('Hwp2Pdf','Hwp2Hwpx')) {
  Invoke-Conversion $xml @{Mode=$mode;IfExists='Overwrite'}
  Assert ($script:Code -eq 0 -and $global:LastOpenFormat -eq 'HWPML2X') 'auto format'
 }
 Invoke-Conversion $xml @{HwpFormatName='HWP';IfExists='Overwrite'}
 Assert ($global:LastOpenFormat -eq 'HWP') 'explicit override ignored'
}
Run 'XML detection does not load external DTD' {
 $xml=Join-Path $root 'external-dtd.hwp';[IO.File]::WriteAllText($xml,'<!DOCTYPE HWPML SYSTEM "file:///does-not-exist.dtd"><HWPML Version="2.1"/>')
 Invoke-Conversion $xml
 Assert ($script:Code -eq 0 -and $global:LastOpenFormat -eq 'HWPML2X') 'external DTD read'
}
Run 'Ordinary XML retains default format' {
 $xml=Join-Path $root 'other-xml.hwp';[IO.File]::WriteAllText($xml,'<OTHER><HWPML Version="2.1"/></OTHER>')
 Invoke-Conversion $xml
 Assert ($script:Code -eq 0 -and $global:LastOpenFormat -eq 'HWP') 'nested tag misclassified'
}
Run 'Password prompt suppressed by default and explicitly enabled' {
 Invoke-Conversion $file @{IfExists='Overwrite'}
 Assert ($global:LastOpenArgs -match 'suspendpassword:true') 'default password prompt'
 Invoke-Conversion $file @{IfExists='Overwrite';PromptForPassword=$true}
 Assert ($global:LastOpenArgs -match 'suspendpassword:false') 'explicit password prompt'
}
Run 'Encrypted HWP skips without COM and preserves source with DeleteSource' {
 $enc=Join-Path $root 'encrypted.hwp';[IO.File]::Copy((Join-Path $PSScriptRoot 'encrypted-header-fixture.hwp'),$enc)
 $calls=$global:ComCalls
 Invoke-Conversion $enc @{DeleteSource=$true}
 Assert ($script:Code -eq 0 -and $script:Result.SkippedEncrypted -eq 1 -and $script:Result.Errors -eq 0) 'Encrypted skip accounting'
 Assert ($global:ComCalls -eq $calls -and [IO.File]::Exists($enc) -and $script:Result.DeletedSource -eq 0) 'Encrypted source modified or COM opened'
 Invoke-Conversion @($enc,$file) @{IfExists='Overwrite'}
 Assert ($script:Result.SkippedEncrypted -eq 1 -and $script:Result.Converted -eq 1 -and $script:Code -eq 0) 'Mixed batch did not continue'
}
Run 'Explicit password prompt bypasses skip and shows window' {
 $enc=Join-Path $root 'encrypted.hwp'
 Invoke-Conversion $enc @{PromptForPassword=$true}
 Assert ($script:Code -eq 0 -and $script:Result.SkippedEncrypted -eq 0 -and $script:Result.Converted -eq 1) 'Explicit prompt skipped'
 Assert ($global:LastOpenArgs -match 'suspendpassword:false' -and $global:Window.Visible) 'Password window not enabled'
}
Run 'Encrypted HWPX manifest skips before COM' {
 Add-Type -AssemblyName System.IO.Compression
 $enc=Join-Path $root 'encrypted-package.hwpx';$stream=[IO.File]::Create($enc)
 $zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create)
 try {$entry=$zip.CreateEntry('META-INF/manifest.xml');$writer=[IO.StreamWriter]::new($entry.Open());try{$writer.Write('<manifest xmlns="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><file-entry><encryption-data/></file-entry></manifest>')}finally{$writer.Dispose()}}finally{$zip.Dispose();$stream.Dispose()}
 $calls=$global:ComCalls;Invoke-Conversion $enc @{Mode='Hwpx2Pdf';DeleteSource=$true}
 Assert ($script:Code -eq 0 -and $script:Result.SkippedEncrypted -eq 1 -and $global:ComCalls -eq $calls -and [IO.File]::Exists($enc)) ('HWPX encryption skip: '+($script:Output -join ' '))
}
Run 'Result keeps source modification time' {
 $stamp=[DateTime]::new(2020,1,2,3,4,5,[DateTimeKind]::Utc)
 foreach($mode in @('Hwp2Pdf','Hwp2Hwpx','Hwpx2Pdf')) {
  $ext=if($mode -eq 'Hwpx2Pdf'){'.hwpx'}else{'.hwp'}
  $input=Join-Path $root ("mtime-$mode"+$ext);[IO.File]::WriteAllText($input,'original')
  [IO.File]::SetLastWriteTimeUtc($input,$stamp)
  $output=[IO.Path]::ChangeExtension($input,$(if($mode -eq 'Hwp2Hwpx'){'.hwpx'}else{'.pdf'}))
  Invoke-Conversion $input @{Mode=$mode}
  Assert ($script:Code -eq 0 -and [IO.File]::GetLastWriteTimeUtc($output) -eq $stamp) ("$mode new mtime: "+($script:Output -join ' '))
  Invoke-Conversion $input @{Mode=$mode;IfExists='Overwrite'}
  Assert ($script:Code -eq 0 -and [IO.File]::GetLastWriteTimeUtc($output) -eq $stamp) "$mode overwrite mtime"
  Assert ([IO.File]::GetLastWriteTimeUtc($input) -eq $stamp) "$mode source mtime changed"
 }
}
Run 'Modification time failure retains source' {
 $input=Join-Path $root 'mtime-fail.hwp';[IO.File]::WriteAllText($input,'original')
 $originalTarget=$targetScript
 $targetScript=Join-Path $root 'mtime-fail.ps1'
 $modified=$source.Replace('[IO.File]::SetLastWriteTimeUtc($item.Target, $sourceWriteTime)','throw ''injected time failure''')
 Assert ($modified -ne $source) 'time injection missing'
 [IO.File]::WriteAllText($targetScript,$modified,[Text.UTF8Encoding]::new($true))
 try {
  Invoke-Conversion $input @{DeleteSource=$true}
  Assert ($script:Code -eq 1 -and $script:Result.Converted -eq 1 -and $script:Result.Errors -eq 1 -and $script:Result.DeletedSource -eq 0) ('time failure accounting: '+($script:Output -join ' '))
  Assert ([IO.File]::ReadAllText($input) -eq 'original') 'source deleted after time failure'
 } finally { $targetScript=$originalTarget }
}
"ENGINE=$($PSVersionTable.PSVersion); PASSED=$script:Passed; ROOT=$root"