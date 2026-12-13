"""Loopback-only, operator-authenticated, operator API for virtual data.

Not a public web server. Not suitable for real customers, payments, or production.
"""
import argparse
import hmac
import hashlib
import sqlite3
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from .storage import Storage

class InternalServer(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, port, database, token):
        if not isinstance(token,str) or not token.isascii() or len(token)<32:
            raise ValueError('MATRIX_INTERNAL_TOKEN must be at least 32 ASCII characters')
        if not Path(database).is_file(): raise ValueError('Database must already exist')
        self.database = str(database)
        self.token = token
        super().__init__(('127.0.0.1', port), Handler)

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'MatrixInternal/1.0'
    sys_version = ''

    def log_message(self, format, *args):
        # Do not log URLs, headers, tokens, or participant data.
        pass

    def reply(self, status, data):
        body=json.dumps(data,ensure_ascii=False,separators=(',',':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Connection','close')
        self.end_headers()
        self.wfile.write(body)
        self.close_connection=True

    def authorized(self):
        # DNS rebinding protection and no browser access: this is an internal API only.
        host=self.headers.get('Host','').lower()
        if not re.fullmatch(r'(localhost|127\.0\.0\.1)(:\d{1,5})?',host) or self.headers.get('Origin') is not None:
            self.reply(403,{'error':'forbidden'});return False
        header=self.headers.get('Authorization','')
        expected='Bearer '+self.server.token
        if not header.isascii() or not hmac.compare_digest(header,expected):
            self.reply(401,{'error':'unauthorized'});return False
        return True

    def do_GET(self):
        if not self.authorized():return
        url=urlsplit(self.path)
        params=parse_qs(url.query,keep_blank_values=True)
        if any(len(v)!=1 for v in params.values()):
            self.reply(400,{'error':'invalid query'});return
        store=None
        try:
            store=Storage(self.server.database)
            if url.path=='/v1/networks' and not params:
                result=[dict(x) for x in store.db.execute('SELECT id,matrix_type,title,created_at FROM networks ORDER BY id')]
            elif url.path=='/v1/products' and not params:
                result=store.products()
            elif (match:=re.fullmatch(r'/v1/participants/(\d+)/(overview|history|slots)',url.path)):
                pid=int(match.group(1));view=match.group(2)
                if view=='overview' and not params:result=store.overview(pid)
                elif view=='history' and set(params)<= {'limit','before','kind'}:
                    result=store.history(pid,int(params.get('limit',['50'])[0]),int(params['before'][0]) if 'before' in params else None,params.get('kind',[None])[0])
                elif view=='slots' and set(params)<= {'level','offset','limit'} and 'level' in params:
                    result=store.level_view(pid,int(params['level'][0]),int(params.get('offset',['0'])[0]),int(params.get('limit',['32'])[0]))
                else:raise ValueError('Invalid query')
            elif (match:=re.fullmatch(r'/v1/networks/(\d+)/assignments',url.path)) and not params:
                result=store.assignments(int(match.group(1)))
            else:
                self.reply(404,{'error':'not found'});return
            self.reply(200,{'data':result})
        except (ValueError,OverflowError):
            self.reply(400,{'error':'invalid request'})
        except Exception:
            self.reply(500,{'error':'internal error'})
        finally:
            if store:store.close()

    def do_POST(self):
        if not self.authorized():return
        key=self.headers.get('Idempotency-Key','')
        if not re.fullmatch(r'[A-Za-z0-9_-]{16,128}',key):
            self.reply(400,{'error':'valid idempotency key required'});return
        if self.headers.get('Transfer-Encoding') or self.headers.get_content_type()!='application/json':
            self.reply(400,{'error':'application/json required'});return
        try:length=int(self.headers.get('Content-Length',''))
        except ValueError:self.reply(400,{'error':'invalid content length'});return
        if length<1 or length>16384:
            self.reply(413,{'error':'invalid body size'});return
        url=urlsplit(self.path)
        if url.query:self.reply(400,{'error':'invalid query'});return
        try:
            raw=self.rfile.read(length)
            if len(raw)!=length:raise ValueError('incomplete body')
            body=json.loads(raw.decode('utf-8'))
            if not isinstance(body,dict):raise ValueError('invalid body')
        except (ValueError,UnicodeError):
            self.reply(400,{'error':'invalid body'});return
        digest=hashlib.sha256(b'POST\0'+url.path.encode('utf-8')+b'\0'+raw).hexdigest()
        store=None
        try:
            store=Storage(self.server.database)
            def operation():
                if url.path=='/v1/networks' and set(body)=={'matrix_type','title','root_name'} and all(isinstance(body[k],str) for k in body):
                    network,root=store.create_network(body['matrix_type'],body['title'],body['root_name'])
                    return {'network_id':network,'root_id':root}
                match=re.fullmatch(r'/v1/participants/(\d+)/invitations',url.path)
                if match and set(body)=={'name'} and isinstance(body['name'],str):
                    return {'participant_id':store.invite(int(match.group(1)),body['name'])}
                if url.path=='/v1/products' and set(body)=={'title','description','price'}:
                    return {'product_id':store.create_product(body['title'],body['description'],body['price'])}
                match=re.fullmatch(r'/v1/networks/(\d+)/assignments',url.path)
                if match and set(body)=={'level','product_id'} and type(body['level']) is int and type(body['product_id']) is int:
                    return store.assign_product(int(match.group(1)),body['level'],body['product_id'])
                raise ValueError('Invalid request')
            result,replayed=store.execute_once(key,digest,operation)
            self.reply(200,{'data':result,'replayed':replayed})
        except (ValueError,OverflowError,sqlite3.IntegrityError):
            self.reply(400,{'error':'invalid request or conflicting idempotency key'})
        except Exception:
            self.reply(500,{'error':'internal error'})
        finally:
            if store:store.close()

    def do_PUT(self): self.reply(405,{'error':'method not allowed'})
    def do_DELETE(self): self.reply(405,{'error':'method not allowed'})

def main():
    parser=argparse.ArgumentParser(description='Start internal loopback-only operator API for virtual data.')
    parser.add_argument('--database',required=True,type=Path)
    parser.add_argument('--port',type=int,default=8765)
    args=parser.parse_args()
    try:server=InternalServer(args.port,args.database,os.environ.get('MATRIX_INTERNAL_TOKEN',''))
    except (ValueError,OSError) as exc:parser.exit(2,f'Cannot start: {exc}\n')
    print(f'Internal operator API listening on 127.0.0.1:{server.server_port}',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()

if __name__=='__main__':main()
