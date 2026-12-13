import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from backend.storage import Storage
from backend.auth import Auth
from backend.admin_web import AdminServer

class AdminWebTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();db=Path(self.tmp.name)/'db.sqlite3';s=Storage(db)
        self.net,self.root=s.create_network('start','Test');self.principal=s.create_principal('owner','admin');Auth(s).set_password_local(self.principal,'strong password here');s.close()
        self.server=AdminServer(0,db,'https://app.example','x'*40);self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
    def tearDown(self):self.server.shutdown();self.server.server_close();self.thread.join();self.tmp.cleanup()
    def request(self,method,path,body=None,headers=None):
        h={'Host':'app.example'};h.update(headers or {})
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=3);c.request(method,path,body=body,headers=h);r=c.getresponse();data=r.read();headers=dict(r.getheaders());c.close();return r.status,headers,data
    def test_login_session_summary_and_logout(self):
        authheaders={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        status,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),authheaders)
        self.assertEqual(status,200);self.assertIn('HttpOnly',h['Set-Cookie']);self.assertIn('Secure',h['Set-Cookie']);self.assertIn('SameSite=Strict',h['Set-Cookie'])
        cookie=h['Set-Cookie'].split(';')[0];csrf=json.loads(raw)['data']['csrf']
        status,_,raw=self.request('GET','/admin-api/summary',headers={'Cookie':cookie,'X-Admin-Client':'1'});self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['networks'][0]['title'],'Test')
        logout={**authheaders,'Cookie':cookie,'X-CSRF-Token':'bad'}
        self.assertEqual(self.request('POST','/admin-api/logout','{}',logout)[0],403)
        logout['X-CSRF-Token']=csrf;self.assertEqual(self.request('POST','/admin-api/logout','{}',logout)[0],200)
        self.assertEqual(self.request('GET','/admin-api/summary',headers={'Cookie':cookie,'X-Admin-Client':'1'})[0],401)
    def test_rejects_invalid_origin_host_and_direct_files(self):
        h={'Origin':'https://evil.example','X-Admin-Client':'1','Content-Type':'application/json'}
        self.assertEqual(self.request('POST','/admin-api/login','{}',h)[0],403)
        self.assertEqual(self.request('GET','/admin-api/summary',headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET','/.git/config')[0],404)
        self.assertEqual(self.request('GET','/index.html',headers={'Host':'evil.example'})[0],403)

    def test_admin_catalog_mutation_requires_auth_csrf_and_idempotency(self):
        loginheaders={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),loginheaders)
        cookie=h['Set-Cookie'].split(';')[0];csrf=json.loads(raw)['data']['csrf']
        headers={**loginheaders,'Cookie':cookie,'X-CSRF-Token':csrf,'Idempotency-Key':'create_product_123456'}
        body=json.dumps({'title':'Курс','description':'Описание','price':500})
        bad={**headers,'X-CSRF-Token':'bad'}
        self.assertEqual(self.request('POST','/admin-api/products',body,bad)[0],403)
        self.assertEqual(self.request('POST','/admin-api/products',body,loginheaders)[0],401)
        status,_,raw=self.request('POST','/admin-api/products',body,headers);self.assertEqual(status,200);pid=json.loads(raw)['data']['product_id']
        status,_,raw=self.request('POST','/admin-api/products',body,headers);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed'])
        self.assertEqual(self.request('POST','/admin-api/products',json.dumps({'title':'Иной','description':'x','price':1}),headers)[0],400)
        headers['Idempotency-Key']='assignment_key_123456'
        status,_,raw=self.request('POST','/admin-api/assignment',json.dumps({'network_id':self.net,'level':1,'product_id':pid}),headers)
        self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data'],{'entry':300,'price':500})
        status,_,raw=self.request('GET','/admin-api/summary',headers={'Cookie':cookie,'X-Admin-Client':'1'})
        self.assertEqual(len(json.loads(raw)['data']['products']),1);self.assertEqual(len(json.loads(raw)['data']['assignments']),1)

    def test_product_edit_delete_and_unassign(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'product_create_123456'})
        _,_,raw=self.request('POST','/admin-api/products',json.dumps({'title':'Курс','description':'Описание','price':300}),headers);product=json.loads(raw)['data']['product_id']
        headers['Idempotency-Key']='product_update_123456'
        body=json.dumps({'product_id':product,'title':'Обновлён','description':'Новое','price':500})
        self.assertEqual(self.request('POST','/admin-api/products/update',body,headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/products/update',body,headers)[2])['replayed'])
        headers['Idempotency-Key']='assignment_create_123456'
        body=json.dumps({'network_id':self.net,'level':1,'product_id':product})
        self.assertEqual(self.request('POST','/admin-api/assignment',body,headers)[0],200)
        headers['Idempotency-Key']='product_delete_123456'
        self.assertEqual(self.request('POST','/admin-api/products/delete',json.dumps({'product_id':product}),headers)[0],400)
        headers['Idempotency-Key']='assignment_remove_123456'
        body=json.dumps({'network_id':self.net,'level':1,'product_id':None})
        self.assertEqual(self.request('POST','/admin-api/assignment',body,headers)[0],200)
        headers['Idempotency-Key']='product_delete_123456'
        self.assertEqual(self.request('POST','/admin-api/products/delete',json.dumps({'product_id':product}),headers)[0],200)
        self.assertEqual(self.request('POST','/admin-api/products/delete',json.dumps({'product_id':product}),headers)[0],200)

    def test_network_creation_admin_and_idempotency(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'network_create_123456'})
        body=json.dumps({'matrix_type':'scale','title':'Новая','root_name':'Вы'})
        status,_,raw=self.request('POST','/admin-api/networks',body,headers);self.assertEqual(status,200);result=json.loads(raw)['data']
        status,_,raw=self.request('POST','/admin-api/networks',body,headers);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed']);self.assertEqual(result,json.loads(raw)['data'])
        headers['Idempotency-Key']='network_bad_12345678'
        self.assertEqual(self.request('POST','/admin-api/networks',json.dumps({'matrix_type':'other','title':'Bad','root_name':'X'}),headers)[0],400)
        status,_,raw=self.request('GET','/admin-api/summary',headers={'Cookie':headers['Cookie'],'X-Admin-Client':'1'})
        self.assertEqual(len(json.loads(raw)['data']['networks']),2)

    def test_virtual_invitation_is_scoped_and_retry_safe(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'virtual_invite_123456'})
        body=json.dumps({'network_id':self.net,'parent_id':self.root,'name':'Первый'})
        status,_,raw=self.request('POST','/admin-api/invitations',body,headers);self.assertEqual(status,200);pid=json.loads(raw)['data']['participant_id']
        status,_,raw=self.request('POST','/admin-api/invitations',body,headers);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed']);self.assertEqual(json.loads(raw)['data']['participant_id'],pid)
        get={'Cookie':headers['Cookie'],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',f'/admin-api/networks/{self.net}/participants',headers=get);self.assertEqual(status,200)
        rows=json.loads(raw)['data']['participants'];self.assertEqual(len(rows),2);self.assertEqual(rows[0]['balance'],300);self.assertEqual(rows[1]['parent_id'],self.root)
        headers['Idempotency-Key']='virtual_wrongnet_123456'
        wrong=json.dumps({'network_id':999999,'parent_id':self.root,'name':'Другой'})
        self.assertEqual(self.request('POST','/admin-api/invitations',wrong,headers)[0],400)
        self.assertEqual(self.request('GET',f'/admin-api/networks/{self.net}/participants')[0],403)

    def test_admin_participant_detail_and_slots_require_session(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        cookie=response['Set-Cookie'].split(';')[0];get={'Cookie':cookie,'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',f'/admin-api/participants/{self.root}/overview',headers=get)
        self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['participant']['id'],self.root)
        status,_,raw=self.request('GET',f'/admin-api/participants/{self.root}/slots/1/0',headers=get)
        self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['total'],2)
        self.assertEqual(self.request('GET',f'/admin-api/participants/{self.root}/slots/13/0',headers=get)[0],400)
        self.assertEqual(self.request('GET',f'/admin-api/participants/{self.root}/history',headers={'X-Admin-Client':'1'})[0],401)

    def test_admin_history_filter_and_cursor(self):
        store=Storage(self.server.database)
        try:
            store.invite(self.root,'A');activation=store.db.execute('SELECT id FROM activations LIMIT 1').fetchone()[0]
            for _ in range(25):store.db.execute("INSERT INTO participant_events(participant_id,kind,level,amount,balance_after,activation_id,created_at) VALUES(?, 'activation',1,0,300,?, '2026-01-01T00:00:00+00:00')",(self.root,activation))
        finally:store.close()
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        get={'Cookie':response['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',f'/admin-api/participants/{self.root}/history?kind=activation',headers=get)
        data=json.loads(raw)['data'];self.assertEqual(status,200);self.assertEqual(len(data['events']),20);self.assertIsNotNone(data['next_before'])
        status,_,raw=self.request('GET',f"/admin-api/participants/{self.root}/history?kind=activation&before={data['next_before']}",headers=get)
        second=json.loads(raw)['data'];self.assertEqual(len(second['events']),5);self.assertIsNone(second['next_before'])
        self.assertEqual(self.request('GET',f'/admin-api/participants/{self.root}/history?kind=bogus',headers=get)[0],400)

    def test_admin_audit_is_atomic_private_and_retry_safe(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'audit_product_123456'})
        body=json.dumps({'title':'Private product name','description':'Private description','price':500})
        self.assertEqual(self.request('POST','/admin-api/products',body,headers)[0],200)
        self.assertEqual(self.request('POST','/admin-api/products',body,headers)[0],200)
        self.assertEqual(self.request('POST','/admin-api/products',json.dumps({'title':'changed','description':'x','price':1}),headers)[0],400)
        self.assertEqual(self.request('GET','/admin-api/audit',headers={'X-Admin-Client':'1'})[0],401)
        status,_,raw=self.request('GET','/admin-api/audit',headers={'Cookie':headers['Cookie'],'X-Admin-Client':'1'})
        data=json.loads(raw)['data'];self.assertEqual(status,200);self.assertEqual(len(data['events']),1)
        self.assertEqual(data['events'][0]['action'],'product_create');self.assertEqual(data['events'][0]['actor'],'owner')
        self.assertNotIn(b'Private product name',raw);self.assertNotIn(b'Private description',raw);self.assertNotIn(b'strong password',raw)
        self.assertEqual(self.request('GET','/admin-api/audit?before=0',headers={'Cookie':headers['Cookie'],'X-Admin-Client':'1'})[0],400)

    def test_import_preview_commit_and_retry(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf']})
        root={'id':0,'parent':None,'name':'Вы','balance':0,'active':1,'paid':[]}
        document={'format':'giftos-local-matrices','version':1,'matrices':[{'people':[root]},{'people':[root]}]}
        body=json.dumps({'export':document})
        status,_,raw=self.request('POST','/admin-api/import-preview',body,headers);self.assertEqual(status,200);self.assertTrue(all(x['consistent'] for x in json.loads(raw)['data']['matrices']))
        get={'Cookie':headers['Cookie'],'X-Admin-Client':'1'}
        _,_,raw=self.request('GET','/admin-api/summary',headers=get);self.assertEqual(len(json.loads(raw)['data']['networks']),1)
        headers['Idempotency-Key']='import_key_12345678'
        status,_,raw=self.request('POST','/admin-api/import',body,headers);self.assertEqual(status,200);self.assertEqual(len(json.loads(raw)['data']['networks']),2)
        status,_,raw=self.request('POST','/admin-api/import',body,headers);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed'])
        headers['Idempotency-Key']='different_key_123456'
        self.assertEqual(self.request('POST','/admin-api/import',body,headers)[0],400)
        _,_,raw=self.request('GET','/admin-api/summary',headers=get);self.assertEqual(len(json.loads(raw)['data']['networks']),3)
        _,_,raw=self.request('GET','/admin-api/audit',headers=get);self.assertEqual(len(json.loads(raw)['data']['events']),2)

    def test_admin_gateway_includes_browser_security_headers(self):
        status,headers,_=self.request('GET','/')
        self.assertEqual(status,200);self.assertIn("script-src 'self'",headers['Content-Security-Policy'])
        self.assertEqual(headers['Referrer-Policy'],'no-referrer');self.assertEqual(headers['X-Content-Type-Options'],'nosniff')

    def test_draft_private_revision_conflict_and_delete(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'create_draft_product_123'})
        _,_,raw=self.request('POST','/admin-api/products',json.dumps({'title':'Материал','description':'Описание','price':300}),headers);pid=json.loads(raw)['data']['product_id']
        get={'Cookie':headers['Cookie'],'X-Admin-Client':'1'}
        self.assertEqual(self.request('GET',f'/admin-api/products/{pid}/draft',headers={'X-Admin-Client':'1'})[0],401)
        status,_,raw=self.request('GET',f'/admin-api/products/{pid}/draft',headers=get);self.assertEqual(json.loads(raw)['data']['revision'],0)
        body=json.dumps({'product_id':pid,'body':'Private draft text','expected_revision':0});headers['Idempotency-Key']='save_product_draft_123'
        self.assertEqual(self.request('POST','/admin-api/product-draft',body,headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/product-draft',body,headers)[2])['replayed'])
        headers['Idempotency-Key']='other_product_draft_123'
        self.assertEqual(self.request('POST','/admin-api/product-draft',body,headers)[0],409)
        status,_,raw=self.request('GET','/admin-api/summary',headers=get);self.assertEqual(status,200);self.assertNotIn(b'Private draft text',raw)
        headers['Idempotency-Key']='delete_draft_product_123'
        self.assertEqual(self.request('POST','/admin-api/products/delete',json.dumps({'product_id':pid}),headers)[0],200)
        self.assertEqual(self.request('GET',f'/admin-api/products/{pid}/draft',headers=get)[0],400)

    def test_publication_is_private_snapshot_and_detects_conflicts(self):
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,response,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':response['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'publish_create_product_123'})
        product={'title':'Курс','description':'Описание','price':300}
        _,_,raw=self.request('POST','/admin-api/products',json.dumps(product),h);pid=json.loads(raw)['data']['product_id']
        h['Idempotency-Key']='publish_save_draft_123456'
        self.assertEqual(self.request('POST','/admin-api/product-draft',json.dumps({'product_id':pid,'body':'Оригинал','expected_revision':0}),h)[0],200)
        req={'product_id':pid,'expected_draft_revision':1,'expected_publication_revision':0,'expected_product':product}
        h['Idempotency-Key']='publish_version_one_12345';body=json.dumps(req)
        self.assertEqual(self.request('POST','/admin-api/product-publish',body,h)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/product-publish',body,h)[2])['replayed'])
        get={'Cookie':h['Cookie'],'X-Admin-Client':'1'};path=f'/admin-api/products/{pid}/publication'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        h['Idempotency-Key']='publish_save_draft_234567'
        self.assertEqual(self.request('POST','/admin-api/product-draft',json.dumps({'product_id':pid,'body':'Новый текст','expected_revision':1}),h)[0],200)
        h['Idempotency-Key']='publish_update_product_123'
        self.assertEqual(self.request('POST','/admin-api/products/update',json.dumps({'product_id':pid,'title':'Новый','description':'Новое описание','price':400}),h)[0],200)
        published=json.loads(self.request('GET',path,headers=get)[2])['data']['published']
        self.assertEqual((published['title'],published['body'],published['price']),('Курс','Оригинал',300))
        summary=json.loads(self.request('GET','/admin-api/summary',headers=get)[2])['data'];self.assertEqual(summary['products'][0]['publication_outdated'],1)
        h['Idempotency-Key']='publish_conflict_1234567'
        self.assertEqual(self.request('POST','/admin-api/product-publish',body,h)[0],409)
        req.update(expected_draft_revision=2,expected_publication_revision=1,expected_product={'title':'Новый','description':'Новое описание','price':400})
        h['Idempotency-Key']='publish_version_two_12345';self.assertEqual(self.request('POST','/admin-api/product-publish',json.dumps(req),h)[0],200)
        published=json.loads(self.request('GET',path,headers=get)[2])['data']['published'];self.assertEqual((published['revision'],published['body']),(2,'Новый текст'))
        h['Idempotency-Key']='publish_delete_product_123';self.assertEqual(self.request('POST','/admin-api/products/delete',json.dumps({'product_id':pid}),h)[0],200)
        self.assertEqual(self.request('GET',path,headers=get)[0],400)

    def test_outside_reward_review_is_admin_only_and_read_only(self):
        s=Storage(self.server.database)
        s.invite(self.root,'A');s.invite(self.root,'B')
        before=s.participant(self.root)['balance'];s.close()
        path=f'/admin-api/networks/{self.net}/outside-rewards'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        login={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),login)
        get={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200)
        events=json.loads(raw)['data']['events'];self.assertEqual(len(events),1)
        self.assertEqual((events[0]['level'],events[0]['amount']),(2,400))
        self.assertEqual(self.request('GET',path+'?before=0',headers=get)[0],400)
        self.assertEqual(self.request('GET','/admin-api/networks/99999/outside-rewards',headers=get)[0],400)
        self.assertEqual(json.loads(self.request('GET',path+'?before='+str(events[0]['id']),headers=get)[2])['data']['events'],[])
        s=Storage(self.server.database)
        try:self.assertEqual(s.participant(self.root)['balance'],before);self.assertEqual(s.db.execute("SELECT COUNT(*) FROM rewards WHERE status='outside'").fetchone()[0],1)
        finally:s.close()

    def test_boundary_owner_plans_are_private_versioned_and_do_not_pay(self):
        path=f'/admin-api/networks/{self.net}/boundary-owner-plans'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'boundary_plan_create_123'})
        plan={'network_id':self.net,'distance':2,'name':'Владелец','active_level':2,'balance':500,'expected_revision':0};body=json.dumps(plan)
        self.assertEqual(self.request('POST','/admin-api/boundary-owner-plan',body,{**h,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/boundary-owner-plan',body,h)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/boundary-owner-plan',body,h)[2])['replayed'])
        h['Idempotency-Key']='boundary_plan_stale_1234';self.assertEqual(self.request('POST','/admin-api/boundary-owner-plan',body,h)[0],409)
        get={'Cookie':h['Cookie'],'X-Admin-Client':'1'};data=json.loads(self.request('GET',path,headers=get)[2])['data']['plans']
        self.assertEqual((data[0]['distance'],data[0]['balance'],data[0]['revision']),(2,500,1))
        s=Storage(self.server.database)
        try:
            self.assertEqual(s.participant(self.root)['balance'],0)
            self.assertEqual(s.db.execute('SELECT count(*) FROM boundary_owner_plan_audit').fetchone()[0],1)
        finally:s.close()

    def test_boundary_preview_requires_admin_and_missing_plans_is_read_only(self):
        path=f'/admin-api/networks/{self.net}/boundary-replay-preview'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        status,_,raw=self.request('GET',path,headers={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]})
        self.assertEqual(status,200);data=json.loads(raw)['data'];self.assertFalse(data['ready']);self.assertEqual(data['missing'],list(range(1,13)))

    def test_boundary_owner_audit_private_scoped_and_paginated(self):
        path=f'/admin-api/networks/{self.net}/boundary-owner-audit'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        s=Storage(self.server.database)
        for revision in range(22):s.save_boundary_owner_plan(self.net,1,'Private owner',1,revision,revision,self.principal)
        other,_=s.create_network('start','other');s.save_boundary_owner_plan(other,2,'Other',1,0,0,self.principal);s.close()
        login={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),login)
        get={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200);self.assertNotIn(b'Private owner',raw)
        data=json.loads(raw)['data'];self.assertEqual(len(data['events']),20);self.assertEqual(data['events'][0]['revision'],22)
        self.assertEqual(set(data['events'][0]),{'id','distance','revision','created_at','actor'})
        status,_,raw=self.request('GET',path+'?before='+str(data['next_before']),headers=get);self.assertEqual(status,200);self.assertEqual(len(json.loads(raw)['data']['events']),2)
        self.assertEqual(self.request('GET',path+'?before=0',headers=get)[0],400)

    def test_slot_owner_preview_requires_admin(self):
        path=f'/admin-api/participants/{self.root}/slot-owners-preview'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        status,_,raw=self.request('GET',path,headers={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]})
        self.assertEqual(status,200);positions=json.loads(raw)['data']['positions'];self.assertEqual(len(positions),12);self.assertEqual(positions[0]['source'],'missing')

    def test_connect_empty_boundary_retry_and_visible_tree(self):
        s=Storage(self.server.database)
        for i in range(1,13):s.save_boundary_owner_plan(self.net,i,str(i),1,0,0,self.principal)
        s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'connect_boundary_12345678'})
        body=json.dumps({'network_id':self.net,'expected_revisions':[1]*12})
        self.assertEqual(self.request('POST','/admin-api/boundary-connect',body,{**h,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/boundary-connect',body,h)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/boundary-connect',body,h)[2])['replayed'])
        get={'X-Admin-Client':'1','Cookie':h['Cookie']}
        summary=json.loads(self.request('GET','/admin-api/summary',headers=get)[2])['data']
        self.assertEqual(summary['networks'][0]['root_id'],self.root)
        people=json.loads(self.request('GET',f'/admin-api/networks/{self.net}/participants',headers=get)[2])['data']['participants']
        self.assertEqual(len(people),1);self.assertIsNone(people[0]['parent_id'])
        data=json.loads(self.request('GET',f'/admin-api/networks/{self.net}/boundary-owner-plans',headers=get)[2])['data'];self.assertTrue(data['connected']);self.assertEqual(len(data['live']),12)

    def test_apply_boundary_replay_requires_confirmation_and_retries_safely(self):
        s=Storage(self.server.database);s.invite(self.root,'A');s.invite(self.root,'B')
        for i in range(1,13):s.save_boundary_owner_plan(self.net,i,str(i),2,0,0,self.principal)
        s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'apply_boundary_replay_123'})
        get={'X-Admin-Client':'1','Cookie':h['Cookie']}
        status,_,raw=self.request('GET',f'/admin-api/networks/{self.net}/boundary-replay-preview',headers=get);self.assertEqual(status,200)
        preview=json.loads(raw)['data'];self.assertTrue(preview['can_apply']);body=json.dumps({'network_id':self.net,'snapshot':preview['snapshot']})
        self.assertEqual(self.request('POST','/admin-api/boundary-replay-apply',body,{**h,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/boundary-replay-apply',body,h);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['replayed_count'],1)
        status,_,raw=self.request('POST','/admin-api/boundary-replay-apply',body,h);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed'])
        s=Storage(self.server.database)
        try:self.assertEqual(s.db.execute('SELECT count(*) FROM boundary_replay_audit').fetchone()[0],1)
        finally:s.close()
        audit=f'/admin-api/networks/{self.net}/boundary-replay-audit'
        self.assertEqual(self.request('GET',audit,headers={'X-Admin-Client':'1'})[0],401)
        status,_,raw=self.request('GET',audit,headers=get);self.assertEqual(status,200)
        history=json.loads(raw)['data'];self.assertTrue(history['details_available']);self.assertEqual(len(history['events']),1);self.assertEqual(len(history['owners']),12)

    def test_imported_replay_demands_explicit_reconstructed_acknowledgement(self):
        from backend.import_local import import_into
        s=Storage(self.server.database)
        root={'id':0,'parent':None,'name':'Root','balance':200,'active':2}
        a={'id':1,'parent':0,'name':'A','balance':0,'active':1,'paid':[True],'released':[True]}
        b={'id':2,'parent':0,'name':'B','balance':0,'active':1,'paid':[True],'released':[True]}
        imported=import_into(s,[{'people':[root,a,b]},{'people':[{'id':0,'parent':None,'name':'Root','balance':0,'active':1}]}])['networks'][0]['network_id']
        for i in range(1,13):s.save_boundary_owner_plan(imported,i,str(i),2,0,0,self.principal)
        s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'import_replay_ack_123456'})
        get={'X-Admin-Client':'1','Cookie':h['Cookie']}
        status,_,raw=self.request('GET',f'/admin-api/networks/{imported}/boundary-replay-preview',headers=get);self.assertEqual(status,200)
        preview=json.loads(raw)['data'];self.assertTrue(preview['imported']);self.assertTrue(preview['can_apply'])
        body={'network_id':imported,'snapshot':preview['snapshot']}
        self.assertEqual(self.request('POST','/admin-api/boundary-replay-apply',json.dumps(body),h)[0],400)
        h['Idempotency-Key']='import_replay_confirm_123';body['accept_reconstructed']=True
        self.assertEqual(self.request('POST','/admin-api/boundary-replay-apply',json.dumps(body),h)[0],200)
        status,_,raw=self.request('GET',f'/admin-api/networks/{imported}/boundary-replay-audit',headers=get);self.assertEqual(status,200)
        self.assertTrue(json.loads(raw)['data']['reconstructed'])

    def test_activation_product_history_is_admin_only(self):
        s=Storage(self.server.database);child=s.invite(self.root,'First');s.close()
        path=f'/admin-api/participants/{child}/activation-products'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        get={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200)
        data=json.loads(raw)['data'];self.assertEqual(data['network_id'],self.net);self.assertEqual(data['activations'][0]['status'],'unassigned')

    def test_published_editions_admin_only_and_do_not_leak_in_summary(self):
        s=Storage(self.server.database);pid=s.create_product('Course','Description',300)
        s.save_product_draft(pid,'Secret version one',0);s.publish_product(pid,1,0,{'title':'Course','description':'Description','price':300})
        s.save_product_draft(pid,'Secret version two',1);s.publish_product(pid,2,1,{'title':'Course','description':'Description','price':300});s.close()
        path=f'/admin-api/products/{pid}/versions'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET',path+'/1',headers={'X-Admin-Client':'1'})[0],401)
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        get={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200);self.assertNotIn(b'Secret',raw);self.assertEqual([r['revision'] for r in json.loads(raw)['data']['versions']],[2,1])
        self.assertEqual(json.loads(self.request('GET',path+'/1',headers=get)[2])['data']['body'],'Secret version one')
        self.assertNotIn(b'Secret',self.request('GET','/admin-api/summary',headers=get)[2])
        self.assertEqual(self.request('GET',path+'?before=0',headers=get)[0],400)

    def test_activation_edition_requires_admin_and_matching_participant(self):
        s=Storage(self.server.database);p=s.create_product('Course','Description',300)
        s.save_product_draft(p,'Private historical body',0);s.publish_product(p,1,0,{'title':'Course','description':'Description','price':300});s.assign_product(self.net,1,p)
        child=s.invite(self.root,'A');activation=s.activation_product_history(child)[0]['activation_id'];s.close()
        path=f'/admin-api/participants/{child}/activation-products/{activation}/edition'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        get={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['body'],'Private historical body')
        self.assertEqual(self.request('GET',f'/admin-api/participants/{self.root}/activation-products/{activation}/edition',headers=get)[0],400)
        self.assertNotIn(b'Private historical body',self.request('GET',f'/admin-api/participants/{child}/activation-products',headers=get)[2])

    def test_restore_edition_is_admin_csrf_versioned_and_retry_safe(self):
        s=Storage(self.server.database);pid=s.create_product('Course','Description',300);meta={'title':'Course','description':'Description','price':300}
        s.save_product_draft(pid,'Private first',0);s.publish_product(pid,1,0,meta);s.save_product_draft(pid,'Private second',1);s.publish_product(pid,2,1,meta);s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'restore_product_edition_123'})
        import hashlib
        body=json.dumps({'product_id':pid,'version_revision':1,'expected_draft_revision':2,'expected_body_hash':hashlib.sha256(b'Private first').hexdigest()})
        self.assertEqual(self.request('POST','/admin-api/product-draft-restore',body,{'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'})[0],401)
        self.assertEqual(self.request('POST','/admin-api/product-draft-restore',body,{**h,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/product-draft-restore',body,h);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['revision'],3);self.assertNotIn(b'Private first',raw)
        self.assertTrue(json.loads(self.request('POST','/admin-api/product-draft-restore',body,h)[2])['replayed'])
        h['Idempotency-Key']='restore_product_conflict_123';self.assertEqual(self.request('POST','/admin-api/product-draft-restore',body,h)[0],409)
        s=Storage(self.server.database)
        try:
            self.assertEqual(s.product_draft(pid)['body'],'Private first');self.assertEqual(s.product_publication(pid)['published']['body'],'Private second')
            response=s.db.execute("SELECT response_json FROM request_idempotency WHERE request_key='restore_product_edition_123'").fetchone()[0];self.assertNotIn('Private first',response)
        finally:s.close()

    def test_withdraw_publication_admin_retry_and_conflict(self):
        s=Storage(self.server.database);pid=s.create_product('Course','Description',300)
        s.save_product_draft(pid,'Material',0);s.publish_product(pid,1,0,{'title':'Course','description':'Description','price':300});s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'withdraw_publication_12345'})
        body=json.dumps({'product_id':pid,'expected_publication_revision':1})
        self.assertEqual(self.request('POST','/admin-api/product-withdraw',body,{'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'})[0],401)
        self.assertEqual(self.request('POST','/admin-api/product-withdraw',body,{**h,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/product-withdraw',body,h)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/product-withdraw',body,h)[2])['replayed'])
        h['Idempotency-Key']='withdraw_publication_other_123';self.assertEqual(self.request('POST','/admin-api/product-withdraw',body,h)[0],409)
        get={'Cookie':h['Cookie'],'X-Admin-Client':'1'}
        data=json.loads(self.request('GET',f'/admin-api/products/{pid}/publication',headers=get)[2])['data'];self.assertTrue(data['withdrawn'])
        self.assertEqual(json.loads(self.request('GET',f'/admin-api/products/{pid}/versions/1',headers=get)[2])['data']['body'],'Material')

    def test_invitation_preview_confirm_is_csrf_safe_stale_protected_and_retry_safe(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf']})
        body={'network_id':self.net,'parent_id':self.root,'name':'A'}
        self.assertEqual(self.request('POST','/admin-api/invite-preview',json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/invite-preview',json.dumps(body),headers);self.assertEqual(status,200)
        preview=json.loads(raw)['data'];self.assertTrue(preview['ready']);self.assertEqual(preview['events'][0]['product_status'],'unassigned')
        s=Storage(self.server.database)
        try:self.assertEqual(s.db.execute('SELECT count(*) FROM participants').fetchone()[0],1)
        finally:s.close()
        commit={**body,'snapshot':preview['snapshot']};headers['Idempotency-Key']='invite_confirm_stale_1234'
        different={**commit,'name':'B'};self.assertEqual(self.request('POST','/admin-api/invitations-confirm',json.dumps(different),headers)[0],409)
        status,_,raw=self.request('POST','/admin-api/invitations-confirm',json.dumps(commit),headers);self.assertEqual(status,200);participant=json.loads(raw)['data']['participant_id']
        status,_,raw=self.request('POST','/admin-api/invitations-confirm',json.dumps(commit),headers);self.assertEqual(status,200);self.assertTrue(json.loads(raw)['replayed']);self.assertEqual(json.loads(raw)['data']['participant_id'],participant)
        headers['Idempotency-Key']='invite_confirm_replay_1234';self.assertEqual(self.request('POST','/admin-api/invitations-confirm',json.dumps(commit),headers)[0],409)
        s=Storage(self.server.database)
        try:self.assertEqual(s.db.execute('SELECT count(*) FROM participants').fetchone()[0],2)
        finally:s.close()

    def test_participant_rename_is_admin_csrf_safe_retryable_and_audited(self):
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        headers.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'participant_rename_123456'})
        body=json.dumps({'network_id':self.net,'participant_id':self.root,'name':'New name','expected_revision':0})
        self.assertEqual(self.request('POST','/admin-api/participants/rename',body,{'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'})[0],401)
        self.assertEqual(self.request('POST','/admin-api/participants/rename',body,{**headers,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/participants/rename',body,headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/participants/rename',body,headers)[2])['replayed'])
        headers['Idempotency-Key']='participant_rename_stale_123';self.assertEqual(self.request('POST','/admin-api/participants/rename',body,headers)[0],409)
        get={'X-Admin-Client':'1','Cookie':headers['Cookie']}
        overview=json.loads(self.request('GET',f'/admin-api/participants/{self.root}/overview',headers=get)[2])['data']
        self.assertEqual((overview['participant']['name'],overview['name_revision']),('New name',1))
        audit=json.loads(self.request('GET','/admin-api/audit',headers=get)[2])['data']['events']
        renamed=[e for e in audit if e['action']=='participant_rename'];self.assertEqual(len(renamed),1);self.assertNotIn('New name',json.dumps(renamed))
    def test_participant_rename_rolls_back_if_audit_fails(self):
        s=Storage(self.server.database);s.db.execute("CREATE TRIGGER reject_rename_audit BEFORE INSERT ON admin_audit_events WHEN NEW.action='participant_rename' BEGIN SELECT RAISE(ABORT,'denied'); END");s.close()
        h={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),h)
        h.update({'Cookie':r['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'rename_rollback_1234567'})
        body=json.dumps({'network_id':self.net,'participant_id':self.root,'name':'Changed','expected_revision':0})
        self.assertEqual(self.request('POST','/admin-api/participants/rename',body,h)[0],400)
        s=Storage(self.server.database)
        try:self.assertEqual(s.participant(self.root)['name'],'Вы');self.assertEqual(s.overview(self.root)['name_revision'],0)
        finally:s.close()

    def test_level_summary_is_admin_only_and_contains_no_other_names(self):
        s=Storage(self.server.database);s.invite(self.root,'Private participant');s.close()
        path=f'/admin-api/participants/{self.root}/level-summary'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        headers={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,r,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),headers)
        get={'X-Admin-Client':'1','Cookie':r['Set-Cookie'].split(';')[0]}
        status,_,raw=self.request('GET',path,headers=get);self.assertEqual(status,200);self.assertNotIn(b'Private participant',raw)
        data=json.loads(raw)['data'];self.assertEqual(data['network_id'],self.net);self.assertEqual(data['levels'][0]['credited_amount'],300)
        self.assertEqual(self.request('GET','/admin-api/participants/999999/level-summary',headers=get)[0],400)

    def test_sponsor_moderation_is_private_audited_and_revision_safe(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        self.assertEqual(self.request('GET','/admin-api/sponsor-listings',headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET','/api/sponsor-listings')[0],404)
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_create_123456'}
        body=json.dumps({'title':'Консультация','author':'Пример','category':'coaching','description':'Описание','contact':'Только пример'})
        self.assertEqual(self.request('POST','/admin-api/sponsor-listings',body,{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/sponsor-listings',body,headers);self.assertEqual(status,200);listing=json.loads(raw)['data']['id']
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-listings',body,headers)[2])['replayed'])
        headers['Idempotency-Key']='sponsor_approve_123456'
        decision=json.dumps({'listing_id':listing,'status':'approved','expected_revision':1})
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',decision,headers)[0],200)
        headers['Idempotency-Key']='sponsor_stale_1234567'
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({'listing_id':listing,'status':'rejected','expected_revision':1}),headers)[0],409)
        status,_,raw=self.request('GET','/admin-api/sponsor-listings',headers={'Cookie':headers['Cookie'],'X-Admin-Client':'1'});self.assertEqual(status,200)
        records=json.loads(raw)['data']['listings'];self.assertEqual(len(records),1);self.assertEqual(records[0]['status'],'approved')
        s=Storage(self.server.database)
        try:self.assertEqual([r['action'] for r in s.db.execute('SELECT action FROM sponsor_moderation_audit ORDER BY id')],['create','approve'])
        finally:s.close()

    def test_sponsor_history_private_scoped_and_paginated(self):
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('Title','Example','education','PRIVATE DESCRIPTION','PRIVATE CONTACT',self.principal)['id']
            other=s.create_sponsor_listing('Other','Example','other','Else','No contact',self.principal)['id']
            for revision in range(1,24):
                s.moderate_sponsor_listing(listing,'approved' if revision%2 else 'pending',revision,self.principal)
        finally:s.close()
        path=f'/admin-api/sponsor-listings/{listing}/history'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);self.assertNotIn(b'PRIVATE',raw)
        data=json.loads(raw)['data'];self.assertEqual(len(data['events']),20);self.assertIsNotNone(data['next_before']);self.assertEqual(data['events'][0]['revision'],24)
        status,_,raw=self.request('GET',path+'?before='+str(data['next_before']),headers=auth);self.assertEqual(status,200)
        data=json.loads(raw)['data'];self.assertEqual(len(data['events']),4);self.assertEqual(data['events'][-1]['action'],'create');self.assertIsNone(data['next_before'])
        status,_,raw=self.request('GET',f'/admin-api/sponsor-listings/{other}/history',headers=auth);self.assertEqual(len(json.loads(raw)['data']['events']),1)
        self.assertEqual(self.request('GET',path+'?before=0',headers=auth)[0],400)
        self.assertEqual(self.request('GET',path+'?x=1',headers=auth)[0],400)
        self.assertEqual(self.request('GET','/admin-api/sponsor-listings/999999/history',headers=auth)[0],400)

    def test_sponsor_edit_requires_revision_and_returns_approved_to_review(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_edit_create_123'}
        data={'title':'First','author':'Demo','category':'coaching','description':'Text','contact':'Example'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        headers['Idempotency-Key']='sponsor_edit_approve_123'
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({'listing_id':listing,'status':'approved','expected_revision':1}),headers)[0],200)
        edit={**data,'title':'Changed','listing_id':listing,'expected_revision':2};headers['Idempotency-Key']='sponsor_edit_change_1234'
        self.assertEqual(self.request('POST','/admin-api/sponsor-edit',json.dumps(edit),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/sponsor-edit',json.dumps(edit),headers);self.assertEqual(status,200)
        self.assertEqual(json.loads(raw)['data']['status'],'pending')
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-edit',json.dumps(edit),headers)[2])['replayed'])
        headers['Idempotency-Key']='sponsor_edit_stale_12345';edit['title']='Overwrite'
        self.assertEqual(self.request('POST','/admin-api/sponsor-edit',json.dumps(edit),headers)[0],409)
        s=Storage(self.server.database)
        try:
            row=s.sponsor_listings()[0];self.assertEqual((row['title'],row['status'],row['revision']),('Changed','pending',3))
            self.assertEqual([r['action'] for r in s.db.execute('SELECT action FROM sponsor_moderation_audit ORDER BY id')],['create','approve','edit'])
            self.assertEqual(s.sponsor_moderation_history(listing)[0]['revision'],3)
        finally:s.close()

    def test_sponsor_versions_are_private_and_preserve_each_saved_text(self):
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('Original','Demo','other','SECRET ORIGINAL','CONTACT',self.principal)['id']
            s.moderate_sponsor_listing(listing,'approved',1,self.principal)
            s.edit_sponsor_listing(listing,2,'Edited','Demo','other','SECRET EDIT','CONTACT',self.principal)
        finally:s.close()
        path=f'/admin-api/sponsor-listings/{listing}/versions'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET',path+'/1',headers={'X-Admin-Client':'1'})[0],401)
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);self.assertNotIn(b'SECRET',raw);self.assertNotIn(b'CONTACT',raw)
        versions=json.loads(raw)['data']['versions'];self.assertEqual([v['revision'] for v in versions],[3,1]);self.assertEqual([v['source'] for v in versions],['edit','create'])
        self.assertEqual(json.loads(self.request('GET',path+'/1',headers=auth)[2])['data']['description'],'SECRET ORIGINAL')
        self.assertEqual(json.loads(self.request('GET',path+'/3',headers=auth)[2])['data']['description'],'SECRET EDIT')
        self.assertEqual(self.request('GET',path+'/2',headers=auth)[0],400)
        self.assertEqual(self.request('GET',path+'?before=0',headers=auth)[0],400)

    def test_sponsor_archive_is_private_revision_safe_and_restore_requires_review(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_archive_create_01'}
        data={'title':'Demo','author':'Example','category':'other','description':'Example','contact':'None'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        headers['Idempotency-Key']='sponsor_archive_approve_1'
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({'listing_id':listing,'status':'approved','expected_revision':1}),headers)[0],200)
        archive={'listing_id':listing,'archived':True,'expected_revision':2};headers['Idempotency-Key']='sponsor_archive_action_1'
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),{**headers,'X-CSRF-Token':'wrong'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),base)[0],401)
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),headers)[2])['replayed'])
        headers['Idempotency-Key']='sponsor_archive_stale_01';archive['archived']=False
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),headers)[0],409)
        headers['Idempotency-Key']='sponsor_archive_edit_001'
        edit={**data,'title':'Changed','listing_id':listing,'expected_revision':3}
        self.assertEqual(self.request('POST','/admin-api/sponsor-edit',json.dumps(edit),headers)[0],400)
        headers['Idempotency-Key']='sponsor_archive_status_1'
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({'listing_id':listing,'status':'rejected','expected_revision':3}),headers)[0],400)
        headers['Idempotency-Key']='sponsor_archive_restore1';archive['expected_revision']=3
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps(archive),headers)[0],200)
        s=Storage(self.server.database)
        try:
            row=s.sponsor_listings()[0];self.assertEqual((row['archived'],row['status'],row['revision']),(0,'pending',4))
            self.assertEqual([r['action'] for r in s.sponsor_moderation_history(listing)],['unarchive','archive','approve','create'])
            self.assertEqual(s.sponsor_version(listing,1)['title'],'Demo')
        finally:s.close()

    def test_remove_sponsor_requires_archive_and_removes_current_versions_but_keeps_audit(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_remove_create_001'}
        data={'title':'PRIVATE TITLE','author':'PRIVATE AUTHOR','category':'other','description':'PRIVATE TEXT','contact':'PRIVATE CONTACT'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        body={'listing_id':listing,'expected_revision':1};headers['Idempotency-Key']='sponsor_remove_early_0001'
        self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),base)[0],401)
        self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),headers)[0],400)
        headers['Idempotency-Key']='sponsor_remove_archive_01'
        self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps({'listing_id':listing,'archived':True,'expected_revision':1}),headers)[0],200)
        headers['Idempotency-Key']='sponsor_remove_stale_0001'
        self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),headers)[0],409)
        body['expected_revision']=2;headers['Idempotency-Key']='sponsor_remove_final_0001'
        self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-remove',json.dumps(body),headers)[2])['replayed'])
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'}
        self.assertEqual(json.loads(self.request('GET','/admin-api/sponsor-listings',headers=auth)[2])['data']['listings'],[])
        self.assertEqual(json.loads(self.request('GET',f'/admin-api/sponsor-listings/{listing}/versions',headers=auth)[2])['data']['versions'],[])
        self.assertEqual(self.request('GET',f'/admin-api/sponsor-listings/{listing}/versions/1',headers=auth)[0],400)
        history=json.loads(self.request('GET',f'/admin-api/sponsor-listings/{listing}/history',headers=auth)[2])['data']['events']
        self.assertEqual([e['action'] for e in history],['remove','archive','create'])
        s=Storage(self.server.database)
        try:
            row=s.db.execute('SELECT title,author,description,contact FROM sponsor_listings WHERE id=?',(listing,)).fetchone()
            self.assertEqual(tuple(row),('Удалено','Удалено','',''))
            with self.assertRaises(ValueError):s.set_sponsor_archived(listing,False,3,self.principal)
            with self.assertRaises(ValueError):s.edit_sponsor_listing(listing,3,'Restore','A','other','D','C',self.principal)
        finally:s.close()

    def test_sponsor_removal_log_is_private_paginated_and_contains_no_listing_content(self):
        s=Storage(self.server.database)
        try:
            for i in range(23):
                listing=s.create_sponsor_listing('PRIVATE TITLE '+str(i),'PRIVATE AUTHOR','other','PRIVATE DESC','PRIVATE CONTACT',self.principal)['id']
                s.set_sponsor_archived(listing,True,1,self.principal);s.remove_sponsor_listing(listing,2,self.principal)
            s.create_sponsor_listing('ACTIVE','AUTHOR','other','TEXT','CONTACT',self.principal)
        finally:s.close()
        path='/admin-api/sponsor-removals'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);self.assertNotIn(b'PRIVATE',raw);self.assertNotIn(b'ACTIVE',raw)
        data=json.loads(raw)['data'];self.assertEqual(len(data['events']),20);self.assertIsNotNone(data['next_before'])
        self.assertEqual(set(data['events'][0]),{'id','listing_id','created_at','actor'})
        firstids={e['listing_id'] for e in data['events']}
        status,_,raw=self.request('GET',path+'?before='+str(data['next_before']),headers=auth);self.assertEqual(status,200)
        data=json.loads(raw)['data'];self.assertEqual(len(data['events']),3);self.assertIsNone(data['next_before']);self.assertFalse(firstids.intersection(e['listing_id'] for e in data['events']))
        self.assertEqual(self.request('GET',path+'?before=0',headers=auth)[0],400)
        self.assertEqual(self.request('GET',path+'?other=1',headers=auth)[0],400)

    def test_sponsor_moderation_note_private_revision_safe_and_scrubbed_on_removal(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_note_create_123'}
        data={'title':'Demo','author':'Example','category':'other','description':'Text','contact':'Example'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        decision={'listing_id':listing,'status':'rejected','expected_revision':1,'note':'  PRIVATE NOTE  '};headers['Idempotency-Key']='sponsor_note_decide_123'
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps(decision),{**headers,'X-CSRF-Token':'wrong'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({**decision,'note':'x'*501}),headers)[0],400)
        self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps(decision),headers)[0],200)
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-moderate',json.dumps(decision),headers)[2])['replayed'])
        path=f'/admin-api/sponsor-listings/{listing}/history';auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'}
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        history=json.loads(self.request('GET',path,headers=auth)[2])['data']['events'];self.assertEqual(history[0]['note'],'PRIVATE NOTE')
        self.assertNotIn(b'PRIVATE NOTE',self.request('GET','/admin-api/sponsor-listings',headers=auth)[2])
        headers['Idempotency-Key']='sponsor_note_archive_123';self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps({'listing_id':listing,'archived':True,'expected_revision':2}),headers)[0],200)
        headers['Idempotency-Key']='sponsor_note_remove_1234';self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps({'listing_id':listing,'expected_revision':3}),headers)[0],200)
        history=json.loads(self.request('GET',path,headers=auth)[2])['data']['events'];self.assertTrue(all(e['note']=='' for e in history))

    def test_sponsor_virtual_attribution_is_admin_only_revision_safe_and_not_eligibility(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'sponsor_link_create_001'}
        data={'title':'Demo','author':'Example','category':'other','description':'Text','contact':'None'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        headers['Idempotency-Key']='sponsor_link_approve_001';self.assertEqual(self.request('POST','/admin-api/sponsor-moderate',json.dumps({'listing_id':listing,'status':'approved','expected_revision':1}),headers)[0],200)
        body={'listing_id':listing,'expected_revision':2,'network_id':self.net,'participant_id':self.root};headers['Idempotency-Key']='sponsor_link_action_0001'
        self.assertEqual(self.request('POST','/admin-api/sponsor-link',json.dumps(body),base)[0],401)
        self.assertEqual(self.request('POST','/admin-api/sponsor-link',json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        self.assertEqual(self.request('POST','/admin-api/sponsor-link',json.dumps({**body,'network_id':999999}),headers)[0],400)
        status,_,raw=self.request('POST','/admin-api/sponsor-link',json.dumps(body),headers);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['status'],'pending')
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-link',json.dumps(body),headers)[2])['replayed'])
        headers['Idempotency-Key']='sponsor_link_stale_00001';self.assertEqual(self.request('POST','/admin-api/sponsor-link',json.dumps(body),headers)[0],409)
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'};row=json.loads(self.request('GET','/admin-api/sponsor-listings',headers=auth)[2])['data']['listings'][0]
        self.assertEqual((row['linked_network_id'],row['linked_participant_id'],row['status']),(self.net,self.root,'pending'))
        headers['Idempotency-Key']='sponsor_link_unlink_0001';body.update({'expected_revision':3,'network_id':None,'participant_id':None})
        self.assertEqual(self.request('POST','/admin-api/sponsor-link',json.dumps(body),headers)[0],200)
        row=json.loads(self.request('GET','/admin-api/sponsor-listings',headers=auth)[2])['data']['listings'][0];self.assertIsNone(row['linked_participant_id'])
        self.assertEqual(self.request('GET','/api/sponsor-listings')[0],404)

    def test_sponsor_first_level_preview_is_private_readonly_and_not_payment_proof(self):
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('Demo','Example','other','Text','None',self.principal)['id']
            child=s.invite(self.root,'Child')
        finally:s.close()
        path=f'/admin-api/sponsor-listings/{listing}/first-level-preview'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET',f'/api/sponsor-listings/{listing}/first-level-preview')[0],404)
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);preview=json.loads(raw)['data'];self.assertFalse(preview['linked']);self.assertIsNone(preview['first_level_open'])
        s=Storage(self.server.database)
        try:s.set_sponsor_participant(listing,1,self.net,self.root,self.principal)
        finally:s.close()
        preview=json.loads(self.request('GET',path,headers=auth)[2])['data']
        self.assertTrue(preview['first_level_open']);self.assertEqual(preview['visible_root'],1);self.assertEqual(preview['has_activation_record'],0)
        self.assertNotIn('payment',preview);self.assertNotIn('eligible',preview)
        s=Storage(self.server.database)
        try:
            s.set_sponsor_participant(listing,2,self.net,child,self.principal)
            before=[tuple(row) for row in s.db.execute('SELECT * FROM sponsor_moderation_audit ORDER BY id')]
        finally:s.close()
        preview=json.loads(self.request('GET',path,headers=auth)[2])['data']
        self.assertTrue(preview['first_level_open']);self.assertEqual(preview['visible_root'],0);self.assertEqual(preview['has_activation_record'],1)
        s=Storage(self.server.database)
        try:
            self.assertEqual(before,[tuple(row) for row in s.db.execute('SELECT * FROM sponsor_moderation_audit ORDER BY id')])
            self.assertEqual(s.sponsor_listings()[0]['revision'],3)
            s.set_sponsor_archived(listing,True,3,self.principal);s.remove_sponsor_listing(listing,4,self.principal)
        finally:s.close()
        self.assertEqual(self.request('GET',path,headers=auth)[0],400)

    def test_virtual_sponsor_reports_are_private_audited_and_scrubbed_on_listing_removal(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'report_create_ad_123456'}
        data={'title':'Demo','author':'Example','category':'other','description':'Text','contact':'None'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        report={'listing_id':listing,'listing_revision':1,'category':'misleading','description':'PRIVATE REPORT'};headers['Idempotency-Key']='report_create_12345678'
        self.assertEqual(self.request('POST','/api/sponsor-reports',json.dumps(report),base)[0],404)
        self.assertEqual(self.request('POST','/admin-api/sponsor-reports',json.dumps(report),base)[0],401)
        self.assertEqual(self.request('POST','/admin-api/sponsor-reports',json.dumps(report),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/sponsor-reports',json.dumps(report),headers);self.assertEqual(status,200);rid=json.loads(raw)['data']['id']
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-reports',json.dumps(report),headers)[2])['replayed'])
        statusbody={'report_id':rid,'expected_revision':1,'status':'reviewing','note':'PRIVATE NOTE'};headers['Idempotency-Key']='report_status_123456789'
        self.assertEqual(self.request('POST','/admin-api/sponsor-report-status',json.dumps(statusbody),headers)[0],200)
        headers['Idempotency-Key']='report_status_stale_123';self.assertEqual(self.request('POST','/admin-api/sponsor-report-status',json.dumps(statusbody),headers)[0],409)
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'};history=f'/admin-api/sponsor-reports/{rid}/history'
        self.assertEqual(self.request('GET',history,headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(json.loads(self.request('GET',history,headers=auth)[2])['data']['events'][0]['note'],'PRIVATE NOTE')
        response=self.request('GET','/admin-api/sponsor-listings',headers=auth)[2];row=json.loads(response)['data']['listings'][0]
        self.assertEqual((row['report_new_count'],row['report_reviewing_count'],row['report_closed_count']),(0,1,0));self.assertNotIn(b'PRIVATE REPORT',response);self.assertNotIn(b'PRIVATE NOTE',response)
        row=json.loads(self.request('GET','/admin-api/sponsor-reports',headers=auth)[2])['data']['reports'][0];self.assertEqual((row['listing_revision'],row['listing_current_revision'],row['listing_archived']),(1,1,0))
        headers['Idempotency-Key']='report_archive_ad_12345';self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps({'listing_id':listing,'expected_revision':1,'archived':True}),headers)[0],200)
        row=json.loads(self.request('GET','/admin-api/sponsor-reports',headers=auth)[2])['data']['reports'][0];self.assertEqual((row['listing_revision'],row['listing_current_revision'],row['listing_archived']),(1,2,1))
        headers['Idempotency-Key']='report_remove_ad_123456';self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps({'listing_id':listing,'expected_revision':2}),headers)[0],200)
        row=json.loads(self.request('GET','/admin-api/sponsor-reports',headers=auth)[2])['data']['reports'][0];self.assertEqual((row['listing_removed'],row['description']),(1,''));self.assertIsNone(row['listing_current_revision']);self.assertIsNone(row['listing_archived'])
        self.assertNotIn(b'PRIVATE NOTE',self.request('GET',history,headers=auth)[2])
        headers['Idempotency-Key']='report_status_after_del1';statusbody.update({'expected_revision':2,'status':'closed'})
        self.assertEqual(self.request('POST','/admin-api/sponsor-report-status',json.dumps(statusbody),headers)[0],400)

    def test_sponsor_moderation_feed_is_private_paginated_and_contains_no_notes_or_titles(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        self.assertEqual(self.request('GET','/admin-api/sponsor-moderation-feed',headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('GET','/api/sponsor-moderation-feed')[0],404)
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('PRIVATE TITLE','Author','other','Text','Contact',self.principal)['id']
            for revision in range(1,23):s.moderate_sponsor_listing(listing,'approved' if revision%2 else 'pending',revision,self.principal,'PRIVATE NOTE')
        finally:s.close()
        path='/admin-api/sponsor-moderation-feed';status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200)
        self.assertNotIn(b'PRIVATE TITLE',raw);self.assertNotIn(b'PRIVATE NOTE',raw);first=json.loads(raw)['data'];self.assertEqual(len(first['events']),20);self.assertIsNotNone(first['next_before'])
        second=json.loads(self.request('GET',f"{path}?before={first['next_before']}",headers=auth)[2])['data'];self.assertEqual(len(second['events']),3);self.assertIsNone(second['next_before'])
        ids=[x['id'] for x in first['events']+second['events']];self.assertEqual(len(ids),len(set(ids)));self.assertEqual(ids,sorted(ids,reverse=True))
        self.assertEqual(self.request('GET',path+'?before=0',headers=auth)[0],400);self.assertEqual(self.request('GET',path+'?extra=1',headers=auth)[0],400)

    def test_virtual_report_feed_is_private_paged_and_contains_no_report_text(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        path='/admin-api/sponsor-report-feed'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401);self.assertEqual(self.request('GET','/api/sponsor-report-feed')[0],404)
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('PRIVATE TITLE','Author','other','Text','Contact',self.principal)['id']
            report=s.create_sponsor_report(listing,1,'other','PRIVATE REPORT',self.principal)['id']
            for revision in range(1,22):s.update_sponsor_report(report,revision,'reviewing' if revision%2 else 'new','PRIVATE NOTE',self.principal)
            s.set_sponsor_archived(listing,True,1,self.principal);s.remove_sponsor_listing(listing,2,self.principal)
        finally:s.close()
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200)
        for text in (b'PRIVATE TITLE',b'PRIVATE REPORT',b'PRIVATE NOTE'):self.assertNotIn(text,raw)
        first=json.loads(raw)['data'];self.assertEqual(len(first['events']),20);self.assertTrue(all(e['listing_removed']==1 for e in first['events']))
        second=json.loads(self.request('GET',f"{path}?before={first['next_before']}",headers=auth)[2])['data'];self.assertEqual(len(second['events']),2);self.assertIsNone(second['next_before'])
        ids=[e['id'] for e in first['events']+second['events']];self.assertEqual(ids,sorted(set(ids),reverse=True))
        self.assertEqual(self.request('GET',path+'?before=0',headers=auth)[0],400);self.assertEqual(self.request('GET',path+'?extra=1',headers=auth)[0],400)
        self.assertNotIn(b'PRIVATE NOTE',self.request('GET',f'/admin-api/sponsor-reports/{report}/history',headers=auth)[2])

    def test_moderation_feed_filters_before_pagination_without_disclosing_content(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'};s=Storage(self.server.database)
        try:
            first=s.create_sponsor_listing('Private','A','other','Text','Demo',self.principal)['id']
            other=s.create_sponsor_listing('Other','A','other','Text','Demo',self.principal)['id']
            for revision in range(1,44):s.moderate_sponsor_listing(first,'approved' if revision%2 else 'pending',revision,self.principal,'secret')
            s.moderate_sponsor_listing(other,'approved',1,self.principal)
        finally:s.close()
        path=f'/admin-api/sponsor-moderation-feed?listing_id={first}&action=approve'
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);self.assertNotIn(b'secret',raw)
        firstpage=json.loads(raw)['data'];self.assertEqual(len(firstpage['events']),20);self.assertIsNotNone(firstpage['next_before'])
        second=json.loads(self.request('GET',f"{path}&before={firstpage['next_before']}",headers=auth)[2])['data'];self.assertEqual(len(second['events']),2);self.assertIsNone(second['next_before'])
        events=firstpage['events']+second['events'];self.assertTrue(all(e['listing_id']==first and e['action']=='approve' for e in events));self.assertEqual(len({e['id'] for e in events}),22)
        self.assertEqual(self.request('GET','/admin-api/sponsor-moderation-feed?listing_id=0',headers=auth)[0],400)
        self.assertEqual(self.request('GET','/admin-api/sponsor-moderation-feed?action=unknown',headers=auth)[0],400)
        self.assertEqual(self.request('GET','/admin-api/sponsor-moderation-feed?listing_id=1&listing_id=2',headers=auth)[0],400)

    def test_report_feed_filters_by_event_status_and_ids_before_pagination(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'};s=Storage(self.server.database)
        try:
            one=s.create_sponsor_listing('One','Author','other','Text','Demo',self.principal)['id'];two=s.create_sponsor_listing('Two','Author','other','Text','Demo',self.principal)['id']
            report=s.create_sponsor_report(one,1,'other','private description',self.principal)['id'];other=s.create_sponsor_report(two,1,'spam','private other',self.principal)['id']
            for revision in range(1,44):s.update_sponsor_report(report,revision,'reviewing' if revision%2 else 'new','secret',self.principal)
        finally:s.close()
        path=f'/admin-api/sponsor-report-feed?listing_id={one}&report_id={report}&status=reviewing'
        status,_,raw=self.request('GET',path,headers=auth);self.assertEqual(status,200);self.assertNotIn(b'secret',raw);self.assertNotIn(b'private description',raw)
        page=json.loads(raw)['data'];self.assertEqual(len(page['events']),20);self.assertIsNotNone(page['next_before'])
        rest=json.loads(self.request('GET',f"{path}&before={page['next_before']}",headers=auth)[2])['data'];self.assertEqual(len(rest['events']),2);self.assertIsNone(rest['next_before'])
        events=page['events']+rest['events'];self.assertTrue(all(e['report_id']==report and e['listing_id']==one and e['status']=='reviewing' for e in events));self.assertEqual(len({e['id'] for e in events}),22)
        empty=json.loads(self.request('GET',f'/admin-api/sponsor-report-feed?listing_id={one}&report_id={other}',headers=auth)[2])['data'];self.assertEqual(empty['events'],[])
        for query in ('status=bad','report_id=0','listing_id=-1','status=new&status=closed'):
            self.assertEqual(self.request('GET',f'/admin-api/sponsor-report-feed?{query}',headers=auth)[0],400)

    def test_virtual_appeals_are_admin_only_retry_safe_and_scrubbed_with_listing(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'}
        _,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'appeal_listing_create_01'}
        data={'title':'Demo','author':'A','category':'other','description':'Description','contact':'Example'}
        _,_,raw=self.request('POST','/admin-api/sponsor-listings',json.dumps(data),headers);listing=json.loads(raw)['data']['id']
        headers['Idempotency-Key']='appeal_report_create_001';reportbody={'listing_id':listing,'listing_revision':1,'category':'other','description':'Example'}
        _,_,raw=self.request('POST','/admin-api/sponsor-reports',json.dumps(reportbody),headers);report=json.loads(raw)['data']['id']
        body={'report_id':report,'report_revision':1,'party':'complainant','description':'PRIVATE APPEAL'};headers['Idempotency-Key']='appeal_create_123456789'
        self.assertEqual(self.request('GET','/admin-api/sponsor-appeals',headers={'X-Admin-Client':'1'})[0],401)
        self.assertEqual(self.request('POST','/api/sponsor-appeals',json.dumps(body),base)[0],404)
        self.assertEqual(self.request('POST','/admin-api/sponsor-appeals',json.dumps(body),base)[0],401)
        self.assertEqual(self.request('POST','/admin-api/sponsor-appeals',json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST','/admin-api/sponsor-appeals',json.dumps(body),headers);self.assertEqual(status,200);appeal=json.loads(raw)['data']['id']
        self.assertTrue(json.loads(self.request('POST','/admin-api/sponsor-appeals',json.dumps(body),headers)[2])['replayed'])
        self.assertEqual(self.request('POST','/admin-api/sponsor-appeals',json.dumps({**body,'description':'different'}),headers)[0],400)
        update={'appeal_id':appeal,'expected_revision':1,'status':'reviewing','note':'PRIVATE APPEAL NOTE'};headers['Idempotency-Key']='appeal_status_123456789'
        self.assertEqual(self.request('POST','/admin-api/sponsor-appeal-status',json.dumps(update),headers)[0],200)
        headers['Idempotency-Key']='appeal_status_stale_000';self.assertEqual(self.request('POST','/admin-api/sponsor-appeal-status',json.dumps(update),headers)[0],409)
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'};history=f'/admin-api/sponsor-appeals/{appeal}/history'
        self.assertEqual(self.request('GET',history,headers={'X-Admin-Client':'1'})[0],401);self.assertIn(b'PRIVATE APPEAL NOTE',self.request('GET',history,headers=auth)[2])
        response=self.request('GET','/admin-api/sponsor-reports',headers=auth)[2];row=json.loads(response)['data']['reports'][0];self.assertEqual((row['status'],row['revision']),('new',1));self.assertEqual((row['appeal_new_count'],row['appeal_reviewing_count'],row['appeal_closed_count']),(0,1,0));self.assertNotIn(b'PRIVATE APPEAL',response);self.assertNotIn(b'PRIVATE APPEAL NOTE',response)
        headers['Idempotency-Key']='appeal_archive_ad_0001';self.assertEqual(self.request('POST','/admin-api/sponsor-archive',json.dumps({'listing_id':listing,'expected_revision':1,'archived':True}),headers)[0],200)
        headers['Idempotency-Key']='appeal_remove_ad_00001';self.assertEqual(self.request('POST','/admin-api/sponsor-remove',json.dumps({'listing_id':listing,'expected_revision':2}),headers)[0],200)
        row=json.loads(self.request('GET','/admin-api/sponsor-appeals',headers=auth)[2])['data']['appeals'][0];self.assertEqual((row['listing_removed'],row['description']),(1,''));self.assertNotIn(b'PRIVATE APPEAL NOTE',self.request('GET',history,headers=auth)[2])
        headers['Idempotency-Key']='appeal_status_deleted01';self.assertEqual(self.request('POST','/admin-api/sponsor-appeal-status',json.dumps({**update,'expected_revision':2,'status':'closed'}),headers)[0],400)
        headers['Idempotency-Key']='appeal_create_deleted01';self.assertEqual(self.request('POST','/admin-api/sponsor-appeals',json.dumps(body),headers)[0],400)

    def test_virtual_appeal_feed_is_private_filtered_paged_and_text_free(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'};path='/admin-api/sponsor-appeal-feed'
        self.assertEqual(self.request('GET',path,headers={'X-Admin-Client':'1'})[0],401);self.assertEqual(self.request('GET','/api/sponsor-appeal-feed')[0],404)
        _,h,_=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base);auth={'Cookie':h['Set-Cookie'].split(';')[0],'X-Admin-Client':'1'}
        s=Storage(self.server.database)
        try:
            one=s.create_sponsor_listing('PRIVATE TITLE','Author','other','Text','Demo',self.principal)['id'];other=s.create_sponsor_listing('Other','Author','other','Text','Demo',self.principal)['id']
            report=s.create_sponsor_report(one,1,'other','PRIVATE REPORT',self.principal)['id'];other_report=s.create_sponsor_report(other,1,'other','Example',self.principal)['id']
            appeal=s.create_sponsor_appeal(report,1,'author','PRIVATE APPEAL',self.principal)['id'];s.create_sponsor_appeal(other_report,1,'author','Other',self.principal)
            for revision in range(1,44):s.update_sponsor_appeal(appeal,revision,'reviewing' if revision%2 else 'new','PRIVATE NOTE',self.principal)
            s.set_sponsor_archived(one,True,1,self.principal);s.remove_sponsor_listing(one,2,self.principal)
        finally:s.close()
        query=f'{path}?listing_id={one}&report_id={report}&appeal_id={appeal}&status=reviewing';status,_,raw=self.request('GET',query,headers=auth);self.assertEqual(status,200)
        for text in (b'PRIVATE TITLE',b'PRIVATE REPORT',b'PRIVATE APPEAL',b'PRIVATE NOTE'):self.assertNotIn(text,raw)
        first=json.loads(raw)['data'];self.assertEqual(len(first['events']),20);self.assertTrue(all(e['listing_removed']==1 for e in first['events']))
        rest=json.loads(self.request('GET',f"{query}&before={first['next_before']}",headers=auth)[2])['data'];self.assertEqual(len(rest['events']),2);self.assertIsNone(rest['next_before'])
        events=first['events']+rest['events'];self.assertTrue(all(e['appeal_id']==appeal and e['report_id']==report and e['listing_id']==one and e['status']=='reviewing' for e in events));self.assertEqual(len({e['id'] for e in events}),22)
        for query in ('appeal_id=0','report_id=-1','status=unknown','listing_id=1&listing_id=2','extra=1'):
            self.assertEqual(self.request('GET',f'{path}?{query}',headers=auth)[0],400)
        self.assertNotIn(b'PRIVATE NOTE',self.request('GET',f'/admin-api/sponsor-appeals/{appeal}/history',headers=auth)[2])

    def test_virtual_appeal_closure_outcome_is_optional_private_and_retry_safe(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'};_,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'appeal_outcome_create_01'}
        s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('Demo','Author','other','Text','Demo',self.principal)['id'];report=s.create_sponsor_report(listing,1,'other','Example',self.principal)['id'];appeal=s.create_sponsor_appeal(report,1,'author','Example',self.principal)['id']
        finally:s.close()
        body={'appeal_id':appeal,'expected_revision':1,'status':'closed','note':'PRIVATE NOTE','outcome':'upheld'};path='/admin-api/sponsor-appeal-status'
        self.assertEqual(self.request('POST',path,json.dumps(body),base)[0],401);self.assertEqual(self.request('POST',path,json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST',path,json.dumps(body),headers);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['outcome'],'upheld');self.assertTrue(json.loads(self.request('POST',path,json.dumps(body),headers)[2])['replayed'])
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'};history=json.loads(self.request('GET',f'/admin-api/sponsor-appeals/{appeal}/history',headers=auth)[2])['data']['events'];self.assertEqual(history[0]['outcome'],'upheld');self.assertEqual(len(history),2)
        headers['Idempotency-Key']='appeal_outcome_reopen01';bad={'appeal_id':appeal,'expected_revision':2,'status':'reviewing','note':'','outcome':'changed'};self.assertEqual(self.request('POST',path,json.dumps(bad),headers)[0],400)
        headers['Idempotency-Key']='appeal_outcome_legacy01';del bad['outcome'];self.assertEqual(self.request('POST',path,json.dumps(bad),headers)[0],200)
        self.assertIsNone(json.loads(self.request('GET','/admin-api/sponsor-appeals',headers=auth)[2])['data']['appeals'][0]['outcome'])

    def test_virtual_report_outcome_is_optional_private_and_retry_safe(self):
        base={'Origin':'https://app.example','X-Admin-Client':'1','Content-Type':'application/json'};_,h,raw=self.request('POST','/admin-api/login',json.dumps({'label':'owner','password':'strong password here'}),base)
        headers={**base,'Cookie':h['Set-Cookie'].split(';')[0],'X-CSRF-Token':json.loads(raw)['data']['csrf'],'Idempotency-Key':'report_outcome_close_01'};s=Storage(self.server.database)
        try:
            listing=s.create_sponsor_listing('Demo','Author','other','Text','Demo',self.principal)['id'];report=s.create_sponsor_report(listing,1,'other','Example',self.principal)['id']
        finally:s.close()
        body={'report_id':report,'expected_revision':1,'status':'closed','note':'PRIVATE NOTE','outcome':'not_confirmed'};path='/admin-api/sponsor-report-status'
        self.assertEqual(self.request('POST',path,json.dumps(body),base)[0],401);self.assertEqual(self.request('POST',path,json.dumps(body),{**headers,'X-CSRF-Token':'bad'})[0],403)
        status,_,raw=self.request('POST',path,json.dumps(body),headers);self.assertEqual(status,200);self.assertEqual(json.loads(raw)['data']['outcome'],'not_confirmed');self.assertTrue(json.loads(self.request('POST',path,json.dumps(body),headers)[2])['replayed'])
        auth={'Cookie':headers['Cookie'],'X-Admin-Client':'1'};history=json.loads(self.request('GET',f'/admin-api/sponsor-reports/{report}/history',headers=auth)[2])['data']['events'];self.assertEqual(history[0]['outcome'],'not_confirmed');self.assertEqual(len(history),2)
        headers['Idempotency-Key']='report_outcome_invalid01';bad={'report_id':report,'expected_revision':2,'status':'reviewing','note':'','outcome':'confirmed'};self.assertEqual(self.request('POST',path,json.dumps(bad),headers)[0],400)
        headers['Idempotency-Key']='report_outcome_legacy001';del bad['outcome'];self.assertEqual(self.request('POST',path,json.dumps(bad),headers)[0],200);self.assertIsNone(json.loads(self.request('GET','/admin-api/sponsor-reports',headers=auth)[2])['data']['reports'][0]['outcome'])
