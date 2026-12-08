param([string]$TargetScript)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\output\hwp-convert'))) ('fixtures-'+$PSVersionTable.PSEdition)
[void][IO.Directory]::CreateDirectory($root)
[void][IO.Directory]::CreateDirectory((Join-Path $root 'sub'))
[IO.File]::WriteAllText((Join-Path $root 'one.hwp'),'source'); if (Test-Path (Join-Path $root 'one.pdf')) { Remove-Item -LiteralPath (Join-Path $root 'one.pdf') }
[IO.File]::WriteAllText((Join-Path $root 'sub\two.hwp'),'source')
[IO.File]::WriteAllText((Join-Path $root 'three.hwpx'),'source')
function Get-CimInstance { return $null }
function New-Object {
 param($ComObject)
 $obj=[pscustomobject]@{ XHwpWindows=$null }
 $obj | Add-Member ScriptMethod RegisterModule { param($a,$b) return $true }
 $obj | Add-Member ScriptMethod Open { param($a,$b,$c) return $true }
 $obj | Add-Member ScriptMethod SaveAs { param($a,$b,$c) [IO.File]::WriteAllText($a,'mock-converted'); return $true }
 $obj | Add-Member ScriptMethod Clear { param($a) }
 $obj | Add-Member ScriptMethod Quit { }
 return $obj
}
function RunCase {
 param($Name,[scriptblock]$Body)
 "=== $Name ==="
 try { & $Body } catch { "CAUGHT: $($_.Exception.Message)"; $_.ScriptStackTrace }
}
$t=$null;$e=$null
[void][Management.Automation.Language.Parser]::ParseFile($TargetScript,[ref]$t,[ref]$e)
"ENGINE=$($PSVersionTable.PSVersion); PARSE_ERRORS=$($e.Count)"
RunCase 'Recursive WhatIf' { & $TargetScript -Path $root -Mode Hwp2Pdf -WhatIf }
RunCase 'NoRecurse WhatIf' { & $TargetScript -Path $root -Mode Hwp2Pdf -NoRecurse -WhatIf }
RunCase 'Log writes during WhatIf' {
 $log=Join-Path $root 'newlog\run.log'
 & $TargetScript -Path (Join-Path $root 'one.hwp') -Mode Hwp2Pdf -WhatIf -LogPath $log
 "LOG_EXISTS=$([IO.File]::Exists($log))"
}
RunCase 'Relative path after Set-Location' {
 Push-Location $root
 try { & $TargetScript -Path '.\one.hwp' -Mode Hwp2Pdf -WhatIf; "EXIT=$LASTEXITCODE" } finally { Pop-Location }
}
RunCase 'Confirm ignored with mock COM' {
 & $TargetScript -Path (Join-Path $root 'one.hwp') -Mode Hwp2Pdf -Confirm -ShowWindow
 "TARGET_EXISTS=$([IO.File]::Exists((Join-Path $root 'one.pdf'))); EXIT=$LASTEXITCODE"
}
RunCase 'Invalid path syntax' { & $TargetScript -Path 'bad|path' -Mode Hwp2Pdf -WhatIf; "EXIT=$LASTEXITCODE" }
RunCase 'Enumeration failure no files' {
 function Get-ChildItem { [CmdletBinding()]param($LiteralPath,[switch]$File,$Filter,[switch]$Recurse) Write-Error 'injected enumeration failure' }
 & $TargetScript -Path $root -Mode Hwp2Pdf -WhatIf
 "EXIT=$LASTEXITCODE"
}
RunCase 'Enumeration failure with files' {
 function Get-ChildItem { [CmdletBinding()]param($LiteralPath,[switch]$File,$Filter,[switch]$Recurse) Write-Error 'injected enumeration failure'; Get-Item -LiteralPath (Join-Path $root 'one.hwp') }
 & $TargetScript -Path $root -Mode Hwp2Pdf -WhatIf
 "WHATIF_EXIT=$LASTEXITCODE"
 & $TargetScript -Path $root -Mode Hwp2Pdf
 "ALL_SKIP_EXIT=$LASTEXITCODE"
}
RunCase 'Mock conversion without Confirm' {
 & $TargetScript -Path (Join-Path $root 'sub\two.hwp') -Mode Hwp2Pdf -ShowWindow -Confirm:$false -IfExists Overwrite
 "CONVERSION_EXIT=$LASTEXITCODE"
}
RunCase 'LogPath collides with source in WhatIf' {
 $file=Join-Path $root 'collision.hwp'
 [IO.File]::WriteAllText($file,'original')
 & $TargetScript -Path $file -Mode Hwp2Pdf -WhatIf -LogPath $file
 "SOURCE_CHANGED=$([IO.File]::ReadAllText($file) -ne 'original')"
}