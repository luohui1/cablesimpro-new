"""Build per-spec Blender scenes from CableSimPro CAD display meshes."""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import sys
import traceback
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from blender_model_common import decode_display_prototype, instance_matrix_rows, safe_asset_name

ROLE_NAMES = {
    "conductor":"导体", "conductor_screen":"导体屏蔽", "insulation":"绝缘",
    "insulation_screen":"绝缘屏蔽", "metallic_screen":"金属屏蔽", "metallic_sheath":"金属护套",
    "filler":"填充", "water_blocking":"阻水层", "binder":"包带", "tape":"绕包带",
    "bedding":"内衬层", "separator":"隔离层", "armour":"铠装", "oversheath":"外护套",
}
STYLES = {
    "conductor":((.72,.31,.10,1),.78,.28), "conductor_screen":((.12,.13,.15,1),.18,.34),
    "insulation":((.78,.84,.88,1),.04,.30), "insulation_screen":((.10,.12,.14,1),.12,.35),
    "metallic_screen":((.70,.34,.14,1),.72,.30), "metallic_sheath":((.58,.64,.69,1),.82,.25),
    "filler":((.78,.69,.48,1),0,.58), "water_blocking":((.33,.49,.56,1),0,.5),
    "binder":((.86,.73,.45,1),0,.46), "tape":((.65,.68,.71,1),.45,.35),
    "bedding":((.32,.36,.40,1),0,.52), "separator":((.65,.68,.70,1),0,.45),
    "armour":((.39,.43,.47,1),.82,.31), "oversheath":((.055,.10,.15,1),.08,.35),
}

def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--output", required=True)
    values = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    return parser.parse_args(values)

def collection(name, parent=None):
    col = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(col)
    return col

def look_at(obj, target):
    obj.rotation_euler = (Vector(target)-obj.location).to_track_quat("-Z","Y").to_euler()

def make_material(layer, sources, cache):
    role, ref = str(layer.get("role","oversheath")), str(layer.get("material","unknown"))
    key = (role,ref)
    if key in cache:
        return cache[key]
    source = sources.get(ref,{})
    label = str(source.get("label",ref)).lower()
    color, metal, rough = STYLES.get(role,STYLES["oversheath"])
    kind = str(source.get("standard_kind","")).lower()
    if role in ("conductor","metallic_screen"):
        if "aluminium" in kind or "铝" in label:
            color,metal,rough = ((.67,.72,.77,1),.82,.26)
        elif "steel" in kind or "钢" in label:
            color,metal,rough = ((.48,.53,.57,1),.86,.30)
    display_color = layer.get("display_color")
    if isinstance(display_color,(list,tuple)) and len(display_color) in (3,4):
        values = [float(v) for v in display_color]
        if max(values)>1: values=[v/255 for v in values]
        color=tuple((values+[1])[:4])
    mat=bpy.data.materials.new(f"{ref} · {ROLE_NAMES.get(role,role)}")
    mat.diffuse_color=color
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get("Principled BSDF")
    if shader:
        shader.inputs["Base Color"].default_value=color
        shader.inputs["Metallic"].default_value=metal
        shader.inputs["Roughness"].default_value=rough
    cache[key]=mat
    return mat

def add_camera(name, location, target, col, ortho=None):
    data=bpy.data.cameras.new(name)
    obj=bpy.data.objects.new(name,data)
    col.objects.link(obj)
    obj.location=location
    look_at(obj,target)
    if ortho:
        data.type="ORTHO"
        data.ortho_scale=ortho
    else:
        data.lens=55
    return obj

def add_light(name, location, target, energy, size, col):
    data=bpy.data.lights.new(name,"AREA")
    data.energy,data.shape,data.size=energy,"DISK",size
    obj=bpy.data.objects.new(name,data)
    col.objects.link(obj)
    obj.location=location
    look_at(obj,target)

