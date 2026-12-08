param([Parameter(Mandatory)][string]$SourceScript)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\output\hwp-convert'))) ('expanded-'+$PSVersionTable.PSEdition+'-'+(Get-Date -Format yyyyMMdd-HHmmss)+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
[void][IO.Directory]::CreateDirectory($root)
$target=Join-Path $root 'Convert-Hwp.ps1'
[IO.File]::WriteAllText($target,[IO.File]::ReadAllText($SourceScript).Replace('Global\ConvertHwpPs1SingleInstance',('Local\ExpandedHwp_'+[guid]::NewGuid().ToString('N'))),[Text.UTF8Encoding]::new($true))
$cases=[Collections.Generic.List[object]]::new()
function Get-CimInstance {return $null}
function New-Object {
 param($ComObject)
 $global:Calls++
 if($global:Scenario -eq 'comthrow'){throw 'injected COM creation failure'}
 $windows=[pscustomobject]@{}
 $windows | Add-Member ScriptMethod Item {param($i) return [pscustomobject]@{Visible=$false}}
 $obj=[pscustomobject]@{XHwpWindows=$windows}
 $obj | Add-Member ScriptMethod RegisterModule {param($a,$b) if($global:Scenario -eq 'registerthrow'){throw 'register error'};return ($global:Scenario -ne 'registerfalse')}
 $obj | Add-Member ScriptMethod Open {
  param($a,$b,$c)
  $global:Opens++
  if($global:Scenario -eq 'openthrow'){throw 'open error'}
  if($global:Scenario -eq 'firstopenfail' -and $global:Opens -eq 1){return $false}
  return $true
 }
 $obj | Add-Member ScriptMethod SaveAs {
  param($a,$b,$c)
  $global:Saves++
  if($global:Scenario -eq 'lograce'){
   try{[IO.File]::Delete($global:ActiveLog)}catch{$global:LogReplaceBlocked=$true}
  }
  if($global:Scenario -eq 'missing'){return $true}
  $text=if($global:Scenario -eq 'zero'){''}else{'converted'}
  [IO.File]::WriteAllText($a,$text)
  if($global:Scenario -eq 'savethrow'){throw 'save error'}
  if($global:Scenario -eq 'savefalse'){return $false}
  if($global:Scenario -eq 'race'){[IO.File]::WriteAllText($global:Destination,'external')}
  return $true
 }
 $obj | Add-Member ScriptMethod Clear {param($a) $global:Clears++;if($global:Scenario -eq 'firstclearfail' -and $global:Clears -eq 1){throw 'clear error'}}
 $obj | Add-Member ScriptMethod Quit {$global:Quits++}
 return $obj
}
function Assert($condition,$message){if(-not $condition){throw $message}}
function Invoke-Test($paths,$extra=@{}) {
 $arguments=@{Path=$paths;Mode='Hwp2Pdf';Confirm=$false};foreach($key in $extra.Keys){$arguments[$key]=$extra[$key]}
 $script:Output=@();$script:Code=99;$script:Result=$null
 try {$script:Output=@(& $target @arguments *>&1);$script:Code=$LASTEXITCODE} catch {$script:Output+=($_ | Out-String)}
 $script:Result=@($script:Output | Where-Object {$_.PSObject.Properties['Converted']}) | Select-Object -Last 1
}
function Exit-Is($expected){Assert ($script:Code -eq $expected) ('exit expected '+$expected+', actual '+$script:Code+'; '+($script:Output -join ' '))}
function Preserved {Assert ([IO.File]::ReadAllText($file) -eq 'original') 'source changed'}
function No-Temps {Assert (@(Microsoft.PowerShell.Management\Get-ChildItem $dir -Force -Filter '.convert-hwp-*').Count -eq 0) 'temporary file remains'}
function Run($name,[scriptblock]$body) {
 $script:dir=Join-Path $root ('case-'+($cases.Count+1));[void][IO.Directory]::CreateDirectory($dir)
 $script:file=Join-Path $dir 'sample.hwp';$script:dest=Join-Path $dir 'sample.pdf';[IO.File]::WriteAllText($file,'original')
 $global:Destination=$dest;$global:Scenario='normal';$global:Calls=0;$global:Opens=0;$global:Saves=0;$global:Clears=0;$global:Quits=0
 $ok=$true;$reason=''
 try {& $body} catch {$ok=$false;$reason=$_.Exception.Message}
 $cases.Add([pscustomobject]@{Name=$name;Passed=$ok;Reason=$reason})
 "$ok $name $reason"
}
Run 'Empty directory returns zero summary' {$empty=Join-Path $dir 'empty';[void][IO.Directory]::CreateDirectory($empty);Invoke-Test $empty;Exit-Is 0;Assert ($Result.Total -eq 0) 'missing empty summary';Assert ($global:Calls -eq 0) 'COM used'}
Run 'Directory with only other extensions' {$other=Join-Path $dir 'other';[void][IO.Directory]::CreateDirectory($other);[IO.File]::WriteAllText((Join-Path $other 'a.txt'),'x');Invoke-Test $other;Exit-Is 0;Assert ($Result.Total -eq 0) 'total'}
Run 'Explicit wrong extension' {$p=Join-Path $dir 'note.txt';[IO.File]::WriteAllText($p,'x');Invoke-Test $p;Exit-Is 0;Assert ($Result.SkippedExt -eq 1) 'skip extension';Assert ($global:Calls -eq 0) 'COM'}
Run 'Overlapping file and directory inputs deduplicate' {Invoke-Test @($file,$dir,$file.ToUpperInvariant());Exit-Is 0;Assert ($Result.Total -eq 1 -and $Result.Converted -eq 1 -and $global:Opens -eq 1) 'duplicate conversion'}
Run 'Whitespace and brackets in actual file names' {$p=Join-Path $dir '한글 [test] space.hwp';[IO.File]::WriteAllText($p,'original');Invoke-Test $p;Exit-Is 0;Assert ([IO.File]::Exists([IO.Path]::ChangeExtension($p,'.pdf'))) 'output missing'}
Run 'Missing path fails before COM' {Invoke-Test (Join-Path $dir 'missing.hwp');Exit-Is 2;Assert ($global:Calls -eq 0) 'COM'}
Run 'Non filesystem path rejected' {Invoke-Test 'Env:\PATH';Exit-Is 2;Assert ($global:Calls -eq 0) 'COM'}
Run 'Wildcard path rejected' {Invoke-Test (Join-Path $dir '*.hwp');Exit-Is 2}
Run 'Zero byte saved file preserves previous output' {$global:Scenario='zero';[IO.File]::WriteAllText($dest,'old');Invoke-Test $file @{IfExists='Overwrite'};Exit-Is 1;Assert ([IO.File]::ReadAllText($dest) -eq 'old') 'old output changed';No-Temps;Preserved}
Run 'Missing saved file preserves previous output' {$global:Scenario='missing';[IO.File]::WriteAllText($dest,'old');Invoke-Test $file @{IfExists='Overwrite'};Exit-Is 1;Assert ([IO.File]::ReadAllText($dest) -eq 'old') 'old output changed';No-Temps}
Run 'Save exception cleans partial output' {$global:Scenario='savethrow';Invoke-Test $file;Exit-Is 1;Assert (-not [IO.File]::Exists($dest)) 'output created';No-Temps;Preserved}
Run 'Save false cleans partial output' {$global:Scenario='savefalse';Invoke-Test $file;Exit-Is 1;No-Temps;Preserved}
Run 'Open exception clears and reports' {$global:Scenario='openthrow';Invoke-Test $file;Exit-Is 1;Assert ($global:Clears -eq 1 -and $global:Saves -eq 0) 'cleanup';No-Temps}
Run 'First open failure continues to second file' {$global:Scenario='firstopenfail';[IO.File]::WriteAllText((Join-Path $dir 'second.hwp'),'original');Invoke-Test $dir;Exit-Is 1;Assert ($Result.Converted -eq 1 -and $Result.Errors -eq 1 -and $global:Opens -eq 2) 'batch did not continue'}
Run 'Clear failure creates new COM for next file' {$global:Scenario='firstclearfail';[IO.File]::WriteAllText((Join-Path $dir 'second.hwp'),'original');Invoke-Test $dir;Exit-Is 1;Assert ($Result.Converted -eq 2 -and $Result.Errors -eq 1 -and $global:Calls -eq 2) 'recovery counts';No-Temps}
Run 'COM creation failure is environment error' {$global:Scenario='comthrow';Invoke-Test $file;Exit-Is 4;Assert (-not [IO.File]::Exists($dest)) 'output';Preserved}
Run 'Module rejection warns without masking conversion' {$global:Scenario='registerfalse';Invoke-Test $file;Exit-Is 0;Assert (($Output -join ' ') -match '보안 모듈 미등록') 'warning missing'}
Run 'Module exception does not save' {$global:Scenario='registerthrow';Invoke-Test $file;Exit-Is 4;Assert ($global:Saves -eq 0) 'saved'}
Run 'Directory occupying output path preserved' {[void][IO.Directory]::CreateDirectory($dest);[IO.File]::WriteAllText((Join-Path $dest 'keep.txt'),'keep');Invoke-Test $file;Exit-Is 1;Assert ([IO.File]::ReadAllText((Join-Path $dest 'keep.txt')) -eq 'keep') 'directory changed';No-Temps}
Run 'Locked output preserves old content' {[IO.File]::WriteAllText($dest,'old');$lock=[IO.File]::Open($dest,'Open','ReadWrite','None');try{Invoke-Test $file @{IfExists='Overwrite'};Exit-Is 1}finally{$lock.Dispose()};Assert ([IO.File]::ReadAllText($dest) -eq 'old') 'old output changed';No-Temps}
Run 'Readonly output preserves old content' {[IO.File]::WriteAllText($dest,'old');[IO.File]::SetAttributes($dest,[IO.FileAttributes]::ReadOnly);try{Invoke-Test $file @{IfExists='Overwrite'};Exit-Is 1;Assert ([IO.File]::ReadAllText($dest) -eq 'old') 'old output changed';No-Temps}finally{[IO.File]::SetAttributes($dest,[IO.FileAttributes]::Normal)}}
Run 'Overwrite policy handles output created while saving' {$global:Scenario='race';Invoke-Test $file @{IfExists='Overwrite'};Exit-Is 0;Assert ([IO.File]::ReadAllText($dest) -eq 'converted') 'overwrite policy';No-Temps}
Run 'WhatIf with preexisting output preserves files and no log directory' {[IO.File]::WriteAllText($dest,'old');Invoke-Test $file @{IfExists='Overwrite';WhatIf=$true;LogPath=(Join-Path $dir 'logs\run.log')};Exit-Is 0;Assert ($global:Calls -eq 0) 'COM';Assert (-not [IO.Directory]::Exists((Join-Path $dir 'logs'))) 'log created';Assert ([IO.File]::ReadAllText($dest) -eq 'old') 'output changed';Preserved}
Run 'Locked log rejected before COM' {$log=Join-Path $dir 'run.log';[IO.File]::WriteAllText($log,'old');$lock=[IO.File]::Open($log,'Open','ReadWrite','None');try{Invoke-Test $file @{LogPath=$log};Exit-Is 2;Assert ($global:Calls -eq 0) 'COM'}finally{$lock.Dispose()}}
Run 'Log append keeps prior content' {$log=Join-Path $dir 'run.log';[IO.File]::WriteAllText($log,'prior');Invoke-Test $file @{LogPath=$log};Exit-Is 0;Assert ([IO.File]::ReadAllText($log).StartsWith('prior')) 'log truncated';Assert ([IO.File]::ReadAllText($log).Contains('CONVERTED')) 'conversion not logged'}
Run 'Document output cannot be a log path' {Invoke-Test $file @{LogPath=$dest};Exit-Is 2;Preserved}
Run 'Log default stream alias cannot modify input' {Invoke-Test $file @{LogPath=($file+'::$DATA')};Preserved;Exit-Is 2}
Run 'Log trailing dot alias cannot modify input' {Invoke-Test $file @{LogPath=($file+'.')};Preserved;Exit-Is 2}
Run 'Log hardlink alias cannot modify input' {$log=Join-Path $dir 'alias.log';[void](Microsoft.PowerShell.Management\New-Item -ItemType HardLink -Path $log -Target $file);Invoke-Test $file @{LogPath=$log};Preserved;Exit-Is 2}
Run 'Source default stream path rejected' {Invoke-Test ($file+'::$DATA');Exit-Is 2;Preserved}
Run 'Case insensitive input extension' {$p=Join-Path $dir 'UPPER.HWP';[IO.File]::WriteAllText($p,'x');Invoke-Test $p;Exit-Is 0;Assert ($Result.Converted -eq 1) 'extension case'}
Run 'Empty explicit format rejected before COM' {Invoke-Test $file @{PdfFormatName=''};Assert ($Code -ne 0) 'empty format accepted';Assert ($global:Calls -eq 0) 'COM'}
Run 'Log name cannot be replaced during conversion' {$global:Scenario='lograce';$global:ActiveLog=Join-Path $dir 'run.log';$global:LogReplaceBlocked=$false;Invoke-Test $file @{LogPath=$global:ActiveLog};Exit-Is 0;Assert $global:LogReplaceBlocked 'log replacement permitted';Preserved}
Run 'Log handle released after normal completion' {$log=Join-Path $dir 'run.log';Invoke-Test $file @{LogPath=$log};Exit-Is 0;$lock=[IO.File]::Open($log,'Open','ReadWrite','None');$lock.Dispose()}
Run 'Log handle released after environment failure' {$global:Scenario='comthrow';$log=Join-Path $dir 'run.log';Invoke-Test $file @{LogPath=$log};Exit-Is 4;$lock=[IO.File]::Open($log,'Open','ReadWrite','None');$lock.Dispose()}
Run 'Log handle released after per-file failure' {$global:Scenario='savefalse';$log=Join-Path $dir 'run.log';Invoke-Test $file @{LogPath=$log};Exit-Is 1;$lock=[IO.File]::Open($log,'Open','ReadWrite','None');$lock.Dispose()}
Run 'Unrelated hardlinked log rejected without changing data' {$original=Join-Path $dir 'old.log';$alias=Join-Path $dir 'alias.log';[IO.File]::WriteAllText($original,'keep');[void](Microsoft.PowerShell.Management\New-Item -ItemType HardLink -Path $alias -Target $original);Invoke-Test $file @{LogPath=$alias};Exit-Is 2;Assert ([IO.File]::ReadAllText($original) -eq 'keep') 'log link changed';Preserved}
Run 'Unreadable source prevents unsafe log initialization' {$log=Join-Path $dir 'run.log';$lock=[IO.File]::Open($file,'Open','ReadWrite','None');try{Invoke-Test $file @{LogPath=$log};Exit-Is 2;Assert ($global:Calls -eq 0) 'COM called'}finally{$lock.Dispose()};Preserved}
$cases | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $root 'results.json') -Encoding UTF8
$failed=@($cases | Where-Object {-not $_.Passed})
"ENGINE=$($PSVersionTable.PSVersion) TOTAL=$($cases.Count) FAILED=$($failed.Count) ROOT=$root"
if($failed.Count){exit 1}