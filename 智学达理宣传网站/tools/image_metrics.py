from PIL import Image
from pathlib import Path
import sys
for f in map(Path, sys.argv[1:]):
 im=Image.open(f).convert('RGB')
 total=im.width*im.height; dark=0; brightness=0.0
 for r,g,b in im.getdata():
  y=.2126*r+.7152*g+.0722*b
  brightness+=y; dark+=y<60
 print(f.name, f'{100*dark/total:.4f}', f'{brightness/total:.4f}')
