import pytest
from tools.hft_hint import fit_hints,fit_nodes,round_fixed,FIXED

def hints():
    return {"x_values_raw_u16":[32768,32868],"y_values_raw_u16":[34],"groups":[[0,1]]}

def test_group_span_and_linked_stem_width():
    assert fit_hints(hints(),16,[[0,18],[0,34]])==[[1,0,0],[1,100,3],[1,34,1]]

def test_curve_first_control_follows_previous_endpoint():
    nodes=[[0,0,63,0,0,0,0,0,0],[2,2,63,34,20,5,10,30,20]]
    result=fit_nodes(nodes,hints(),16,[[0,18],[0,34]])
    assert result[1]==[2,FIXED,20*8192,5*8192,10*8192,FIXED-4*8192,20*8192]

def test_grid_fitting_cutoff_and_signed_rounding():
    assert round_fixed(FIXED//2)==1
    assert round_fixed(-FIXED//2)==-1
    assert fit_nodes([[1,2,63,34,-5,0,0,0,0]],hints(),64,[[0,18],[0,34]])==[[1,34*32768,-5*32768,0,0,0,0]]

def test_invalid_hint_reference_and_selector_rejected():
    bad=hints();bad["y_values_raw_u16"]=[2<<11]
    with pytest.raises(ValueError,match="reference"):fit_hints(bad,16,[[0,18],[0,34]])
    with pytest.raises(ValueError,match="selector"):fit_nodes([[0,17,63,0,0,0,0,0,0]],hints(),16,[[0,18],[0,34]])


@pytest.mark.parametrize('ppem',[0,-1,32768])
def test_invalid_output_size_rejected_even_without_hints(ppem):
    with pytest.raises(ValueError,match='pixels per em'):
        fit_nodes([],{},ppem,[[],[]])

def test_auto_stem_class_and_negative_link_direction():
    h={"x_values_raw_u16":[32768],"y_values_raw_u16":[(-34)&2047],"groups":[[0]]}
    assert fit_hints(h,16,[[],[]])==[[1,0,0],[1,-34,-1]]


def test_anisotropic_axes_and_cutoff_when_one_axis_is_small():
    h={"x_values_raw_u16":[0,100,32768,32868],"y_values_raw_u16":[],"groups":[[0,1],[2,3]]}
    node=[[0,3,1,100,100,0,0,0,0]]
    assert fit_nodes(node,h,16,[[0,18],[0,34]],32)==[[0,3*FIXED,6*FIXED,0,0,0,0]]
    assert fit_nodes(node,h,64,[[0,18],[0,34]],16)==[[0,13*FIXED,3*FIXED,0,0,0,0]]
    with pytest.raises(ValueError,match="pixels per em"):
        fit_nodes([],{},16,[[],[]],0)
