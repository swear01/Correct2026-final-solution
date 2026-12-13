# Simulate phone photos of the printed mock exam taken in a hurry in the exam room:
# printer scale/offset, uneven light, hand shadow, noise, perspective, blur, 12 MP JPEG,
# plus a "student" who already wrote some answers (some deliberately wrong) during the
# AI-free first two hours, and pencil scratch work on the question pages.
#
# Usage: python3 tests/sim/gen.py exam.pdf out_dir 1,4,5,6,9
# Needs: poppler-utils (pdftoppm, pdftotext), Pillow, numpy, fonts-wqy-zenhei, fonts-dejavu,
#        and Caveat.ttf (handwriting font, OFL) next to this script:
#        curl -L -o tests/sim/Caveat.ttf https://fonts.gstatic.com/s/caveat/v23/WnznHAc5bAfYB2QRah7pcpNvOx-pjcB9SII.ttf
import re, subprocess, random, math, sys, json
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance
import numpy as np
PDF = sys.argv[1]; OUT = sys.argv[2]; DPI = 250; S = DPI / 72
random.seed(7); np.random.seed(7)
import os
HERE = os.path.dirname(os.path.abspath(__file__))
hand = ImageFont.truetype(os.path.join(HERE, "Caveat.ttf"), int(17 * S))
greek = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", int(13 * S))
handS = ImageFont.truetype(os.path.join(HERE, "Caveat.ttf"), int(13 * S))
cjk = ImageFont.truetype("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", int(11 * S))

