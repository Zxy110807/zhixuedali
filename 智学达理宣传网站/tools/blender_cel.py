"""Bake ink geometry in Blender world space (glTF +Z front maps to Blender -Y)."""
import bpy
import bmesh
import math
import sys
import json
import struct
from pathlib import Path
from mathutils import Vector

source, dest, logo = map(Path, sys.argv[sys.argv.index('--') + 1:])
root = dest.parent.parent
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source))
originals = {o.name.split('.')[0]: o for o in bpy.context.scene.objects if o.type == 'MESH'}
scene = bpy.context.scene
addons = []

def material(name, color):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = color
    mat.use_nodes = True
    mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = color
    mat.use_backface_culling = True
    return mat

def object_from_data(name, data, mat):
    data.materials.clear()
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    addons.append(obj)
    return obj

def activate(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

def cleaned_copy(name):
    src = originals[name]
    bm = bmesh.new()
    bm.from_mesh(src.data)
    bm.transform(src.matrix_world)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00001)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(.8), verts=list(bm.verts), edges=list(bm.edges))
    bm.normal_update()
    return bm

ink = (.008, .007, .010, 1)
curve = bpy.data.curves.new('Feature strokes', 'CURVE')
curve.dimensions = '3D'; curve.bevel_depth = .006; curve.bevel_resolution = 0
for name in ['Frosted_Polymer', 'Ivory_Edges', 'Optical_Edges', 'Titanium_Fasteners', 'Printed_Label']:
    bm = cleaned_copy(name)
    # Only the two outer casings contribute rear silhouette strokes.
    for edge in bm.edges:
        a,b = (v.co for v in edge.verts)
        if edge.calc_length() < .038: continue
        back = max(a.y,b.y) > .03
        if back and name not in ('Frosted_Polymer','Ivory_Edges'): continue
        if not edge.is_boundary:
            angle = edge.calc_face_angle(0)
            if back and angle <= math.radians(60): continue
            if not back and angle < math.radians(35): continue
        s = curve.splines.new('POLY'); s.points.add(1)
        for pt, co in zip(s.points, (a,b)): pt.co = (*co,1)
    bm.free()
lines = object_from_data('Ink_Lines',curve,material('Ink_Lines',ink)); activate(lines)
bpy.ops.object.convert(target='MESH')

def front_mesh(name, quads, mat):
    verts = [(x,-d,z) for quad in quads for x,z,d in quad]
    faces = [tuple(range(i,i+4)) for i in range(0,len(verts),4)]
    mesh = bpy.data.meshes.new(name); mesh.from_pydata(verts,[],faces); mesh.update()
    return object_from_data(name, mesh, mat)

def stripe(x,z,w,h,lean,d):
    return [(x,z,d),(x+w,z,d),(x+w+lean,z+h,d),(x+lean,z+h,d)]
glass = originals['Frosted_Polymer']
glass_front = -min((glass.matrix_world @ v.co).y for v in glass.data.vertices)
d = glass_front + .004
print(f'Glass front glTF Z: {glass_front:.9f}; reflection plane: {d:.9f}', flush=True)
slope = math.tan(math.radians(32))
bands = [stripe(x+dx, z, w, h, h*slope, d) for x,z,h in [(-.95,2.33,1.12),(1.38,.38,.74)]
         for dx,w in [(0,.17),(.23,.05)]]
bright = (1,1,1,1)
glint = front_mesh('Glass_Glint', bands, material('Glass_Glint',bright))
sparks = [stripe(-2.14,3.57,3.98,.022,0,d),stripe(2.36,2.57,.022,.76,0,d)]
for x,z,r in [(-.08,3.42,.14),(1.98,1.12,.12)]:
    for i in range(4):
        angle = i*math.pi/2
        def rotated(a,b):
            return (x+a*math.cos(angle)-b*math.sin(angle), z+a*math.sin(angle)+b*math.cos(angle), d)
        sparks.append([rotated(0,0),rotated(.18*r,-.18*r),rotated(r,0),rotated(.18*r,.18*r)])
