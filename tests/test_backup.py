import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from backend.backup import create, verify
from backend.storage import Storage

class BackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.folder=Path(self.tmp.name);self.db=self.folder/'source.sqlite3';self.copy=self.folder/'backup.sqlite3'
        store=Storage(self.db);self.net,self.root=store.create_network('start','Start');store.invite(self.root,'A');store.close()
    def tearDown(self):self.tmp.cleanup()
    def test_backup_integrity_and_no_overwrite(self):
        create(self.db,self.copy);self.assertEqual(verify(self.copy),29)
        with sqlite3.connect(self.copy) as db:self.assertEqual(db.execute('SELECT balance FROM participants WHERE id=?',(self.root,)).fetchone()[0],300)
        self.assertEqual(os.stat(self.copy).st_mode & 0o077,0)
        with self.assertRaises(FileExistsError):create(self.db,self.copy)
    def test_invalid_source_does_not_publish_a_backup(self):
        bad=self.folder/'bad.sqlite3';bad.write_text('not a database')
        with self.assertRaises(sqlite3.DatabaseError):create(bad,self.copy)
        self.assertFalse(self.copy.exists())

class RestoreTests(unittest.TestCase):
    def setUp(self):
        from backend.auth import Auth
        from backend.backup import create
        self.tmp=tempfile.TemporaryDirectory();self.folder=Path(self.tmp.name);self.source=self.folder/'source.db';self.backup=self.folder/'backup.db';self.restored=self.folder/'restored.db'
        s=Storage(self.source);self.net,self.root=s.create_network('start','Start');s.invite(self.root,'A');self.actor=s.create_principal('owner','admin');Auth(s).set_password_local(self.actor,'long safe password');self.token=Auth(s).login('owner','long safe password');s.close();create(self.source,self.backup)
    def tearDown(self):self.tmp.cleanup()
    def test_restores_data_and_revokes_only_copied_sessions(self):
        from backend.auth import Auth,AuthenticationError
        from backend.backup import restore
        restore(self.backup,self.restored);self.assertEqual(verify(self.restored),29);self.assertEqual(os.stat(self.restored).st_mode & 0o077,0)
        s=Storage(self.restored)
        try:
            self.assertEqual(s.participant(self.root)['balance'],300)
            with self.assertRaises(AuthenticationError):Auth(s).principal_for_session(self.token)
            token=Auth(s).login('owner','long safe password');self.assertEqual(Auth(s).principal_for_session(token),self.actor)
        finally:s.close()
        original=Storage(self.source)
        try:self.assertEqual(Auth(original).principal_for_session(self.token),self.actor)
        finally:original.close()
        backup=Storage(self.backup)
        try:self.assertEqual(Auth(backup).principal_for_session(self.token),self.actor)
        finally:backup.close()
    def test_no_overwrite_and_failed_restore_leaves_no_file(self):
        from backend.backup import restore
        self.restored.write_bytes(b'keep');
        with self.assertRaises(FileExistsError):restore(self.backup,self.restored)
        self.assertEqual(self.restored.read_bytes(),b'keep');self.restored.unlink()
        invalid=self.folder/'invalid';invalid.write_bytes(b'bad database')
        with self.assertRaises(sqlite3.DatabaseError):restore(invalid,self.restored)
        self.assertFalse(self.restored.exists())
        self.assertFalse(list(self.folder.glob('.matrix-restore-*')))
    def test_race_never_replaces_destination(self):
        from unittest.mock import patch
        from backend.backup import restore
        def conflicting_link(src,dst):
            Path(dst).write_bytes(b'other file');raise FileExistsError('race')
        with patch('backend.backup.os.link',side_effect=conflicting_link):
            with self.assertRaises(FileExistsError):restore(self.backup,self.restored)
        self.assertEqual(self.restored.read_bytes(),b'other file');self.assertFalse(list(self.folder.glob('.matrix-restore-*')))
    def test_wal_source_is_copied_consistently_without_stopping_it(self):
        from backend.backup import restore
        live=sqlite3.connect(self.source)
        try:
            live.execute('PRAGMA journal_mode=WAL');live.execute('UPDATE participants SET name=? WHERE id=?',('Updated',self.root));live.commit()
            restore(self.source,self.restored)
            with sqlite3.connect(self.restored) as restored:
                self.assertEqual(restored.execute('SELECT name FROM participants WHERE id=?',(self.root,)).fetchone()[0],'Updated')
                self.assertEqual(restored.execute('PRAGMA journal_mode').fetchone()[0].lower(),'delete')
            self.assertEqual(live.execute('SELECT name FROM participants WHERE id=?',(self.root,)).fetchone()[0],'Updated')
        finally:live.close()

    def test_cli_requires_confirmation(self):
        import subprocess,sys
        cmd=[sys.executable,'-m','backend.backup','restore',str(self.backup),str(self.restored)]
        result=subprocess.run(cmd,capture_output=True,text=True)
        self.assertNotEqual(result.returncode,0);self.assertFalse(self.restored.exists())
        result=subprocess.run(cmd+['--confirm-restore'],capture_output=True,text=True)
        self.assertEqual(result.returncode,0);self.assertTrue(self.restored.is_file())