# where the big question numbers sit on each answer-sheet page (pdftotext bbox, points)
def numbers(page):
    html = subprocess.run(["pdftotext", "-f", str(page), "-l", str(page), "-bbox", PDF, "-"], capture_output=True, text=True).stdout
    pos = {}
    for m in re.finditer(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(\d{1,3})<', html):
        x0, y0, x1, y1, n = float(m[1]), float(m[2]), float(m[3]), float(m[4]), int(m[5])
        if 9.5 < y1 - y0 < 10.5 and n not in pos: pos[n] = (x1, y0)
    return pos

# the "student" wrote these during the first two hours (some right, some wrong, many blank)
student = {
  6: {1: "王小明", 2: "B12901234", 3: "847372114", 4: "001110110", 5: "211012121"},   # 5 wrong (should be 211012111)
  9: {69: "BEC(1-ε)", 70: "BSC(1/3)", 72: "BSC(14/27)", 73: "BEC(1/2)", 77: "BSC(5/12)",  # 72, 77 wrong
      89: "0.5734", 90: "0.5394", 91: "0.5161", 92: "0.4958", 93: "0.4841"},             # 92 wrong (0.4985)
}
truth = {"3": "847372114", "4": "001110110", "5": "211012111", "69": "BEC(1-ε)", "70": "BSC(1/3)", "72": "BSC(13/27)",
         "73": "BEC(1/2)", "77": "BSC(7/12)", "89": "0.5734", "90": "0.5394", "91": "0.5161", "92": "0.4985", "93": "0.4841"}

def render(page):
    subprocess.run(["pdftoppm", "-r", str(DPI), "-f", str(page), "-l", str(page), "-png", "-singlefile", PDF, f"{OUT}/p{page}"], check=True)
    return Image.open(f"{OUT}/p{page}.png").convert("RGB")

def handwrite(img, page):
    d = ImageDraw.Draw(img)
    pos = numbers(page)
    for n, text in student.get(page, {}).items():
        if n not in pos: print("no position for", n); continue
        x, y = pos[n]
        f = cjk if re.search(r"[一-鿿]", text) else hand
        # jitter like real handwriting, pencil-grey ink
        px, py = (x + 8 + random.uniform(-2, 2)) * S, (y - 6 + random.uniform(-2, 2)) * S
        for ch in text:  # Caveat has no Greek: fall back per glyph
            ff = greek if ch in "εαγλ" else f
            d.text((px, py + (4 * S if ff is greek else 0)), ch, font=ff, fill=(55, 55, 70)); px += d.textlength(ch, font=ff)

def scribble(img):
    # scratch work in the margins / between questions on the question paper
    d = ImageDraw.Draw(img); W, H = img.size
    for _ in range(6):
        x, y = random.uniform(0.55, 0.92) * W, random.uniform(0.08, 0.9) * H
        d.text((x, y), random.choice(["x=0.63", "2/3·3/4", "1-(1-x)^3", "→ 5?", "mod 63", "α²=α+1"]), font=handS, fill=(90, 90, 105))
    for _ in range(3):  # circled question numbers / underlines
        x, y = random.uniform(0.05, 0.2) * W, random.uniform(0.1, 0.9) * H
        d.ellipse((x, y, x + 60, y + 50), outline=(80, 80, 95), width=3)

def photo(img, hard):
    W, H = img.size
    # printer: slight scale / offset (A4 instead of A3, cheap printer)
    img = img.resize((int(W * 0.985), int(H * 0.985))); pad = Image.new("RGB", (W, H), (250, 249, 245)); pad.paste(img, (int(W * 0.01), int(H * 0.004))); img = pad
    # paper tint + lighting gradient + shadow of phone/hand
    a = np.asarray(img).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W]
    light = 1 - 0.18 * (xx / W) - 0.10 * (yy / H) if not hard else 1 - 0.30 * (xx / W) - 0.15 * (yy / H)
    if hard:
        cx, cy = W * 0.75, H * 0.85
        shadow = np.exp(-(((xx - cx) / (W * 0.25)) ** 2 + ((yy - cy) / (H * 0.18)) ** 2)) * 0.45
        light = light - shadow
    a = a * light[..., None] * np.array([1.0, 0.98, 0.93])
    a += np.random.normal(0, 6 if hard else 3, a.shape)
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    # place on a desk, perspective + rotation like a hand-held shot
    BW, BH = int(W * 1.12), int(H * 1.12)
    desk = Image.new("RGB", (BW, BH), (70, 58, 48))
    j = (0.05 if hard else 0.025)
    src = [(0, 0), (W, 0), (W, H), (0, H)]
    dst = [(BW * (0.06 + random.uniform(-j, j)), BH * (0.05 + random.uniform(-j, j))),
           (BW * (0.94 + random.uniform(-j, j)), BH * (0.06 + random.uniform(-j, j))),
           (BW * (0.95 + random.uniform(-j, j)), BH * (0.95 + random.uniform(-j, j))),
           (BW * (0.05 + random.uniform(-j, j)), BH * (0.94 + random.uniform(-j, j)))]
    # PIL wants coefficients mapping output -> input
    A = []; B = []
    for (x, y), (u, v) in zip(dst, src):
        A += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]; B += [u, v]
    coef = np.linalg.solve(np.array(A), np.array(B))
    warped = img.transform((BW, BH), Image.PERSPECTIVE, tuple(coef), Image.BICUBIC, fillcolor=(70, 58, 48))
    mask = Image.new("L", (W, H), 255).transform((BW, BH), Image.PERSPECTIVE, tuple(coef), Image.BICUBIC)
    desk.paste(warped, (0, 0), mask)
    out = desk.filter(ImageFilter.GaussianBlur(1.6 if hard else 0.8))
    if hard:  # a bit of motion blur from a shaky hand
        arr = np.asarray(out).astype(np.float32); k = 5
        arr = sum(np.roll(arr, i, axis=1) for i in range(k)) / k
        out = Image.fromarray(arr.astype(np.uint8))
    # phone camera resolution (12 MP, 4:3)
    return out.resize((3024, int(3024 * BH / BW)))

pages = [int(p) for p in sys.argv[3].split(",")]
for pg in pages:
    img = render(pg)
    if pg in student: handwrite(img, pg)
    if pg <= 5: scribble(img)
    for hard in (False, True):
        photo(img, hard).save(f"{OUT}/photo_p{pg}_{'hard' if hard else 'easy'}.jpg", quality=82)
json.dump({"truth": truth, "student": {str(n): a for pg in student.values() for n, a in pg.items()}}, open(f"{OUT}/truth.json", "w"), ensure_ascii=False, indent=1)
print("done")
