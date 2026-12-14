"""Opt-in admin-only staging gateway for virtual data, bound to loopback.

Requires a trusted reverse proxy that terminates HTTPS, preserves Host, and is the
only route to this process. Not ready for real participants, payments or production.
"""
import argparse
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import time
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from .storage import Storage, MATRICES, DraftConflict
from .auth import Auth, AuthenticationError
from .access import Access, AccessDenied
from .web_headers import add_browser_headers
from .preview_import import matrices_from_document, validate_matrices
from .import_local import import_into

ROOT=Path(__file__).resolve().parent.parent
ALLOWED_FILES={'/':'index.html','/index.html':'index.html','/legacy.html':'legacy.html','/embedded-legacy.js':'embedded-legacy.js','/react-app.bundle.js':'react-app.bundle.js','/react-app.css':'react-app.css','/style.css':'style.css','/script.js':'script.js','/manifest.webmanifest':'manifest.webmanifest','/service-worker.js':'service-worker.js','/app-shell.js':'app-shell.js','/assets/app-icon-192.png':'assets/app-icon-192.png','/assets/app-icon-512.png':'assets/app-icon-512.png','/assets/apple-touch-icon.png':'assets/apple-touch-icon.png','/navigation.js':'navigation.js','/catalog.js':'catalog.js','/admin-ui.js':'admin-ui.js','/pet.js':'pet.js','/assets/pet-companion.webp':'assets/pet-companion.webp','/assets/pet-companion-second.webp':'assets/pet-companion-second.webp','/assets/pet-companion-third.webp':'assets/pet-companion-third.webp','/assets/pet-room-scene.webp':'assets/pet-room-scene.webp','/assets/pet-digital-world.webp':'assets/pet-digital-world.webp','/assets/pet-mobile-world.webp':'assets/pet-mobile-world.webp','/assets/emoji-city-flagship.webp':'assets/emoji-city-flagship.webp','/assets/emograd-cinema-city.webp':'assets/emograd-cinema-city.webp','/assets/emograd-cinema-room.webp':'assets/emograd-cinema-room.webp','/assets/emograd-cinema-treasury.webp':'assets/emograd-cinema-treasury.webp','/assets/emograd-cinema-community.webp':'assets/emograd-cinema-community.webp','/assets/emograd-cinema-learning.webp':'assets/emograd-cinema-learning.webp','/assets/pet-companion-cutout.webp':'assets/pet-companion-cutout.webp','/assets/pet-companion-second-cutout.webp':'assets/pet-companion-second-cutout.webp','/assets/pet-companion-third-cutout.webp':'assets/pet-companion-third-cutout.webp','/assets/pet-room-plant.webp':'assets/pet-room-plant.webp','/assets/room-pillow.webp':'assets/room-pillow.webp','/assets/room-book.webp':'assets/room-book.webp','/assets/room-blanket.webp':'assets/room-blanket.webp','/assets/mira-kitchen.webp':'assets/mira-kitchen.webp','/assets/mira-living.webp':'assets/mira-living.webp','/assets/soli-nursery.webp':'assets/soli-nursery.webp','/assets/soli-living.webp':'assets/soli-living.webp','/assets/lumi-rig-core.webp':'assets/lumi-rig-core.webp','/assets/lumi-rig-body.webp':'assets/lumi-rig-body.webp','/assets/lumi-rig-arm-left.webp':'assets/lumi-rig-arm-left.webp','/assets/lumi-rig-arm-right.webp':'assets/lumi-rig-arm-right.webp','/assets/lumi-rig-ear-left.webp':'assets/lumi-rig-ear-left.webp','/assets/lumi-rig-ear-right.webp':'assets/lumi-rig-ear-right.webp','/assets/lumi-rig-head.webp':'assets/lumi-rig-head.webp','/assets/lumi-hit.webp':'assets/lumi-hit.webp','/assets/lumi-ball.webp':'assets/lumi-ball.webp','/assets/food-berry.webp':'assets/food-berry.webp','/assets/food-apple.webp':'assets/food-apple.webp','/assets/food-tray.webp':'assets/food-tray.webp','/assets/lumi-eat.webp':'assets/lumi-eat.webp','/assets/lumi-sleep.webp':'assets/lumi-sleep.webp','/assets/lumi-pose-happy.webp':'assets/lumi-pose-happy.webp','/assets/lumi-pose-rest.webp':'assets/lumi-pose-rest.webp','/assets/lumi-pose-curious.webp':'assets/lumi-pose-curious.webp','/assets/lumi-nook.webp':'assets/lumi-nook.webp','/assets/item-mira-kettle.webp':'assets/item-mira-kettle.webp','/assets/item-mira-vase.webp':'assets/item-mira-vase.webp','/assets/item-soli-bear.webp':'assets/item-soli-bear.webp','/assets/item-soli-pillow.webp':'assets/item-soli-pillow.webp','/assets/item-lumi-lantern.webp':'assets/item-lumi-lantern.webp','/assets/journey-landscape.webp':'assets/journey-landscape.webp'}

