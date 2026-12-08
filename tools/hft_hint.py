"""HMKSM hint grid fitting, independently checked against HncBaseDraw."""
from .hft_inspect import require

FIXED = 1 << 18

def trunc_div(n, d):
    return (abs(n) // d) * (-1 if n < 0 else 1)

def round_fixed(n):
    return trunc_div(n + (FIXED // 2 if n > 0 else -FIXED // 2), FIXED)

def sign_bits(n, bits):
    return n - (1 << bits) if n & (1 << (bits - 1)) else n

def fit_hints(hints, ppem, widths, y_ppem=None):
    y_ppem=ppem if y_ppem is None else y_ppem
    require(0 < ppem < 32768 and 0 < y_ppem < 32768, "invalid pixels per em")
    factors = (int(y_ppem * FIXED / 512),int(ppem * FIXED / 512))
    anchors = [[v >> 15, sign_bits(v & 32767, 15), None] for v in hints.get("x_values_raw_u16", [])]
    base_count = len(anchors)
    links = []
    for v in hints.get("y_values_raw_u16", []):
        ref = v >> 11
        require(ref < base_count, "invalid linked hint reference")
        links.append(ref)
        anchors.append([anchors[ref][0], sign_bits(v & 2047, 11), None])
    if not anchors:
        return []
    groups = hints["groups"]
    require(sorted(j for group in groups for j in group) == list(range(base_count)), "invalid hint groups")
    if not all(widths):
        widths = [[0], [0]]
        for axis in (0, 1):
            values = [abs(anchors[base_count+j][1] - anchors[ref][1]) for j,ref in enumerate(links) if anchors[ref][0] == axis]
            values.append(256)
            start = 0
            for j in range(len(values)-1):
                if values[j+1] - values[j] > 5:
                    widths[axis].append(values[(start+j)//2])
                    start = j+1
    for group in groups:
        require(bool(group), "empty hint group")
        first, last = anchors[group[0]], anchors[group[-1]]
        factor=factors[first[0]]
        first[2] = round_fixed(first[1]*factor)
        last[2] = first[2] + round_fixed((last[1]-first[1])*factor)
        distances = [first[2]]
        residuals = [0]
        for a,b in zip(group,group[1:]):
            d = (anchors[b][1]-anchors[a][1])*factor
            q = round_fixed(d)
            distances.append(q);residuals.append(d-q*FIXED)
        difference = last[2]-sum(distances)
        while difference:
            chosen = max(range(len(group)),key=residuals.__getitem__) if difference>0 else min(range(len(group)),key=residuals.__getitem__)
            direction = 1 if difference>0 else -1
            distances[chosen] += direction
            residuals[chosen] = -10000000 if direction>0 else 10000000
            difference -= direction
        previous = 0
        for j,index in enumerate(group):
            if anchors[index][2] is None:
                anchors[index][2] = previous + distances[j]
            previous = anchors[index][2]
    for index in range(1,len(anchors)):
        axis,original,fitted = anchors[index]
        factor=factors[axis]
        if fitted is not None:
            continue
        if index<base_count:
            anchors[index][2] = round_fixed(original*factor)
            continue
        ref=links[index-base_count];distance=original-anchors[ref][1];absolute=abs(distance)
        candidates=widths[axis]
        require(bool(candidates), "missing stem widths")
        selected=absolute
        if absolute < candidates[-1]+5:
            for j,upper in enumerate(candidates):
                if upper>absolute:
                    lower=candidates[j-1]
                    selected=lower if abs(lower-absolute)<abs(upper-absolute) else upper
                    break
            else:
                selected=candidates[-1]
        q=round_fixed(selected*factor) or 1
        anchors[index][2]=anchors[ref][2]+(-q if distance<0 else q)
    require(all(a[2] is not None for a in anchors), "unfitted hint")
    return anchors

def fit_nodes(nodes,hints,ppem,widths,y_ppem=None):
    """Fit output coordinates; y_ppem defaults to square pixels."""
    y_ppem=ppem if y_ppem is None else y_ppem
    require(0 < ppem < 32768 and 0 < y_ppem < 32768, "invalid pixels per em")
    factor=int(ppem*FIXED/512);y_factor=int(y_ppem*FIXED/512)
    anchors=fit_hints(hints,ppem,widths,y_ppem) if min(ppem,y_ppem)<64 else []
    result=[]
    previous_raw=(0,0);previous_fit=(0,0)
    for kind,hx,hy,x,y,c1x,c1y,c2x,c2y in nodes:
        def fit(value,selector,axis_factor):
            if not anchors or selector==63:
                return value*axis_factor
            require(selector<len(anchors), "invalid hint selector")
            _,original,fitted=anchors[selector]
            return (value-original)*axis_factor+fitted*FIXED
        fx,fy=fit(x,hx,factor),fit(y,hy,y_factor)
        controls=[0,0,0,0]
        if kind==2:
            controls=[previous_fit[0]+(c1x-previous_raw[0])*factor, previous_fit[1]+(c1y-previous_raw[1])*y_factor,fit(c2x,hx,factor),fit(c2y,hy,y_factor)] if anchors else [c1x*factor,c1y*y_factor,c2x*factor,c2y*y_factor]
        result.append([kind,fx,fy,*controls])
        previous_raw=(x,y);previous_fit=(fx,fy)
    return result
