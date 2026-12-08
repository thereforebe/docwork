"""Convert verified HMKSM print outlines to a private modern-Hangul OpenType font.

Requires fonttools[woff]. Output contains font outlines: keep it outside Git.
"""
import argparse
import hashlib
import re
from pathlib import Path
try:
    from .hft_inspect import inspect_hft,modern_glyphs,require,HMKSM_SHA256 as SOURCE_SHA256
except ImportError:
    from hft_inspect import inspect_hft,modern_glyphs,require,HMKSM_SHA256 as SOURCE_SHA256


def companion_glyphs(pdf):
    """Read only native HFT Type3 outlines; never copy a substituted TrueType face."""
    from pypdf import PdfReader
    from pypdf.generic import ContentStream
    reader=PdfReader(pdf);result={};seen=set()
    for page in reader.pages:
        for ref in page["/Resources"]["/Font"].values():
            font=ref.get_object()
            if ref.idnum in seen or font["/Subtype"]!="/Type3":continue
            seen.add(ref.idnum)
            require(list(font["/FontMatrix"])==[0.001,0,0,0.001,0,0],"unsupported HFT font matrix")
            text=font["/ToUnicode"].get_object().get_data().decode("ascii")
            cmap={}
            for section in re.findall(r"beginbfchar(.*?)endbfchar",text,re.S):
                for a,b in re.findall(r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]{4})>",section):cmap[int(a,16)]=int(b,16)
            for section in re.findall(r"beginbfrange(.*?)endbfrange",text,re.S):
                require("[" not in section,"unsupported HFT character range")
                for a,b,c in re.findall(r"<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]{4})>",section):
                    for i in range(int(a,16),int(b,16)+1):cmap[i]=int(c,16)+i-int(a,16)
            names={};index=0
            for item in font["/Encoding"]["/Differences"]:
                if isinstance(item,int):index=item
                else:names[index]=item;index+=1
            for code,cp in cmap.items():
                require(0<cp<0xffff and not 0xac00<=cp<=0xd7a3 and cp!=0xf53a,"companion overlaps HMKSM or has invalid mapping")
                paths=[];contour=None;width=None
                proc=font["/CharProcs"][names[code]].get_object()
                for args,op in ContentStream(proc,reader).operations:
                    require(op in (b"d1",b"m",b"l",b"c",b"h",b"f"),"unsupported HFT drawing operator")
                    if op==b"d1":
                        require(len(args)==6 and args[1]==0,"unsupported HFT advance")
                        width=float(args[0])*512/1000
                    elif op in (b"m",b"l",b"c"):
                        require(len(args)==(6 if op==b"c" else 2),"invalid HFT path")
                        if op==b"m":contour=[];paths.append(contour)
                        require(contour is not None,"HFT path without start")
                        values=[float(v)*512/1000+(77 if i%2 else 0) for i,v in enumerate(args)]
                        contour.append({b"m":"M",b"l":"L",b"c":"C"}[op]+" ".join(str(v) for v in values))
                    elif op==b"h" and contour is not None:
                        contour.append("Z");contour=None
                require(width is not None and 0<=width<=2048,"invalid HFT width")
                # An empty zero-width Type3 entry is a missing-glyph placeholder.
                if not paths and width==0:continue
                # A single TTF space keeps the first face width; HFT spaces vary by script.
                if cp==0x20 and cp in result and not paths:continue
                glyph={"paths":paths,"advance":width}
                require(cp not in result or result[cp]==glyph,f"conflicting HFT companion glyph U+{cp:04X}: {result.get(cp,{}).get('advance')} / {width}")
                result[cp]=glyph
    require(result,"no native HFT companion outlines")
    return {chr(cp):glyph for cp,glyph in result.items()}


