import http.client
import threading
import unittest
from http.server import ThreadingHTTPServer
from backend.preview import Handler

class StaticPreviewTests(unittest.TestCase):
    def setUp(self):
        self.server=ThreadingHTTPServer(('127.0.0.1',0),Handler);self.t=threading.Thread(target=self.server.serve_forever,daemon=True);self.t.start()
    def tearDown(self):self.server.shutdown();self.server.server_close();self.t.join()
    def request(self,path,method='GET'):
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=3);c.request(method,path);r=c.getresponse();body=r.read();c.close();return r.status,body
    def test_allowlist_and_hidden_files(self):
        self.assertEqual(self.request('/')[0],200);self.assertEqual(self.request('/script.js?v=1')[0],200)
        self.assertEqual(self.request('/assets/chest-starter.webp')[0],200);self.assertEqual(self.request('/pet.js')[0],200);self.assertEqual(self.request('/assets/pet-companion.webp')[0],200);self.assertEqual(self.request('/assets/pet-companion-second.webp')[0],200);self.assertEqual(self.request('/assets/pet-companion-third.webp')[0],200);self.assertEqual(self.request('/assets/pet-room-scene.webp')[0],200);self.assertEqual(self.request('/assets/pet-digital-world.webp')[0],200);self.assertEqual(self.request('/assets/pet-mobile-world.webp')[0],200);self.assertEqual(self.request('/assets/emoji-city-flagship.webp')[0],200);self.assertEqual(self.request('/assets/emograd-cinema-city.webp')[0],200);self.assertEqual(self.request('/assets/emograd-cinema-room.webp')[0],200);self.assertEqual(self.request('/assets/emograd-cinema-treasury.webp')[0],200);self.assertEqual(self.request('/assets/emograd-cinema-community.webp')[0],200);self.assertEqual(self.request('/assets/emograd-cinema-learning.webp')[0],200);self.assertEqual(self.request('/assets/pet-companion-cutout.webp')[0],200);self.assertEqual(self.request('/assets/pet-companion-second-cutout.webp')[0],200);self.assertEqual(self.request('/assets/pet-companion-third-cutout.webp')[0],200);self.assertEqual(self.request('/assets/pet-room-plant.webp')[0],200);self.assertEqual(self.request('/assets/room-pillow.webp')[0],200);self.assertEqual(self.request('/assets/room-book.webp')[0],200);self.assertEqual(self.request('/assets/room-blanket.webp')[0],200);self.assertEqual(self.request('/assets/mira-kitchen.webp')[0],200);self.assertEqual(self.request('/assets/mira-living.webp')[0],200);self.assertEqual(self.request('/assets/soli-nursery.webp')[0],200);self.assertEqual(self.request('/assets/soli-living.webp')[0],200);self.assertEqual(self.request('/assets/lumi-nook.webp')[0],200);self.assertEqual(self.request('/assets/item-mira-kettle.webp')[0],200);self.assertEqual(self.request('/assets/item-mira-vase.webp')[0],200);self.assertEqual(self.request('/assets/item-soli-bear.webp')[0],200);self.assertEqual(self.request('/assets/item-soli-pillow.webp')[0],200);self.assertEqual(self.request('/assets/item-lumi-lantern.webp')[0],200)
        for path in ('/.git/config','/README.md','/backend/storage.py','/assets/','/admin-api/session','/%2e%2e/.git/config'):
            self.assertEqual(self.request(path)[0],404)
        self.assertEqual(self.request('/','HEAD')[1],b'')

    def test_app_install_resources_are_explicitly_allowed(self):
        for path in ('/legacy.html','/embedded-legacy.js','/react-app.bundle.js','/react-app.css','/manifest.webmanifest','/service-worker.js','/app-shell.js','/assets/lumi-rig-core.webp','/assets/lumi-rig-body.webp','/assets/lumi-rig-arm-left.webp','/assets/lumi-rig-arm-right.webp','/assets/lumi-rig-ear-left.webp','/assets/lumi-rig-ear-right.webp','/assets/lumi-rig-head.webp','/assets/lumi-hit.webp','/assets/lumi-ball.webp','/assets/food-berry.webp','/assets/food-apple.webp','/assets/food-tray.webp','/assets/lumi-eat.webp','/assets/lumi-sleep.webp','/assets/lumi-pose-happy.webp','/assets/lumi-pose-rest.webp','/assets/lumi-pose-curious.webp','/assets/app-icon-192.png','/assets/app-icon-512.png','/assets/apple-touch-icon.png'):
            self.assertEqual(self.request(path)[0],200)
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=3);c.request('GET','/manifest.webmanifest');r=c.getresponse()
        self.assertEqual(r.getheader('Content-Type'),'application/manifest+json');r.read();c.close()

    def test_response_has_restrictive_browser_policy(self):
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=3);c.request('GET','/');r=c.getresponse()
        policy=r.getheader('Content-Security-Policy');r.read();c.close()
        self.assertIn("script-src 'self'",policy);self.assertIn("object-src 'none'",policy);self.assertNotIn('frame-ancestors',policy)
