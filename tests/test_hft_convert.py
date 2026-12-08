from pathlib import Path
import pytest
from tools.hft_convert import build_font


@pytest.mark.parametrize("suffix",[".ttf",".otf",".woff2"])
def test_conversion_rejects_unaudited_font_without_writing(tmp_path,suffix):
    output=tmp_path/("font"+suffix)
    with pytest.raises(ValueError,match='only validated'):
        build_font(b'not the audited font',output)
    assert not output.exists()


def test_conversion_rejects_wrong_output_format_before_dependencies(tmp_path):
    with pytest.raises(ValueError,match='output must be'):
        build_font(b'',tmp_path/'font.svg')


@pytest.mark.parametrize("suffix",[".ttf",".otf",".woff2"])
def test_outline_tables_and_cubic_conversion_with_synthetic_font(tmp_path,monkeypatch,suffix):
    import hashlib
    import tools.hft_convert as converter
    pytest.importorskip("fontTools")
    from fontTools.ttLib import TTFont
    data=b"synthetic outline fixture"
    monkeypatch.setattr(converter,"SOURCE_SHA256",hashlib.sha256(data).hexdigest())
    monkeypatch.setattr(converter,"inspect_hft",lambda _: {"levels":[]})
    paths=[["M0 77","C0 177 100 177 100 77","L0 77","Z"]]
    monkeypatch.setattr(converter,"modern_glyphs",lambda _: {chr(cp):{"paths":paths} for cp in range(0xac00,0xd7a4)})
    output=tmp_path/("synthetic"+suffix)
    assert converter.build_font(data,output)==11172
    with TTFont(output) as font:
        assert set(font.getBestCmap())==set(range(0xac00,0xd7a4))
        assert font["OS/2"].ulCodePageRange1 & (1<<19)
        if suffix==".ttf":
            assert font.sfntVersion=="\x00\x01\x00\x00"
            assert "glyf" in font and "loca" in font and "CFF " not in font
            assert font["head"].unitsPerEm==4096
            assert font["hmtx"].metrics["uniAC00"]==(4096,0)
            g=font["glyf"]["uniAC00"]
            assert g.numberOfContours==1 and g.xMin==0 and g.xMax==800 and g.yMin==0
            assert any(not flag&1 for flag in g.flags) and not g.program.getBytecode()
        else:
            assert font.sfntVersion=="OTTO" and "CFF " in font and "glyf" not in font
            assert font["head"].unitsPerEm==512
            assert font["hmtx"].metrics["uniAC00"]==(512,0)
            assert font["CFF "].cff.topDictIndex[0].CharStrings["uniAC00"].calcBounds(None)==(0,0,100,75)


def companion_pdf(tmp_path,operator="f",matrix=0.001):
    pytest.importorskip("pypdf")
    from pypdf import PdfWriter
    from pypdf.generic import (DictionaryObject,NameObject,ArrayObject,NumberObject,FloatObject,
                               DecodedStreamObject)
    writer=PdfWriter();page=writer.add_blank_page(200,200)
    def stream(data):
        obj=DecodedStreamObject();obj.set_data(data);return writer._add_object(obj)
    font=DictionaryObject({NameObject("/Subtype"):NameObject("/Type3"),NameObject("/FontMatrix"):ArrayObject([FloatObject(matrix),NumberObject(0),NumberObject(0),FloatObject(matrix),NumberObject(0),NumberObject(0)]),
            NameObject("/ToUnicode"):stream(b"3 beginbfchar <00> <0020> <01> <0022> <04> <00a1> endbfchar\n1 beginbfrange <02> <03> <2018> endbfrange"),
            NameObject("/Encoding"):DictionaryObject({NameObject("/Differences"):ArrayObject([NumberObject(0),NameObject("/space"),NameObject("/quote"),NameObject("/left"),NameObject("/right"),NameObject("/missing")])}),
            NameObject("/CharProcs"):DictionaryObject({NameObject("/space"):stream(b"250 0 0 0 0 0 d1 h f"),NameObject("/missing"):stream(b"0 0 0 0 0 0 d1 h f"),
            **{NameObject(name):stream(("333 0 0 0 1000 1000 d1 20 0 m 20 100 50 100 50 0 c h "+operator).encode()) for name in ["/quote","/left","/right"]}})})
    # The substituted Type0 face must contribute no outlines.
    page[NameObject("/Resources")]=DictionaryObject({NameObject("/Font"):DictionaryObject({NameObject("/T1"):writer._add_object(font),
        NameObject("/F2"):writer._add_object(DictionaryObject({NameObject("/Subtype"):NameObject("/Type0")}))})})
    output=tmp_path/"companion.pdf";writer.write(output);return output


