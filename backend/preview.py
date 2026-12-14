"""Static demo preview with an explicit public-file allowlist; no database or API."""
import argparse
import mimetypes
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from .web_headers import add_browser_headers

ROOT=Path(__file__).resolve().parent.parent
FILES={'/':'index.html','/index.html':'index.html','/legacy.html':'legacy.html','/embedded-legacy.js':'embedded-legacy.js','/react-app.bundle.js':'react-app.bundle.js','/react-app.css':'react-app.css','/style.css':'style.css','/script.js':'script.js',
       '/manifest.webmanifest':'manifest.webmanifest','/service-worker.js':'service-worker.js','/app-shell.js':'app-shell.js','/assets/app-icon-192.png':'assets/app-icon-192.png','/assets/app-icon-512.png':'assets/app-icon-512.png','/assets/apple-touch-icon.png':'assets/apple-touch-icon.png','/navigation.js':'navigation.js','/catalog.js':'catalog.js','/admin-ui.js':'admin-ui.js','/pet.js':'pet.js','/assets/pet-companion.webp':'assets/pet-companion.webp','/assets/pet-companion-second.webp':'assets/pet-companion-second.webp','/assets/pet-companion-third.webp':'assets/pet-companion-third.webp','/assets/pet-room-scene.webp':'assets/pet-room-scene.webp','/assets/pet-digital-world.webp':'assets/pet-digital-world.webp','/assets/pet-mobile-world.webp':'assets/pet-mobile-world.webp','/assets/emoji-city-flagship.webp':'assets/emoji-city-flagship.webp','/assets/emograd-cinema-city.webp':'assets/emograd-cinema-city.webp','/assets/emograd-cinema-room.webp':'assets/emograd-cinema-room.webp','/assets/emograd-cinema-treasury.webp':'assets/emograd-cinema-treasury.webp','/assets/emograd-cinema-community.webp':'assets/emograd-cinema-community.webp','/assets/emograd-cinema-learning.webp':'assets/emograd-cinema-learning.webp','/assets/pet-companion-cutout.webp':'assets/pet-companion-cutout.webp','/assets/pet-companion-second-cutout.webp':'assets/pet-companion-second-cutout.webp','/assets/pet-companion-third-cutout.webp':'assets/pet-companion-third-cutout.webp','/assets/pet-room-plant.webp':'assets/pet-room-plant.webp','/assets/room-pillow.webp':'assets/room-pillow.webp','/assets/room-book.webp':'assets/room-book.webp','/assets/room-blanket.webp':'assets/room-blanket.webp','/assets/mira-kitchen.webp':'assets/mira-kitchen.webp','/assets/mira-living.webp':'assets/mira-living.webp','/assets/soli-nursery.webp':'assets/soli-nursery.webp','/assets/soli-living.webp':'assets/soli-living.webp','/assets/lumi-rig-core.webp':'assets/lumi-rig-core.webp','/assets/lumi-rig-body.webp':'assets/lumi-rig-body.webp','/assets/lumi-rig-arm-left.webp':'assets/lumi-rig-arm-left.webp','/assets/lumi-rig-arm-right.webp':'assets/lumi-rig-arm-right.webp','/assets/lumi-rig-ear-left.webp':'assets/lumi-rig-ear-left.webp','/assets/lumi-rig-ear-right.webp':'assets/lumi-rig-ear-right.webp','/assets/lumi-rig-head.webp':'assets/lumi-rig-head.webp','/assets/lumi-hit.webp':'assets/lumi-hit.webp','/assets/lumi-ball.webp':'assets/lumi-ball.webp','/assets/food-berry.webp':'assets/food-berry.webp','/assets/food-apple.webp':'assets/food-apple.webp','/assets/food-tray.webp':'assets/food-tray.webp','/assets/lumi-eat.webp':'assets/lumi-eat.webp','/assets/lumi-sleep.webp':'assets/lumi-sleep.webp','/assets/lumi-pose-happy.webp':'assets/lumi-pose-happy.webp','/assets/lumi-pose-rest.webp':'assets/lumi-pose-rest.webp','/assets/lumi-pose-curious.webp':'assets/lumi-pose-curious.webp','/assets/lumi-nook.webp':'assets/lumi-nook.webp','/assets/item-mira-kettle.webp':'assets/item-mira-kettle.webp','/assets/item-mira-vase.webp':'assets/item-mira-vase.webp','/assets/item-soli-bear.webp':'assets/item-soli-bear.webp','/assets/item-soli-pillow.webp':'assets/item-soli-pillow.webp','/assets/item-lumi-lantern.webp':'assets/item-lumi-lantern.webp','/assets/journey-landscape.webp':'assets/journey-landscape.webp'}

class Handler(BaseHTTPRequestHandler):
    server_version='MatrixPreview/1.0';sys_version=''
    def log_message(self,fmt,*args):pass
    def do_HEAD(self):self.serve(False)
    def do_GET(self):self.serve(True)
    def serve(self,send_body):
        path=urlsplit(self.path).path
        relative=FILES.get(path)
        if relative is None and re.fullmatch(r'/assets/chest-[a-z0-9-]+\.webp',path):relative=path.lstrip('/')
        file=(ROOT/relative).resolve() if relative else None
        if file is None or not file.is_relative_to(ROOT) or not file.is_file():
            self.send_error(404);return
        size=file.stat().st_size
        self.send_response(200)
        self.send_header('Content-Type',mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        self.send_header('Content-Length',str(size));self.send_header('Cache-Control','no-store')
        add_browser_headers(self)
        self.end_headers()
        if send_body:
            with file.open('rb') as f:
                while chunk:=f.read(65536):self.wfile.write(chunk)

def main():
    p=argparse.ArgumentParser(description='Serve only static virtual-demo files; no admin API.')
    p.add_argument('--host',default='127.0.0.1');p.add_argument('--port',type=int,default=8000);args=p.parse_args()
    server=ThreadingHTTPServer((args.host,args.port),Handler)
    print(f'Static demo preview listening on {args.host}:{server.server_port}',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=='__main__':main()
