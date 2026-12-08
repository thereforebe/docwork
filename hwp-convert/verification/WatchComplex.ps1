param([string]$Engine,[string]$Script,[string]$Root,[int]$Seconds=300,[string]$Label='prepare',[string]$SourceScript='')
$ErrorActionPreference='Stop'
$args=@('-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',('"'+$Script+'"'),'-Root',('"'+$Root+'"'))
if($SourceScript){$args+=@('-SourceScript',('"'+$SourceScript+'"'),'-Label',$Label)}
$p=Start-Process $Engine -WindowStyle Hidden -ArgumentList $args -PassThru -RedirectStandardOutput (Join-Path $Root ($Label+'-stdout.log')) -RedirectStandardError (Join-Path $Root ($Label+'-stderr.log'))
try {
 $done=$p.WaitForExit($Seconds*1000)
 if(-not $done){$p.Kill();$p.WaitForExit()}
 $result=[pscustomobject]@{Label=$Label;TimedOut=(-not $done);Exit=$p.ExitCode;DriverPid=$p.Id}
 $result | ConvertTo-Json | Set-Content (Join-Path $Root ($Label+'-process.json')) -Encoding UTF8
 $result
 if(-not $done -or $p.ExitCode -ne 0){throw 'Quality phase failed; inspect stderr. Only driver stopped; Hwp not forcibly stopped.'}
}finally{$p.Dispose()}