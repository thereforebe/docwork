import json, pathlib, zipfile, xml.etree.ElementTree as ET
from pypdf import PdfReader
base=pathlib.Path(__file__).resolve().parents[2]/'output'/'hwp-convert'
root=pathlib.Path((base/'latest-expanded-com.txt').read_text(encoding='utf-8-sig'))
expected=''.join((base/'security-module-20260911-221037'/'sample.txt').read_text(encoding='utf-8-sig').split())
checks=[]
for label in ['PS51Final','PS7Final']:
 d=root/label
 for p in sorted(d.rglob('*')):
  if not p.is_file() or p.suffix.lower() not in ['.pdf','.hwpx']:continue
  result={'file':str(p),'type':p.suffix.lower()}
  if p.suffix.lower()=='.pdf':
   doc=PdfReader(str(p));result['pages']=len(doc.pages)
   text=''.join(page.extract_text() or '' for page in doc.pages)
  else:
   with zipfile.ZipFile(p) as z:
    result['zip_error']=z.testzip()
    sections=[n for n in z.namelist() if n.startswith('Contents/section') and n.endswith('.xml')]
    text=''.join(e.text or '' for n in sorted(sections) for e in ET.fromstring(z.read(n)).iter() if e.tag.endswith('}t'))
  result['text']=text;result['matches']=''.join(text.split())==expected
  checks.append(result)
(root/'final-content-check.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'files':len(checks),'all_match':all(c['matches'] for c in checks),'all_zip_ok':all(c.get('zip_error') is None for c in checks)},indent=2))
if len(checks)!=12 or not all(c['matches'] for c in checks):raise SystemExit(1)