"""Build experimental layered art from Lumi's existing transparent image.
Requires Pillow. Output layers retain original image dimensions and alignment.
"""
from PIL import Image, ImageDraw, ImageChops, ImageFilter
from pathlib import Path
root=Path(__file__).resolve().parent.parent
source=Image.open(root/'assets/lumi-pose-curious.webp').convert('RGBA')
size=source.size
polygons={
 'ear-left':[(0,0),(190,0),(174,42),(157,88),(141,160),(83,164),(0,145)],
 'ear-right':[(401,0),(591,0),(591,146),(503,162),(454,149),(441,91),(420,40)],
 'head':[(137,52),(176,20),(237,0),(352,0),(414,15),(453,52),(470,103),(484,157),(479,209),(447,249),(405,270),(335,284),(244,283),(175,263),(136,231),(119,190),(120,132)],
 'arm-left':[(52,230),(129,228),(188,244),(218,270),(225,320),(198,354),(140,360),(83,326),(51,295)],
 'arm-right':[(403,243),(449,246),(481,277),(506,320),(526,380),(524,430),(483,448),(453,425),(425,391),(403,342)],
}
remaining=source.getchannel('A')
# Assign head/ears before arms at overlaps. Each pixel has a single owner.
for name,poly in polygons.items():
 mask=Image.new('L',size);ImageDraw.Draw(mask).polygon(poly,fill=255)
 alpha=ImageChops.multiply(remaining,mask);remaining=ImageChops.subtract(remaining,alpha)
 layer=source.copy();layer.putalpha(alpha);layer.save(root/f'assets/lumi-rig-{name}.webp','WEBP',lossless=True,method=6)
body=source.copy();body.putalpha(remaining);body.save(root/'assets/lumi-rig-body.webp','WEBP',lossless=True,method=6)

# A feathered backing patch hides exposed neck and shoulder seams while parts turn.
mask=Image.new('L',size)
ImageDraw.Draw(mask).polygon([(125,206),(458,205),(478,258),(462,370),(122,370)],fill=255)
mask=mask.filter(ImageFilter.GaussianBlur(12))
core=source.copy();core.putalpha(ImageChops.multiply(source.getchannel('A'),mask))
core.save(root/'assets/lumi-rig-core.webp','WEBP',lossless=True,method=6)