def test_companion_pdf_preserves_quotes_widths_and_skips_substitution(tmp_path):
    from tools.hft_convert import companion_glyphs
    glyphs=companion_glyphs(companion_pdf(tmp_path))
    assert set(glyphs)=={" ",chr(34),"‘","’"}
    assert glyphs[" "]=={"paths":[],"advance":128}
    assert glyphs["‘"]["advance"]==pytest.approx(333*512/1000)
    assert glyphs["‘"]["paths"][0][0]=="M10.24 77.0"


@pytest.mark.parametrize("operator,matrix,message",[("B",0.001,"drawing operator"),("f",0.002,"font matrix")])
def test_companion_pdf_rejects_unverified_drawing_variants(tmp_path,operator,matrix,message):
    from tools.hft_convert import companion_glyphs
    with pytest.raises(ValueError,match=message):
        companion_glyphs(companion_pdf(tmp_path,operator,matrix))


def test_companion_pdf_is_merged_without_changing_hangul_width(tmp_path,monkeypatch):
    import hashlib
    import tools.hft_convert as converter
    pytest.importorskip("fontTools")
    from fontTools.ttLib import TTFont
    data=b"synthetic fixture"
    monkeypatch.setattr(converter,"SOURCE_SHA256",hashlib.sha256(data).hexdigest())
    monkeypatch.setattr(converter,"inspect_hft",lambda _: {"levels":[]})
    monkeypatch.setattr(converter,"modern_glyphs",lambda _: {chr(cp):{"paths":[]} for cp in range(0xac00,0xd7a4)})
    output=tmp_path/"mixed.ttf"
    assert converter.build_font(data,output,companion_pdf(tmp_path))==11176
    with TTFont(output) as font:
        assert font["OS/2"].ulCodePageRange1==1<<19
        assert font["hmtx"].metrics["uniAC00"][0]==4096
        assert font["hmtx"].metrics["uni0020"][0]==1024
        assert font["hmtx"].metrics["uni2018"][0]==round(333*4096/1000)
        assert font["glyf"]["uni2018"].numberOfContours==1


def test_ascii_companion_declares_latin_and_korean_codepages(tmp_path,monkeypatch):
    import hashlib
    import tools.hft_convert as converter
    pytest.importorskip("fontTools")
    from fontTools.ttLib import TTFont
    data=b"ASCII fixture"
    monkeypatch.setattr(converter,"SOURCE_SHA256",hashlib.sha256(data).hexdigest())
    monkeypatch.setattr(converter,"inspect_hft",lambda _: {"levels":[]})
    monkeypatch.setattr(converter,"modern_glyphs",lambda _: {chr(cp):{"paths":[]} for cp in range(0xac00,0xd7a4)})
    monkeypatch.setattr(converter,"companion_glyphs",lambda _: {chr(cp):{"paths":[["M0 77","L100 677","L200 -123","Z"]],"advance":256} for cp in range(32,127)})
    output=tmp_path/"ascii.ttf"
    converter.build_font(data,output,Path("synthetic.pdf"))
    with TTFont(output) as font:
        assert font["OS/2"].ulCodePageRange1==(1<<19)|1
        assert font["OS/2"].usWinAscent>=font["head"].yMax
        assert font["OS/2"].usWinDescent>=-font["head"].yMin
