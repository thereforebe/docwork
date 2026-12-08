#Requires -Version 5.1
<#
.SYNOPSIS
    현재 Windows 사용자에게 공식 한/글 파일 경로 보안 모듈을 등록하고 COM 적용을 검증한다.
.DESCRIPTION
    Windows 탐색기 또는 일반 PowerShell에서 실행한다. 관리자 권한은 필요하지 않다.
    Codex 등 분리된 환경의 HKCU는 실제 한/글의 HKCU와 다를 수 있다.
    DLL은 복사하거나 다운로드하지 않는다. 등록 후 DLL을 이동하거나 삭제하지 말 것.
    기본 DLL은 사용자가 승인한 미서명 공식 예제이며 모든 파일 경로를 허용한다.
    기존 값이 다르면 변경 전에 JSON으로 원본 값과 종류를 백업한다.
    COM 검증 실패 시 등록값은 유지하고 종료 코드 2를 반환한다. 백업 경로를 확인할 것.
    COM 호출의 시간 제한은 없다. 열린 사용자 문서를 보호하기 위해 기존 한/글이 있으면 Quit하지 않는다.
.PARAMETER VerifyOnly
    등록값을 변경하지 않고 현재 경로 및 COM 적용만 확인한다.
.EXAMPLE
    .\Register-HwpSecurityModule.ps1
.EXAMPLE
    .\Register-HwpSecurityModule.ps1 -WhatIf
.EXAMPLE
    .\Register-HwpSecurityModule.ps1 -VerifyOnly
.NOTES
    종료 코드: 0=검증 성공 또는 WhatIf/승인 거절, 1=파일·등록 오류, 2=COM 검증 실패.
#>
[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='Medium')]
param(
    [string]$DllPath,
    [string]$BackupDirectory,
    [switch]$VerifyOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$moduleName='FilePathCheckerModuleExample'
$keyPath='Software\HNC\HwpAutomation\Modules'
$expectedHash='9AC5B97C47AC8AED1E8BCA27A3EEF39411361D8F68C262509F0C40A8F9D21BB6'
$backupFile=$null
$changed=$false
$hwp=$null
$phase='Registration'
try {
    if(-not $PSBoundParameters.ContainsKey('DllPath')){$DllPath=Join-Path (Split-Path $PSScriptRoot -Parent) 'tools\HancomSecurityModule\FilePathCheckerModuleExample.dll'}
    if(-not $PSBoundParameters.ContainsKey('BackupDirectory')){$BackupDirectory=Join-Path (Split-Path $PSScriptRoot -Parent) 'output\hancom-security\registration-backups'}
    if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT){throw 'Windows에서 실행해야 합니다.'}
    if([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA'){throw 'powershell.exe -STA 또는 pwsh -STA로 실행하세요.'}
    $dll=Get-Item -LiteralPath $DllPath
    if($dll.PSIsContainer -or $dll.PSProvider.Name -ne 'FileSystem'){throw 'DLL 파일 경로가 필요합니다.'}
    $resolvedDll=$dll.FullName
    $hashAlgorithm=[Security.Cryptography.SHA256]::Create()
    $dllStream=[IO.File]::OpenRead($resolvedDll)
    try {$actualHash=[BitConverter]::ToString($hashAlgorithm.ComputeHash($dllStream)).Replace('-','')} finally {$dllStream.Dispose();$hashAlgorithm.Dispose()}
    if($actualHash -ne $expectedHash){throw '승인된 공식 DLL과 SHA-256이 다릅니다. 등록을 중단합니다.'}
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    $sid=$identity.User.Value
    $user=$identity.Name
    $identity.Dispose()
    $old=[ordered]@{User=$user;SID=$sid;Key=('HKCU\'+$keyPath);Name=$moduleName;KeyExisted=$false;ValueExisted=$false;Kind=$null;Value=$null}
    $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($keyPath)
    try {
        if($key){
            $old.KeyExisted=$true
            $old.ValueExisted=$key.GetValueNames() -contains $moduleName
            if($old.ValueExisted){
                $old.Kind=[string]$key.GetValueKind($moduleName)
                $old.Value=$key.GetValue($moduleName,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            }
        }
    } finally {if($key){$key.Dispose()}}
    $matches=$old.ValueExisted -and $old.Kind -eq 'String' -and $old.Value -eq $resolvedDll
    if($VerifyOnly -and -not $matches){throw '현재 사용자 등록값이 DLL 경로와 일치하지 않습니다.'}
    $action=if($VerifyOnly -or $matches){'현재 등록값과 한/글 COM 적용 검증'}else{'기존 값 백업, 보안 모듈 등록 및 한/글 COM 적용 검증'}
    if(-not $PSCmdlet.ShouldProcess("$user : HKCU\$keyPath\$moduleName",$action)){return}
    if(-not $VerifyOnly -and -not $matches){
        $backupRoot=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupDirectory)
        [void][IO.Directory]::CreateDirectory($backupRoot)
        $backupFile=Join-Path $backupRoot ('registry-'+(Get-Date -Format yyyyMMdd-HHmmss)+'-'+[guid]::NewGuid().ToString('N')+'.json')
        [IO.File]::WriteAllText($backupFile,($old | ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($true))
        Write-Host "기존 값 백업: $backupFile"
        $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($keyPath)
        try {
            $key.SetValue($moduleName,$resolvedDll,[Microsoft.Win32.RegistryValueKind]::String)
            if($key.GetValue($moduleName) -ne $resolvedDll){throw '등록값 읽기 검증 실패'}
            $changed=$true
        } finally {if($key){$key.Dispose()}}
    }
    $phase='COM'
    $existingHwp=@(Get-Process -Name Hwp -ErrorAction SilentlyContinue)
    $hwp=New-Object -ComObject HWPFrame.HwpObject
    if(-not $hwp.RegisterModule('FilePathCheckDLL',$moduleName)){
        throw 'RegisterModule=False. Windows 탐색기에서 실행하세요. 분리된 환경의 HKCU에만 등록됐을 수 있습니다.'
    }
    [pscustomobject]@{Status='Verified';User=$user;RegistryChanged=$changed;DllPath=$resolvedDll;RegisterModule=$true;BackupFile=$backupFile;HwpVersion=[string]$hwp.Version}
} catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    if($backupFile){Write-Warning "기존 값 백업: $backupFile"}
    if($phase -eq 'COM'){exit 2}else{exit 1}
} finally {
    if($hwp){
        if($existingHwp.Count -eq 0){try{$hwp.Quit()}catch{Write-Warning "검사용 한/글 종료 실패: $($_.Exception.Message)"}}
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($hwp)
    }
}