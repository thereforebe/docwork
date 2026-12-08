param([string]$SourceScript,[string]$Root,[string]$Stage)
$ErrorActionPreference='Stop'
$global:TimeoutStage=$Stage;$global:TimeoutRoot=$Root
function Get-CimInstance {return $null}
function Block-At([string]$stage){if($stage -eq $global:TimeoutStage){[IO.File]::WriteAllText((Join-Path $global:TimeoutRoot 'blocked.txt'),$stage);while($true){Start-Sleep -Seconds 1}}}
function New-Object {
 param($ComObject)
 Block-At 'Create'
 $w=[pscustomobject]@{};$w | Add-Member ScriptMethod Item {param($i) return [pscustomobject]@{Visible=$false}}
 $h=[pscustomobject]@{XHwpWindows=$w}
 $h | Add-Member ScriptMethod RegisterModule {param($a,$b) Block-At 'Register';return $true}
 $h | Add-Member ScriptMethod Open {param($a,$b,$c) Block-At 'Open';return $true}
 $h | Add-Member ScriptMethod SaveAs {param($a,$b,$c) [IO.File]::WriteAllText($a,'partial');Block-At 'Save';[IO.File]::WriteAllText($a,'converted');return $true}
 $h | Add-Member ScriptMethod Clear {param($a) Block-At 'Clear'}
 $h | Add-Member ScriptMethod Quit {Block-At 'Quit'}
 return $h
}
& $SourceScript -Path (Join-Path $Root 'input.hwp') -Mode Hwp2Pdf -IfExists Overwrite -Confirm:$false
'FINISHED'