def build_one(source_path, out):
    source=json.loads(Path(source_path).read_text(encoding="utf-8"))
    meta,model=source["source"],source["model"]
    spec_id=str(meta["spec_id"])
    stem=safe_asset_name(spec_id)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.unit_settings.system="METRIC"
    scene.unit_settings.length_unit="METERS"
    scene["cablesim_spec_id"]=spec_id
    scene["cablesim_version"]=int(meta["version"])
    scene["cablesim_content_sha256"]=str(meta.get("content_sha256") or "")
    scene["visualization_only"]=True
    scene["geometry_source"]=source.get("geometry_source","")

    root=collection(f"CableSimPro · {spec_id}")
    assembled=collection("01 · 装配结构",root)
    exploded=collection("02 · 分层爆炸图（默认隐藏）",root)
    exploded.hide_viewport=True
    exploded.hide_render=True
    environment=collection("90 · 相机与灯光",root)
    sources={m.get("id"):m for m in model.get("material_sources",[])}
    cache,render_objects={},[]
    layers=model.get("layers",[])
    if not layers:
        raise ValueError("no model layers")

    for layer_no,layer in enumerate(layers,1):
        role=str(layer.get("role","layer"))
        label=str(layer.get("label") or ROLE_NAMES.get(role,role))
        layer_col=collection(f"{layer_no:02d} · {label}",assembled)
        mat=make_material(layer,sources,cache)
        display=layer.get("display_mesh") or {}
        if display.get("schema")!="cablesim.display-mesh/1" or display.get("unit")!="mm":
            raise ValueError(f"{layer.get('entity')}: unsupported mesh schema/unit")
        for proto_no,proto in enumerate(display.get("prototypes",[]),1):
            vertices,faces=decode_display_prototype(proto)
            vertices=[(x*.001,y*.001,z*.001) for x,y,z in vertices]
            mesh=bpy.data.meshes.new(f"{spec_id} · {layer.get('entity')} · {proto_no}")
            mesh.from_pydata(vertices,[],faces)
            mesh.materials.append(mat)
            mesh.validate(clean_customdata=False)
            mesh.update(calc_edges=True)
            for polygon in mesh.polygons:
                polygon.use_smooth=True
            transforms=proto.get("instances") or [[1,0,0,0,0,1,0,0,0,0,1,0]]
            for instance_no,transform in enumerate(transforms,1):
                name=f"{layer_no:02d}_{ROLE_NAMES.get(role,role)}_{proto_no:02d}_{instance_no:03d}"
                obj=bpy.data.objects.new(name,mesh)
                layer_col.objects.link(obj)
                obj.matrix_world=Matrix(instance_matrix_rows(transform))
                obj["spec_id"],obj["source_version"]=spec_id,int(meta["version"])
                obj["component_entity"],obj["component_role"]=str(layer.get("entity","")),role
                obj["material_ref"]=str(layer.get("material",""))
                obj["representation"]=str(layer.get("representation",""))
                obj["visualization_only"]=True
                render_objects.append(obj)
                copy=obj.copy()
                copy.data=mesh
                copy.name="EXPLODED_"+name
                copy.matrix_world=obj.matrix_world.copy()
                entity=str(layer.get("entity",""))
                if entity.startswith("core/"):
                    try:
                        angle=(int(entity.split("/",2)[1])-1)*(2.0*math.pi/3.0)
                    except (ValueError,IndexError):
                        angle=layer_no*2.399963229728653
                else:
                    angle=layer_no*2.399963229728653
                distance=layer_no*max(float(model.get("outer_diameter_m") or .04)*.14,.003)
                copy.location.x+=math.cos(angle)*distance
                copy.location.y+=math.sin(angle)*distance
                exploded.objects.link(copy)

    diameter=max(float(model.get("outer_diameter_m") or .04),.004)
    length=max(float(model.get("length_m") or .5),diameter)
    span=max(length,diameter*5,.18)
    target=(0,0,length*.5)
    camera=add_camera("Camera · 3D",(span*1.25,-span*1.65,target[2]+span*.75),target,environment)
    section=add_camera("Camera · 端面断面",(0,0,length+diameter*4),(0,0,length),environment,diameter*1.8)
    add_light("Key",(span,-span,length+span),target,1500,span*.8,environment)
    add_light("Fill",(-span,-span*.35,length*.5),target,850,span*.7,environment)
    add_light("Rim",(0,span,length*.8),target,1200,span*.6,environment)
    world=bpy.data.worlds.new("CableSimPro Studio")
    world.use_nodes=True
    world.node_tree.nodes["Background"].inputs["Color"].default_value=(.12,.15,.19,1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value=.35
    scene.world=world
    scene.render.engine="BLENDER_WORKBENCH"
    scene.display.shading.light="STUDIO"
    scene.display.shading.color_type="MATERIAL"
    scene.display.shading.show_shadows=True
    scene.display.shading.show_cavity=True
    scene.display.shading.cavity_type="BOTH"
    scene.display.shading.curvature_ridge_factor=1.4
    scene.display.shading.curvature_valley_factor=1.0
    scene.render.resolution_x,scene.render.resolution_y=1000,750
    scene.render.resolution_percentage=60
    scene.render.image_settings.file_format="PNG"
    scene.render.image_settings.color_mode="RGBA"
    try:
        scene.view_settings.view_transform="AgX"
    except TypeError:
        pass

    previews,models=out/"previews",out/"models"
    previews.mkdir(parents=True,exist_ok=True)
    models.mkdir(parents=True,exist_ok=True)
    preview_3d,preview_section=previews/f"{stem}-3d.png",previews/f"{stem}-section.png"
    scene.camera,scene.render.filepath=camera,str(preview_3d)
    bpy.ops.render.render(write_still=True)
    scene.camera,scene.render.filepath=section,str(preview_section)
    bpy.ops.render.render(write_still=True)
    camera_location=camera.location.copy()
    camera_rotation=camera.rotation_euler.copy()
    assembled.hide_render=True
    exploded.hide_viewport=False
    exploded.hide_render=False
    preview_exploded=previews/f"{stem}-exploded.png"
    scene.render.filepath=str(preview_exploded)
    camera.location=(span*1.65,-span*2.0,length*.5+span*1.05)
    look_at(camera,(0,0,length*.5))
    bpy.ops.render.render(write_still=True)
    assembled.hide_render=False
    exploded.hide_viewport=True
    exploded.hide_render=True
    camera.location=camera_location
    camera.rotation_euler=camera_rotation
    scene.camera=camera

    blend,glb=models/f"{stem}.blend",models/f"{stem}.glb"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in render_objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=render_objects[0]
    try:
        bpy.ops.preferences.addon_enable(module="io_scene_gltf2")
    except Exception:
        pass
    if not hasattr(bpy.ops.export_scene,"gltf"):
        raise RuntimeError("Blender glTF exporter is not available")
    kwargs={"filepath":str(glb),"export_format":"GLB","use_selection":True,
            "export_apply":True,"export_yup":True,"export_extras":True}
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError:
        kwargs.pop("export_extras",None)
        bpy.ops.export_scene.gltf(**kwargs)
    return {"spec_id":spec_id,"version":int(meta["version"]),"status":"generated",
            "blend":str(blend),"glb":str(glb),"preview_3d":str(preview_3d),
            "preview_section":str(preview_section),"preview_exploded":str(preview_exploded),"object_count":len(render_objects),
            "layer_count":len(layers),"blender_version":bpy.app.version_string,
            "visualization_only":True}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--manifest",required=True)
    parser.add_argument("--output",required=True)
    values=sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    args=parser.parse_args(values)
    manifest=json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    out,results=Path(args.output).resolve(),[]
    for index,row in enumerate(manifest.get("models",[]),1):
        print(f"[{index}/{len(manifest['models'])}] Blender: {row['spec_id']}",flush=True)
        try:
            results.append(build_one(row["source_file"],out))
        except Exception as error:
            results.append({"spec_id":row.get("spec_id"),"version":row.get("version"),
                            "status":"blender_failed","error":f"{type(error).__name__}: {error}",
                            "traceback":traceback.format_exc(limit=6)})
            print(f"  ERROR: {results[-1]['error']}",flush=True)
    out.mkdir(parents=True,exist_ok=True)
    (out/"blender-result.json").write_text(
        json.dumps({"schema":"cablesim.blender-result/1","models":results},ensure_ascii=False,indent=2),
        encoding="utf-8")
    print(f"Blender generated {sum(r['status']=='generated' for r in results)} / {len(results)} models",flush=True)

if __name__=="__main__":
    main()
