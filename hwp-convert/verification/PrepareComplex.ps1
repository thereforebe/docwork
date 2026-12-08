param([string]$Root)
$ErrorActionPreference='Stop'
$manifest=Get-Content (Join-Path $Root 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$ref=Join-Path $Root 'reference';[void][IO.Directory]::CreateDirectory($ref)
$h=$null
try {
 $h=New-Object -ComObject HWPFrame.HwpObject
 if(-not $h.RegisterModule('FilePathCheckDLL','FilePathCheckerModuleExample')){throw 'Module missing'}
 foreach($doc in $manifest){
  'REFERENCE_START='+$doc.id
  if(-not $h.Open($doc.copy,'HWPX','forceopen:true')){throw 'Open failed'}
  if(-not $h.SaveAs((Join-Path $ref ($doc.id+'-original.pdf')),'PDF','')){throw 'Reference PDF failed'}
  if(-not $h.SaveAs((Join-Path $ref ($doc.id+'.hwp')),'HWP','')){throw 'HWP preparation failed'}
  $h.Clear(1)
  if(-not $h.Open((Join-Path $ref ($doc.id+'.hwp')),'HWP','forceopen:true')){throw 'HWP Open failed'}
  if(-not $h.SaveAs((Join-Path $ref ($doc.id+'-hwp.pdf')),'PDF','')){throw 'HWP reference PDF failed'}
  $h.Clear(1)
  'REFERENCE_PASS='+$doc.id
 }
}finally{if($h){$h.Quit();[void][Runtime.InteropServices.Marshal]::ReleaseComObject($h)}}
'COMPLETE'