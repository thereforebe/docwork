#Requires -Version 5.1
<#
.SYNOPSIS
    한/글(HWP) 자동화 API를 이용해 .hwp/.hwpx 파일을 .hwpx 또는 .pdf로 일괄 변환한다.

.DESCRIPTION
    지정한 파일 또는 디렉터리(하위 폴더 포함, 기본값) 안의 문서를 한컴오피스 자동화 API
    (HWPFrame.HwpObject)로 열어 다음 세 가지 방향 중 하나로 변환하고, 변환된 파일을
    원본과 동일한 폴더에 저장한다. 먼저 같은 폴더의 고유한 임시 파일로 저장하고,
    저장 결과를 확인한 후 최종 경로로 옮긴다. 덮어쓰기는 File.Replace로 처리한다.
    변환 결과의 수정 시간(LastWriteTime)은 변환 시작 시점의 원본 수정 시간으로 맞춘다.

      - Hwp2Hwpx : .hwp  -> .hwpx
      - Hwp2Pdf  : .hwp  -> .pdf
      - Hwpx2Pdf : .hwpx -> .pdf

    한/글 COM 자동화는 STA(Single-Threaded Apartment) 스레드가 필요하다. Windows PowerShell
    5.1(powershell.exe)의 콘솔 호스트와 PowerShell 7.x(pwsh.exe, 7.6 기준 실측)는 모두 기본이
    STA라 별도 옵션 없이 그대로 실행하면 된다. 다만 이 기본값은 호스트/버전/실행 방식에 따라
    달라질 수 있으므로(예: pwsh -mta 로 명시적으로 바꾸는 경우), 이 스크립트는 시작 시 현재
    스레드의 아파트먼트 상태를 직접 확인해 STA가 아니면 'pwsh -sta -File ...' 형태로 다시
    실행하라는 안내와 함께 종료한다(아래 종료 코드 4).

.PARAMETER Path
    변환할 파일 또는 디렉터리 경로(여러 개 지정 가능). 디렉터리를 지정하면 기본적으로
    숨김 파일과 폴더를 포함해 하위 폴더까지 재귀적으로 대상 확장자 파일을 찾는다. -NoRecurse로 최상위 폴더만 처리할 수 있다.

.PARAMETER Mode
    변환 방향. Hwp2Hwpx / Hwp2Pdf / Hwpx2Pdf 중 하나. 별칭 -To.

.PARAMETER NoRecurse
    디렉터리 지정 시 하위 폴더를 재귀적으로 탐색하지 않고 최상위 폴더만 처리한다.

.PARAMETER IfExists
    변환 대상 경로에 이미 파일이 있을 때의 동작. Skip(기본, 건너뜀) 또는 Overwrite(덮어씀).

.PARAMETER DeleteSource
    변환 결과를 최종 경로에 저장하고 문서를 정상 정리한 후 원본 파일을 삭제한다.
    기본값은 원본 보존. 기존 결과 때문에 건너뛴 파일이나 변환·정리 실패 파일은 삭제하지 않는다.
    변환 전후 원본의 SHA256을 비교하여 내용이 바뀐 경우에도 보존한다.
    결과 파일에 원본 수정 시간을 적용하지 못한 경우에도 보존한다.
    삭제는 휴지통을 거치지 않는다. -WhatIf에서는 계획만 표시하며 -Confirm으로 삭제도 확인할 수 있다.

.PARAMETER ShowWindow
    한/글 창을 화면에 표시한 채로 실행한다. 기본은 숨김 실행이지만, 보안 모듈이
    등록되어 있지 않은 환경에서는 창이 숨겨져 있어도 아래 .NOTES의 "파일 경로 보안 경고"
    모달 대화상자는 그대로 나타난다. 무엇이 떠 있는지 확인하려면 이 옵션을 사용할 것.

.PARAMETER LogPath
    수행 내역을 기록할 로그 파일 경로. UTF-8(BOM 없음)로 append 된다.
    -WhatIf에서는 로그도 쓰지 않는다. 문서 확장자(.hwp/.hwpx/.pdf), 하드링크,
    심볼릭 링크 파일 및 데이터 스트림 경로는 로그로 사용할 수 없다.
    로그 초기화 시 입력 문서를 읽기 모드로 열어 실제 파일 식별자를 대조한다.
    실행 중에는 로그 파일을 열어 두므로 다른 프로세스의 쓰기·교체·삭제를 허용하지 않는다.

.PARAMETER HwpxFormatName
    hwpx로 저장할 때 SaveAs에 넘길 Format 문자열. 한/글 버전에 따라 다를 수 있어 기본값
    "HWPX"가 동작하지 않으면 이 값을 교정한다.

