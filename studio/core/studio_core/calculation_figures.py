"""Bounded vector diagrams rendered from the saved record, never from a new solve."""
from math import isfinite
from reportlab.lib.colors import HexColor
from reportlab.platypus import Flowable

from .specification import FONT, WIDTH

BLUE = '#0064BC'
ORANGE = '#C37832'
INK = '#172C40'
RULE = '#A8B8C7'
COLORS = [BLUE, '#6D8FAA', ORANGE, '#3F8782', '#8664A1', '#A97950']


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and isfinite(value)


def short(value):
    return f'{value:.5g}'


def name(state):
    phase = state.get('phase')
    return f"{state.get('circuit', '—').split('/')[-1]} / {phase} 相" if phase and phase != 'L1L2L3' else state['id']


class Chart(Flowable):
    def __init__(self, kind, data, height):
        super().__init__()
        self.kind, self.data, self.width, self.height = kind, data, WIDTH - 12, height

    def draw(self):
        c, w, h = self.canv, self.width, self.height

        def stroke(color=RULE, width=.7):
            c.setStrokeColor(HexColor(color))
            c.setLineWidth(width)

        def fill(color):
            c.setFillColor(HexColor(color))

        def label(x, y, text, right=False, size=8, color=INK):
            fill(color)
            c.setFont(FONT, size)
            (c.drawRightString if right else c.drawString)(x, y, str(text).replace('K·m/W','K m/W'))

        def box(x, y, width, height, color):
            fill(color)
            c.rect(x, y, width, height, fill=1, stroke=0)

        # Fixed page-width chart frames, with plots drawn from immutable source values.
        stroke()
        c.roundRect(0, 0, w, h, 5, stroke=1, fill=0)
        if self.kind == 'install':
            entries, sec, outside = self.data
            left, right = 16, w * .64
            pts = [(p['x'], p['z'], outside / 2) for p in entries]
            pipes = [(d['x'], d['z'], d['outer_diameter'] / 2) for d in sec.get('enclosures', [])
                     if all(number(d.get(k)) for k in ('x', 'z', 'outer_diameter'))]
            fill_region = sec.get('backfill')
            region = None
            if fill_region and all(number(fill_region.get(k)) for k in ('x','z','width','height')):
                region = [fill_region['x']-fill_region['width']/2, fill_region['z']-fill_region['height']/2,
                          fill_region['x']+fill_region['width']/2, fill_region['z']+fill_region['height']/2]
            xl = min([x-r for x,z,r in pts+pipes] + ([region[0]] if region else []))
            xr = max([x+r for x,z,r in pts+pipes] + ([region[2]] if region else []))
            zb = min([z-r for x,z,r in pts+pipes] + ([region[1]] if region else []))
            zt = max([z+r for x,z,r in pts+pipes] + ([region[3]] if region else []))
            step = max(xr-xl, zt-zb) * .22
            xl, xr, zb, zt = xl-step, xr+step, zb-step, zt+step
            scale = min((right-left)/(xr-xl), (h-50)/(zt-zb))
            xy = lambda x,z: ((left+right)/2+(x-(xl+xr)/2)*scale, h/2+(z-(zt+zb)/2)*scale)
            if region:
                x,z=xy(*region[:2])
                box(x,z,(region[2]-region[0])*scale,(region[3]-region[1])*scale,'#E5EBEF')
            if sec.get('kind') == 'ground' and zb <= 0 <= zt:
                _, z = xy(0,0)
                stroke()
                c.line(left,z,right,z)
                label(left,z+4,'地表 z = 0')
            for x,z,r in pipes:
                stroke()
                c.circle(*xy(x,z), r*scale, stroke=1, fill=0)
            for i, (x,z,r) in enumerate(pts):
                cx, cy = xy(x,z)
                fill('#D9ECF8')
                stroke(BLUE)
                c.circle(cx,cy,r*scale,stroke=1,fill=1)
                if r*scale >= 8:
                    fill(INK)
                    c.setFont(FONT, 7)
                    c.drawCentredString(cx, cy-2.5, str(i+1))
            label(w*.67,h-23,'保存敷设几何')
            template = sec.get('layout_template') or {}
            if number(template.get('depth')):
                label(w*.67,h-43,'中心埋深 '+short(template['depth'])+' m')
            if number(template.get('spacing')):
                label(w*.67,h-59,'中心距 '+short(template['spacing']*1000)+' mm')
            label(w*.67,h-75,'外包络直径 '+short(outside*1000)+' mm')
            label(w*.67,21,'原始 x / z 坐标见敷设表')
        elif self.kind == 'sweep':
            pts, axis = self.data
            valid=[(x,y) for x,y in pts if number(y)]
            xl,xr=min(x for x,_ in pts),max(x for x,_ in pts)
            lo,hi=min(y for _,y in valid),max(y for _,y in valid)
            pad=max((hi-lo)*.12,abs(hi)*.01,.01)
            lo,hi=lo-pad,hi+pad
            left,bottom,top=55,32,h-31
            xy=lambda x,y:(left+(x-xl)/(xr-xl or 1)*(w-left-20),bottom+(y-lo)/(hi-lo)*(top-bottom))
            label(14,h-19,'允许电流 (A)')
            label(w-15,8,axis,right=True)
            for i in range(5):
                v=lo+(hi-lo)*i/4
                _,y=xy(xl,v)
                stroke()
                c.line(left,y,w-20,y)
                label(left-5,y-2,short(v),right=True)
            label(left,bottom-14,short(xl))
            label(w-20,bottom-14,short(xr),right=True)
            previous=None
            for x,y in pts:
                if not number(y):
                    previous=None  # never interpolate a refused or missing point
                    continue
                point=xy(x,y)
                stroke(BLUE,1.5)
                if previous is not None:
                    c.line(*previous,*point)
                fill(BLUE)
                c.circle(*point,2.5,stroke=0,fill=1)
                previous=point
        elif self.kind == 'field':
            points, tris, temps = self.data
            x0,x1 = min(x for x,z in points),max(x for x,z in points)
            z0,z1 = min(z for x,z in points),max(z for x,z in points)
            lo,hi = min(temps),max(temps)
            scale=min((w-108)/(x1-x0 or 1),(h-48)/(z1-z0 or 1))
            xy=lambda i:(16+(points[i][0]-x0)*scale,24+(points[i][1]-z0)*scale)
            palette=['#1A578F','#3188A8','#60AEAC','#AFCAA2','#E6CC88','#E4A063','#B45045']
            for triangle in tris:
                avg=sum(temps[i] for i in triangle)/3
                color=palette[min(6,int((avg-lo)/(hi-lo or 1)*7))]
                path=c.beginPath()
                path.moveTo(*xy(triangle[0]))
                for i in triangle[1:]:
                    path.lineTo(*xy(i))
                path.close()
                fill(color)
                c.drawPath(path,stroke=0,fill=1)
            label(15,9,'保存网格坐标 X–Z（m）')
            label(w-70,h-18,'温度 °C')
            for i,color in enumerate(palette):
                y=27+14*i
                box(w-69,y,13,14,color)
                label(w-51,y+2,short(lo+(hi-lo)*(i+.5)/7))
            label(w-69,12,'节点范围 '+short(lo)+'–'+short(hi),size=7)
        elif self.kind == 'temperature':
            states = self.data
            minimum=min([0]+[min(s['limit_c'],s['conductor_c']) for s in states])
            maximum=max(max(s['limit_c'],s['conductor_c']) for s in states)
            left, room = 88, w-185
            sx=lambda n:left+(n-minimum)/(maximum-minimum or 1)*room
            for i,s in enumerate(states):
                y=h-42-i*20
                label(10,y+1,name(s))
                box(left,y,sx(s['conductor_c'])-left,8,BLUE)
                stroke(ORANGE,1.5)
                c.line(sx(s['limit_c']),y-3,sx(s['limit_c']),y+12)
                label(w-9,y+1,short(s['conductor_c'])+' / '+short(s['limit_c'])+' °C',right=True)
            box(left,12,12,6,BLUE)
            label(left+17,11,'导体温度')
            stroke(ORANGE,1.5)
            c.line(left+95,10,left+95,19)
            label(left+101,11,'导体温限')
        elif self.kind in ('thermal','losses'):
            rows, specs, unit = self.data
            limit=max(sum(v or 0 for v in values) for _,values in rows)
            if limit <= 0:
                return
            for i,(label_text, values) in enumerate(rows):
                y=h-26-i*19
                label(10,y+1,label_text)
                start=89
                for j,v in enumerate(values):
                    if v:
                        width=(w-159)*v/limit
                        box(start,y,width,8,COLORS[j])
                        start+=width
                label(w-9,y+1,f'{short(sum(v or 0 for v in values))} {unit}',right=True)
            for i, (_,value) in enumerate(specs):
                x=12+(i%3)*(w-19)/3
                y=24 if i<3 and len(specs)>3 else 10
                box(x,y,9,6,COLORS[i])
                label(x+13,y-1,value)


