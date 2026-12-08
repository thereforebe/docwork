import pathlib,json,collections,zipfile,xml.etree.ElementTree as ET,sys
import numpy as np
import pypdfium2 as pdfium
from pypdf import PdfReader
from PIL import Image,ImageDraw
root=pathlib.Path(__file__).resolve().parents[2]/'output'/'hwp-convert'/'complex-quality-20260913'
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
qa=root/'qa';qa.mkdir(exist_ok=True)
cache={}
def load(p):
 key=str(p)
 if key in cache:return cache[key]
 reader=PdfReader(str(p));doc=pdfium.PdfDocument(str(p));pages=[]
 for i,page in enumerate(reader.pages):
  pp=doc[i];bmp=pp.render(scale=1);arr=np.array(bmp.to_pil().convert('RGB'));bmp.close();pp.close()
  pages.append({'text':''.join((page.extract_text() or '').split()),'size':[float(page.mediabox.width),float(page.mediabox.height)],'pixels':arr})
 doc.close();cache[key]=pages;return pages
comparisons=[]
def compare(name,a,b):
 aa=load(a);bb=load(b);diffs=[]
 for i,(x,y) in enumerate(zip(aa,bb)):
  if x['pixels'].shape!=y['pixels'].shape:ratio=1.0;mean=255.0
  else:
   delta=np.abs(x['pixels'].astype(np.int16)-y['pixels'].astype(np.int16));ratio=float(np.mean(np.max(delta,axis=2)>10));mean=float(delta.mean())
  diffs.append({'page':i+1,'changed_fraction':ratio,'mean_abs':mean,'text_equal':x['text']==y['text'],'size_equal':x['size']==y['size']})
 result={'name':name,'reference':str(a),'actual':str(b),'reference_pages':len(aa),'actual_pages':len(bb),'page_count_equal':len(aa)==len(bb),'all_text_equal':len(aa)==len(bb) and all(d['text_equal'] for d in diffs),'all_pixels_equal':len(aa)==len(bb) and all(d['mean_abs']==0 for d in diffs),'max_changed_fraction':max((d['changed_fraction'] for d in diffs),default=0),'pages':diffs}
 if diffs and result['max_changed_fraction']>0:
  k=max(range(len(diffs)),key=lambda i:diffs[i]['changed_fraction']);x=aa[k]['pixels'];y=bb[k]['pixels'];im=Image.new('RGB',(x.shape[1]+y.shape[1],max(x.shape[0],y.shape[0])+30),'white');im.paste(Image.fromarray(x),(0,30));im.paste(Image.fromarray(y),(x.shape[1],30));ImageDraw.Draw(im).text((8,8),name+' page '+str(k+1)+' reference | actual',fill='black');im.save(qa/(name+'-worst.png'))
 comparisons.append(result)
def xmlstats(p):
 c=collections.Counter();texts=[]
 with zipfile.ZipFile(p) as z:
  for n in sorted(z.namelist()):
   if n.startswith('Contents/section') and n.endswith('.xml'):
    tree=ET.fromstring(z.read(n));c.update(e.tag.split('}')[-1] for e in tree.iter());texts.extend(e.text or '' for e in tree.iter() if e.tag.endswith('}t'))
  return {'tables':c['tbl'],'pictures':c['pic'],'shapes':sum(c[k] for k in ['rect','ellipse','line','connectLine','polygon','container']),'equations':c['equation'],'text':''.join(''.join(texts).split()),'zip_ok':z.testzip() is None}
structure=[]
for item in manifest:
 key=item['id'];original=root/'reference'/(key+'-original.pdf');hwp=root/'reference'/(key+'-hwp.pdf')
 compare(key+'-native-hwp-roundtrip',original,hwp)
 source=xmlstats(pathlib.Path(item['copy']))
 for engine in (sys.argv[1:] or ['PS51','PS7']):
  compare(key+'-'+engine+'-original',original,root/engine/'original'/(key+'.pdf'))
  compare(key+'-'+engine+'-hwp',hwp,root/engine/'hwp-pdf'/(key+'.pdf'))
  compare(key+'-'+engine+'-roundtrip',hwp,root/engine/'hwp'/(key+'.pdf'))
  stats=xmlstats(root/engine/'hwp'/(key+'.hwpx'))
  structure.append({'id':key,'engine':engine,'source':{k:v for k,v in source.items() if k!='text'},'actual':{k:v for k,v in stats.items() if k!='text'},'text_equal':source['text']==stats['text'],'text_characters_source':len(source['text']),'text_characters_actual':len(stats['text']),'missing_characters':sum((collections.Counter(source['text'])-collections.Counter(stats['text'])).values()),'added_characters':sum((collections.Counter(stats['text'])-collections.Counter(source['text'])).values())})
 # Two reference page samples per document for visual review.
 pages=load(original)
 for page_number in sorted(set([0,len(pages)//2,len(pages)-1])):
  Image.fromarray(pages[page_number]['pixels']).save(qa/(key+'-reference-p'+str(page_number+1)+'.png'))
 cache.clear()
(root/'quality-comparisons.json').write_text(json.dumps(comparisons,ensure_ascii=False,indent=2),encoding='utf-8')
(root/'structure-comparisons.json').write_text(json.dumps(structure,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'comparisons':len(comparisons),'pages_compared':sum(min(c['reference_pages'],c['actual_pages']) for c in comparisons),'page_count_mismatches':[c['name'] for c in comparisons if not c['page_count_equal']],'text_differences':[c['name'] for c in comparisons if not c['all_text_equal']],'raster_differences':[{k:c[k] for k in ['name','max_changed_fraction']} for c in comparisons if not c['all_pixels_equal']],'structure':structure},ensure_ascii=True,indent=2))