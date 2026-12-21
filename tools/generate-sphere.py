#!/usr/bin/env python3
"""Generate the original unit UV sphere GLB with no external assets or tools."""
import json
import math
import struct
from pathlib import Path

positions, normals, indices = [], [], []
rings, segments = 32, 48
for ring in range(rings + 1):
    theta = math.pi * ring / rings
    for segment in range(segments + 1):
        phi = 2 * math.pi * segment / segments
        point = (math.sin(theta)*math.cos(phi), math.cos(theta), math.sin(theta)*math.sin(phi))
        positions.extend(point)
        normals.extend(point)
for ring in range(rings):
    for segment in range(segments):
        a = ring * (segments + 1) + segment
        b = a + segments + 1
        if ring > 0: indices.extend((a, a+1, b))
        if ring < rings-1: indices.extend((a+1, b+1, b))
vertices = struct.pack('<' + 'f'*len(positions), *positions)
normal_bytes = struct.pack('<' + 'f'*len(normals), *normals)
index_bytes = struct.pack('<' + 'H'*len(indices), *indices)
raw = vertices + normal_bytes + index_bytes
views = [dict(buffer=0,byteOffset=offset,byteLength=len(data),target=target)
         for offset,data,target in [(0,vertices,34962),(len(vertices),normal_bytes,34962),
                                   (len(vertices)+len(normal_bytes),index_bytes,34963)]]
doc = dict(asset=dict(version='2.0',generator='MetaApp unit sphere'),scene=0,
    scenes=[dict(nodes=[0])],nodes=[dict(name='Sphere',mesh=0)],
    meshes=[dict(primitives=[dict(attributes=dict(POSITION=0,NORMAL=1),indices=2,material=0)])],
    materials=[dict(name='SphereBlue',pbrMetallicRoughness=dict(baseColorFactor=[.12,.45,.8,1],metallicFactor=0,roughnessFactor=.45))],
    buffers=[dict(byteLength=len(raw))],bufferViews=views,
    accessors=[dict(bufferView=0,componentType=5126,count=len(positions)//3,type='VEC3',min=[-1,-1,-1],max=[1,1,1]),
               dict(bufferView=1,componentType=5126,count=len(normals)//3,type='VEC3'),
               dict(bufferView=2,componentType=5123,count=len(indices),type='SCALAR')])
header = json.dumps(doc,separators=(',',':')).encode()
header += b' ' * (-len(header)%4)
raw += b'\0' * (-len(raw)%4)
body = struct.pack('<II',len(header),0x4e4f534a)+header+struct.pack('<II',len(raw),0x004e4942)+raw
out = Path(__file__).resolve().parents[1]/'app/src/main/assets/game-project/assets/models/sphere.glb'
out.parent.mkdir(parents=True,exist_ok=True)
out.write_bytes(struct.pack('<III',0x46546c67,2,12+len(body))+body)
print(out)