def figures(run):
    """Yield title, flowable, caption; unavailable outputs are explicitly identified."""
    summary = run.get('summary') or {}
    document = run.get('document') or {}
    cable = run['inputs']['cable']
    outside = cable.get('summary', {}).get('outer_diameter_m')
    sections = document.get('sections') or []
    if sections and number(outside) and outside > 0:
        sec = sections[0]
        placements = sec.get('placements') or []
        if placements and len(placements) <= 36 and all(number(p.get('x')) and number(p.get('z')) for p in placements):
            yield ('敷设位置与外包络', Chart('install',(placements,sec,outside),144),
                   '保存计算坐标、布置及外包络等比例示意；不表示制造截面或土壤温度。编号顺序与敷设表一致。')
    if run['kind'] == 'rating' and run['status'] == 'succeeded':
        any_temperatures = False
        for key, domain in [('operating','保存负荷'),('rated','额定工况')]:
            states=(summary.get(key) or {}).get('cables') or []
            temperatures=[s for s in states if number(s.get('conductor_c')) and number(s.get('limit_c'))]
            for offset in range(0,len(temperatures),10):
                page=temperatures[offset:offset+10]
                any_temperatures=True
                yield (domain+' / 导体温度与温限', Chart('temperature',page,59+20*len(page)),
                       '同一保存工况内逐电缆对比；右端为导体温度 / 温限。额定工况不能当作保存负荷工况。')
            if not temperatures:
                yield (None, None, domain+'的导体温度未输出，不绘制该工况的温度图。')
            for chart, obj, name_, unit, defs in [
                ('losses','losses_w_m','损耗组分','W/m',[('conductor','导体'),('sheath','护套'),('armour','铠装'),('dielectric','介质')]),
                ('thermal','thermal_k_m_w','热阻组分','K·m/W',[('t1','T1'),('t2','T2'),('t3','T3'),('t4_air','T4 管内空气'),('t4_wall','T4 管壁'),('t4_soil','T4 土壤')]),
            ]:
                specs=[(part,lab) for part,lab in defs if any(number((s.get(obj) or {}).get(part)) and s[obj][part]>0 for s in states)]
                if not specs:
                    continue
                for offset in range(0,len(states),10):
                    rows=[]
                    for s in states[offset:offset+10]:
                        values=[(s.get(obj) or {}).get(k) for k,_ in specs]
                        if any(number(v) and v<0 for v in values):
                            continue
                        rows.append((name(s), [v if number(v) else None for v in values]))
                    if rows:
                        yield (domain+' / '+name_, Chart(chart,(rows,specs,unit),54+19*len(rows)),
                               '按保存分项绘制，右端为已绘组分和；未输出项不补值。'+('串并联关系以原热阻表为准，不把分项和视为等效总热阻。' if chart=='thermal' else ''))
        fields=[r.get('artifacts',{}).get('x-cablesim.temperature-field') for r in (run.get('result') or {}).get('cases',[])]
        field=next((r for r in fields if isinstance(r,dict)),None)
        if field:
            mesh=field.get('mesh') or {}
            points,tris,kelvin=mesh.get('points',[]),mesh.get('triangles',[]),field.get('temperature_k',[])
            valid=(0<len(points)==len(kelvin)<=8000 and 0<len(tris)<=12000
                   and all(len(p)==2 and all(number(v) for v in p) for p in points)
                   and all(number(k) for k in kelvin)
                   and all(len(t)==3 and all(isinstance(i,int) and 0<=i<len(points) for i in t) for t in tris))
            if valid:
                yield ('土壤温度场 / 保存网格',Chart('field',(points,tris,[k-273.15 for k in kelvin]),186),
                       '来自记录发布的温度场；三角形按三个已保存节点的平均温度分色。不是新求解或连续等温线。')
            else:
                yield (None,None,'本记录有温度场工件，但网格不可用于本模板，详见原始记录。')
        elif any_temperatures:
            yield (None,None,'本记录未发布土壤温度场；导体温度图不等于温度场。')
    if run['kind'] == 'sweep':
        sweep = run.get('sweep') or {}
        pts = [(p.get('value'),p.get('ampacity_a')) for p in sweep.get('points',[]) if number(p.get('value'))]
        if len({x for x,y in pts if number(y)}) >= 2:
            yield ('参数扫描 / 允许电流', Chart('sweep',(pts,sweep.get('label','扫描变量')+' ('+sweep.get('unit','')+')'),170),
                   '仅标记已求解的保存点；拒算或缺失处断线，不作补点或外推。')
        else:
            yield (None,None,'可用扫描点不足两点，不绘制趋势曲线。')
