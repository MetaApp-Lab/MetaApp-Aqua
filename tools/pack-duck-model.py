"""Pack the bundled Grab3D GLB for the water shader's ray tracer (no dependencies)."""
import json
import struct
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'tools/model-source/rubber-duck.glb'
DEST = ROOT / 'app/src/main/assets/duck'


def pack_model(blob):
    magic, version, size, n, kind = struct.unpack_from('<4sIII4s', blob)
    assert (magic, version, size, kind) == (b'glTF', 2, len(blob), b'JSON')
    model = json.loads(blob[20:20+n])
    assert blob[24+n:28+n] == b'BIN\0'
    payload = memoryview(blob)[28+n:]

    def view(i):
        v = model['bufferViews'][i]
        start = v.get('byteOffset', 0)
        return payload[start:start+v['byteLength']]

    def accessor(i, fmt, kind, code):
        a = model['accessors'][i]
        assert a['type'] == kind and a['componentType'] == code and not a.get('sparse')
        stride = struct.calcsize(fmt)
        assert model['bufferViews'][a['bufferView']].get('byteStride', stride) == stride
        start = a.get('byteOffset', 0)
        end = start + a['count'] * stride
        return list(struct.iter_unpack(fmt, view(a['bufferView'])[start:end]))

    node = model['nodes'][0]
    [primitive] = model['meshes'][node['mesh']]['primitives']
    assert primitive.get('mode', 4) == 4 and set(node) <= {'mesh', 'name', 'translation'}
    attrs = primitive['attributes']
    points = accessor(attrs['POSITION'], '<3f', 'VEC3', 5126)
    normals = accessor(attrs['NORMAL'], '<3f', 'VEC3', 5126)
    uvs = accessor(attrs['TEXCOORD_0'], '<2f', 'VEC2', 5126)
    indices = [v for v, in accessor(primitive['indices'], '<H', 'SCALAR', 5123)]
    assert len(points) == len(normals) == len(uvs) and len(indices) % 3 == 0
    tx, ty, tz = node['translation']
    # glTF Y-up; the beak is on -Z, so turn it toward +Y in the simulation.
    vertices = [((x+tx)*3.82, -(z+tz)*3.82, (y+ty)*3.82-.127, u,
                 nx, -nz, ny, v)
                for (x,y,z), (nx,ny,nz), (u,v) in zip(points, normals, uvs)]
    triangles = [indices[i:i+3] for i in range(0, len(indices), 3)]
    bounds = [(tuple(min(vertices[j][k] for j in tri) for k in range(3)),
               tuple(max(vertices[j][k] for j in tri) for k in range(3))) for tri in triangles]
    nodes, order = [], []

    def split(ids):
        i = len(nodes)
        lo = tuple(min(bounds[j][0][k] for j in ids) for k in range(3))
        hi = tuple(max(bounds[j][1][k] for j in ids) for k in range(3))
        nodes.append(None)
        leaf = 0
        if len(ids) <= 4:
            leaf = len(order) * 8 + len(ids)
            order.extend(ids)
        else:
            axis = max(range(3), key=lambda k: hi[k]-lo[k])
            ids.sort(key=lambda j: bounds[j][0][axis]+bounds[j][1][axis])
            mid = len(ids)//2
            split(ids[:mid]); split(ids[mid:])
        nodes[i] = (*lo, len(nodes), *hi, leaf)

    split(list(range(len(triangles))))
    assert sorted(order) == list(range(len(triangles)))
    assert nodes[0][3] == len(nodes)
    # The shader rejects rays missing this sphere before reading the tree.
    assert all(sum(a*a for a in v[:3]) < .37**2 for v in vertices)
    data = bytearray()
    for node in nodes:
        data.extend(struct.pack('<8f', *node))
    for tid in order:
        for vid in triangles[tid]:
            data.extend(struct.pack('<8f', *vertices[vid]))
    width = 256
    height = (len(data) + width*16 - 1)//(width*16)
    data.extend(bytes(width*height*16 - len(data)))
    material = model['materials'][primitive['material']]
    pbr = material['pbrMetallicRoughness']
    maps = {'albedo': pbr['baseColorTexture'], 'normal': material['normalTexture'],
            'roughness': pbr['metallicRoughnessTexture']}
    files = {'mesh.bin': struct.pack('<4i', width, height, len(nodes), len(triangles)) + data}
    for label, entry in maps.items():
        img = model['images'][model['textures'][entry['index']]['source']]
        assert img['mimeType'] == 'image/jpeg'
        files[label+'.jpg'] = bytes(view(img['bufferView']))
    print(f'{len(triangles)} triangles, {len(nodes)} tree nodes, {width}x{height} data, source SHA256 {sha256(blob).hexdigest()}')
    return files


if __name__ == '__main__':
    DEST.mkdir(parents=True, exist_ok=True)
    for name, data in pack_model(SOURCE.read_bytes()).items():
        (DEST / name).write_bytes(data)
