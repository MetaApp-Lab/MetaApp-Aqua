"""Render the AQUA launcher PNG using only the Python standard library."""

from math import exp, hypot, sin
from pathlib import Path
from struct import pack
from zlib import compress, crc32

SIZE = 512
DESTINATION = Path(__file__).resolve().parents[1] / 'app/src/main/res/drawable/meta_app_icon.png'
A, B, C, D = (83, 172), (322, 222), (429, 152), (190, 102)
WATER, FLOOR, BASE = 54, 166, 181


def down(p, distance):
    return p[0], p[1] + distance


def clamp(t):
    return min(1., max(0., t))


def mix(a, b, t):
    return tuple(x + (y-x)*t for x, y in zip(a, b))


def plane(origin, right, bottom):
    x, y = origin
    a, b = right[0]-x, right[1]-y
    c, d = bottom[0]-x, bottom[1]-y
    det = a*d - b*c
    return x, y, d/det, -c/det, -b/det, a/det, abs(det)/hypot(c,d), abs(det)/hypot(a,b)


def face(color, x, y, shape, paint):
    ox, oy, a, b, c, d, w, h = shape
    x, y = x-ox, y-oy
    u, v = a*x+b*y, c*x+d*y
    coverage = clamp(.5+min(u*w, (1-u)*w, v*h, (1-v)*h))
    return mix(color, paint(u, v), coverage) if coverage else color


def water_wall(u, v, side=False):
    # Blue absorption at depth, and light focused into fine lines near the floor.
    color = mix((.10,.66,.74), (.026,.28,.39), clamp(v)**.55)
    rays = sin(35*u + 4*v + 1.1*sin(17*u - 7*v))
    caustic = exp(-7*abs(rays)) * exp(-((v-.83)/.26)**2)
    key = exp(-((u-.26-.09*v)/.24)**2)
    color = mix(color, (.41,.88,.89), .20*key + .22*caustic)
    return mix(color, (.022,.14,.25), .40 if side else 0.)


def surface(u, v):
    # Reflected studio light, gently bent by ripples; the rest stays clear.
    bend = v + .028*sin(13*u+6*v) + .015*sin(33*u-13*v)
    veins = exp(-7*abs(sin(28*bend + 2.1*sin(8*u+3*v))))
    sheen = exp(-((bend-.73+.24*u)/.145)**2 - ((u-.44)/.46)**2)
    base = mix((.085,.46,.59), (.24,.78,.80), clamp(.66*v+.26*(1-u)))
    return mix(base, (.79,1.,.98), .47*sheen+.14*veins)


def air_glass(u, v):
    glare = exp(-((u-.14-.10*v)/.074)**2)
    return mix((.094,.21,.28), (.36,.58,.65), .28*glare + .19*clamp(v))


def glass_base(u, v):
    return mix((.125,.38,.45), (.61,.84,.87), .62*exp(-((v-.23)/.19)**2))


FACES = (
    (plane(D, C, down(D, WATER)), air_glass),
    (plane(D, A, down(D, WATER)), air_glass),
    (plane(down(A,WATER), down(B,WATER), down(A,FLOOR)), water_wall),
    (plane(down(B,WATER), down(C,WATER), down(B,FLOOR)), lambda u,v: water_wall(u,v,True)),
    (plane(down(A,WATER), down(B,WATER), down(D,WATER)), surface),
    (plane(A, B, down(A,WATER)), air_glass),
    (plane(B, C, down(B,WATER)), lambda u,v: mix(air_glass(u,v), (.033,.086,.14), .30)),
    (plane(down(A,FLOOR), down(B,FLOOR), down(A,BASE)), glass_base),
    (plane(down(B,FLOOR), down(C,FLOOR), down(B,BASE)), lambda u,v: mix(glass_base(u,v), (.046,.13,.23), .45)),
)


def line(p, q, width, color, strength):
    dx, dy = q[0]-p[0], q[1]-p[1]
    return p[0], p[1], dx, dy, 1/(dx*dx+dy*dy), width/2, color, strength


WHITE = (.83,.98,1.)
CYAN = (.58,.98,.98)
EDGES = (
    line(D, C, 4.1, WHITE, .72), line(D, A, 4.8, WHITE, .85),
    line(down(D,WATER), down(C,WATER), 2.6, CYAN, .48),
    line(down(D,WATER), down(A,WATER), 2.9, CYAN, .54),
    line(down(A,WATER), down(B,WATER), 4.4, CYAN, .83),
    line(down(B,WATER), down(C,WATER), 3.5, CYAN, .64),
    line(down(A,FLOOR), down(B,FLOOR), 2.0, CYAN, .49),
    line(down(B,FLOOR), down(C,FLOOR), 1.9, CYAN, .39),
    line(down(A,BASE), down(B,BASE), 3.3, WHITE, .73),
    line(down(B,BASE), down(C,BASE), 3.0, WHITE, .63),
    line(A, down(A,BASE), 5.0, WHITE, .84),
    line(B, down(B,BASE), 5.2, WHITE, .80),
    line(C, down(C,BASE), 4.2, WHITE, .68),
    line(A, B, 6.2, WHITE, .93), line(B, C, 4.7, WHITE, .81),
)


def png_chunk(kind, payload):
    return pack('>I', len(payload)) + kind + payload + pack('>I', crc32(kind + payload))


def render():
    rows = bytearray()
    for j in range(SIZE):
        y = j + .5
        rows.append(0)
        for i in range(SIZE):
            x = i + .5
            dx, dy = abs(x-256)-168, abs(y-256)-168
            edge = hypot(max(dx,0), max(dy,0)) + min(max(dx,dy),0) - 78
            alpha = clamp(.5-edge)
            glow = exp(-((x-249)/213)**2 - ((y-190)/200)**2)
            shadow = exp(-((x-265)/142)**2 - ((y-368-.135*(x-265))/36)**2)
            color = mix((.025,.052,.092), (.074,.177,.232), glow*(1-.74*shadow))
            if 79 < x < 433 and 98 < y < 408:
                for shape, paint in FACES:
                    color = face(color, x, y, shape, paint)
                for ox,oy,a,b,reciprocal,radius,tint,strength in EDGES:
                    dx, dy = x-ox, y-oy
                    t = clamp((dx*a+dy*b)*reciprocal)
                    opacity = clamp(radius+.5-hypot(dx-a*t,dy-b*t)) * strength
                    if opacity:
                        color = mix(color, tint, opacity)
            rows.extend(int(clamp(c)*255+.5) for c in color)
            rows.append(int(alpha*255+.5))
    header = pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + png_chunk(b'IHDR', header) + png_chunk(b'IDAT', compress(rows, 9)) + png_chunk(b'IEND', b'')


if __name__ == '__main__':
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    DESTINATION.write_bytes(render())
