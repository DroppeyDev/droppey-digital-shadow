"""Generate tileable PBR textures for the Droppey digital shadow (albedo, roughness, normal)."""
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os, sys

OUT = sys.argv[1] if len(sys.argv) > 1 else 'site/tex'
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)


def fbm(n, beta=2.0, lo=1.0, seed=None, aniso=(1.0, 1.0)):
    """Tileable fractal noise via spectral synthesis. beta: spectral slope."""
    r = np.random.default_rng(seed)
    w = r.standard_normal((n, n))
    F = np.fft.fft2(w)
    fy = np.fft.fftfreq(n)[:, None] * n * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * n * aniso[0]
    f = np.sqrt(fx ** 2 + fy ** 2)
    f[0, 0] = 1
    amp = 1.0 / np.maximum(f, lo) ** (beta / 2)
    amp[0, 0] = 0
    x = np.real(np.fft.ifft2(F * amp))
    x -= x.min(); x /= x.max()
    return x


def band(n, fmin, fmax, seed=None):
    r = np.random.default_rng(seed)
    F = np.fft.fft2(r.standard_normal((n, n)))
    fy = np.fft.fftfreq(n)[:, None] * n
    fx = np.fft.fftfreq(n)[None, :] * n
    f = np.sqrt(fx ** 2 + fy ** 2)
    m = ((f >= fmin) & (f <= fmax)).astype(float)
    x = np.real(np.fft.ifft2(F * m))
    x -= x.min(); x /= x.max()
    return x


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    nz = np.ones_like(h)
    l = np.sqrt(dx * dx + dy * dy + nz * nz)
    n = np.stack([-dx / l, dy / l, nz / l], -1)
    return ((n * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8)


def save(a, name, q=90):
    a = np.asarray(a)
    if a.dtype != np.uint8:
        a = (a.clip(0, 1) * 255).astype(np.uint8)
    im = Image.fromarray(a)
    p = os.path.join(OUT, name)
    if name.endswith('.jpg'):
        im.convert('RGB').save(p, quality=q, optimize=True, progressive=True)
    else:
        im.save(p, optimize=True)
    print(name, im.size, os.path.getsize(p) // 1024, 'KB')


def scatter_dots(n, count, rmin, rmax, seed):
    r = np.random.default_rng(seed)
    img = Image.new('L', (n, n), 0)
    d = ImageDraw.Draw(img)
    for _ in range(count):
        x, y = r.uniform(0, n, 2)
        rad = r.uniform(rmin, rmax)
        v = int(r.uniform(90, 255))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                d.ellipse([x + ox - rad, y + oy - rad, x + ox + rad, y + oy + rad], fill=v)
    return np.asarray(img).astype(float) / 255


# ---------------------------------------------------------------- polished concrete (one tile = 6 m)
def concrete(N=2048):
    cloud = fbm(N, 2.6, seed=1)
    mid = fbm(N, 2.0, seed=2)
    fine = fbm(N, 0.9, seed=3)
    agg = scatter_dots(N, 9000, 0.6, 2.6, 4)          # exposed aggregate
    pores = scatter_dots(N, 5000, 0.4, 1.2, 5)
    # trowel swirls: low-amplitude oriented arcs
    sw = band(N, 6, 14, seed=6)
    swirl = np.abs(np.sin(sw * 40.0)) ** 8
    tone = 0.50 + 0.16 * (cloud - 0.5) + 0.06 * (mid - 0.5) + 0.03 * (fine - 0.5)
    tone += 0.05 * agg - 0.10 * pores + 0.012 * swirl
    # tyre marks: long faint dark streaks along x
    tyre = fbm(N, 3.0, seed=8, aniso=(0.08, 3.0))
    tone -= 0.05 * np.clip((tyre - 0.62) * 4, 0, 1)
    # stains / oil spots
    stains = fbm(N, 3.2, seed=9)
    tone -= 0.09 * np.clip((stains - 0.72) * 5, 0, 1)
    # saw-cut joint at tile edge (3 m pattern => two joints per tile)
    J = np.zeros((N, N))
    for k in (0, N // 2):
        J[:, k:k + 3] = 1; J[k:k + 3, :] = 1
    J = np.asarray(Image.fromarray((J * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))) / 255
    tone = tone * (1 - 0.55 * J)
    rgb = np.stack([tone * 0.985, tone * 0.99, tone * 1.0], -1)
    warm = fbm(N, 3.0, seed=10)[..., None]
    rgb = rgb * (1 + 0.035 * (warm - 0.5) * np.array([1.0, 0.3, -0.8]))
    save(rgb, 'concrete_a.jpg', 88)
    # roughness: polished but uneven, worn lanes glossier, joints rough
    rough = 0.34 + 0.20 * (cloud - 0.5) + 0.10 * (mid - 0.5) + 0.25 * pores + 0.35 * J
    rough -= 0.10 * np.clip((tyre - 0.55) * 3, 0, 1)
    rough += 0.18 * np.clip((stains - 0.72) * 5, 0, 1) * -0.6
    r1 = Image.fromarray((rough.clip(0, 1) * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS)
    save(np.asarray(r1), 'concrete_r.jpg', 90)
    h = 0.6 * fine + 0.8 * agg - 1.2 * pores - 3.0 * J + 0.3 * mid
    save(normal_from_height(h, 1.6)[::2, ::2] if False else normal_from_height(h, 1.6), 'concrete_n.jpg', 90)


# ---------------------------------------------------------------- corrugated cardboard with tape, label, print
def cardboard(N=1024):
    fibre = fbm(N, 1.6, seed=21, aniso=(0.3, 1.0))
    blot = fbm(N, 2.8, seed=22)
    tone = 0.62 + 0.10 * (fibre - 0.5) + 0.08 * (blot - 0.5)
    rgb = np.stack([tone * 0.82, tone * 0.64, tone * 0.41], -1)
    flute = (np.sin(np.arange(N) / N * 2 * np.pi * 140) * 0.5 + 0.5)[None, :] * np.ones((N, 1))
    rgb *= (1 - 0.025 * flute[..., None])
    im = Image.fromarray((rgb.clip(0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(im, 'RGBA')
    # tape band across middle (box top seam continues around)
    d.rectangle([0, N * 0.45, N, N * 0.55], fill=(176, 132, 74, 235))
    d.rectangle([0, N * 0.45, N, N * 0.453], fill=(255, 235, 200, 60))
    d.rectangle([0, N * 0.547, N, N * 0.55], fill=(60, 40, 20, 70))
    # shipping label
    lx, ly = int(N * 0.58), int(N * 0.64)
    d.rectangle([lx, ly, lx + N * 0.33, ly + N * 0.26], fill=(246, 245, 240, 255))
    try:
        f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(N * 0.028))
        f2 = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', int(N * 0.018))
    except Exception:
        f = f2 = ImageFont.load_default()
    d.text((lx + 12, ly + 10), 'PL-SZZ 7741', fill=(20, 20, 20, 255), font=f)
    d.text((lx + 12, ly + 10 + N * 0.035), 'ZONE C · 03-14-2', fill=(40, 40, 40, 255), font=f2)
    r = np.random.default_rng(23)
    x = lx + 12
    while x < lx + N * 0.31:
        w = r.choice([2, 2, 3, 5])
        if r.random() < 0.7:
            d.rectangle([x, ly + N * 0.12, x + w - 1, ly + N * 0.235], fill=(15, 15, 15, 255))
        x += w + r.choice([1, 2, 3])
    # handling marks: this-way-up arrows
    for ax in (0.10, 0.22):
        cx, cy = N * ax, N * 0.78
        d.line([cx, cy + 40, cx, cy - 28], fill=(35, 30, 25, 220), width=6)
        d.polygon([(cx - 22, cy - 10), (cx, cy - 40), (cx + 22, cy - 10)], fill=(35, 30, 25, 220))
    a = np.asarray(im).astype(float) / 255
    a *= (0.97 + 0.06 * fbm(N, 3, seed=24))[..., None]
    save(a, 'carton_a.jpg', 86)
    h = 0.25 * fibre + 0.4 * flute + 0.6 * blot
    tape = np.zeros((N, N)); tape[int(N * 0.45):int(N * 0.55), :] = 1
    h = h * (1 - tape) + tape * 0.9
    save(normal_from_height(h, 2.0), 'carton_n.jpg', 88)


# ---------------------------------------------------------------- pallet wood
def wood(N=512):
    g = fbm(N, 2.2, seed=31, aniso=(0.05, 2.5))
    rings = np.sin((g * 30 + np.arange(N)[None, :] * 0) * 2 * np.pi) * 0.5 + 0.5
    tone = 0.58 + 0.12 * (rings - 0.5) + 0.12 * (fbm(N, 2.8, seed=32) - 0.5)
    rgb = np.stack([tone * 0.80, tone * 0.64, tone * 0.44], -1)
    knots = scatter_dots(N, 10, 4, 9, 33)
    rgb *= (1 - 0.45 * knots)[..., None]
    dirt = fbm(N, 3.0, seed=34)
    rgb *= (1 - 0.18 * np.clip((dirt - 0.6) * 3, 0, 1))[..., None]
    save(rgb, 'wood_a.jpg', 86)
    save(normal_from_height(rings * 0.5 + g, 2.5), 'wood_n.jpg', 88)


# ---------------------------------------------------------------- trapezoidal steel cladding (walls)
def cladding(N=512):
    x = np.arange(N) / N
    prof = np.clip(np.abs(((x * 4) % 1) - 0.5) * 6 - 1.2, 0, 1)
    h = np.tile(prof[None, :], (N, 1)) + 0.02 * fbm(N, 2.5, seed=41)
    save(normal_from_height(h * 30, 1.0), 'clad_n.jpg', 90)
    dirt = fbm(N, 3.0, seed=42)
    streak = fbm(N, 2.6, seed=43, aniso=(3.0, 0.08))
    tone = 0.80 - 0.06 * (dirt - 0.5) - 0.08 * np.clip((streak - 0.6) * 3, 0, 1)
    rgb = np.stack([tone * 0.96, tone * 0.98, tone], -1)
    save(rgb, 'clad_a.jpg', 88)


# ---------------------------------------------------------------- stretch film wrinkles (normal only)
def film(N=512):
    a = fbm(N, 2.0, seed=51, aniso=(1.0, 0.15))
    b = band(N, 3, 18, seed=52)
    h = a * 0.6 + np.abs(b - 0.5) * 1.6
    save(normal_from_height(h * 6, 1.0), 'film_n.jpg', 88)


# ---------------------------------------------------------------- powder-coated metal micro texture
def powder(N=512):
    h = fbm(N, 0.6, seed=61) * 0.5 + fbm(N, 1.5, seed=62) * 0.5
    save(normal_from_height(h * 2.2, 1.0), 'powder_n.jpg', 90)
    r = 0.5 + 0.25 * (fbm(N, 2.0, seed=63) - 0.5) + 0.25 * scatter_dots(N, 400, 0.6, 2.0, 64)
    save(r, 'scuff_r.jpg', 90)


# ---------------------------------------------------------------- perforated rack upright (repeats vertically)
def upright(W=64, H=512):
    a = np.ones((H, W, 3)) * np.array([0.13, 0.27, 0.52])   # blue powder coat
    al = np.ones((H, W))
    im = Image.fromarray((a * 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    for y in range(8, H, 32):
        for x0 in (12, 38):
            d.rounded_rectangle([x0, y, x0 + 13, y + 20], 4, fill=(8, 8, 10))
    save(np.asarray(im), 'upright_a.png')


concrete(); cardboard(); wood(); cladding(); film(); powder(); upright()