class AdminServer(ThreadingHTTPServer):
    daemon_threads=True
    def __init__(self,port,database,origin,secret):
        parsed=urlsplit(origin)
        if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ('','/') or parsed.query or parsed.fragment:
            raise ValueError('Expected origin must be an HTTPS origin without path')
        if not isinstance(secret,str) or not secret.isascii() or len(secret)<32:raise ValueError('MATRIX_WEB_SECRET must be at least 32 ASCII characters')
        if not Path(database).is_file():raise ValueError('Database must already exist')
        self.origin=f'https://{parsed.netloc.lower()}'
        self.expected_host=parsed.netloc.lower()
        self.secret=secret.encode('ascii');self.database=str(database)
        self.attempts=[];self.attempt_lock=threading.Lock()
        super().__init__(('127.0.0.1',port),Handler)

    def allow_login(self):
        with self.attempt_lock:
            now=time.monotonic();self.attempts=[t for t in self.attempts if now-t<300]
            if len(self.attempts)>=30:return False
            self.attempts.append(now);return True

class Handler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    server_version='MatrixAdminStaging/1.0';sys_version=''
    def log_message(self,format,*args):pass

    def respond(self,status,data,extra=()):
        body=json.dumps(data,ensure_ascii=False,separators=(',',':')).encode('utf8')
        self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.send_header('X-Admin-Service','matrix-staging-v1')
        add_browser_headers(self);self.send_header('Connection','close')
        for key,value in extra:self.send_header(key,value)
        self.end_headers();self.wfile.write(body);self.close_connection=True

    def host_ok(self):
        return self.headers.get('Host','').lower()==self.server.expected_host
    def same_origin(self):
        return self.headers.get('Origin','')==self.server.origin
    def csrf(self,token):
        return hmac.new(self.server.secret,token.encode('ascii'),hashlib.sha256).hexdigest()
    def token(self):
        try:
            cookies=SimpleCookie();cookies.load(self.headers.get('Cookie',''))
            val=cookies.get('matrix_admin');return val.value if val else ''
        except CookieError:return ''
    def verify(self,store):
        token=self.token();principal=Auth(store).principal_for_session(token);Access(store).require_admin(principal)
        return token
    def api_get_allowed(self):
        # No CORS headers are emitted; a cross-origin site cannot send this header.
        return self.headers.get('X-Admin-Client')=='1' and self.headers.get('Sec-Fetch-Site','same-origin') in ('same-origin','none')
    def read_body(self,limit=4096):
        if self.headers.get('Transfer-Encoding') or self.headers.get_content_type()!='application/json':raise ValueError('Invalid content type')
        n=int(self.headers.get('Content-Length',''))
        if not 1<=n<=limit:raise ValueError('Invalid size')
        data=self.rfile.read(n)
        if len(data)!=n:raise ValueError('Incomplete body')
        value=json.loads(data.decode('utf8'))
        if not isinstance(value,dict):raise ValueError('Invalid body')
        return value

    def do_GET(self):
        if not self.host_ok():self.respond(403,{'error':'forbidden'});return
        route=urlsplit(self.path)
        if route.path.startswith('/admin-api/'):
            if not self.api_get_allowed():self.respond(403,{'error':'forbidden'});return
            params=parse_qs(route.query,keep_blank_values=True)
            if any(len(v)!=1 for v in params.values()):self.respond(400,{'error':'invalid request'});return
            store=None
            try:
                store=Storage(self.server.database);token=self.verify(store)
                history_route=re.fullmatch(r'/admin-api/participants/(\d+)/history',route.path)
                audit_route=route.path=='/admin-api/audit'
                sponsor_removals_route=route.path=='/admin-api/sponsor-removals'
                sponsor_feed_route=route.path=='/admin-api/sponsor-moderation-feed'
                sponsor_report_feed_route=route.path=='/admin-api/sponsor-report-feed'
                sponsor_appeal_feed_route=route.path=='/admin-api/sponsor-appeal-feed'
                outside_route=re.fullmatch(r'/admin-api/networks/(\d+)/outside-rewards',route.path)
                owner_audit_route=re.fullmatch(r'/admin-api/networks/(\d+)/boundary-owner-audit',route.path)
                product_versions_route=re.fullmatch(r'/admin-api/products/(\d+)/versions',route.path)
                sponsor_history_route=re.fullmatch(r'/admin-api/sponsor-listings/(\d+)/history',route.path)
                sponsor_versions_route=re.fullmatch(r'/admin-api/sponsor-listings/(\d+)/versions',route.path)
                if params and not ((history_route and set(params)<= {'before','kind'}) or (sponsor_feed_route and set(params)<= {'before','listing_id','action'}) or (sponsor_report_feed_route and set(params)<= {'before','listing_id','report_id','status'}) or (sponsor_appeal_feed_route and set(params)<= {'before','listing_id','report_id','appeal_id','status'}) or ((audit_route or outside_route or owner_audit_route or product_versions_route or sponsor_history_route or sponsor_versions_route or sponsor_removals_route) and set(params)<= {'before'})):raise ValueError('Invalid query')
                if history_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    kind=params.get('kind',[None])[0]
                    entries=store.history(int(history_route.group(1)),limit=21,before_id=before,kind=kind)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif outside_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.outside_rewards(int(outside_route.group(1)),before_id=before,limit=21)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif owner_audit_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.boundary_owner_plan_history(int(owner_audit_route.group(1)),before_id=before,limit=21)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif sponsor_appeal_feed_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_appeal_feed(before_id=before,limit=21,listing_id=int(params['listing_id'][0]) if 'listing_id' in params else None,report_id=int(params['report_id'][0]) if 'report_id' in params else None,appeal_id=int(params['appeal_id'][0]) if 'appeal_id' in params else None,status=params.get('status',[None])[0])
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif sponsor_report_feed_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_report_feed(before_id=before,limit=21,listing_id=int(params['listing_id'][0]) if 'listing_id' in params else None,report_id=int(params['report_id'][0]) if 'report_id' in params else None,status=params.get('status',[None])[0])
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif sponsor_feed_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_moderation_feed(before_id=before,limit=21,listing_id=int(params['listing_id'][0]) if 'listing_id' in params else None,action=params.get('action',[None])[0])
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif sponsor_removals_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_removal_history(before_id=before,limit=21)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif sponsor_versions_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_version_history(int(sponsor_versions_route.group(1)),before_revision=before,limit=21)
                    result={'versions':entries[:20],'next_before':entries[19]['revision'] if len(entries)>20 else None}
                elif sponsor_history_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.sponsor_moderation_history(int(sponsor_history_route.group(1)),before_id=before,limit=21)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif product_versions_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.product_version_history(int(product_versions_route.group(1)),before_revision=before,limit=21)
                    result={'versions':entries[:20],'next_before':entries[19]['revision'] if len(entries)>20 else None}
                elif audit_route:
                    before=int(params['before'][0]) if 'before' in params else None
                    entries=store.audit_history(limit=21,before_id=before)
                    result={'events':entries[:20],'next_before':entries[19]['id'] if len(entries)>20 else None}
                elif route.path=='/admin-api/session':result={'csrf':self.csrf(token)}
                elif (match:=re.fullmatch(r'/admin-api/networks/(\d+)/boundary-replay-audit',route.path)):
                    result=store.boundary_replay_history(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/networks/(\d+)/boundary-replay-preview',route.path)):
                    result=store.preview_boundary_replay(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/networks/(\d+)/boundary-owner-plans',route.path)):
                    network_id=int(match.group(1));plans=store.boundary_owner_plans(network_id)
                    connection=store.db.execute('SELECT created_at FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone()
                    live=[dict(x) for x in store.db.execute("""SELECT b.distance,p.active_level,p.balance,COALESCE((SELECT SUM(r.amount) FROM rewards r WHERE r.recipient_id=p.id AND r.status='pending'),0) AS pending FROM boundary_members b JOIN participants p ON p.id=b.participant_id WHERE b.network_id=? ORDER BY b.distance""",(network_id,))]
                    replay=store.db.execute('SELECT event_count,created_at FROM boundary_replay_audit WHERE network_id=?',(network_id,)).fetchone()
                    result={'plans':plans,'connected':bool(connection),'connected_at':connection['created_at'] if connection else None,'replay':dict(replay) if replay else None,'live':live}
                elif (match:=re.fullmatch(r'/admin-api/networks/(\d+)/participants',route.path)):
                    network_id=int(match.group(1))
                    if not store.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone():raise ValueError('Network not found')
                    participants=[dict(x) for x in store.db.execute('''SELECT p.id,CASE WHEN p.id=(SELECT visible_root_id FROM boundary_connections WHERE network_id=p.network_id) THEN NULL ELSE p.parent_id END AS parent_id,p.name,p.balance,p.active_level,
                        (SELECT COUNT(*) FROM participants c WHERE c.network_id=p.network_id AND c.parent_id=p.id) AS direct_count
                        FROM participants p WHERE p.network_id=? AND NOT EXISTS(SELECT 1 FROM boundary_members b WHERE b.participant_id=p.id) ORDER BY p.id''',(network_id,))]
                    result={'participants':participants}
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/level-summary',route.path)):
                    result=store.participant_level_summary(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/overview',route.path)):
                    result=store.overview(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/activation-products/(\d+)/edition',route.path)):
                    result=store.activation_product_edition(int(match.group(1)),int(match.group(2)))
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/activation-products',route.path)):
                    participant_id=int(match.group(1));person=store.participant(participant_id)
                    result={'participant_id':participant_id,'network_id':person['network_id'],'activations':store.activation_product_history(participant_id)}
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/slot-owners-preview',route.path)):
                    result=store.preview_slot_owners(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/participants/(\d+)/slots/(\d+)/(\d+)',route.path)):
                    result=store.level_view(int(match.group(1)),int(match.group(2)),int(match.group(3)),limit=32)
                elif (match:=re.fullmatch(r'/admin-api/products/(\d+)/versions/(\d+)',route.path)):
                    result=store.product_version(int(match.group(1)),int(match.group(2)))
                elif (match:=re.fullmatch(r'/admin-api/products/(\d+)/draft',route.path)):
                    result=store.product_draft(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/products/(\d+)/publication',route.path)):
                    result=store.product_publication(int(match.group(1)))
                elif (match:=re.fullmatch(r'/admin-api/sponsor-listings/(\d+)/versions/(\d+)',route.path)):
                    result=store.sponsor_version(int(match.group(1)),int(match.group(2)))
                elif (match:=re.fullmatch(r'/admin-api/sponsor-listings/(\d+)/first-level-preview',route.path)):
                    result=store.sponsor_first_level_preview(int(match.group(1)))
                elif route.path=='/admin-api/sponsor-appeals':
                    result={'appeals':store.sponsor_appeals()}
                elif (match:=re.fullmatch(r'/admin-api/sponsor-appeals/(\d+)/history',route.path)):
                    result={'events':store.sponsor_appeal_history(int(match.group(1)))}
                elif route.path=='/admin-api/sponsor-reports':
                    result={'reports':store.sponsor_reports()}
                elif (match:=re.fullmatch(r'/admin-api/sponsor-reports/(\d+)/history',route.path)):
                    result={'events':store.sponsor_report_history(int(match.group(1)))}
                elif route.path=='/admin-api/sponsor-listings':
                    result={'listings':store.sponsor_listings()}
                elif route.path=='/admin-api/summary':
                    networks=[dict(x) for x in store.db.execute('''SELECT n.id,n.title,n.matrix_type,p.id AS root_id,p.name AS root_name,p.balance,p.active_level,
                        EXISTS(SELECT 1 FROM imported_networks i WHERE i.network_id=n.id) AS reconstructed
                        FROM networks n JOIN participants p ON p.network_id=n.id AND p.id=COALESCE((SELECT visible_root_id FROM boundary_connections b WHERE b.network_id=n.id),(SELECT id FROM participants r WHERE r.network_id=n.id AND r.parent_id IS NULL)) ORDER BY n.id''')]
                    assignments=[dict(x) for x in store.db.execute('SELECT a.network_id,a.level,p.id AS product_id,p.title FROM product_assignments a JOIN products p ON p.id=a.product_id ORDER BY a.network_id,a.level')]
                    result={'networks':networks,'products':store.products(),'assignments':assignments,'level_prices':MATRICES}
                else:self.respond(404,{'error':'not found'});return
                self.respond(200,{'data':result})
            except (AuthenticationError,AccessDenied):self.respond(401,{'error':'unauthorized'})
            except (ValueError,OverflowError):self.respond(400,{'error':'invalid request'})
            except Exception:self.respond(500,{'error':'internal error'})
            finally:
                if store:store.close()
            return
        path=ALLOWED_FILES.get(route.path)
        if path is None and re.fullmatch(r'/assets/chest-[a-z0-9-]+\.webp',route.path):path=route.path.lstrip('/')
        if path is None:self.respond(404,{'error':'not found'});return
        target=(ROOT/path).resolve()
        if not target.is_relative_to(ROOT) or not target.is_file():self.respond(404,{'error':'not found'});return
        content=target.read_bytes();self.send_response(200)
        self.send_header('Content-Type',mimetypes.guess_type(target.name)[0] or 'application/octet-stream')
        self.send_header('Content-Length',str(len(content)));self.send_header('Cache-Control','no-store')
        add_browser_headers(self);self.send_header('Connection','close');self.end_headers();self.wfile.write(content);self.close_connection=True

    def do_POST(self):
        if not self.host_ok() or not self.same_origin() or self.headers.get('X-Admin-Client')!='1':self.respond(403,{'error':'forbidden'});return
        route=urlsplit(self.path)
        if route.query or route.path not in ('/admin-api/login','/admin-api/logout','/admin-api/networks','/admin-api/products','/admin-api/products/update','/admin-api/products/delete','/admin-api/product-draft','/admin-api/product-draft-restore','/admin-api/product-publish','/admin-api/product-withdraw','/admin-api/boundary-owner-plan','/admin-api/boundary-connect','/admin-api/boundary-replay-apply','/admin-api/assignment','/admin-api/invitations','/admin-api/participants/rename','/admin-api/invite-preview','/admin-api/invitations-confirm','/admin-api/import-preview','/admin-api/import','/admin-api/sponsor-listings','/admin-api/sponsor-moderate','/admin-api/sponsor-edit','/admin-api/sponsor-archive','/admin-api/sponsor-remove','/admin-api/sponsor-link','/admin-api/sponsor-reports','/admin-api/sponsor-report-status','/admin-api/sponsor-appeals','/admin-api/sponsor-appeal-status'):self.respond(404,{'error':'not found'});return
        try:body=self.read_body(2_000_000 if route.path in ('/admin-api/import-preview','/admin-api/import') else 50_000 if route.path in ('/admin-api/product-draft','/admin-api/product-draft-restore','/admin-api/product-publish') else 16_000 if route.path in ('/admin-api/sponsor-listings','/admin-api/sponsor-edit','/admin-api/sponsor-reports','/admin-api/sponsor-appeals') else 4096)
        except (ValueError,UnicodeError):self.respond(400,{'error':'invalid request'});return
        store=None
        try:
            store=Storage(self.server.database)
            if route.path=='/admin-api/login':
                if set(body)!={'label','password'} or not all(isinstance(x,str) for x in body.values()):self.respond(400,{'error':'invalid request'});return
                if not self.server.allow_login():self.respond(429,{'error':'try later'});return
                token=Auth(store).login(body['label'],body['password'])
                try:Access(store).require_admin(Auth(store).principal_for_session(token))
                except (AccessDenied,AuthenticationError):Auth(store).logout(token);raise AuthenticationError('Invalid credentials')
                cookie=f'matrix_admin={token}; Path=/admin-api; Max-Age={Auth.SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict'
                self.respond(200,{'data':{'csrf':self.csrf(token)}},[('Set-Cookie',cookie)])
            else:
                token=self.verify(store);provided=self.headers.get('X-CSRF-Token','')
                if not provided.isascii() or not hmac.compare_digest(provided,self.csrf(token)):self.respond(403,{'error':'forbidden'});return
                if route.path=='/admin-api/invite-preview':
                    if set(body)!={'network_id','parent_id','name'}:raise ValueError('Invalid request')
                    result=store.preview_invitation(body['network_id'],body['parent_id'],body['name'])
                    self.respond(200,{'data':result});return
                if route.path=='/admin-api/import-preview':
                    if set(body)!={'export'}:raise ValueError('Invalid request')
                    results=validate_matrices(matrices_from_document(body['export']))
                    self.respond(200,{'data':{'matrices':results}});return
                if route.path=='/admin-api/logout':
                    if body!={}:self.respond(400,{'error':'invalid request'});return
                    Auth(store).logout(token)
                    self.respond(200,{'data':{'ok':True}},[('Set-Cookie','matrix_admin=; Path=/admin-api; Max-Age=0; HttpOnly; Secure; SameSite=Strict')])
                    return
                key=self.headers.get('Idempotency-Key','')
                if not re.fullmatch(r'[A-Za-z0-9_-]{16,128}',key):self.respond(400,{'error':'invalid request'});return
                actor=Auth(store).principal_for_session(token)
                canonical=json.dumps(body,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
                digest=hashlib.sha256(('admin:'+str(actor)+':'+route.path+'\0'+canonical).encode('utf8')).hexdigest()
                prepared=None
                if route.path=='/admin-api/boundary-replay-apply' and set(body) in ({'network_id','snapshot'},{'network_id','snapshot','accept_reconstructed'}) and type(body['network_id']) is int:
                    prepared=store.preview_boundary_replay(body['network_id'])
                def operation():
                    verified=Auth(store).principal_for_session(token)
                    if verified!=actor:raise AuthenticationError('Invalid session')
                    Access(store).require_admin(verified)
                    if route.path=='/admin-api/import' and set(body)=={'export'}:
                        result=import_into(store,matrices_from_document(body['export']))
                        for n in result['networks']:store.audit_event(actor,'network_create',network_id=n['network_id'])
                        return result
                    if route.path=='/admin-api/networks' and set(body)=={'matrix_type','title','root_name'} and all(isinstance(body[k],str) for k in body):
                        network,root=store.create_network(body['matrix_type'],body['title'],body['root_name'])
                        store.audit_event(actor,'network_create',network_id=network,participant_id=root)
                        return {'network_id':network,'root_id':root}
                    if route.path=='/admin-api/participants/rename' and set(body)=={'network_id','participant_id','name','expected_revision'}:
                        result=store.rename_participant(body['network_id'],body['participant_id'],body['name'],body['expected_revision'])
                        store.audit_event(actor,'participant_rename',network_id=body['network_id'],participant_id=body['participant_id']);return result
                    if route.path=='/admin-api/invitations-confirm' and set(body)=={'network_id','parent_id','name','snapshot'}:
                        snapshot=body['snapshot']
                        if not isinstance(snapshot,str) or not re.fullmatch(r'[0-9a-f]{64}',snapshot):raise ValueError('Invalid snapshot')
                        if not hmac.compare_digest(store.invitation_fingerprint(body['network_id'],body['parent_id'],body['name']),snapshot):raise DraftConflict('Invitation preview changed')
                        child=store.invite(body['parent_id'],body['name'])
                        store.audit_event(actor,'invite',network_id=body['network_id'],participant_id=child)
                        return {'participant_id':child}
                    if route.path=='/admin-api/invitations' and set(body)=={'network_id','parent_id','name'} and type(body['network_id']) is int and type(body['parent_id']) is int and isinstance(body['name'],str):
                        parent=store.participant(body['parent_id'])
                        if parent['network_id']!=body['network_id']:raise ValueError('Participant not in network')
                        child=store.invite(body['parent_id'],body['name'])
                        store.audit_event(actor,'invite',network_id=body['network_id'],participant_id=child)
                        return {'participant_id':child}
                    if route.path=='/admin-api/products' and set(body)=={'title','description','price'}:
                        product_id=store.create_product(body['title'],body['description'],body['price'])
                        store.audit_event(actor,'product_create',product_id=product_id)
                        return {'product_id':product_id}
                    if route.path=='/admin-api/product-draft' and set(body)=={'product_id','body','expected_revision'}:
                        result=store.save_product_draft(body['product_id'],body['body'],body['expected_revision'])
                        store.audit_event(actor,'product_update',product_id=body['product_id']);return result
                    if route.path=='/admin-api/product-draft-restore' and set(body)=={'product_id','version_revision','expected_draft_revision','expected_body_hash'}:
                        result=store.restore_draft_from_version(body['product_id'],body['version_revision'],body['expected_draft_revision'],body['expected_body_hash'])
                        store.audit_event(actor,'product_update',product_id=body['product_id']);return result
                    if route.path=='/admin-api/product-publish' and set(body)=={'product_id','expected_draft_revision','expected_publication_revision','expected_product'}:
                        result=store.publish_product(body['product_id'],body['expected_draft_revision'],body['expected_publication_revision'],body['expected_product'])
                        store.audit_event(actor,'product_update',product_id=body['product_id']);return result
                    if route.path=='/admin-api/product-withdraw' and set(body)=={'product_id','expected_publication_revision'}:
                        result=store.withdraw_publication(body['product_id'],body['expected_publication_revision'])
                        store.audit_event(actor,'product_update',product_id=body['product_id']);return result
                    if route.path=='/admin-api/boundary-replay-apply' and set(body) in ({'network_id','snapshot'},{'network_id','snapshot','accept_reconstructed'}):
                        return store.apply_boundary_replay(body['network_id'],body['snapshot'],prepared,actor,body.get('accept_reconstructed',False))
                    if route.path=='/admin-api/boundary-connect' and set(body)=={'network_id','expected_revisions'}:
                        return store.connect_boundary_for_empty_network(body['network_id'],body['expected_revisions'],actor)
                    if route.path=='/admin-api/boundary-owner-plan' and set(body)=={'network_id','distance','name','active_level','balance','expected_revision'}:
                        return store.save_boundary_owner_plan(body['network_id'],body['distance'],body['name'],body['active_level'],body['balance'],body['expected_revision'],actor)
                    if route.path=='/admin-api/sponsor-listings' and set(body)=={'title','author','category','description','contact'}:
                        return store.create_sponsor_listing(body['title'],body['author'],body['category'],body['description'],body['contact'],actor)
                    if route.path=='/admin-api/sponsor-appeals' and set(body)=={'report_id','report_revision','party','description'}:
                        return store.create_sponsor_appeal(body['report_id'],body['report_revision'],body['party'],body['description'],actor)
                    if route.path=='/admin-api/sponsor-appeal-status' and set(body) in ({'appeal_id','expected_revision','status','note'},{'appeal_id','expected_revision','status','note','outcome'}):
                        return store.update_sponsor_appeal(body['appeal_id'],body['expected_revision'],body['status'],body['note'],actor,body.get('outcome'))
                    if route.path=='/admin-api/sponsor-reports' and set(body)=={'listing_id','listing_revision','category','description'}:
                        return store.create_sponsor_report(body['listing_id'],body['listing_revision'],body['category'],body['description'],actor)
                    if route.path=='/admin-api/sponsor-report-status' and set(body) in ({'report_id','expected_revision','status','note'},{'report_id','expected_revision','status','note','outcome'}):
                        return store.update_sponsor_report(body['report_id'],body['expected_revision'],body['status'],body['note'],actor,body.get('outcome'))
                    if route.path=='/admin-api/sponsor-link' and set(body)=={'listing_id','expected_revision','network_id','participant_id'}:
                        return store.set_sponsor_participant(body['listing_id'],body['expected_revision'],body['network_id'],body['participant_id'],actor)
                    if route.path=='/admin-api/sponsor-remove' and set(body)=={'listing_id','expected_revision'}:
                        return store.remove_sponsor_listing(body['listing_id'],body['expected_revision'],actor)
                    if route.path=='/admin-api/sponsor-archive' and set(body)=={'listing_id','archived','expected_revision'}:
                        return store.set_sponsor_archived(body['listing_id'],body['archived'],body['expected_revision'],actor)
                    if route.path=='/admin-api/sponsor-edit' and set(body)=={'listing_id','expected_revision','title','author','category','description','contact'}:
                        return store.edit_sponsor_listing(body['listing_id'],body['expected_revision'],body['title'],body['author'],body['category'],body['description'],body['contact'],actor)
                    if route.path=='/admin-api/sponsor-moderate' and set(body) in ({'listing_id','status','expected_revision'},{'listing_id','status','expected_revision','note'}):
                        return store.moderate_sponsor_listing(body['listing_id'],body['status'],body['expected_revision'],actor,body.get('note',''))
                    if route.path=='/admin-api/products/update' and set(body)=={'product_id','title','description','price'}:
                        store.update_product(body['product_id'],body['title'],body['description'],body['price']);store.audit_event(actor,'product_update',product_id=body['product_id']);return {'updated':True}
                    if route.path=='/admin-api/products/delete' and set(body)=={'product_id'}:
                        store.delete_product(body['product_id']);store.audit_event(actor,'product_delete',product_id=body['product_id']);return {'deleted':True}
                    if route.path=='/admin-api/assignment' and set(body)=={'network_id','level','product_id'} and type(body['network_id']) is int and type(body['level']) is int:
                        if body['product_id'] is None:
                            removed=store.unassign_product(body['network_id'],body['level'])
                            if removed:store.audit_event(actor,'product_unassign',network_id=body['network_id'],level=body['level'])
                            return {'unassigned':removed}
                        if type(body['product_id']) is int:
                            result=store.assign_product(body['network_id'],body['level'],body['product_id']);store.audit_event(actor,'product_assign',network_id=body['network_id'],product_id=body['product_id'],level=body['level']);return result
                    raise ValueError('Invalid request')
                result,replayed=store.execute_once(key,digest,operation)
                self.respond(200,{'data':result,'replayed':replayed})
        except (AuthenticationError,AccessDenied):self.respond(401,{'error':'unauthorized'})
        except DraftConflict:self.respond(409,{'error':'draft changed'})
        except (ValueError,TypeError,OverflowError,sqlite3.IntegrityError):self.respond(400,{'error':'invalid request'})
        except Exception:self.respond(500,{'error':'internal error'})
        finally:
            if store:store.close()

def main():
    p=argparse.ArgumentParser(description='Internal admin staging server behind trusted HTTPS proxy only.')
    p.add_argument('--database',required=True,type=Path);p.add_argument('--origin',required=True,help='Exact external HTTPS origin');p.add_argument('--port',type=int,default=8766)
    args=p.parse_args()
    try:server=AdminServer(args.port,args.database,args.origin,os.environ.get('MATRIX_WEB_SECRET',''))
    except (ValueError,OSError) as exc:p.exit(2,f'Cannot start: {exc}\n')
    print(f'Admin staging gateway listening on 127.0.0.1:{server.server_port}; HTTPS proxy required.',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()

if __name__=='__main__':main()
