import sqlite3
import tempfile
import unittest
from pathlib import Path
from backend.storage import Storage

class SchemaSafetyTests(unittest.TestCase):
    def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'database.sqlite3'
    def tearDown(self):self.tmp.cleanup()
    def test_unrecognized_database_is_untouched(self):
        with sqlite3.connect(self.path) as db:db.execute('CREATE TABLE unrelated(value TEXT)');db.execute("INSERT INTO unrelated VALUES ('keep')")
        with self.assertRaises(ValueError):Storage(self.path)
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT value FROM unrelated').fetchone()[0],'keep')
            self.assertFalse(db.execute("SELECT 1 FROM sqlite_master WHERE name='networks'").fetchone())
    def test_failed_upgrade_is_atomic(self):
        with sqlite3.connect(self.path) as db:db.execute('CREATE VIEW participants AS SELECT 1 AS id');db.execute('PRAGMA user_version=1')
        with self.assertRaises(sqlite3.DatabaseError):Storage(self.path)
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],1)
            self.assertFalse(db.execute("SELECT 1 FROM sqlite_master WHERE name='networks'").fetchone())
    def test_newer_database_is_not_modified(self):
        with sqlite3.connect(self.path) as db:db.execute('PRAGMA user_version=999')
        with self.assertRaises(ValueError):Storage(self.path)
        with sqlite3.connect(self.path) as db:self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],999)

    def test_upgrade_from_v8_preserves_existing_draft(self):
        s=Storage(self.path)
        product=s.create_product('Course','Description',300)
        s.save_product_draft(product,'Draft',0)
        s.db.execute('DROP TABLE product_publications')
        s.db.execute('PRAGMA user_version=8');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual(s.product_draft(product)['body'],'Draft')
            self.assertIsNone(s.product_publication(product)['published'])
        finally:s.close()

    def test_v17_admin_audit_migrates_without_losing_records(self):
        s=Storage(self.path);actor=s.create_principal('owner','admin')
        with s.transaction():s.audit_event(actor,'network_create')
        s.db.executescript("""DROP INDEX admin_audit_cursor;
            ALTER TABLE admin_audit_events RENAME TO old_audit;
            CREATE TABLE admin_audit_events(id INTEGER PRIMARY KEY,actor_id INTEGER NOT NULL REFERENCES principals(id),
              action TEXT NOT NULL CHECK(action IN ('network_create','invite','product_create','product_update','product_delete','product_assign','product_unassign')),
              network_id INTEGER,participant_id INTEGER,product_id INTEGER,level INTEGER,created_at TEXT NOT NULL);
            INSERT INTO admin_audit_events SELECT * FROM old_audit;DROP TABLE old_audit;
            CREATE INDEX admin_audit_cursor ON admin_audit_events(id DESC);PRAGMA user_version=17;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            with s.transaction():s.audit_event(actor,'participant_rename')
            self.assertEqual([e['action'] for e in s.audit_history()],['participant_rename','network_create'])
        finally:s.close()

    def test_upgrade_v18_preserves_records_and_adds_private_sponsors(self):
        s=Storage(self.path);net,root=s.create_network('start','Preserved');s.db.execute('DROP TABLE sponsor_moderation_audit');s.db.execute('DROP TABLE sponsor_listings');s.db.execute('PRAGMA user_version=18');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual(s.participant(root)['name'],'Вы')
            self.assertEqual(s.sponsor_listings(),[])
        finally:s.close()

    def test_upgrade_v19_preserves_sponsor_audit_and_allows_edit(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin')
        listing=s.create_sponsor_listing('First','Author','other','Description','Example',actor)['id']
        s.moderate_sponsor_listing(listing,'approved',1,actor)
        # Recreate the actual v19 constraint, which did not allow edits.
        s.db.executescript("""ALTER TABLE sponsor_moderation_audit RENAME TO old_audit;
        CREATE TABLE sponsor_moderation_audit (id INTEGER PRIMARY KEY,listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),actor_id INTEGER NOT NULL REFERENCES principals(id),action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return')),revision INTEGER NOT NULL,created_at TEXT NOT NULL);
        INSERT INTO sponsor_moderation_audit SELECT id,listing_id,actor_id,action,revision,created_at FROM old_audit; DROP TABLE old_audit; PRAGMA user_version=19;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual([e['action'] for e in s.sponsor_moderation_history(listing)],['approve','create'])
            s.edit_sponsor_listing(listing,2,'Changed','Author','other','Description','Example',actor)
            self.assertEqual([e['action'] for e in s.sponsor_moderation_history(listing)],['edit','approve','create'])
            self.assertEqual(s.db.execute('PRAGMA foreign_key_check').fetchall(),[])
        finally:s.close()

    def test_sponsor_edit_and_audit_are_atomic(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Description','Example',actor)['id']
        try:
            s.db.execute("CREATE TRIGGER reject_sponsor_edit BEFORE INSERT ON sponsor_moderation_audit WHEN NEW.action='edit' BEGIN SELECT RAISE(ABORT,'failed audit'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.edit_sponsor_listing(listing,1,'Changed','Author','other','Description','Example',actor)
            row=s.sponsor_listings()[0];self.assertEqual((row['title'],row['status'],row['revision']),('First','pending',1))
        finally:s.close()

    def test_upgrade_v20_records_only_current_sponsor_state_as_baseline(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Old','Author','other','old text','Demo',actor)['id']
        s.edit_sponsor_listing(listing,1,'Current','Author','other','current text','Demo',actor)
        s.db.execute('DROP TABLE sponsor_listing_versions');s.db.execute('PRAGMA user_version=20');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            versions=s.sponsor_version_history(listing);self.assertEqual(len(versions),1)
            self.assertEqual((versions[0]['revision'],versions[0]['source'],versions[0]['actor']),(2,'migration',None))
            self.assertEqual(s.sponsor_version(listing,2)['description'],'current text')
            with self.assertRaises(ValueError):s.sponsor_version(listing,1)
            self.assertEqual(len(s.sponsor_moderation_history(listing)),2)
        finally:s.close()

    def test_sponsor_snapshot_failure_rolls_back_edit(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Text','Demo',actor)['id']
        try:
            s.db.execute("CREATE TRIGGER reject_snapshot BEFORE INSERT ON sponsor_listing_versions WHEN NEW.source='edit' BEGIN SELECT RAISE(ABORT,'failed snapshot'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.edit_sponsor_listing(listing,1,'Changed','Author','other','Text','Demo',actor)
            self.assertEqual((s.sponsor_listings()[0]['title'],s.sponsor_listings()[0]['revision']),('First',1))
            self.assertEqual([e['action'] for e in s.sponsor_moderation_history(listing)],['create'])
        finally:s.close()

    def test_upgrade_v21_keeps_only_real_existing_sponsor_snapshots(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Text','Demo',actor)['id']
        s.moderate_sponsor_listing(listing,'approved',1,actor)
        # Reproduce the v21 audit constraint and lack of an archive table.
        s.db.executescript("""DROP TABLE sponsor_listing_archives; ALTER TABLE sponsor_moderation_audit RENAME TO old_audit;
        CREATE TABLE sponsor_moderation_audit (id INTEGER PRIMARY KEY,listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),actor_id INTEGER NOT NULL REFERENCES principals(id),action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit')),revision INTEGER NOT NULL,created_at TEXT NOT NULL);
        INSERT INTO sponsor_moderation_audit SELECT id,listing_id,actor_id,action,revision,created_at FROM old_audit; DROP TABLE old_audit; PRAGMA user_version=21;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual([x['revision'] for x in s.sponsor_version_history(listing)],[1])
            s.set_sponsor_archived(listing,True,2,actor)
            self.assertEqual(s.sponsor_moderation_history(listing)[0]['action'],'archive')
            self.assertEqual(s.db.execute('PRAGMA foreign_key_check').fetchall(),[])
        finally:s.close()

    def test_archive_and_audit_are_atomic(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Text','Demo',actor)['id']
        try:
            s.db.execute("CREATE TRIGGER fail_archive BEFORE INSERT ON sponsor_moderation_audit WHEN NEW.action='archive' BEGIN SELECT RAISE(ABORT,'failed audit'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.set_sponsor_archived(listing,True,1,actor)
            row=s.sponsor_listings()[0];self.assertEqual((row['archived'],row['revision']),(0,1))
        finally:s.close()

    def test_upgrade_v22_preserves_archive_and_supports_removal(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Text','Demo',actor)['id'];s.set_sponsor_archived(listing,True,1,actor)
        s.db.executescript("""DROP TABLE sponsor_listing_removals; ALTER TABLE sponsor_moderation_audit RENAME TO old_audit;
        CREATE TABLE sponsor_moderation_audit (id INTEGER PRIMARY KEY,listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),actor_id INTEGER NOT NULL REFERENCES principals(id),action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive')),revision INTEGER NOT NULL,created_at TEXT NOT NULL);
        INSERT INTO sponsor_moderation_audit SELECT id,listing_id,actor_id,action,revision,created_at FROM old_audit; DROP TABLE old_audit; PRAGMA user_version=22;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual(s.sponsor_listings()[0]['archived'],1)
            self.assertEqual([v['revision'] for v in s.sponsor_version_history(listing)],[1])
            s.remove_sponsor_listing(listing,2,actor)
            self.assertEqual(s.sponsor_listings(),[]);self.assertEqual(s.sponsor_moderation_history(listing)[0]['action'],'remove')
        finally:s.close()

    def test_sponsor_removal_rolls_back_if_audit_fails(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Text','Demo',actor)['id'];s.set_sponsor_archived(listing,True,1,actor)
        try:
            s.db.execute("CREATE TRIGGER fail_remove BEFORE INSERT ON sponsor_moderation_audit WHEN NEW.action='remove' BEGIN SELECT RAISE(ABORT,'failed audit'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.remove_sponsor_listing(listing,2,actor)
            row=s.sponsor_listings()[0];self.assertEqual((row['title'],row['archived'],row['revision']),('First',1,2))
            self.assertEqual(s.sponsor_version(listing,1)['description'],'Text')
        finally:s.close()

    def test_upgrade_v23_adds_empty_notes_without_reconstructing_them(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];s.moderate_sponsor_listing(listing,'approved',1,actor)
        s.db.executescript("""ALTER TABLE sponsor_moderation_audit RENAME TO old_audit;
        CREATE TABLE sponsor_moderation_audit(id INTEGER PRIMARY KEY,listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),actor_id INTEGER NOT NULL REFERENCES principals(id),action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive','remove')),revision INTEGER NOT NULL,created_at TEXT NOT NULL);
        INSERT INTO sponsor_moderation_audit SELECT id,listing_id,actor_id,action,revision,created_at FROM old_audit;DROP TABLE old_audit;PRAGMA user_version=23;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual([e['note'] for e in s.sponsor_moderation_history(listing)],['',''])
            s.moderate_sponsor_listing(listing,'rejected',2,actor,'Reason')
            self.assertEqual(s.sponsor_moderation_history(listing)[0]['note'],'Reason')
        finally:s.close()

    def test_sponsor_removal_note_scrub_rolls_back_on_failure(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id']
        s.moderate_sponsor_listing(listing,'rejected',1,actor,'keep on rollback');s.set_sponsor_archived(listing,True,2,actor)
        try:
            s.db.execute("CREATE TRIGGER fail_note_removal BEFORE INSERT ON sponsor_moderation_audit WHEN NEW.action='remove' BEGIN SELECT RAISE(ABORT,'failed audit'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.remove_sponsor_listing(listing,3,actor)
            self.assertEqual(s.sponsor_moderation_history(listing)[1]['note'],'keep on rollback')
        finally:s.close()

    def test_upgrade_v24_preserves_notes_and_does_not_guess_sponsor_links(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];s.moderate_sponsor_listing(listing,'rejected',1,actor,'Private reason')
        s.db.executescript("""DROP TABLE sponsor_participant_links; ALTER TABLE sponsor_moderation_audit RENAME TO old_audit;
        CREATE TABLE sponsor_moderation_audit(id INTEGER PRIMARY KEY,listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),actor_id INTEGER NOT NULL REFERENCES principals(id),action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive','remove')),revision INTEGER NOT NULL,created_at TEXT NOT NULL,note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500));
        INSERT INTO sponsor_moderation_audit SELECT id,listing_id,actor_id,action,revision,created_at,note FROM old_audit;DROP TABLE old_audit;PRAGMA user_version=24;""");s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29)
            self.assertEqual(s.sponsor_moderation_history(listing)[0]['note'],'Private reason')
            self.assertIsNone(s.sponsor_listings()[0]['linked_participant_id'])
        finally:s.close()

    def test_sponsor_link_rolls_back_with_failed_audit_and_remove_clears_link(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');net,person=s.create_network('start','Demo');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id']
        try:
            s.db.execute("CREATE TRIGGER fail_sponsor_link BEFORE INSERT ON sponsor_moderation_audit WHEN NEW.action='link' BEGIN SELECT RAISE(ABORT,'failed audit'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.set_sponsor_participant(listing,1,net,person,actor)
            self.assertIsNone(s.sponsor_listings()[0]['linked_participant_id']);self.assertEqual(s.sponsor_listings()[0]['revision'],1)
            s.db.execute('DROP TRIGGER fail_sponsor_link');s.set_sponsor_participant(listing,1,net,person,actor)
            s.set_sponsor_archived(listing,True,2,actor);s.remove_sponsor_listing(listing,3,actor)
            self.assertIsNone(s.db.execute('SELECT 1 FROM sponsor_participant_links WHERE listing_id=?',(listing,)).fetchone())
        finally:s.close()

    def test_upgrade_v25_adds_empty_virtual_report_tables(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id']
        s.db.execute('DROP TABLE sponsor_report_events');s.db.execute('DROP TABLE sponsor_reports');s.db.execute('PRAGMA user_version=25');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29);self.assertEqual(s.sponsor_reports(),[])
            from backend.storage import DraftConflict
            with self.assertRaises(DraftConflict):s.create_sponsor_report(listing,2,'other','Example',actor)
            self.assertEqual(s.sponsor_reports(),[])
            report=s.create_sponsor_report(listing,1,'other','Example',actor)
            self.assertEqual(report['status'],'new');self.assertEqual(len(s.sponsor_report_history(report['id'])),1)
        finally:s.close()

    def test_listing_report_counts_are_isolated_and_do_not_change_moderation(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin')
            first=s.create_sponsor_listing('First','Author','other','Text','Example',actor)['id']
            second=s.create_sponsor_listing('Second','Author','other','Text','Example',actor)['id']
            one=s.create_sponsor_report(first,1,'spam','One',actor)['id']
            two=s.create_sponsor_report(first,1,'other','Two',actor)['id']
            s.create_sponsor_report(second,1,'unsafe','Three',actor)
            s.update_sponsor_report(one,1,'reviewing','Note',actor)
            s.update_sponsor_report(two,1,'closed','',actor)
            rows={x['id']:x for x in s.sponsor_listings()}
            self.assertEqual(tuple(rows[first][k] for k in ('report_new_count','report_reviewing_count','report_closed_count','revision','status')),(0,1,1,1,'pending'))
            self.assertEqual(tuple(rows[second][k] for k in ('report_new_count','report_reviewing_count','report_closed_count')),(1,0,0))
            s.set_sponsor_archived(first,True,1,actor)
            row=next(x for x in s.sponsor_listings() if x['id']==first)
            self.assertEqual((row['archived'],row['report_reviewing_count'],row['report_closed_count']),(1,1,1))
        finally:s.close()

    def test_report_history_limit_does_not_limit_listing_moderation(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin')
            listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id']
            report=s.create_sponsor_report(listing,1,'other','Example',actor)['id']
            for revision in range(1,100):
                s.update_sponsor_report(report,revision,'reviewing' if revision%2 else 'new','',actor)
            self.assertEqual(len(s.sponsor_report_history(report)),100)
            with self.assertRaises(ValueError):s.update_sponsor_report(report,100,'closed','',actor)
            self.assertEqual(s.sponsor_reports()[0]['revision'],100)
            for revision in range(1,101):
                s.moderate_sponsor_listing(listing,'approved' if revision%2 else 'pending',revision,actor)
            self.assertEqual(s.sponsor_listings()[0]['revision'],101)
        finally:s.close()

    def test_report_creation_and_status_changes_rollback_when_history_insert_fails(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id']
            s.db.execute("CREATE TRIGGER fail_report_history BEFORE INSERT ON sponsor_report_events BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.create_sponsor_report(listing,1,'other','Example',actor)
            self.assertEqual(s.sponsor_reports(),[])
            s.db.execute('DROP TRIGGER fail_report_history')
            report=s.create_sponsor_report(listing,1,'other','Example',actor)['id']
            s.db.execute("CREATE TRIGGER fail_report_history BEFORE INSERT ON sponsor_report_events BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.update_sponsor_report(report,1,'reviewing','Note',actor)
            row=s.sponsor_reports()[0];self.assertEqual((row['status'],row['revision']),('new',1));self.assertEqual(len(s.sponsor_report_history(report)),1)
        finally:s.close()

    def test_failed_removal_rolls_back_report_scrubbing(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id']
            report=s.create_sponsor_report(listing,1,'spam','Report text',actor)['id'];s.update_sponsor_report(report,1,'reviewing','Report note',actor)
            s.set_sponsor_archived(listing,True,1,actor)
            s.db.execute("CREATE TRIGGER fail_removal BEFORE INSERT ON sponsor_listing_removals BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.remove_sponsor_listing(listing,2,actor)
            row=s.sponsor_reports()[0];self.assertEqual((row['description'],row['listing_removed']),('Report text',0))
            self.assertEqual(s.sponsor_report_history(report)[0]['note'],'Report note')
            self.assertEqual((s.sponsor_listings()[0]['title'],s.sponsor_listings()[0]['archived']),('Title',1))
        finally:s.close()

    def test_report_rechecked_listing_revision_must_still_be_current_on_save(self):
        from backend.storage import DraftConflict
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('First','Author','other','Original','Demo',actor)['id']
            s.edit_sponsor_listing(listing,1,'Second','Author','other','Changed','Demo',actor)
            with self.assertRaises(DraftConflict):s.create_sponsor_report(listing,1,'spam','Draft',actor)
            self.assertEqual(s.sponsor_reports(),[])
            checked_revision=s.sponsor_listings()[0]['revision'];self.assertEqual(checked_revision,2)
            s.edit_sponsor_listing(listing,2,'Third','Author','other','Changed again','Demo',actor)
            with self.assertRaises(DraftConflict):s.create_sponsor_report(listing,checked_revision,'spam','Draft',actor)
            report=s.create_sponsor_report(listing,3,'spam','Draft',actor)
            self.assertEqual((report['revision'],s.sponsor_reports()[0]['listing_revision']),(1,3))
        finally:s.close()

    def test_both_virtual_feeds_can_follow_the_same_listing_even_after_removal(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');first=s.create_sponsor_listing('One','Author','other','Text','Demo',actor)['id'];second=s.create_sponsor_listing('Two','Author','other','Text','Demo',actor)['id']
            r1=s.create_sponsor_report(first,1,'other','one',actor)['id'];r2=s.create_sponsor_report(second,1,'other','two',actor)['id']
            s.update_sponsor_report(r1,1,'reviewing','note',actor);s.update_sponsor_report(r2,1,'closed','note',actor)
            s.set_sponsor_archived(first,True,1,actor);s.remove_sponsor_listing(first,2,actor)
            listing_events=s.sponsor_moderation_feed(listing_id=first);report_events=s.sponsor_report_feed(listing_id=first)
            self.assertTrue(all(event['listing_id']==first for event in listing_events+report_events));self.assertEqual({e['report_id'] for e in report_events},{r1})
            self.assertTrue(all(event['listing_removed']==1 for event in report_events));self.assertEqual(listing_events[0]['action'],'remove')
            self.assertTrue(all('note' not in event for event in listing_events+report_events))
        finally:s.close()

    def test_upgrade_v26_preserves_reports_and_adds_virtual_appeals(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id']
        s.db.execute('DROP TABLE sponsor_appeal_events');s.db.execute('DROP TABLE sponsor_appeals');s.db.execute('PRAGMA user_version=26');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29);self.assertEqual(s.sponsor_reports()[0]['id'],report);self.assertEqual(s.sponsor_appeals(),[])
            appeal=s.create_sponsor_appeal(report,1,'author','Example',actor);self.assertEqual(appeal['status'],'new');self.assertEqual(len(s.sponsor_appeal_history(appeal['id'])),1)
        finally:s.close()

    def test_appeal_conflict_and_history_failure_are_atomic(self):
        from backend.storage import DraftConflict
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id']
            s.update_sponsor_report(report,1,'reviewing','',actor)
            with self.assertRaises(DraftConflict):s.create_sponsor_appeal(report,1,'author','Example',actor)
            s.db.execute("CREATE TRIGGER fail_appeal_history BEFORE INSERT ON sponsor_appeal_events BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.create_sponsor_appeal(report,2,'author','Example',actor)
            self.assertEqual(s.sponsor_appeals(),[]);s.db.execute('DROP TRIGGER fail_appeal_history')
            appeal=s.create_sponsor_appeal(report,2,'author','Example',actor)['id'];s.db.execute("CREATE TRIGGER fail_appeal_history BEFORE INSERT ON sponsor_appeal_events BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.update_sponsor_appeal(appeal,1,'reviewing','note',actor)
            self.assertEqual((s.sponsor_appeals()[0]['status'],s.sponsor_appeals()[0]['revision']),('new',1));self.assertEqual(len(s.sponsor_appeal_history(appeal)),1)
        finally:s.close()

    def test_appeal_capacity_and_history_limits_do_not_change_report(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id']
            appeal=s.create_sponsor_appeal(report,1,'author','Draft',actor)['id']
            for revision in range(1,100):s.update_sponsor_appeal(appeal,revision,'reviewing' if revision%2 else 'new','',actor)
            with self.assertRaises(ValueError):s.update_sponsor_appeal(appeal,100,'closed','',actor)
            self.assertEqual(len(s.sponsor_appeal_history(appeal)),100)
            for _ in range(199):s.create_sponsor_appeal(report,1,'complainant','Draft',actor)
            with self.assertRaises(ValueError):s.create_sponsor_appeal(report,1,'complainant','Draft',actor)
            self.assertEqual(len(s.sponsor_appeals()),200);self.assertEqual((s.sponsor_reports()[0]['status'],s.sponsor_reports()[0]['revision']),('new',1))
        finally:s.close()

    def test_failed_listing_removal_rolls_back_appeal_text_scrubbing(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Example',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id'];appeal=s.create_sponsor_appeal(report,1,'author','Appeal text',actor)['id']
            s.update_sponsor_appeal(appeal,1,'reviewing','Appeal note',actor);s.set_sponsor_archived(listing,True,1,actor)
            s.db.execute("CREATE TRIGGER fail_appeal_removal BEFORE INSERT ON sponsor_listing_removals BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.remove_sponsor_listing(listing,2,actor)
            self.assertEqual(s.sponsor_appeals()[0]['description'],'Appeal text');self.assertEqual(s.sponsor_appeal_history(appeal)[0]['note'],'Appeal note')
        finally:s.close()

    def test_report_appeal_counts_are_isolated_and_retain_removed_metadata(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');first=s.create_sponsor_listing('One','Author','other','Text','Demo',actor)['id'];second=s.create_sponsor_listing('Two','Author','other','Text','Demo',actor)['id']
            one=s.create_sponsor_report(first,1,'other','Example',actor)['id'];two=s.create_sponsor_report(second,1,'other','Example',actor)['id']
            a=s.create_sponsor_appeal(one,1,'author','One',actor)['id'];b=s.create_sponsor_appeal(one,1,'complainant','Two',actor)['id'];s.create_sponsor_appeal(two,1,'author','Three',actor)
            s.update_sponsor_appeal(a,1,'reviewing','',actor);s.update_sponsor_appeal(b,1,'closed','',actor)
            reports={r['id']:r for r in s.sponsor_reports()};fields=('appeal_new_count','appeal_reviewing_count','appeal_closed_count')
            self.assertEqual(tuple(reports[one][k] for k in fields),(0,1,1));self.assertEqual(tuple(reports[two][k] for k in fields),(1,0,0));self.assertEqual((reports[one]['status'],reports[one]['revision']),('new',1))
            s.set_sponsor_archived(first,True,1,actor);s.remove_sponsor_listing(first,2,actor)
            reports={r['id']:r for r in s.sponsor_reports()};self.assertEqual(reports[one]['listing_removed'],1);self.assertEqual(tuple(reports[one][k] for k in fields),(0,1,1));self.assertEqual(s.sponsor_appeals()[1]['description'],'')
        finally:s.close()

    def test_upgrade_v27_keeps_existing_closed_appeals_with_unknown_outcome(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id'];appeal=s.create_sponsor_appeal(report,1,'author','Draft',actor)['id'];s.update_sponsor_appeal(appeal,1,'closed','old note',actor)
        s.db.execute('DROP TABLE sponsor_appeal_outcomes');s.db.execute('PRAGMA user_version=27');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29);self.assertIsNone(s.sponsor_appeals()[0]['outcome']);self.assertIsNone(s.sponsor_appeal_history(appeal)[0]['outcome']);self.assertEqual(s.sponsor_appeal_history(appeal)[0]['note'],'old note')
        finally:s.close()

    def test_appeal_outcome_is_atomic_independent_and_survives_as_metadata_on_removal(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Report',actor)['id'];appeal=s.create_sponsor_appeal(report,1,'author','Example',actor)['id']
            with self.assertRaises(ValueError):s.update_sponsor_appeal(appeal,1,'reviewing','',actor,'changed')
            with self.assertRaises(ValueError):s.update_sponsor_appeal(appeal,1,'closed','',actor,'invented')
            s.db.execute("CREATE TRIGGER fail_appeal_outcome BEFORE INSERT ON sponsor_appeal_outcomes BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.update_sponsor_appeal(appeal,1,'closed','private',actor,'changed')
            self.assertEqual((s.sponsor_appeals()[0]['status'],s.sponsor_appeals()[0]['revision']),('new',1));self.assertEqual(len(s.sponsor_appeal_history(appeal)),1)
            s.db.execute('DROP TRIGGER fail_appeal_outcome');s.update_sponsor_appeal(appeal,1,'closed','private',actor,'changed')
            self.assertEqual(s.sponsor_appeals()[0]['outcome'],'changed');self.assertEqual(s.sponsor_appeal_history(appeal)[0]['outcome'],'changed')
            self.assertEqual((s.sponsor_reports()[0]['status'],s.sponsor_reports()[0]['revision']),('new',1));self.assertEqual((s.sponsor_listings()[0]['status'],s.sponsor_listings()[0]['revision']),('pending',1))
            s.update_sponsor_appeal(appeal,2,'reviewing','',actor);self.assertIsNone(s.sponsor_appeals()[0]['outcome']);self.assertEqual(s.sponsor_appeal_history(appeal)[1]['outcome'],'changed')
            s.set_sponsor_archived(listing,True,1,actor);s.remove_sponsor_listing(listing,2,actor);history=s.sponsor_appeal_history(appeal)
            self.assertEqual(history[1]['outcome'],'changed');self.assertEqual(history[1]['note'],'');self.assertEqual(s.sponsor_appeals()[0]['description'],'')
        finally:s.close()

    def test_upgrade_v28_preserves_closed_reports_without_inventing_outcomes(self):
        s=Storage(self.path);actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Example',actor)['id'];s.update_sponsor_report(report,1,'closed','old note',actor)
        s.db.execute('DROP TABLE sponsor_report_outcomes');s.db.execute('PRAGMA user_version=28');s.close()
        s=Storage(self.path)
        try:
            self.assertEqual(s.db.execute('PRAGMA user_version').fetchone()[0],29);self.assertIsNone(s.sponsor_reports()[0]['outcome']);self.assertIsNone(s.sponsor_report_history(report)[0]['outcome']);self.assertEqual(s.sponsor_report_history(report)[0]['note'],'old note')
        finally:s.close()

    def test_report_outcome_is_atomic_independent_and_preserved_without_text_on_removal(self):
        s=Storage(self.path)
        try:
            actor=s.create_principal('admin','admin');listing=s.create_sponsor_listing('Title','Author','other','Text','Demo',actor)['id'];report=s.create_sponsor_report(listing,1,'other','Report text',actor)['id']
            with self.assertRaises(ValueError):s.update_sponsor_report(report,1,'reviewing','',actor,'confirmed')
            with self.assertRaises(ValueError):s.update_sponsor_report(report,1,'closed','',actor,'invalid')
            s.db.execute("CREATE TRIGGER fail_report_outcome BEFORE INSERT ON sponsor_report_outcomes BEGIN SELECT RAISE(ABORT,'blocked'); END")
            with self.assertRaises(sqlite3.IntegrityError):s.update_sponsor_report(report,1,'closed','private',actor,'confirmed')
            self.assertEqual((s.sponsor_reports()[0]['status'],s.sponsor_reports()[0]['revision']),('new',1));self.assertEqual(len(s.sponsor_report_history(report)),1)
            s.db.execute('DROP TRIGGER fail_report_outcome');s.update_sponsor_report(report,1,'closed','private',actor,'confirmed')
            self.assertEqual(s.sponsor_reports()[0]['outcome'],'confirmed');self.assertEqual(s.sponsor_report_history(report)[0]['outcome'],'confirmed');self.assertEqual((s.sponsor_listings()[0]['status'],s.sponsor_listings()[0]['revision']),('pending',1))
            s.update_sponsor_report(report,2,'reviewing','',actor);self.assertIsNone(s.sponsor_reports()[0]['outcome']);self.assertEqual(s.sponsor_report_history(report)[1]['outcome'],'confirmed')
            s.set_sponsor_archived(listing,True,1,actor);s.remove_sponsor_listing(listing,2,actor);history=s.sponsor_report_history(report)
            self.assertEqual(history[1]['outcome'],'confirmed');self.assertEqual(history[1]['note'],'');self.assertEqual(s.sponsor_reports()[0]['description'],'')
        finally:s.close()
