# Turns photographs into PPM files the tests can read (Node has no JPEG reader of its own).
# The picture is turned upright as its EXIF says and, if asked, made smaller.
#   python photos.py <folder with .jpg> <folder for .ppm> [longest side in pixels]
import sys, os, glob
from PIL import Image, ImageOps
src, dst = sys.argv[1], sys.argv[2]
longest = int(sys.argv[3]) if len(sys.argv) > 3 else 0
os.makedirs(dst, exist_ok=True)
names = sorted(f for f in glob.glob(os.path.join(src, '*')) if f.lower().endswith(('.jpg', '.jpeg', '.png')))
for f in names:
    im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    if longest and max(im.size) > longest:
        k = longest / max(im.size)
        im = im.resize((round(im.size[0] * k), round(im.size[1] * k)), Image.LANCZOS)
    out = os.path.join(dst, os.path.splitext(os.path.basename(f))[0] + '.ppm')
    im.save(out)
    print(out, im.size)
