"""Render a short synthetic snowboard trick clip (ollie + 360) with a burned-in frame counter.

Used as the built-in sample of the frame-scrub prototype, so frame accuracy can be checked by eye.
Output: PNG frames into OUT_DIR, encoded afterwards with ffmpeg.
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT_DIR = sys.argv[1]
W, H = 960, 540
SS = 2  # supersampling factor
FPS = 60
N = 180  # 3 seconds

os.makedirs(OUT_DIR, exist_ok=True)

FONT = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 26 * SS)
FONT_S = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 18 * SS)

INK = (28, 27, 74)
ACCENT = (75, 79, 208)
ORANGE = (240, 138, 75)


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def background():
    img = Image.new("RGB", (W * SS, H * SS))
    d = ImageDraw.Draw(img)
    horizon = int(0.62 * H * SS)
    for y in range(horizon):
        t = y / horizon
        c = tuple(int(lerp(a, b, t)) for a, b in zip((196, 212, 240), (238, 242, 251)))
        d.line([(0, y), (W * SS, y)], fill=c)
    # far mountains
    far = [(0, 0.50), (0.12, 0.36), (0.22, 0.44), (0.35, 0.30), (0.48, 0.42), (0.62, 0.33),
           (0.75, 0.45), (0.88, 0.35), (1.0, 0.44), (1.0, 0.62), (0, 0.62)]
    d.polygon([(x * W * SS, y * H * SS) for x, y in far], fill=(208, 212, 236))
    near = [(0, 0.58), (0.18, 0.47), (0.30, 0.55), (0.46, 0.49), (0.60, 0.57), (0.78, 0.50),
            (1.0, 0.58), (1.0, 0.66), (0, 0.66)]
    d.polygon([(x * W * SS, y * H * SS) for x, y in near], fill=(226, 229, 244))
    # snow slope
    top = int(0.64 * H * SS)
    for y in range(top, H * SS):
        t = (y - top) / (H * SS - top)
        c = tuple(int(lerp(a, b, t)) for a, b in zip((244, 246, 253), (226, 231, 245)))
        d.line([(0, y), (W * SS, y)], fill=c)
    # grooming lines
    for i in range(9):
        y = top + (i + 1) * (H * SS - top) / 10
        d.line([(0, y), (W * SS, y)], fill=(232, 236, 248), width=SS)
    # trail poles as fixed reference marks
    for px in (0.30, 0.50, 0.70):
        x = px * W * SS
        base = 0.70 * H * SS
        for k in range(4):
            col = ORANGE if k % 2 == 0 else INK
            d.rectangle([x - 3 * SS, base - (k + 1) * 14 * SS, x + 3 * SS, base - k * 14 * SS], fill=col)
    return img


BG = background()


def rider_state(f):
    """Return pose parameters for frame f."""
    u = f / (N - 1)
    x = lerp(0.16, 0.84, u) * W
    ground = 0.80 * H
    air0, air1 = 50, 100
    h = 0.0
    if air0 <= f <= air1:
        a = (f - air0) / (air1 - air0)
        h = 4 * 0.20 * H * a * (1 - a)
    # crouch: load before pop, absorb on landing
    crouch = 0.0
    crouch += 0.55 * smooth((f - 28) / 14) * (1 - smooth((f - 46) / 5))
    crouch += 0.35 * smooth((f - 52) / 6) * (1 - smooth((f - 70) / 14))  # tuck in air
    crouch += 0.60 * smooth((f - 98) / 4) * (1 - smooth((f - 108) / 16))
    # board pitch (nose up on pop)
    pitch = 0.0
    if 42 <= f <= 66:
        a = (f - 42) / 24
        pitch = math.radians(24) * math.sin(math.pi * a) * (1 if a < 0.5 else 0.8)
    # spin around the vertical axis
    theta = 2 * math.pi * smooth((f - 54) / 44)
    return x, ground, h, crouch, pitch, theta


def draw_frame(f):
    img = BG.copy()
    d = ImageDraw.Draw(img)
    x, ground, h, crouch, pitch, theta = rider_state(f)
    s = SS
    ct = math.cos(theta)
    st = math.sin(theta)

    # shadow
    sh_w = 70 * (1 - h / (0.25 * H)) + 20
    d.ellipse([(x - sh_w) * s, (ground + 4) * s, (x + sh_w) * s, (ground + 14) * s], fill=(205, 211, 232))

    by = ground - h  # board centre height
    L = 150
    half = max(abs(L * ct) / 2, 7)
    nose_dir = 1 if ct >= 0 else -1
    dx = half * math.cos(pitch) * nose_dir
    dy = -half * math.sin(pitch)
    # board as thick line
    p_nose = ((x + dx) * s, (by + dy) * s)
    p_tail = ((x - dx) * s, (by - dy) * s)
    d.line([p_tail, p_nose], fill=INK, width=11 * s)
    for p in (p_tail, p_nose):
        d.ellipse([p[0] - 5.5 * s, p[1] - 5.5 * s, p[0] + 5.5 * s, p[1] + 5.5 * s], fill=INK)
    # nose marker so direction of the spin is readable
    nm = (p_nose[0] - (p_nose[0] - p_tail[0]) * 0.12, p_nose[1] - (p_nose[1] - p_tail[1]) * 0.12)
    d.line([nm, p_nose], fill=ORANGE, width=11 * s)

    # stance: feet on the board
    foot_off = 0.27 * L * ct
    feet = []
    for k in (-1, 1):
        fx = x + k * foot_off * math.cos(pitch)
        fy = by - 8 - k * foot_off * math.sin(pitch)
        feet.append((fx, fy))
    leg = 62
    hip_y = by - 8 - leg * (1 - 0.42 * crouch) - 40
    hip_x = x
    # legs with knees bent forward (toward camera side shown as offset)
    for fx, fy in feet:
        kx = (fx + hip_x) / 2 + 16 * crouch * (1 if fx >= hip_x else -1) * 0.6 + 10 * crouch
        ky = (fy + hip_y) / 2 - 4
        d.line([(fx * s, fy * s), (kx * s, ky * s), (hip_x * s, hip_y * s)], fill=INK, width=16 * s, joint="curve")
    # torso
    lean = 10 * crouch
    sh_x, sh_y = hip_x + lean, hip_y - 62 * (1 - 0.18 * crouch)
    d.line([(hip_x * s, hip_y * s), (sh_x * s, sh_y * s)], fill=ACCENT, width=30 * s)
    # arms: projected with the spin
    arm = 52
    for k in (-1, 1):
        ax = sh_x + k * arm * ct
        ay = sh_y + 26 + 8 * crouch
        ex = sh_x + k * arm * 0.55 * ct
        ey = sh_y + 6
        d.line([(sh_x * s, (sh_y + 4) * s), (ex * s, ey * s), (ax * s, ay * s)], fill=ACCENT, width=11 * s, joint="curve")
        d.ellipse([(ax - 6) * s, (ay - 6) * s, (ax + 6) * s, (ay + 6) * s], fill=INK)
    # head + goggles
    hx, hy = sh_x + lean * 0.3, sh_y - 30
    d.ellipse([(hx - 17) * s, (hy - 17) * s, (hx + 17) * s, (hy + 17) * s], fill=(250, 250, 255), outline=INK, width=3 * s)
    if ct > -0.15:  # goggles visible when facing the camera
        gx = hx + 9 * st
        gw = 13 * max(ct, 0.25)
        d.rounded_rectangle([(gx - gw) * s, (hy - 4) * s, (gx + gw) * s, (hy + 5) * s], radius=4 * s, fill=ORANGE)

    img = img.resize((W, H), Image.LANCZOS)
    d = ImageDraw.Draw(img)
    # frame counter (burned in so stepping can be verified by eye)
    label = f"#{f:03d}"
    d.rounded_rectangle([16, 16, 16 + 112, 16 + 40], radius=12, fill=(28, 27, 74))
    big = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 26)
    small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 15)
    d.text((30, 21), label, font=big, fill=(255, 255, 255))
    d.text((W - 150, H - 32), f"{f / FPS:5.3f}s  60fps", font=small, fill=(110, 112, 160))
    return img


for f in range(N):
    draw_frame(f).save(os.path.join(OUT_DIR, f"f{f:03d}.png"))
print("done", N)
