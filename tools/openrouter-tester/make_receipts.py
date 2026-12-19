"""產生合成收據圖片（只在改測試集時手動執行，需要 Pillow 與中日文字型）。

用法：python make_receipts.py [--font /path/to/cjk.ttf]
輸出：testset/images/<receipt id>.jpg，固定亂數種子，可重現。
"""
import argparse
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
DEFAULT_FONTS = [
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "C:/Windows/Fonts/msjh.ttc",
]


def render(lines, font, seed):
    rnd = random.Random(seed)
    size = 26
    pad = 36
    line_h = int(size * 1.55)
    width = 560
    height = pad * 2 + line_h * len(lines)
    paper = (248, 246, 238)
    img = Image.new("RGB", (width, height), paper)
    draw = ImageDraw.Draw(img)
    y = pad
    for line in lines:
        ink = rnd.randint(20, 60)
        x = pad + rnd.randint(-2, 2)
        draw.text((x, y), line, font=font, fill=(ink, ink, ink + 5))
        y += line_h
    # 輕微旋轉、模糊與雜點，接近手機拍照
    img = img.rotate(rnd.uniform(-2.0, 2.0), expand=True, fillcolor=(210, 210, 205), resample=Image.BICUBIC)
    img = img.filter(ImageFilter.GaussianBlur(0.5))
    px = img.load()
    for _ in range(img.width * img.height // 60):
        i, j = rnd.randrange(img.width), rnd.randrange(img.height)
        v = rnd.randint(150, 235)
        px[i, j] = (v, v, v)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--font")
    args = ap.parse_args()
    font_path = args.font or next((f for f in DEFAULT_FONTS if Path(f).exists()), None)
    if not font_path:
        raise SystemExit("找不到中日文字型，請用 --font 指定")
    font = ImageFont.truetype(font_path, 26)
    data = json.loads((HERE / "testset" / "cases.json").read_text(encoding="utf-8"))
    out = HERE / "testset" / "images"
    out.mkdir(parents=True, exist_ok=True)
    for n, r in enumerate(data["receipts"]):
        img = render(r["lines"], font, seed=1000 + n)
        path = out / f"{r['id']}.jpg"
        img.save(path, quality=82, optimize=True)
        print(path.relative_to(HERE), img.size)


if __name__ == "__main__":
    main()
