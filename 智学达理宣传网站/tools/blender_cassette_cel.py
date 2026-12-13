"""Build the archive cartridge entirely in glTF design coordinates (+Z faces viewer).
blender -b --factory-startup -P blender_cassette_cel.py -- <output.glb> <logo.png> <proof_dir>
"""
import bpy
import json
import math
import struct
import sys
from pathlib import Path
import numpy as np
from mathutils import Vector, geometry

out, logo, proof = map(Path, sys.argv[sys.argv.index('--') + 1:])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
FRONT, BACK, FLOOR, GLASS = .210, -.130, .120, .230
D = GLASS + .002
INK = '17151c'

def linear(h):
    rgb = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in rgb)

parts = {}
materials = {}
def surface(name, color, alpha=1, unlit=False):
    m = bpy.data.materials.new(name); m.use_nodes = True
    m.use_backface_culling = True
    rgba = (*linear(color), 1); m.diffuse_color = (*rgba[:3], alpha)
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = rgba
    bs.inputs['Roughness'].default_value = .88
    bs.inputs['Alpha'].default_value = alpha
    if unlit:
        bs.inputs['Base Color'].default_value = (0,0,0,1)
        bs.inputs['Emission Color'].default_value = rgba
        bs.inputs['Emission Strength'].default_value = 1
    if alpha < 1: m.surface_render_method = 'BLENDED'
    materials[name] = m; parts[name] = ([], [])
    return m

for n,c in [('Cel_Body','f3ece0'),('Cel_Body_Side','e3d6c4'),('Amber_Lightguide','f2b54a'),
            ('Titanium_Fasteners','9aa3ab'),('Champagne_Index','e9c98f'),('Cel_Rings','ac9982'),
            ('Label_Well','ddd2c4'),('Team_Logo','ffffff')]: surface(n,c)
for n in ['Ink_Outline','Ink_Bezel','Ink_Rims']: surface(n,INK,unlit=True)
# Flat printing ink: no specular white sheen on the bezel.
materials['Ink_Bezel'].node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=0
surface('Glass_Pane','eef6ff',.16,True); surface('Glass_Glint','ffffff',.78,True)
surface('Glass_Spark','ffffff',1,True); surface('Glass_Sweep','ffffff',.42,True)

def xy(points, z): return [(x,y,z) for x,y in points]
def face(name, pts, reverse=False):
    vs,fs = parts[name]; i = len(vs); vs.extend((x,-z,y) for x,y,z in pts)
    indices = list(range(i,len(vs))); fs.append(indices[::-1] if reverse else indices)
def cap(n,loop,z,flip=False): face(n,xy(loop,z),flip)
def link(n, lower, za, upper, zb, flip=False):
    assert len(lower)==len(upper)
    for i in range(len(lower)):
        j = (i+1)%len(lower)
        face(n,[( *lower[i],za),(*lower[j],za),(*upper[j],zb),(*upper[i],zb)],flip)
def ring(n,outer,inner,z): link(n,outer,z,inner,z)
def solid(n,loop,a,b):
    link(n,loop,a,loop,b); cap(n,loop,b); cap(n,loop,a,True)
def rect(l,b,r,t,c=0):
    if not c: return [(l,b),(r,b),(r,t),(l,t)]
    return [(l+c,b),(r-c,b),(r,b+c),(r,t-c),(r-c,t),(l+c,t),(l,t-c),(l,b+c)]
def roundrect(l,b,r,t,rad,steps=4):
    p=[]
    for x,y,a in [(r-rad,b+rad,-90),(r-rad,t-rad,0),(l+rad,t-rad,90),(l+rad,b+rad,180)]:
        for k in range(steps+1):
            v=math.radians(a+90*k/steps);p.append((x+rad*math.cos(v),y+rad*math.sin(v)))
    return p