.PARAMETER HwpFormatName
    .hwp 입력을 열 때 사용할 형식. 생략하면 HWPML 2.X XML 루트를 확인하여
    해당 파일만 HWPML2X로 열고, 나머지는 HWP로 연다. 명시한 값은 자동 감지보다 우선한다.

.PARAMETER PromptForPassword
    암호 입력 대화를 허용하며 한/글 창도 표시한다. 기본은 암호화가 확인된 문서를
    SKIP-ENCRYPTED로 건너뛰고 원본을 보존한다. 암호 여부를 확인할 수 없는 열기 실패는
    오류로 기록한다. HWP는 FileHeader 암호 비트, HWPX는 manifest의 암호화 메타데이터로 판별한다.
    HWPX 일부 배포용 문서도 암호화 메타데이터가 있으면 건너뛴다. 이 옵션은 COM 타임아웃이 아니다.

.PARAMETER PdfFormatName
    pdf로 저장할 때 SaveAs에 넘길 Format 문자열. 기본값은 "PDF".

.EXAMPLE
    .\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Pdf -WhatIf
    실제로 한/글을 실행하지 않고, 변환 대상 파일 목록만 미리 확인한다.

.EXAMPLE
    .\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Pdf -ShowWindow
    한/글 창을 띄운 채로 변환을 수행한다. 아래 .NOTES의 보안 경고 대화상자가 뜨면 자리를 지키고
    있다가 "모두 허용"을 눌러 주어야 나머지 파일이 이어서 처리된다.

.EXAMPLE
    .\Convert-Hwp.ps1 -Path .\work\report.hwp -Mode Hwp2Hwpx

.EXAMPLE
    .\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Hwpx -DeleteSource
    새로 변환에 성공한 .hwp 원본을 삭제한다. 이미 .hwpx가 있어 건너뛴 원본은 보존한다.