spark = front_mesh('Glass_Spark',sparks,material('Glass_Spark',bright))
# In the app the sweep shader clips this footprint to one moving band.
sweep = front_mesh('Glass_Sweep',[stripe(-2.30,.12,4.60,3.43,0,d)],material('Glass_Sweep',bright))
# Bake the rounded sticker backing and border into its alpha texture to use one draw call.
image = bpy.data.images.load(str(logo)); import numpy as np
w,h=image.size; pixels=np.empty(w*h*4,dtype=np.float32); image.pixels.foreach_get(pixels); pixels=pixels.reshape(h,w,4)
W,H=512,320
Y,X=np.mgrid[:H,:W]; dx=np.abs(X-(W-1)/2)-(W/2-37); dy=np.abs(Y-(H-1)/2)-(H/2-37)
sdf=np.hypot(np.maximum(dx,0),np.maximum(dy,0))+np.minimum(np.maximum(dx,dy),0)-34
plate=np.zeros((H,W,4),dtype=np.float32); plate[:,:,:3]=ink[:3];plate[:,:,3]=np.clip(.5-sdf,0,1)
plate[sdf < -10,:3]=[1,.956,.871]; sw,sh=350,223; left,bot=(W-sw)//2,(H-sh)//2
sample=pixels[(np.arange(sh)*h//sh)[:,None],(np.arange(sw)*w//sw)[None,:]]; region=plate[bot:bot+sh,left:left+sw,:3];region[:]=region*(1-sample[:,:,3:])+sample[:,:,:3]*sample[:,:,3:]
tex=bpy.data.images.new('Team sticker',width=W,height=H,alpha=True);tex.pixels.foreach_set(plate.ravel());tex.pack()
mat=material('Team_Logo',(1,1,1,1));tree=mat.node_tree;node=tree.nodes.new('ShaderNodeTexImage');node.image=tex;tree.nodes.active=node
for out,slot in [('Color','Base Color'),('Alpha','Alpha')]:tree.links.new(node.outputs[out],tree.nodes.get('Principled BSDF').inputs[slot])
obj=front_mesh('Team_Logo',[stripe(1.01,2.81,.76,.475,0,.266)],mat)
uv=obj.data.uv_layers.new();
for loop,coords in zip(uv.data,[(0,0),(1,0),(1,1),(0,1)]):loop.uv=coords
bpy.ops.object.select_all(action='DESELECT')
for obj in addons: obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(dest),export_format='GLB',use_selection=True,export_texcoords=True,export_normals=True)
b=dest.read_bytes(); doc=json.loads(b[20:20+struct.unpack_from('<I',b,12)[0]])
total=0
for mesh in doc['meshes']:
    count=sum(doc['accessors'][p['attributes']['POSITION']]['count'] for p in mesh['primitives']); total+=count;print(mesh['name'],count,flush=True)
print('Exported vertex total',total,flush=True); assert total<=45000 and len(doc['meshes'])==5
sweep.hide_render=True
# The workbench uses opaque solids, so composite the optical decals as overlays.
glint.show_in_front=spark.show_in_front=True
# Workbench texture mode needs a swatch to distinguish literal white from its default grey.
white=bpy.data.images.new('Reflection proof swatch',1,1);white.pixels[:]=(1,1,1,1);white.pack()
for decal in [glint,spark]:
    tree=decal.data.materials[0].node_tree;node=tree.nodes.new('ShaderNodeTexImage');node.image=white;tree.nodes.active=node
    decal.data.uv_layers.new()
# Workbench proof from the cassette front; texture mode reads the embedded sticker.
bpy.ops.object.camera_add(location=(.7,-10,2.45));camera=bpy.context.object
camera.rotation_euler=(Vector((0,0,1.85))-camera.location).to_track_quat('-Z','Y').to_euler();camera.data.type='ORTHO';camera.data.ortho_scale=6;scene.camera=camera
scene.render.engine='BLENDER_WORKBENCH';shading=scene.display.shading;shading.color_type='TEXTURE';shading.show_backface_culling=True;shading.show_cavity=True
scene.render.resolution_x=960;scene.render.resolution_y=700;scene.render.resolution_percentage=100;scene.render.filepath=str(root/'verification/02-model.png')
bpy.ops.render.render(write_still=True)