def build_font(data,output,companion_pdf=None):
    require(output.suffix.lower() in (".otf",".woff2",".ttf"),"output must be .otf, .woff2 or .ttf")
    require(hashlib.sha256(data).hexdigest()==SOURCE_SHA256,"conversion only validated for this HMKSM font")
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    from fontTools.ttLib import TTFont
    is_ttf=output.suffix.lower()==".ttf"
    scale=8 if is_ttf else 1
    units=512*scale
    family="HMKSM HFT Hancom" if is_ttf else "HMKSM HFT Print"
    ps_name="HMKSMHFTHancom" if is_ttf else "HMKSMHFTPrint"
    if is_ttf:
        from fontTools.pens.ttGlyphPen import TTGlyphPen
        from fontTools.pens.cu2quPen import Cu2QuPen
    report=inspect_hft(data)
    glyphs=modern_glyphs(report)
    require(len(glyphs)==11172,"incomplete modern Hangul")
    for level in report["levels"]:
        for block in level["blocks"]:
            for glyph in block["glyphs"]:
                if glyph["char"] == "\uf53a":
                    glyphs[glyph["char"]]=glyph
    if companion_pdf is not None:glyphs.update(companion_glyphs(companion_pdf))
    # shortcut: native HFT hinting is not embedded; use hft_hint for native pixel coordinates.
    strings={};metrics={};cmap={}
    for char,glyph in [(None,{"paths":[]}),*glyphs.items()]:
        name=".notdef" if char is None else f"uni{ord(char):04X}"
        if is_ttf:
            target=TTGlyphPen(None)
            # 4096 UPM limits cubic approximation error to 0.0625 HFT units before integer rounding.
            pen=Cu2QuPen(target,max_err=0.5)
        else:
            pen=T2CharStringPen(units,None)
        for contour in glyph["paths"]:
            for command in contour:
                nums=[float(v) for v in re.findall(r"-?\d+(?:\.\d+)?",command[1:])]
                points=[(nums[j]*scale,(nums[j+1]-77)*scale) for j in range(0,len(nums),2)]
                if command[0]=="M":pen.moveTo(points[0])
                elif command[0]=="L":pen.lineTo(points[0])
                elif command[0]=="C":pen.curveTo(*points)
                else:pen.closePath()
        strings[name]=target.glyph() if is_ttf else pen.getCharString(optimize=False)
        metrics[name]=(round(glyph.get("advance",512)*scale),0)
        if char is not None:cmap[ord(char)]=name
    builder=FontBuilder(units,isTTF=is_ttf)
    builder.setupGlyphOrder(list(strings));builder.setupCharacterMap(cmap)
    if is_ttf:
        builder.setupGlyf(strings)
        builder.setupMaxp()
        for name,glyph in strings.items():
            metrics[name]=(metrics[name][0],glyph.xMin if glyph.numberOfContours else 0)
    else:
        builder.setupCFF(ps_name,{"FullName":family,"FamilyName":family,"Weight":"Regular"},strings,{})
        for name,charstring in strings.items():
            bounds=charstring.calcBounds(None)
            metrics[name]=(metrics[name][0],int(bounds[0]) if bounds else 0)
    builder.setupHorizontalMetrics(metrics);builder.setupHorizontalHeader(ascent=435*scale,descent=-77*scale,lineGap=0)
    builder.setupNameTable({"familyName":family,"styleName":"Regular","uniqueFontIdentifier":ps_name+"-"+SOURCE_SHA256,"fullName":family,"psName":ps_name,"version":"Version 1.2"})
    builder.setupOS2(sTypoAscender=435*scale,sTypoDescender=-77*scale,sTypoLineGap=0,usWinAscent=435*scale,usWinDescent=77*scale,fsSelection=64,ulCodePageRange1=(1<<19)|(1 if all(cp in cmap for cp in range(32,127)) else 0))
    if is_ttf:
        outlined=[g for g in strings.values() if g.numberOfContours]
        # Companion accents and descenders exceed the original Hangul design box.
        if outlined:
            builder.font["OS/2"].usWinAscent=max(435*scale,max(g.yMax for g in outlined))
            builder.font["OS/2"].usWinDescent=max(77*scale,-min(g.yMin for g in outlined))
    builder.setupPost()
    if output.suffix.lower()==".woff2":builder.font.flavor="woff2"
    output.parent.mkdir(parents=True,exist_ok=True);builder.save(output)
    with TTFont(output) as check:
        require(len(check.getBestCmap())==len(glyphs) and all(check["hmtx"].metrics[name][0]==metrics[name][0] for name in metrics),"font round-trip failed")
        require(("glyf" in check and "loca" in check and "CFF " not in check) if is_ttf else "CFF " in check,"wrong outline format")
    return len(glyphs)

def main():
    parser=argparse.ArgumentParser(description="검증한 HMKSM 한글 인쇄 곡선의 TTF/CFF/WOFF2 변환")
    parser.add_argument("font",type=Path);parser.add_argument("output",type=Path)
    parser.add_argument("--companion-pdf",type=Path,help="한컴에서 HFT로 출력한 가상 문자표 PDF의 기호·영문 추가")
    args=parser.parse_args()
    try:
        require(args.font.resolve()!=args.output.resolve(),"입력과 출력 경로는 달라야 함")
        require(args.companion_pdf is None or args.companion_pdf.resolve()!=args.output.resolve(),"기호 입력과 출력 경로는 달라야 함")
        count=build_font(args.font.read_bytes(),args.output,args.companion_pdf)
        print(f"검증한 한글·보완 글자 {count:,}자 변환·재독해 확인: {args.output}")
    except (ValueError,OSError,ImportError) as e:parser.exit(1,f"변환 실패: {e}\n")
if __name__=="__main__":main()