def shell(s): return roundrect(-2.5+s,s,2.5-s,3.7-s,.145-s,4)
# Two segments round each transition from broad face to side wall. The hull
# follows only the exterior envelope; no ink polys cover the recessed floors.
profile=[(.06,BACK),(.06*(1-2**-.5),BACK+.06*(1-2**-.5)),(0,BACK+.06),
         (0,FRONT-.06),(.06*(1-2**-.5),FRONT-.06*(1-2**-.5)),(.06,FRONT)]
cap('Cel_Body_Side',shell(.06),BACK,True)
for (s,a),(t,b) in zip(profile,profile[1:]): link('Cel_Body_Side',shell(s),a,shell(t),b)
hull=[]
for j,(s,z) in enumerate(profile):
    theta=math.radians([-90,-45,0,0,45,90][j]); k=.018*math.cos(theta)
    hull.append((roundrect(-2.5+s-k,s-k,2.5-s+k,3.7-s+k,.145-s+k),z+.018*math.sin(theta)))
for (p,a),(q,b) in zip(hull,hull[1:]): link('Ink_Outline',p,a,q,b,True)
cap('Ink_Outline',*hull[0]); cap('Ink_Outline',*hull[-1],True)

def bay(g=0):
    l,b,r,t=-1.84-g,.26-g,1.44+g,2.20+g;c=.105
    return [(l+c,b),(.91,b),(.96,b-.05),(1.18,b-.05),(1.23,b),(r-c,b),
            (r,b+c),(r,t-c),(r-c,t),(-1.33,t),(-1.38,t+.05),(-1.60,t+.05),(-1.65,t),
            (l+c,t),(l,t-c),(l,b+c)]
label=rect(-1.895,2.78,-.825,3.30,.03); sticker=rect(.975,2.78,1.805,3.315,.045)
# Constrained triangulation leaves actual holes in the front skin (not dark decals).
loops=[shell(.06),bay(),label,sticker]; verts=[]; edges=[]
for loop in loops:
    i=len(verts); verts.extend(map(Vector,loop)); edges.extend((i+j,i+(j+1)%len(loop)) for j in range(len(loop)))
def inside(x,y,poly):
    return sum((a[1]>y)!=(b[1]>y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0] for a,b in zip(poly,poly[1:]+poly[:1]))%2
v,_,tris,*_=geometry.delaunay_2d_cdt(verts,edges,[],0,1e-7)
for ids in tris:
    p=[tuple(v[i]) for i in ids]; x,y=map(lambda q:sum(q)/3,zip(*p))
    if inside(x,y,loops[0]) and not any(inside(x,y,h) for h in loops[1:]): cap('Cel_Body',p,FRONT)
for loop,z,floorname in [(bay(),FLOOR,'Cel_Body_Side'),(label,.170,'Label_Well'),(sticker,.178,'Label_Well')]:
    link('Cel_Body_Side',loop,z,loop,FRONT,True);cap(floorname,loop,z)
# Bezel with a distinct chamfer highlight on the inside wall and paired key notches.
link('Ink_Bezel',bay(.06),FRONT,bay(.06),.225); ring('Ink_Bezel',bay(.06),bay(),.225)
link('Ink_Bezel',bay(),FRONT,bay(),.225,True)
for outer,inner in [(rect(-1.933,2.742,-.787,3.338,.06),label),(rect(.937,2.742,1.843,3.353,.075),sticker)]:
    ring('Ink_Rims',outer,inner,.213);link('Ink_Rims',outer,FRONT,outer,.213);link('Ink_Rims',inner,FRONT,inner,.213,True)
ring('Ink_Rims',shell(.065),shell(.100),FRONT+.001)
# Four slotted fasteners. The slots are cut into the head, with a dark floor.
def circle(x,y,r,m):return [(x+r*math.cos(2*math.pi*j/m),y+r*math.sin(2*math.pi*j/m)) for j in range(m)]
for x in [-2.25,2.25]:
    for y in [.245,3.455]:
        solid('Ink_Rims',circle(x,y,.108,20),FRONT,.214)
        link('Titanium_Fasteners',circle(x,y,.088,20),.214,circle(x,y,.075,20),.224)
        cap('Titanium_Fasteners',circle(x,y,.075,20),.224)
        a=math.radians(32 if x*y>0 else -32)
        cap('Ink_Rims',[(x+u*math.cos(a)-v*math.sin(a),y+u*math.sin(a)+v*math.cos(a)) for u,v in rect(-.056,-.017,.056,.017,.008)],.225)
