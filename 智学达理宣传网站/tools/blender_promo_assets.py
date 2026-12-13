"""Blender -b --factory-startup --python-exit-code 1 -P <this file>. Front is -Y."""
import bpy
import json
import math
import struct
from pathlib import Path
from mathutils import Vector
from math import sin, cos, pi

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets'
PROOF = ROOT / 'verification'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
colors = dict(cream='fff0ce', ink='17151c', gold='ffda57', orange='f28a25', ochre='ffb42c', red='fb4647', blue='3c5fb0', lilac='a7b5ff', mint='75d9bd', ice='d5f8fa', white='fffaf0')
mats = {}
for name, h in colors.items():
    rgb = [int(h[i:i+2],16)/255 for i in (0,2,4)]
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*[v/12.92 if v < .04045 else ((v+.055)/1.055)**2.4 for v in rgb], 1)
    mats[name] = m

def assign(o, material):
    o.data.materials.append(mats[material]); return o

def vertex(p):
    x,y,z = p; return Vector((x,-z,y))

def ball(name, p, size, m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, location=vertex(p))
    o=bpy.context.object; o.name=name; o.scale=(size[0],size[2],size[1]); assign(o,m)
    for f in o.data.polygons: f.use_smooth=True
    return o

def tube(name, pts, r, m, closed=False):
    c=bpy.data.curves.new(name,'CURVE'); c.dimensions='3D'; c.resolution_u=1; c.bevel_depth=r; c.bevel_resolution=2; c.use_fill_caps=True
    s=c.splines.new('POLY'); s.points.add(len(pts)-1); s.use_cyclic_u=closed
    for a,p in zip(s.points,pts): a.co=(*vertex(p),1)
    o=bpy.data.objects.new(name,c); scene.collection.objects.link(o); assign(o,m)
    bpy.context.view_layer.objects.active=o; o.select_set(True); bpy.ops.object.convert(target='MESH'); o.select_set(False); return o

def plate(name, coords, depth, bevel, m):
    c=bpy.data.curves.new(name,'CURVE'); c.dimensions='2D'; c.fill_mode='BOTH'; c.extrude=depth/2; c.bevel_depth=bevel; c.bevel_resolution=3
    s=c.splines.new('POLY'); s.points.add(len(coords)-1); s.use_cyclic_u=True
    for v,(x,y) in zip(s.points,coords): v.co=(x,y,0,1)
    o=bpy.data.objects.new(name,c); scene.collection.objects.link(o); o.rotation_euler.x=pi/2; assign(o,m)
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active=o; bpy.ops.object.convert(target='MESH'); return o

def stroke(name, pts, r, material):
    # Closed silhouette of a round-ended stroke, with a short miter at each bend.
    pts=list(map(Vector,pts)); dirs=[(b-a).normalized() for a,b in zip(pts,pts[1:])]; ns=[Vector((-d.y,d.x)) for d in dirs]; sides=[]
    for i,p in enumerate(pts):
        n=ns[max(0,i-1)]; after=ns[min(i,len(ns)-1)]; normal=(after+n).normalized(); sides.append(normal*r/max(.25,normal.dot(n)))
    coords=[p+s for p,s in zip(pts,sides)]
    for end in [True,False]:
        j=-1 if end else 0; n=sides[j] if end else -sides[j]; angle=math.atan2(n.y,n.x)
        coords.extend(pts[j]+Vector((cos(angle-k*pi/12),sin(angle-k*pi/12)))*r for k in range(1,13))
        if end: coords.extend(pts[i]-sides[i] for i in reversed(range(len(pts)-1)))
    return plate(name,coords[:-1],.28,.035,material)

def join(objects,name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    o=objects[0]; bpy.context.view_layer.objects.active=o; bpy.ops.object.join(); o.name=name; return o

def finish(name,limit,scale,focus=(0,0,0),layout=None):
    out=ASSETS/(name+'.glb'); bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',export_yup=True)
    data=out.read_bytes(); doc=json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
    count=sum(doc['accessors'][p['attributes']['POSITION']]['count'] for m in doc['meshes'] for p in m['primitives']); print(f'{name}: {count} exported vertices / {limit}',flush=True); assert count<=limit
    if layout:
        for o,pos in layout:o.location+=vertex(pos)
    bpy.ops.object.camera_add(); cam=bpy.context.object; scene.camera=cam; cam.data.type='ORTHO'; cam.data.ortho_scale=scale; target=vertex(focus); cam.location=target+Vector((.9,-7,.95)); cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
    scene.render.engine='BLENDER_WORKBENCH'; shade=scene.display.shading; shade.color_type='MATERIAL'; shade.light='STUDIO'; shade.show_object_outline=True; shade.show_shadows=True; shade.show_cavity=True; shade.cavity_type='WORLD'; shade.background_type='VIEWPORT'; shade.background_color=(.12,.13,.18); scene.view_settings.view_transform='Standard'; scene.render.resolution_x=800; scene.render.resolution_y=560; scene.render.resolution_percentage=100
    scene.render.filepath=str(PROOF/('30-'+name+'.png')); bpy.ops.render.render(write_still=True); bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)

body=ball('Body',(0,0,0),(.43,.42,.36),'cream')
for v in body.data.vertices:v.co.z=max(v.co.z,-.9)
ball('Visor',(0,.08,.27),(.35,.23,.14),'ink')
for side,sign in [('L',-1),('R',1)]:
    ball('Eye_'+side,(sign*.135,.1,.405),(.038,.064,.022),'ice'); ball('Arm_'+side,(sign*.4,-.07,.02),(.106,.135,.104),'orange'); ball('Boot_'+side,(sign*.19,-.35,.03),(.125,.07,.13),'blue')