.NOTES
    종료 코드: 0 = 정상, 1 = 파일 변환/탐색/문서 정리/원본 삭제 오류, 2 = 인자/경로 오류,
               3 = 사용자 중단(Ctrl+C, 정확한 반환을 보장하지 않음), 4 = 실행 환경/사전조건 오류
               (STA 아님, 한/글 미설치·COM 미등록, 중복 실행)

    파일 경로 보안 모듈:
      RegisterModule("FilePathCheckDLL", "FilePathCheckerModuleExample")로 모듈을 적용한다.
      한/글이 실행되는 사용자의 HKCU\Software\HNC\HwpAutomation\Modules에 해당 값 이름과
      DLL 전체 경로가 등록되어 있어야 한다. 분리된 실행 환경에서는 계정명이 같아도 다른
      레지스트리를 볼 수 있으므로, 설치 확인은 실제 한/글 COM의 반환값으로 검증할 것.
      이 PC는 2026-09-13 Windows 탐색기에서 공식 예제 DLL을 직접 등록한 후 True를 확인했다.
      이 예제 모듈은 모든 파일 경로를 허용하며 사용자 승인에 따라 설치되었다.
      등록에 실패하면 -ShowWindow 여부와 무관하게 파일 접근 보안 대화상자가 나타날 수 있다.
      보안 모듈 적용 성공만으로 암호 입력 등 다른 대화상자나 모든 문서의 무인 변환을 보장하지 않는다.

    알려진 한계:
      - 특정 파일 처리 중 한/글이 응답 없음(hang) 상태가 되면 배치 전체가 멈출 수 있다.
        워치독/타임아웃은 구현되어 있지 않다. 위 보안 경고 대화상자를 아무도 누르지 않고 방치하는
        경우도 이 "행업"으로 보인다.
      - 이 스크립트의 중복 실행은 뮤텍스로 차단하지만, 사용자가 한/글을 직접 띄워 둔 상태에서
        실행하는 경우까지는 막지 못한다. 실행 전 한/글을 모두 종료해 둘 것을 권장한다.
      - Open/SaveAs에 사용하는 Format 문자열("HWP"/"HWPX"/"PDF")은 실제 환경(한/글 2022,
        12.0.0.4605)에서 그대로 동작함을 확인했다. 다른 버전에서는 -HwpxFormatName/
        -PdfFormatName으로 교정 가능하다.
      - 기본은 확인된 암호화 문서를 건너뛰고, 그 외 열기 실패만 오류로 집계한다. -PromptForPassword 사용 시
        사람이 응답할 때까지 멈출 수 있다. 다른 종류의 COM 무응답은 여전히 시간 제한이 없다.
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Low')]
param(
    [Parameter(Mandatory, Position = 0)] [string[]] $Path,
    [Parameter(Mandatory, Position = 1)]
    [ValidateSet('Hwp2Hwpx', 'Hwp2Pdf', 'Hwpx2Pdf')] [Alias('To')] [string] $Mode,
    [switch] $NoRecurse,
    [ValidateSet('Skip', 'Overwrite')] [string] $IfExists = 'Skip',
    [switch] $DeleteSource,
    [switch] $ShowWindow,
    [string] $LogPath,
    [ValidateNotNullOrEmpty()] [string] $HwpxFormatName = 'HWPX',
    [ValidateNotNullOrEmpty()] [string] $PdfFormatName = 'PDF',
    [ValidateNotNullOrEmpty()] [string] $HwpFormatName = 'HWP',
    [switch] $PromptForPassword
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$started = Get-Date
$script:Stats = [ordered]@{ Total = 0; Converted = 0; DeletedSource = 0; SkippedExists = 0; SkippedEncrypted = 0; SkippedExt = 0; SkippedDeclined = 0; Errors = 0 }
$script:Failures = [System.Collections.Generic.List[string]]::new()
$script:LogWriter = $null

function Exit-WithError {
    param([string] $Message, [int] $Code = 2)
    Write-Host "오류: $Message" -ForegroundColor Red
    exit $Code
}
function Get-FriendlyIoErrorMessage {
    param([System.Exception] $Exception)
    $msg = $Exception.Message
    while ($Exception.InnerException) { $Exception = $Exception.InnerException }
    if ($Exception -is [System.Runtime.InteropServices.COMException]) {
        $msg += (' (COM HRESULT 0x{0:X8})' -f $Exception.HResult)
    }
    elseif ($Exception -is [System.IO.PathTooLongException]) {
        $msg += ' (경로를 짧게 하거나 PowerShell 7을 사용하세요.)'
    }
    return $msg
}
function Get-HwpInputFormat {
    param([string] $Source, [string] $DefaultFormat)
    if ($DefaultFormat -ne 'HWP' -or $script:ExplicitHwpFormat) { return $DefaultFormat }
    # XML 루트만 검사한다. 외부 DTD/엔터티를 해석하거나 전체 문서를 메모리에 적재하지 않는다.
    $stream = [IO.File]::Open($Source, 'Open', 'Read', ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    $reader = $null
    try {
        $prefix = [byte[]]::new(4)
        $count = $stream.Read($prefix, 0, 4)
        $stream.Position = 0
        if ($count -eq 4 -and $prefix[0] -eq 0xD0 -and $prefix[1] -eq 0xCF) { return $DefaultFormat }
        $settings = [Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = [Xml.DtdProcessing]::Ignore
        $settings.XmlResolver = $null
        $settings.MaxCharactersInDocument = 65536
        $reader = [Xml.XmlReader]::Create($stream, $settings)
        try {
            [void]$reader.MoveToContent()
            if ($reader.LocalName -eq 'HWPML' -and $reader.GetAttribute('Version') -match '^2\.') { return 'HWPML2X' }
        }
        catch [Xml.XmlException] { } # XML이 아니거나 감지 한도를 넘으면 기존 HWP 필터에 맡긴다.
        return $DefaultFormat
    }
    finally { if ($reader) { $reader.Dispose() }; $stream.Dispose() }
}
function Test-EncryptedDocument {
    param([string] $Source)
    $stream = [IO.File]::Open($Source, 'Open', 'Read', ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    try {
        $prefix = [byte[]]::new(8)
        $n = $stream.Read($prefix, 0, 8)
        if ($n -eq 8 -and [BitConverter]::ToString($prefix) -eq 'D0-CF-11-E0-A1-B1-1A-E1') {
            if (-not ('HwpEncryptionHeader' -as [type])) {
                Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class HwpEncryptionHeader {
 [ComImport, Guid("0000000b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IStorage {
  void CreateStream([MarshalAs(UnmanagedType.LPWStr)] string name, uint mode, uint r1, uint r2, out IStream stream);
  void OpenStream([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr r1, uint mode, uint r2, out IStream stream);
 }
 [DllImport("ole32.dll", CharSet=CharSet.Unicode)]
 static extern int StgOpenStorage(string name, IntPtr priority, uint mode, IntPtr exclude, uint reserved, out IStorage storage);
 public static bool IsEncrypted(string path) {
  IStorage storage=null; IStream header=null; IntPtr count=IntPtr.Zero;
  try {
   if(StgOpenStorage(path,IntPtr.Zero,0x20,IntPtr.Zero,0,out storage)!=0) return false;
   storage.OpenStream("FileHeader",IntPtr.Zero,0x10,0,out header);
   byte[] data=new byte[40];count=Marshal.AllocCoTaskMem(4);header.Read(data,40,count);
   return Marshal.ReadInt32(count)==40 && System.Text.Encoding.ASCII.GetString(data,0,17)=="HWP Document File" && (BitConverter.ToUInt32(data,36)&2)!=0;
  } catch(COMException) { return false; }
  finally {if(count!=IntPtr.Zero)Marshal.FreeCoTaskMem(count);if(header!=null)Marshal.ReleaseComObject(header);if(storage!=null)Marshal.ReleaseComObject(storage);}
 }
}
'@
            }
            return [HwpEncryptionHeader]::IsEncrypted($Source)
        }
        if ($n -ge 4 -and $prefix[0] -eq 0x50 -and $prefix[1] -eq 0x4B) {
            Add-Type -AssemblyName System.IO.Compression
            $stream.Position = 0
            $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read, $true)
            try {
                $entry = $zip.GetEntry('META-INF/manifest.xml')
                if (-not $entry) { return $false }
                $settings = [Xml.XmlReaderSettings]::new()
                $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
                $settings.XmlResolver = $null
                $settings.MaxCharactersInDocument = 1048576
                $part = $entry.Open(); $reader = $null
                try {
                    $reader = [Xml.XmlReader]::Create($part, $settings)
                    while ($reader.Read()) {
                        if ($reader.NodeType -eq [Xml.XmlNodeType]::Element -and $reader.LocalName -eq 'encryption-data' -and $reader.NamespaceURI -eq 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0') { return $true }
                    }
                } finally { if ($reader) { $reader.Dispose() }; $part.Dispose() }
            } finally { $zip.Dispose() }
        }
        return $false
    } finally { $stream.Dispose() }
}
function Invoke-FileCommit {
    param([string] $Temporary, [string] $Target, [bool] $Overwrite)
    # 공유/잠금 위반(32/33)에만 한정한 5회 시도, 총 대기 3초. 매회 대상 경쟁을 재확인한다.
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        if (-not $Overwrite -and [IO.File]::Exists($Target)) { return $false }
        try {
            if ($Overwrite -and [IO.File]::Exists($Target)) {
                $backup = "$Target.bak-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
                try {
                    [IO.File]::Replace($Temporary, $Target, $backup)
                    try { [IO.File]::Delete($backup) } catch { }
                }
                catch {
                    if (-not [IO.File]::Exists($Target) -and [IO.File]::Exists($backup)) {
                        try { [IO.File]::Move($backup, $Target) } catch { }
                    }
                    throw
                }
            }
            else { [IO.File]::Move($Temporary, $Target) }
            return $true
        }
        catch {
            if (-not $Overwrite -and [IO.File]::Exists($Target)) { return $false }
            $cause = $_.Exception
            while ($cause.InnerException) { $cause = $cause.InnerException }
            $code = $cause.HResult -band 0xFFFF
            if ($cause -isnot [IO.IOException] -or $code -notin @(32, 33) -or $attempt -eq 4) { throw }
            $delay = 200 * [Math]::Pow(2, $attempt)
            Write-Log 'RETRY-COMMIT' $Target "공유/잠금 오류 $code, $($attempt + 1)/4 재시도 대기 ${delay}ms; 임시 파일: $Temporary"
            Start-Sleep -Milliseconds $delay
        }
    }
}
$script:ExplicitHwpFormat = $PSBoundParameters.ContainsKey('HwpFormatName')
function Resolve-FileSystemPath {
    param([Parameter(Mandatory)] [string] $Value)
    $provider = $null
    $drive = $null
    $result = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Value, [ref]$provider, [ref]$drive)
    if ($provider.Name -ne 'FileSystem') { throw '파일시스템 경로만 사용할 수 있습니다.' }
    if ($result -match '[<>"|?*\x00-\x1f]') { throw "잘못된 경로: $Value" }
    # NTFS의 기본/대체 스트림 표기로 문서 확장자 및 경로 충돌 검사를 우회하지 못하게 한다.
    $rootLength = [System.IO.Path]::GetPathRoot($result).Length
    if ($result.Substring($rootLength).Contains(':')) { throw '파일 데이터 스트림(:) 경로는 지원하지 않습니다.' }
    return [System.IO.Path]::GetFullPath($result)
}
function Open-SafeLogWriter {
    param([string] $Path, [string[]] $Sources)
    # 하드링크는 다른 확장자를 가져도 같은 파일이다. 쓰기 전에 열린 파일의 링크 수를 검사한다.
    if (-not ('ConvertHwpLogFileInfo' -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class ConvertHwpLogFileInfo {
    [StructLayout(LayoutKind.Sequential)]
    struct Info {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out Info info);
    public static string Identity(SafeFileHandle handle) {
        Info info;
        if (!GetFileInformationByHandle(handle, out info)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return info.Volume.ToString("X8") + ":" + info.IndexHigh.ToString("X8") + info.IndexLow.ToString("X8");
    }
    public static uint LinkCount(SafeFileHandle handle) {
        Info info;
        if (!GetFileInformationByHandle(handle, out info)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return info.Links;
    }
}
"@
    }
    if ([System.IO.File]::Exists($Path) -and
        ([System.IO.File]::GetAttributes($Path) -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw 'LogPath에는 심볼릭 링크 등 재분석 지점 파일을 사용할 수 없습니다.'
    }
    $stream = $null
    try {
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::OpenOrCreate,
            [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
        $logIdentity = [ConvertHwpLogFileInfo]::Identity($stream.SafeFileHandle)
        foreach ($source in $Sources) {
            $inputStream = [System.IO.File]::Open($source, [System.IO.FileMode]::Open,
                [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete)
            try {
                if ([ConvertHwpLogFileInfo]::Identity($inputStream.SafeFileHandle) -eq $logIdentity) {
                    throw 'LogPath가 입력 문서와 같은 실제 파일입니다. 별도 로그 파일을 지정하세요.'
                }
            }
            finally { $inputStream.Dispose() }
        }
        if ([ConvertHwpLogFileInfo]::LinkCount($stream.SafeFileHandle) -gt 1) {
            throw 'LogPath에는 하드링크 파일을 사용할 수 없습니다. 독립된 로그 파일을 지정하세요.'
        }
        [void]$stream.Seek(0, [System.IO.SeekOrigin]::End)
        $writer = [System.IO.StreamWriter]::new($stream, [System.Text.UTF8Encoding]::new($false))
        $writer.AutoFlush = $true
        $stream = $null # 소유권을 writer에 넘긴다. 변환이 끝날 때까지 이름 교체/삭제를 막는다.
        return $writer
    }
    finally { if ($stream) { $stream.Dispose() } }
}
function Write-Log {
    param([string] $Action, [string] $Path, [string] $Detail = '', [ConsoleColor] $Color = 'Gray')
    Write-Host (('[{0}] {1}  {2}' -f $Action.PadRight(12), $Path, $Detail)) -ForegroundColor $Color
    if ($script:LogWriter -and -not $WhatIfPreference) {
        try {
            $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`t$Action`t$Path`t$Detail$([Environment]::NewLine)"
            $script:LogWriter.Write($line)
        }
        catch { Write-Warning "로그 기록 실패: $($_.Exception.Message)" }
    }
}
function Add-Failure {
    param([string] $Path, [string] $Message)
    $script:Stats.Errors++
    $script:Failures.Add("$Path -> $Message")
    Write-Log 'ERROR' $Path $Message Red
}
function Wait-IfDoubleClicked {
    try {
        $me = Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
        if ($me -and $me.ParentProcessId) {
            $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($me.ParentProcessId)" -ErrorAction Stop
            if ($parent -and $parent.Name -eq 'explorer.exe') {
                Read-Host '창을 닫으려면 Enter를 누르세요' | Out-Null
            }
        }
    }
    catch { }
}

$spec = switch ($Mode) {
    'Hwp2Hwpx' { @{ InputExt = '.hwp'; OutputExt = '.hwpx'; OpenFormat = $HwpFormatName; SaveFormat = $HwpxFormatName } }
    'Hwp2Pdf' { @{ InputExt = '.hwp'; OutputExt = '.pdf'; OpenFormat = $HwpFormatName; SaveFormat = $PdfFormatName } }
    'Hwpx2Pdf' { @{ InputExt = '.hwpx'; OutputExt = '.pdf'; OpenFormat = 'HWPX'; SaveFormat = $PdfFormatName } }
}
$resolvedPaths = [System.Collections.Generic.List[string]]::new()
$requestedLog = $null
try {
    foreach ($p in $Path) {
        $full = Resolve-FileSystemPath $p
        if (-not (Test-Path -LiteralPath $full)) { throw "경로가 존재하지 않습니다: $full" }
        $resolvedPaths.Add($full)
    }
    if ($LogPath) {
        $requestedLog = Resolve-FileSystemPath $LogPath
        # 잘못 지정한 문서 파일은 탐색 시작 전부터 보호한다.
        if ([System.IO.Path]::GetExtension($requestedLog) -in '.hwp', '.hwpx', '.pdf') {
            throw 'LogPath에는 문서 확장자(.hwp/.hwpx/.pdf)를 사용할 수 없습니다.'
        }
        if ([System.IO.Directory]::Exists($requestedLog)) { throw 'LogPath가 디렉터리입니다.' }
        foreach ($p in $resolvedPaths) {
            if ($p -eq $requestedLog) { throw 'LogPath가 입력 경로와 같습니다.' }
        }
    }
}
catch { Exit-WithError (Get-FriendlyIoErrorMessage $_.Exception) }

Write-Host "HWP 일괄 변환: $Mode / 기존 파일: $IfExists" -ForegroundColor Cyan
$files = [System.Collections.Generic.SortedSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
# 로그 초기화 전 탐색 결과는 메모리에 보관하여 경로 충돌 검증 후 기록한다.
$scanEvents = [System.Collections.Generic.List[object]]::new()
foreach ($p in $resolvedPaths) {
    if ([System.IO.File]::Exists($p)) {
        if ([System.IO.Path]::GetExtension($p) -eq $spec.InputExt) { [void]$files.Add($p) }
        else {
            $script:Stats.SkippedExt++
            $scanEvents.Add(@{ Action = 'SKIP-EXT'; Path = $p; Detail = "$Mode 모드의 입력 확장자가 아닙니다." })
        }
    }
    else {
        $enumErrors = $null
        $found = Get-ChildItem -LiteralPath $p -File -Force -Filter "*$($spec.InputExt)" -Recurse:(-not $NoRecurse) -ErrorAction SilentlyContinue -ErrorVariable enumErrors
        foreach ($e in $enumErrors) {
            $scanEvents.Add(@{ Action = 'ERROR'; Path = $p; Detail = "디렉터리 열거 중 오류: $($e.Exception.Message)" })
        }
        # 강제 종료로 남은 이 스크립트의 임시 결과(.convert-hwp-<GUID 32자리>.hwpx)는 다음 Hwpx2Pdf 실행의 입력이 아니다.
        $found | Where-Object { $_.Extension -eq $spec.InputExt -and $_.Name -notmatch '^\.convert-hwp-[0-9a-f]{32}\.' } | ForEach-Object { [void]$files.Add($_.FullName) }
    }
}
$plan = @(foreach ($f in $files) {
    $target = [System.IO.Path]::ChangeExtension($f, $spec.OutputExt)
    if ($requestedLog -and ($requestedLog -eq $f -or $requestedLog -eq $target)) {
        Exit-WithError 'LogPath가 입력 또는 출력 문서와 같습니다.'
    }
    [pscustomobject]@{ Source = $f; Target = $target }
})
$script:Stats.Total = $plan.Count
if ($requestedLog -and -not $WhatIfPreference -and $PSCmdlet.ShouldProcess($requestedLog, '로그 생성 및 추가')) {
    try {
        [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($requestedLog))
        $script:LogWriter = Open-SafeLogWriter -Path $requestedLog -Sources @($plan | ForEach-Object { $_.Source })
    }
    catch { Exit-WithError (Get-FriendlyIoErrorMessage $_.Exception) }
}
foreach ($event in $scanEvents) {
    if ($event.Action -eq 'ERROR') { Add-Failure $event.Path $event.Detail }
    else { Write-Log @event }
}

$mutex = $null
$mutexOwned = $false
$hwp = $null
$fatalMessage = $null
try {
    if ($WhatIfPreference) {
        foreach ($item in $plan) {
            $action = if ([System.IO.File]::Exists($item.Target)) {
                if ($IfExists -eq 'Skip') { 'Skip-Exists' } else { 'Overwrite' }
            } else { 'New' }
            Write-Log "WOULD-$action" $item.Source "-> $($item.Target)" Cyan
            if ($DeleteSource -and $action -ne 'Skip-Exists') {
                Write-Log 'WOULD-DELETE' $item.Source '변환·문서 정리 성공 및 원본 내용 불변 확인 후 삭제' Cyan
            }
        }
        Write-Host '모의 실행: 문서와 로그를 변경하지 않았습니다.' -ForegroundColor Cyan
    }
    else {
        $i = 0
        foreach ($item in $plan) {
            $i++
            # 실제 작업이 처음 필요할 때만 STA/뮤텍스를 준비한다.
            if ([System.IO.File]::Exists($item.Target) -and $IfExists -eq 'Skip') {
                $script:Stats.SkippedExists++
                Write-Log 'SKIP-EXISTS' $item.Source "대상 이미 존재: $($item.Target)"
                continue
            }
            if (-not $PSCmdlet.ShouldProcess($item.Target, "$Mode 변환: $($item.Source) (기존 파일: $IfExists)")) {
                $script:Stats.SkippedDeclined++
                continue
            }
            if (-not $PromptForPassword) {
                try {
                    if (Test-EncryptedDocument $item.Source) {
                        $script:Stats.SkippedEncrypted++
                        Write-Log 'SKIP-ENCRYPTED' $item.Source '암호화 문서 건너뜀. 원본 보존; 암호 입력은 -PromptForPassword 사용'
                        continue
                    }
                }
                catch { Add-Failure $item.Source ('암호화 사전 검사 실패: ' + (Get-FriendlyIoErrorMessage $_.Exception)); continue }
            }
            if (-not $mutexOwned) {
                if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') {
                    throw 'COM 자동화에는 STA가 필요합니다. powershell.exe 또는 pwsh -sta -File로 실행하세요.'
                }
                $mutex = [System.Threading.Mutex]::new($false, 'Global\ConvertHwpPs1SingleInstance')
                try { $mutexOwned = $mutex.WaitOne(0) }
                catch [System.Threading.AbandonedMutexException] {
                    # AbandonedMutexException이 발생해도 소유권은 현재 스레드에 있다.
                    $mutexOwned = $true
                    Write-Warning '이전 변환이 비정상 종료되었습니다. 남아 있는 한/글 창을 확인하세요.'
                }
                if (-not $mutexOwned) { throw '이미 다른 Convert-Hwp.ps1 인스턴스가 실행 중입니다.' }
            }
            if ([System.IO.File]::Exists($item.Target) -and $IfExists -eq 'Skip') {
                $script:Stats.SkippedExists++
                Write-Log 'SKIP-EXISTS' $item.Source '뮤텍스 획득 후 대상 존재 확인'
                continue
            }
            if (-not $hwp) {
                try { $hwp = New-Object -ComObject HWPFrame.HwpObject }
                catch { throw "한/글 자동화 COM 생성 실패: $($_.Exception.Message)" }
                if (-not $hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModuleExample')) {
                    Write-Log 'WARN' '-' '보안 모듈 미등록: 보안 경고가 뜨면 모두 허용을 눌러 주세요.' Yellow
                }
                try { $hwp.XHwpWindows.Item(0).Visible = [bool]($ShowWindow -or $PromptForPassword) }
                catch { Write-Log 'WARN' '-' "창 표시 설정 실패: $($_.Exception.Message)" Yellow }
            }
            Write-Progress -Activity 'HWP 변환 중' -Status "$i / $($plan.Count)" -PercentComplete ($i * 100 / $plan.Count)
            # 같은 폴더에 고유 이름으로 저장하여 기존 결과를 실패로부터 보호한다.
            $tempPath = Join-Path ([System.IO.Path]::GetDirectoryName($item.Target)) ('.convert-hwp-' + [guid]::NewGuid().ToString('N') + $spec.OutputExt)
            $opened = $false
            $clearFailed = $false
            $timeFailed = $false
            try {
                # COM이 원본을 열기 전의 수정 시간을 결과에 적용한다.
                $sourceWriteTime = [IO.File]::GetLastWriteTimeUtc($item.Source)
                $sourceHash = $null
                if ($DeleteSource) {
                    $sourceHash = (Get-FileHash -LiteralPath $item.Source -Algorithm SHA256 -ErrorAction Stop).Hash
                }
                $opened = $true
                $inputFormat = Get-HwpInputFormat $item.Source $spec.OpenFormat
                if ($inputFormat -ne $spec.OpenFormat) { Write-Log 'DETECT-FORMAT' $item.Source "입력 형식: $inputFormat" }
                $openArgs = if ($PromptForPassword) { 'forceopen:true;suspendpassword:false' } else { 'forceopen:true;suspendpassword:true' }
                if (-not $hwp.Open($item.Source, $inputFormat, $openArgs)) {
                    throw "문서 열기 실패(Open=false, 형식=$inputFormat). 암호·손상·지원되지 않는 형식 가능; 암호 문서는 -PromptForPassword로 별도 처리하세요."
                }
                if (-not $hwp.SaveAs($tempPath, $spec.SaveFormat, '')) { throw '저장 실패(SaveAs가 false를 반환)' }
                if (-not [System.IO.File]::Exists($tempPath) -or ([System.IO.FileInfo]$tempPath).Length -eq 0) {
                    throw '저장 결과 파일이 없거나 비어 있습니다.'
                }
                # COM의 파일 핸들을 해제한 후 교체한다. 정리 오류와 저장 결과는 별도로 집계한다.
                try { $hwp.Clear(1) }
                catch { $clearFailed = $true; Add-Failure $item.Source ('문서 정리 실패: ' + (Get-FriendlyIoErrorMessage $_.Exception)) }
                $opened = $false
                if (-not (Invoke-FileCommit $tempPath $item.Target ($IfExists -eq 'Overwrite'))) {
                    $script:Stats.SkippedExists++
                    Write-Log 'SKIP-EXISTS' $item.Source '저장 중 대상 파일이 생성되어 건너뜀'
                    continue
                }
                # File.Replace의 시간 보존 방식에 의존하지 않도록 최종 경로에 적용한다.
                try { [IO.File]::SetLastWriteTimeUtc($item.Target, $sourceWriteTime) }
                catch { $timeFailed = $true; Add-Failure $item.Source ('수정 시간 적용 실패: ' + (Get-FriendlyIoErrorMessage $_.Exception)) }
                $script:Stats.Converted++
                Write-Log 'CONVERTED' $item.Source "-> $($item.Target)" Green
                # 시간 적용에 실패하면 원본이 유일한 수정 시간 기록이므로 보존한다.
                if ($DeleteSource -and -not $clearFailed -and -not $timeFailed) {
                    try {
                        if ($PSCmdlet.ShouldProcess($item.Source, '변환 완료 원본 영구 삭제')) {
                            if (-not [IO.File]::Exists($item.Target) -or ([IO.FileInfo]$item.Target).Length -eq 0) {
                                throw '최종 결과 파일이 없거나 비어 있어 원본을 보존합니다.'
                            }
                            $currentHash = (Get-FileHash -LiteralPath $item.Source -Algorithm SHA256 -ErrorAction Stop).Hash
                            if ($sourceHash -ne $currentHash) { throw '변환 중 원본 내용이 변경되어 원본을 보존합니다.' }
                            Remove-Item -LiteralPath $item.Source -ErrorAction Stop -Confirm:$false
                            $script:Stats.DeletedSource++
                            Write-Log 'DELETE-SOURCE' $item.Source "변환 결과: $($item.Target)" Green
                        }
                        else { $script:Stats.SkippedDeclined++ }
                    }
                    catch { Add-Failure $item.Source ('원본 삭제 실패: ' + (Get-FriendlyIoErrorMessage $_.Exception)) }
                }
            }
            catch { Add-Failure $item.Source (Get-FriendlyIoErrorMessage $_.Exception) }
            finally {
                if ($opened) {
                    try { $hwp.Clear(1) }
                    catch { $clearFailed = $true; Add-Failure $item.Source ('문서 정리 실패: ' + (Get-FriendlyIoErrorMessage $_.Exception)) }
                }
                if ([System.IO.File]::Exists($tempPath)) {
                    try { [System.IO.File]::Delete($tempPath) }
                    catch { Add-Failure $tempPath ('임시 파일 삭제 실패: ' + $_.Exception.Message) }
                }
                if ($clearFailed -and $hwp) {
                    try { $hwp.Quit() } catch { }
                    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($hwp) } catch { }
                    $hwp = $null
                }
            }
        }
    }
}
catch { $fatalMessage = Get-FriendlyIoErrorMessage $_.Exception }
finally {
    if ($hwp) {
        try { $hwp.Quit() } catch { }
        try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($hwp) } catch { }
    }
    $hwp = $null
    if ($mutexOwned) { try { $mutex.ReleaseMutex() } catch { } }
    if ($mutex) { $mutex.Dispose() }
    if ($script:LogWriter) {
        try { $script:LogWriter.Dispose() } catch { Write-Warning "로그 종료 실패: $($_.Exception.Message)" }
        $script:LogWriter = $null
    }
    Write-Progress -Activity 'HWP 변환 중' -Completed
}
$elapsed = (Get-Date) - $started
Write-Host "전체: $($script:Stats.Total), 변환 완료: $($script:Stats.Converted), 기존 파일 건너뜀: $($script:Stats.SkippedExists), 암호화 건너뜀: $($script:Stats.SkippedEncrypted), 확장자 제외: $($script:Stats.SkippedExt), 승인 거절: $($script:Stats.SkippedDeclined), 오류: $($script:Stats.Errors)"
if ($DeleteSource) { Write-Host "원본 삭제: $($script:Stats.DeletedSource)" }
if ($fatalMessage) {  # after the counts: a batch that stops midway still shows what it converted or deleted
    Write-Host "중단: $fatalMessage" -ForegroundColor Red
    Wait-IfDoubleClicked
    exit 4
}
if ($plan.Count -eq 0) { Write-Host "조건에 맞는 $($spec.InputExt) 파일을 찾지 못했습니다." }
[pscustomobject]@{
    Mode = $Mode; Total = $script:Stats.Total; Converted = $script:Stats.Converted
    DeletedSource = $script:Stats.DeletedSource
    SkippedEncrypted = $script:Stats.SkippedEncrypted
    SkippedExists = $script:Stats.SkippedExists; SkippedExt = $script:Stats.SkippedExt
    SkippedDeclined = $script:Stats.SkippedDeclined; Errors = $script:Stats.Errors
    Elapsed = $elapsed; WhatIf = [bool]$WhatIfPreference
}
Wait-IfDoubleClicked
if ($script:Stats.Errors -gt 0) { exit 1 }
exit 0
