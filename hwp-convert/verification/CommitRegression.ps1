param([string]$SourceScript)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\output\hwp-convert'))) ('commit-'+$PSVersionTable.PSEdition+'-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($SourceScript,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Parse errors'}
$fn=$ast.Find({param($a) $a -is [Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq 'Invoke-FileCommit'},$false)
Invoke-Expression $fn.Extent.Text
$script:Retries=0
function Write-Log {param($action,$path,$detail) if($action -eq 'RETRY-COMMIT'){$script:Retries++}}
function Assert($b,$m){if(-not $b){throw $m}}
Add-Type @'
using System;
using System.IO;
using System.Threading;
public static class CommitLock {
 public static Thread Hold(string path, int milliseconds, string raceTarget) {
  var ready = new ManualResetEvent(false);
  Exception failure = null;
  var thread = new Thread(() => {
   try {
    using(var f = new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)) {
     ready.Set();
     if(!String.IsNullOrEmpty(raceTarget)) { Thread.Sleep(250); File.WriteAllText(raceTarget,"external"); Thread.Sleep(milliseconds-250); }
     else Thread.Sleep(milliseconds);
    }
   } catch(Exception e) { failure=e; ready.Set(); }
  });
  thread.Start();ready.WaitOne();
  if(failure != null) throw failure;
  return thread;
 }
}
'@
$passed=0
foreach($overwrite in @($false,$true)){
 $temp=Join-Path $root ('temp-'+$overwrite);$target=Join-Path $root ('target-'+$overwrite)
 [IO.File]::WriteAllText($temp,'new');if($overwrite){[IO.File]::WriteAllText($target,'old')}
 $thread=[CommitLock]::Hold($temp,650,$null);$script:Retries=0
 try{Assert (Invoke-FileCommit $temp $target $overwrite) 'Commit failed'}finally{$thread.Join()}
 Assert ($script:Retries -gt 0 -and [IO.File]::ReadAllText($target) -eq 'new') 'Transient lock not retried'
 $passed++
}
$temp=Join-Path $root 'persistent-temp';$target=Join-Path $root 'persistent-target'
[IO.File]::WriteAllText($temp,'new');[IO.File]::WriteAllText($target,'old')
$lock=[IO.File]::Open($target,'Open','Read','Read');$script:Retries=0;$failed=$false
try{try{[void](Invoke-FileCommit $temp $target $true)}catch{$failed=$true}}finally{$lock.Dispose()}
Assert ($failed -and $script:Retries -eq 4) 'Persistent lock must stop after four retries'
Assert ([IO.File]::ReadAllText($target) -eq 'old' -and [IO.File]::ReadAllText($temp) -eq 'new') 'Persistent failure destroyed data';$passed++
$temp=Join-Path $root 'race-temp';$target=Join-Path $root 'race-target';[IO.File]::WriteAllText($temp,'new')
$thread=[CommitLock]::Hold($temp,650,$target)
try{Assert (-not (Invoke-FileCommit $temp $target $false)) 'Race must skip'}finally{$thread.Join()}
Assert ([IO.File]::ReadAllText($target) -eq 'external') 'Race overwrote external output';$passed++
$temp=Join-Path $root 'invalid-temp';[IO.File]::WriteAllText($temp,'new');$script:Retries=0;$failed=$false
try{[void](Invoke-FileCommit $temp (Join-Path $root 'missing\target') $false)}catch{$failed=$true}
Assert ($failed -and $script:Retries -eq 0 -and [IO.File]::Exists($temp)) 'Nonsharing failure retried or lost data';$passed++
"ENGINE=$($PSVersionTable.PSVersion) PASSED=$passed ROOT=$root"