# The index grip projects forward rather than beyond the 3.7-high layout envelope.
solid('Ink_Rims',rect(.46,3.405,1.86,3.68,.065),FRONT,.217)
solid('Champagne_Index',rect(.51,3.44,1.81,3.67,.045),.217,.248)
for i in range(3): cap('Ink_Rims',rect(1.51+.085*i,3.50,1.545+.085*i,3.61,.012),.249)
solid('Ink_Rims',roundrect(-2.34,.42,-2.13,3.27,.098),FRONT,.216)
solid('Amber_Lightguide',roundrect(-2.30,.46,-2.17,3.23,.062),.216,.226)
# Stamped indexing along the display rail, deliberately broad enough to sample on the wall.
for i in range(5): cap('Ink_Rims',rect(-2.105,1.01+i*.30,-2.025 if i%2 else -1.98,1.046+i*.30),.212)
for x,y,r in [(1.94,1.68,.255),(1.94,.91,.185)]:
    o=circle(x,y,r,32); i=circle(x,y,r-.082,32)
    ring('Ink_Rims',circle(x,y,r+.033,32),circle(x,y,r-.116,32),.211)
    ring('Cel_Rings',o,i,.223);link('Cel_Rings',o,.211,o,.223);link('Cel_Rings',i,.211,i,.223,True)

# Pane and specular graphics have physical depth offsets; sweep is clipped by the runtime.
pane=roundrect(-2.42,.08,2.42,3.62,.095)
cap('Glass_Pane',pane,GLASS); cap('Glass_Sweep',pane,D)
def stripe(x,y,w,h):return [(x,y),(x+w,y),(x+w+.625*h,y+h),(x+.625*h,y+h)]
for x,y,h in [(-.96,2.32,1.09),(1.07,.37,.66)]:
    for dx,w in [(0,.17),(.23,.05)]:cap('Glass_Glint',stripe(x+dx,y,w,h),D)
cap('Glass_Spark',rect(-2.07,3.54,.28,3.566,.009),D);cap('Glass_Spark',rect(2.33,2.43,2.355,3.21,.009),D)
for x,y,r in [(.04,3.37,.122),(1.69,1.14,.087)]:
    cap('Glass_Spark',[(x+math.cos(j*math.pi/4)*r*(.23 if j%2 else 1),y+math.sin(j*math.pi/4)*r*(.23 if j%2 else 1)) for j in range(8)],D)
