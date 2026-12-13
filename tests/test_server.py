import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from backend.server import InternalServer
from backend.storage import Storage

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();db=Path(self.tmp.name)/'db.sqlite3'
        s=Storage(db);self.network,self.root=s.create_network('start','Start');s.invite(self.root,'A');s.close()
        self.token='a'*40;self.server=InternalServer(0,db,self.token)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.thread.join();self.tmp.cleanup()
    def request(self,path,headers=None,method='GET',body=None):
        conn=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        conn.request(method,path,body=body,headers=headers or {});res=conn.getresponse();body=res.read();conn.close();return res.status,body
    def test_auth_and_reads(self):
        self.assertEqual(self.request('/v1/networks')[0],401)
        h={'Authorization':'Bearer '+self.token}
        status,body=self.request(f'/v1/participants/{self.root}/overview',h)
        self.assertEqual(status,200);self.assertIn(b'300',body)
        self.assertEqual(self.request(f'/v1/participants/{self.root}/slots?level=1',h)[0],200)
        self.assertEqual(self.request(f'/v1/participants/{self.root}/slots?level=1&limit=999',h)[0],400)
        self.assertEqual(self.request('/v1/products',h,'POST')[0],400)
    def test_no_external_host_or_browser_origin(self):
        h={'Authorization':'Bearer '+self.token,'Host':'external.example'}
        self.assertEqual(self.request('/v1/networks',h)[0],403)
        h={'Authorization':'Bearer '+self.token,'Origin':'https://example.com'}
        self.assertEqual(self.request('/v1/networks',h)[0],403)

    def test_write_idempotency_and_auth(self):
        h={'Authorization':'Bearer '+self.token,'Content-Type':'application/json','Idempotency-Key':'unique_invite_123456'}
        path=f'/v1/participants/{self.root}/invitations';body=b'{"name":"B"}'
        status,raw=self.request(path,h,'POST',body);self.assertEqual(status,200);first=json.loads(raw)
        status,raw=self.request(path,h,'POST',body);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed'])
        self.assertEqual(json.loads(raw)['data'],first['data'])
        self.assertEqual(self.request(path,h,'POST',b'{"name":"C"}')[0],400)
        self.assertEqual(self.request(path,{'Content-Type':'application/json','Idempotency-Key':'unique_invite_123456'},'POST',body)[0],401)
        h['Idempotency-Key']='another_invite_123456'
        self.assertEqual(self.request(path,h,'POST',b'{"name":"C"}')[0],400)
        status,raw=self.request(f'/v1/participants/{self.root}/overview',{'Authorization':'Bearer '+self.token})
        self.assertEqual(json.loads(raw)['data']['direct_partners'],2)
