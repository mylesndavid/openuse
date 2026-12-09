# Background for the openuse DMG window (640x420 points). Writes bg.png and bg@2x.png into argv[1].
import sys, os, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = sys.argv[1]
W, H = 640, 420
ICON_Y = 190; LX, RX = 170, 470

def font(size, weight='Semibold'):
    for p in ('/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/HelveticaNeue.ttc'):
        if os.path.exists(p):
            f = ImageFont.truetype(p, size)
            try: f.set_variation_by_name(weight)
            except Exception: pass
            return f

def draw(s):
    img = Image.new('RGB', (W * s, H * s), '#f6f7fa')
    # soft vertical gradient + faint blue glow behind the arrow
    g = Image.new('RGB', (W * s, H * s))
    gd = ImageDraw.Draw(g)
    for y in range(H * s):
        t = y / (H * s)
        c = tuple(int(a + (b - a) * t) for a, b in zip((250, 251, 253), (236, 239, 245)))
        gd.line([(0, y), (W * s, y)], fill=c)
    img = g
    glow = Image.new('L', (W * s, H * s), 0)
    ImageDraw.Draw(glow).ellipse([(W / 2 - 170) * s, (ICON_Y - 90) * s, (W / 2 + 170) * s, (ICON_Y + 90) * s], fill=60)
    glow = glow.filter(ImageFilter.GaussianBlur(60 * s))
    img.paste(Image.new('RGB', img.size, (61, 92, 255)), (0, 0), glow.point(lambda v: int(v * 0.35)))
    d = ImageDraw.Draw(img)
    # arrow: dashed gentle arc from app to Applications
    blue = (61, 92, 255)
    x0, x1 = (LX + 82) * s, (RX - 82) * s
    pts = []
    for i in range(61):
        t = i / 60
        x = x0 + (x1 - x0) * t
        y = (ICON_Y - 6) * s - math.sin(math.pi * t) * 22 * s
        pts.append((x, y))
    for i in range(0, 56, 4):
        d.line(pts[i:i + 3], fill=blue, width=int(3.2 * s), joint='curve')
    # arrow head
    hx, hy = pts[-1]
    ang = math.atan2(pts[-1][1] - pts[-4][1], pts[-1][0] - pts[-4][0])
    L = 15 * s
    tip = (hx + 6 * s * math.cos(ang), hy + 6 * s * math.sin(ang))
    d.polygon([tip, (tip[0] - L * math.cos(ang - 0.45), tip[1] - L * math.sin(ang - 0.45)), (tip[0] - L * math.cos(ang + 0.45), tip[1] - L * math.sin(ang + 0.45))], fill=blue)
    # caption
    f1 = font(22 * s, 'Semibold'); f2 = font(13 * s, 'Regular')
    t1 = 'Drag into Applications to install'
    w1 = d.textlength(t1, font=f1)
    d.text(((W * s - w1) / 2, 318 * s), t1, font=f1, fill=(17, 19, 26))
    t2 = 'Then open it from Applications to finish setup.'
    w2 = d.textlength(t2, font=f2)
    d.text(((W * s - w2) / 2, 352 * s), t2, font=f2, fill=(110, 116, 130))
    return img

draw(1).save(os.path.join(out, 'bg.png'))
draw(2).save(os.path.join(out, 'bg@2x.png'))
print('ok')
