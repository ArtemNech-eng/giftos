import json
import tempfile
import unittest
from pathlib import Path
from backend.preview_import import validate

class PreviewImportTests(unittest.TestCase):
    def setUp(self):self.temp=tempfile.TemporaryDirectory();self.path=Path(self.temp.name)/'export.json'
    def tearDown(self):self.temp.cleanup()
    def write(self,matrices):self.path.write_text(json.dumps({'format':'giftos-local-matrices','version':1,'matrices':matrices}),encoding='utf8')
    def test_replay(self):
        root={'id':0,'parent':None,'name':'Вы','balance':200,'active':2}
        a={'id':1,'parent':0,'name':'A','balance':0,'active':1,'paid':[True],'released':[True]}
        b={'id':2,'parent':0,'name':'B','balance':0,'active':1,'paid':[True],'released':[True]}
        self.write([{'people':[root,a,b]},{'people':[{'id':0,'parent':None,'name':'Вы','balance':0,'active':1}]}])
        result=validate(self.path);self.assertTrue(all(x['consistent'] for x in result))
        root['balance']=999;self.write([{'people':[root,a,b]},{'people':[{'id':0,'parent':None,'name':'Вы','balance':0,'active':1}]}])
        self.assertFalse(validate(self.path)[0]['consistent'])
    def test_invalid_structure_rejected(self):
        self.write([{'people':[{'id':0,'parent':2}]},{'people':[]}])
        with self.assertRaises(ValueError):validate(self.path)

class LocalImportTests(unittest.TestCase):
    def setUp(self):
        from backend.storage import Storage
        self.temp=tempfile.TemporaryDirectory();self.folder=Path(self.temp.name);self.db=self.folder/'db.sqlite3';self.path=self.folder/'data.json'
        s=Storage(self.db);self.existing,_=s.create_network('start','Existing');s.close()
        self.data={'format':'giftos-local-matrices','version':1,'matrices':[{'people':[{'id':0,'parent':None,'name':'Вы','balance':300,'active':1},{'id':1,'parent':0,'name':'A','balance':0,'active':1,'paid':[True],'released':[True]}]},{'people':[{'id':0,'parent':None,'name':'Вы','balance':0,'active':1}]}]}
        self.write()
    def tearDown(self):self.temp.cleanup()
    def write(self):self.path.write_text(json.dumps(self.data),encoding='utf8')
    def test_new_networks_and_duplicate_protection(self):
        import sqlite3
        from backend.import_local import import_matrices
        result=import_matrices(self.db,self.path)
        self.assertEqual(len(result['networks']),2)
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM networks').fetchone()[0],3)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM local_imports').fetchone()[0],1)
        with self.assertRaises(ValueError):import_matrices(self.db,self.path)
    def test_mismatch_rolls_back_both_networks(self):
        import sqlite3
        from backend.import_local import import_matrices
        self.data['matrices'][1]['people'][0]['balance']=10;self.write()
        with self.assertRaises(ValueError):import_matrices(self.db,self.path)
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM networks').fetchone()[0],1)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM local_imports').fetchone()[0],0)

class ImportedBoundaryReplayTests(unittest.TestCase):
    def setUp(self):
        from backend.storage import Storage
        from backend.import_local import import_into
        self.s=Storage(':memory:');self.admin=self.s.create_principal('owner','admin')
        root={'id':0,'parent':None,'name':'Вы','balance':200,'active':2}
        a={'id':1,'parent':0,'name':'A','balance':0,'active':1,'paid':[True],'released':[True]}
        b={'id':2,'parent':0,'name':'B','balance':0,'active':1,'paid':[True],'released':[True]}
        matrices=[{'people':[root,a,b]},{'people':[{'id':0,'parent':None,'name':'Вы','balance':0,'active':1}]}]
        networks=import_into(self.s,matrices)['networks'];self.net=networks[0]['network_id'];self.empty_import=networks[1]['network_id']
        for i in range(1,13):self.s.save_boundary_owner_plan(self.net,i,str(i),2,0,0,self.admin)
    def tearDown(self):self.s.close()
    def test_requires_acknowledgement_and_records_provenance(self):
        root=self.s.db.execute('SELECT id FROM participants WHERE network_id=? AND parent_id IS NULL',(self.net,)).fetchone()[0]
        self.assertIsNone(self.s.activation_product_history(root)[0]['status'])
        preview=self.s.preview_boundary_replay(self.net)
        self.assertTrue(preview['imported']);self.assertTrue(preview['archive_verified']);self.assertTrue(preview['can_apply'])
        with self.assertRaises(ValueError):self.s.apply_boundary_replay(self.net,preview['snapshot'],preview,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)
        result=self.s.apply_boundary_replay(self.net,preview['snapshot'],preview,self.admin,True)
        self.assertEqual(result['replayed_count'],1)
        history=self.s.boundary_replay_history(self.net);self.assertTrue(history['reconstructed']);self.assertTrue(history['details_available'])
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_replay_import_audit').fetchone()[0],1)
    def test_empty_import_can_connect_after_explicit_acknowledgement(self):
        for i in range(1,13):self.s.save_boundary_owner_plan(self.empty_import,i,str(i),1,0,0,self.admin)
        preview=self.s.preview_boundary_replay(self.empty_import)
        self.assertTrue(preview['can_apply']);self.assertEqual(preview['events'],[])
        result=self.s.apply_boundary_replay(self.empty_import,preview['snapshot'],preview,self.admin,True)
        self.assertEqual(result['replayed_count'],0)
        self.assertTrue(self.s.boundary_replay_history(self.empty_import)['details_available'])
    def test_tampered_archive_blocks_and_stale_snapshot_rejected(self):
        from backend.storage import DraftConflict
        old=self.s.preview_boundary_replay(self.net)
        self.s.db.execute("UPDATE local_imports SET archived_matrices_json='[]'")
        current=self.s.preview_boundary_replay(self.net)
        self.assertFalse(current['archive_verified']);self.assertFalse(current['can_apply']);self.assertNotEqual(old['snapshot'],current['snapshot'])
        with self.assertRaises(DraftConflict):self.s.apply_boundary_replay(self.net,old['snapshot'],old,self.admin,True)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)