# Bake the previous rounded team sticker, including its transparent border.
im=bpy.data.images.load(str(logo)); w,h=im.size; pix=np.empty(w*h*4,dtype=np.float32);im.pixels.foreach_get(pix);pix=pix.reshape(h,w,4)
W,H=512,320;Y,X=np.mgrid[:H,:W];dx=np.abs(X-(W-1)/2)-(W/2-37);dy=np.abs(Y-(H-1)/2)-(H/2-37)
sdf=np.hypot(np.maximum(dx,0),np.maximum(dy,0))+np.minimum(np.maximum(dx,dy),0)-34
plate=np.zeros((H,W,4),dtype=np.float32);plate[:,:,:3]=linear(INK);plate[:,:,3]=np.clip(.5-sdf,0,1);plate[sdf < -10,:3]=[1,.956,.871]
sw,sh=350,223;l,b=(W-sw)//2,(H-sh)//2;s=pix[(np.arange(sh)*h//sh)[:,None],(np.arange(sw)*w//sw)[None,:]]
region=plate[b:b+sh,l:l+sw,:3];region[:]=region*(1-s[:,:,3:])+s[:,:,:3]*s[:,:,3:]
tex=bpy.data.images.new('Team sticker',width=W,height=H,alpha=True);tex.pixels.foreach_set(plate.ravel());tex.pack()
m=materials['Team_Logo'];tree=m.node_tree;node=tree.nodes.new('ShaderNodeTexImage');node.image=tex
for a,b in [('Color','Base Color'),('Alpha','Alpha')]:tree.links.new(node.outputs[a],tree.nodes.get('Principled BSDF').inputs[b])
cap('Team_Logo',rect(1.01,2.81,1.77,3.285),.181)
objects={}
for n,(vertices,faces) in parts.items():
    mesh=bpy.data.meshes.new(n);mesh.from_pydata(vertices,[],faces);mesh.update();mesh.materials.append(materials[n]);o=bpy.data.objects.new(n,mesh);scene.collection.objects.link(o);objects[n]=o
    if n=='Team_Logo':
        uv=mesh.uv_layers.new();
        for loop,coords in zip(uv.data,[(0,0),(1,0),(1,1),(0,1)]):loop.uv=coords
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',export_yup=True,export_normals=True)
data=out.read_bytes();doc=json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
total=0
for mesh in doc['meshes']:
    count=sum(doc['accessors'][p['attributes']['POSITION']]['count'] for p in mesh['primitives']);total+=count;print(mesh['name'],count)
assert {m['name'] for m in doc['meshes']}==set(parts) and total<=40000 and doc['images'][0].get('bufferView') is not None
print('Exported vertex total:',total)
print('glTF: bay center=(-0.200,1.230), size=(3.280,1.940), floor z=0.120, card z=0.123')
print('glTF: label center=(-1.360,3.040), floor z=0.170, canvas z=0.173')
print('glTF: logo center=(1.390,3.0475), floor z=0.178, sticker z=0.181')
print('glTF: body front z=0.210, bezel z=0.225, pane z=0.230, graphics z=0.232')
# The proof uses the actual exported geometry; only the animation-only sweep is hidden.
objects['Glass_Sweep'].hide_render=True
# EEVEE camera backface culling is explicit for the inverted hull.
t=materials['Ink_Outline'].node_tree;geo=t.nodes.new('ShaderNodeNewGeometry');mix=t.nodes.new('ShaderNodeMixShader');tr=t.nodes.new('ShaderNodeBsdfTransparent');t.links.new(geo.outputs['Backfacing'],mix.inputs[0]);t.links.new(t.nodes.get('Principled BSDF').outputs[0],mix.inputs[1]);t.links.new(tr.outputs[0],mix.inputs[2]);t.links.new(mix.outputs[0],t.nodes.get('Material Output').inputs[0]);materials['Ink_Outline'].surface_render_method='DITHERED'
scene.render.engine='BLENDER_EEVEE_NEXT'
scene.eevee.taa_render_samples=32
world=bpy.data.worlds.new('Studio');scene.world=world;world.use_nodes=True;world.node_tree.nodes.get('Background').inputs[0].default_value=(.42,.47,.51,1)
scene.view_settings.view_transform='Standard';scene.render.resolution_x=1200;scene.render.resolution_y=900;scene.render.resolution_percentage=100;scene.render.use_freestyle=False
focus=Vector((0,0,1.85))
for pos,power,size in [((-4,-6,8),460,6),((5,-4,4),175,4),((0,3,6),220,5)]:
    bpy.ops.object.light_add(type='AREA',location=pos);o=bpy.context.object;o.data.energy=power;o.data.shape='DISK';o.data.size=size;o.rotation_euler=(focus-o.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add();cam=bpy.context.object;scene.camera=cam;cam.data.type='ORTHO'
proof.mkdir(parents=True,exist_ok=True)
for filename,pos,scale in [('20-model.png',(3.25,-11,4.40),5.88),('20-model-side.png',(8.5,-5.6,4.45),6.65)]:
    cam.location=pos;cam.rotation_euler=(focus-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=scale
    scene.render.filepath=str(proof/filename);bpy.ops.render.render(write_still=True)