tube('Antenna',[(.06,.34,0),(.14,.54,0)],.025,'ink'); ball('Antenna_Lamp',(.15,.56,0),(.075,)*3,'gold')
for name,sign,mat in [('Ring_A',1,'orange'),('Ring_B',-1,'blue')]:
    pts=[(.59*cos(t),sign*.23*cos(t)+.12*sin(t)-.065,.49*sin(t)) for t in [i*2*pi/56 for i in range(56)]]; tube(name,pts,.017,mat,True)
# Raised cream badge with the actual transparent logo printed on a UV plane.
ball('Badge_Plate',(0,-.19,.32),(.145,.09,.035),'white'); bpy.ops.mesh.primitive_plane_add(size=1,location=vertex((0,-.19,.356)),rotation=(pi/2,0,0)); o=bpy.context.object; o.name='Badge_Print'; o.scale=(.21,.135,1)
m=bpy.data.materials.new('Badge_Team_Logo'); m.use_nodes=True; im=m.node_tree.nodes.new('ShaderNodeTexImage'); im.image=bpy.data.images.load(str(ASSETS/'team-logo.png')); im.image.pack(); bs=m.node_tree.nodes.get('Principled BSDF'); m.node_tree.links.new(im.outputs['Color'],bs.inputs['Base Color']); m.node_tree.links.new(im.outputs['Alpha'],bs.inputs['Alpha']); o.data.materials.append(m)
finish('buddy',6000,1.84,(0,.085,0))
left=stroke('Logo_Left',[(-.67,.91),(-1.57,0),(-.67,-.92)],.163,'orange');left.data.materials.append(mats['ochre'])
for f in left.data.polygons:
    if f.center.y<0:f.material_index=1
stroke('Logo_Check',[(-.57,-.07),(-.39,0),(-.15,-.64),(.47,.59)],.155,'red'); stroke('Logo_Right',[(.71,.91),(1.61,0),(.71,-.92)],.163,'blue'); finish('logo3d',8000,4.45)
layout=[]
def prop(name,objects,i):
    o=join(objects,name); bpy.ops.object.transform_apply(location=True,rotation=True,scale=True); layout.append((o,((i%3-1)*1.4,(.5-i//3)*1.28,0)))
prop('Pendulum',[tube('frame',[(-.44,-.43,0),(-.37,.45,0),(.36,.45,0),(.44,-.43,0)],.045,'lilac'),tube('base',[(-.51,-.45,0),(.51,-.45,0)],.058,'cream'),tube('cord',[(0,.44,0),(.19,-.13,.07)],.016,'ink'),ball('bob',(.2,-.19,.07),(.14,)*3,'gold')],0)
flask=[plate('glass',[(-.14,.49),(.14,.49),(.14,.15),(.41,-.35),(.36,-.46),(-.36,-.46),(-.41,-.35),(-.14,.15)],.17,.032,'ice')]; liquid=plate('liquid',[(-.23,-.09),(.03,-.13),(.24,-.09),(.35,-.34),(.32,-.385),(-.32,-.385),(-.35,-.34)],.015,.012,'mint'); liquid.location.y=-.116;flask.append(liquid);flask.append(tube('lip',[(-.18,.49,0),(.18,.49,0)],.043,'blue'));prop('Flask',flask,1)
def helix(t,sign):return (sign*.21*cos(t*2.5*pi),t-.5,sign*.16*sin(t*2.5*pi))
strands=[tube('rail',[helix(i/32,s) for i in range(33)],.044,m) for s,m in [(1,'red'),(-1,'blue')]];strands.extend(tube('rung',[helix(t,1),helix(t,-1)],.026,'gold') for t in [i/9 for i in range(10)]);prop('DNA',strands,2)
magnet=[tube('bow',[(-.32,-.28,0)]+[(.32*cos(i*pi/32),.08+.32*sin(i*pi/32),0) for i in reversed(range(33))]+[(.32,-.28,0)],.12,'red')];magnet.extend(tube('pole',[(s*.32,-.25,0),(s*.32,-.46,0)],.122,m) for s,m in [(-1,'ice'),(1,'blue')]);prop('Magnet',magnet,3)
rule=[tube('arc',[(.46*cos(i*pi/40),.46*sin(i*pi/40)-.2,0) for i in range(41)],.063,'gold'),tube('rail',[(-.5,-.21,0),(.5,-.21,0)],.063,'ochre')];rule.extend(tube('tick',[(r*cos(t),r*sin(t)-.2,.04) for r in [.35,.44]],.017,'ink') for t in [i*pi/10 for i in range(1,10)]);prop('Protractor',rule,4)
leaf=[plate('blade',[(-.37,-.39),(-.42,-.17),(-.36,.11),(-.16,.34),(.46,.49),(.37,.01),(.17,-.3),(-.09,-.41)],.1,.035,'mint'),tube('vein',[(-.48,-.48,.1),(.36,.4,.1)],.022,'blue')];leaf.extend(tube('vein',[(x,x,.1),(x-.045,x+.19,.1)],.018,'blue') for x in [-.21,-.02,.15]);prop('Leaf',leaf,5)
finish('props',15000,4.55,layout=layout)
