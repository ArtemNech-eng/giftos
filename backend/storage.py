"""SQLite storage and transactional virtual matrix operations.

No HTTP endpoints or authentication are provided. Values are virtual whole rubles.
Do not use for real participants, purchases, or payments.
"""
import sqlite3
import hashlib
import json
from contextlib import contextmanager
from datetime import datetime, timezone

class DraftConflict(Exception):
    pass

MATRICES = {
    'start': [300, 400, 900, 2400, 4800, 9600, 19200, 38400, 76800, 153600, 307200, 614400],
    'scale': [35000, 46667, 105000, 280000, 560000, 1120000, 2240000, 4480000, 8960000, 17920000, 35840000, 71680000],
}
SCHEMA = '''
CREATE TABLE IF NOT EXISTS networks (
 id INTEGER PRIMARY KEY, matrix_type TEXT NOT NULL CHECK(matrix_type IN ('start','scale')),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS participants (
 id INTEGER PRIMARY KEY, network_id INTEGER NOT NULL REFERENCES networks(id),
 parent_id INTEGER, name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
 balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0), active_level INTEGER NOT NULL DEFAULT 0 CHECK(active_level BETWEEN 0 AND 12),
 UNIQUE(id, network_id), FOREIGN KEY(parent_id, network_id) REFERENCES participants(id, network_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_root_per_network ON participants(network_id) WHERE parent_id IS NULL;
CREATE INDEX IF NOT EXISTS participants_parent ON participants(network_id,parent_id);
CREATE TABLE IF NOT EXISTS activations (
 id INTEGER PRIMARY KEY, participant_id INTEGER NOT NULL REFERENCES participants(id),
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 12), amount INTEGER NOT NULL CHECK(amount>0),
 created_at TEXT NOT NULL, UNIQUE(participant_id,level)
);
CREATE TABLE IF NOT EXISTS rewards (
 id INTEGER PRIMARY KEY, activation_id INTEGER NOT NULL UNIQUE REFERENCES activations(id),
 recipient_id INTEGER REFERENCES participants(id), amount INTEGER NOT NULL CHECK(amount>0),
 status TEXT NOT NULL CHECK(status IN ('pending','credited','outside')), created_at TEXT NOT NULL,
 CHECK((status='outside' AND recipient_id IS NULL) OR (status IN ('pending','credited') AND recipient_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS rewards_recipient ON rewards(recipient_id,status);
CREATE TABLE IF NOT EXISTS ledger (
 id INTEGER PRIMARY KEY, participant_id INTEGER NOT NULL REFERENCES participants(id),
 kind TEXT NOT NULL CHECK(kind IN ('credit','debit')), amount INTEGER NOT NULL CHECK(amount != 0),
 balance_after INTEGER NOT NULL CHECK(balance_after>=0), activation_id INTEGER NOT NULL REFERENCES activations(id), created_at TEXT NOT NULL,
 CHECK((kind='credit' AND amount>0) OR (kind='debit' AND amount<0))
);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100), description TEXT NOT NULL,
 price INTEGER CHECK(price IS NULL OR price>=0), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS product_assignments (
 network_id INTEGER NOT NULL REFERENCES networks(id), level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 12),
 product_id INTEGER NOT NULL REFERENCES products(id), PRIMARY KEY(network_id,level)
);
CREATE TABLE IF NOT EXISTS participant_events (
 id INTEGER PRIMARY KEY, participant_id INTEGER NOT NULL REFERENCES participants(id),
 kind TEXT NOT NULL CHECK(kind IN ('activation','pending','credit','debit','outside')),
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 12), amount INTEGER NOT NULL,
 balance_after INTEGER NOT NULL CHECK(balance_after>=0), activation_id INTEGER NOT NULL REFERENCES activations(id),
 counterparty_id INTEGER REFERENCES participants(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_participant_id ON participant_events(participant_id,id DESC);
CREATE TABLE IF NOT EXISTS request_idempotency (
 request_key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, response_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS principals (
 id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE CHECK(length(trim(label)) BETWEEN 1 AND 100),
 role TEXT NOT NULL CHECK(role IN ('admin','partner')), enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS principal_memberships (
 principal_id INTEGER NOT NULL REFERENCES principals(id), network_id INTEGER NOT NULL REFERENCES networks(id),
 participant_id INTEGER NOT NULL, PRIMARY KEY(principal_id,network_id), UNIQUE(participant_id),
 FOREIGN KEY(participant_id,network_id) REFERENCES participants(id,network_id)
);
CREATE TABLE IF NOT EXISTS local_imports (
 id INTEGER PRIMARY KEY, source_hash TEXT NOT NULL UNIQUE, archived_matrices_json TEXT NOT NULL, imported_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS imported_networks (
 network_id INTEGER PRIMARY KEY REFERENCES networks(id), import_id INTEGER NOT NULL REFERENCES local_imports(id),
 source_matrix TEXT NOT NULL CHECK(source_matrix IN ('start','scale')),
 UNIQUE(import_id,source_matrix)
);
CREATE TABLE IF NOT EXISTS principal_credentials (
 principal_id INTEGER PRIMARY KEY REFERENCES principals(id), salt BLOB NOT NULL, password_hash BLOB NOT NULL,
 failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempts >= 0), locked_until INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash BLOB PRIMARY KEY, principal_id INTEGER NOT NULL REFERENCES principals(id),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
);
CREATE INDEX IF NOT EXISTS sessions_principal ON sessions(principal_id);
CREATE TABLE IF NOT EXISTS admin_audit_events (
 id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('network_create','invite','product_create','product_update','product_delete','product_assign','product_unassign','participant_rename')),
 network_id INTEGER, participant_id INTEGER, product_id INTEGER, level INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_audit_cursor ON admin_audit_events(id DESC);
CREATE TABLE IF NOT EXISTS product_drafts (
 product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
 body TEXT NOT NULL CHECK(length(trim(body))>0 AND length(body)<=10000),
 revision INTEGER NOT NULL CHECK(revision>0), updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS product_publications (
 product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
 title TEXT NOT NULL, description TEXT NOT NULL, price INTEGER, body TEXT NOT NULL,
 draft_revision INTEGER NOT NULL CHECK(draft_revision>0), revision INTEGER NOT NULL CHECK(revision>0), published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boundary_owner_plans (
 network_id INTEGER NOT NULL REFERENCES networks(id), distance INTEGER NOT NULL CHECK(distance BETWEEN 1 AND 12),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100), active_level INTEGER NOT NULL CHECK(active_level BETWEEN 0 AND 12),
 balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND 1000000000), revision INTEGER NOT NULL CHECK(revision>0), updated_at TEXT NOT NULL,
 PRIMARY KEY(network_id,distance)
);
CREATE TABLE IF NOT EXISTS boundary_owner_plan_audit (
 id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES principals(id), network_id INTEGER NOT NULL REFERENCES networks(id),
 distance INTEGER NOT NULL, revision INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boundary_connections (
 network_id INTEGER PRIMARY KEY REFERENCES networks(id), visible_root_id INTEGER NOT NULL REFERENCES participants(id),
 actor_id INTEGER NOT NULL REFERENCES principals(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boundary_members (
 network_id INTEGER NOT NULL REFERENCES boundary_connections(network_id), distance INTEGER NOT NULL CHECK(distance BETWEEN 1 AND 12),
 participant_id INTEGER NOT NULL UNIQUE REFERENCES participants(id), PRIMARY KEY(network_id,distance)
);
CREATE TABLE IF NOT EXISTS boundary_replay_audit (
 network_id INTEGER PRIMARY KEY REFERENCES boundary_connections(network_id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 event_count INTEGER NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boundary_replay_event_details (
 network_id INTEGER NOT NULL REFERENCES boundary_replay_audit(network_id), sequence INTEGER NOT NULL,
 activation_id INTEGER NOT NULL REFERENCES activations(id), source_participant_id INTEGER NOT NULL REFERENCES participants(id),
 owner_participant_id INTEGER NOT NULL REFERENCES participants(id), owner_distance INTEGER NOT NULL CHECK(owner_distance BETWEEN 1 AND 12),
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 12), amount INTEGER NOT NULL CHECK(amount>0),
 processing_status TEXT NOT NULL CHECK(processing_status IN ('credited','pending')), PRIMARY KEY(network_id,sequence)
);
CREATE TABLE IF NOT EXISTS boundary_replay_owner_details (
 network_id INTEGER NOT NULL REFERENCES boundary_replay_audit(network_id), distance INTEGER NOT NULL CHECK(distance BETWEEN 1 AND 12),
 owner_participant_id INTEGER NOT NULL REFERENCES participants(id), initial_level INTEGER NOT NULL, final_level INTEGER NOT NULL,
 initial_balance INTEGER NOT NULL, final_balance INTEGER NOT NULL, final_pending INTEGER NOT NULL,
 PRIMARY KEY(network_id,distance)
);
CREATE TABLE IF NOT EXISTS boundary_replay_import_audit (
 network_id INTEGER PRIMARY KEY REFERENCES boundary_replay_audit(network_id), source_hash TEXT NOT NULL,
 accepted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS virtual_activation_products (
 activation_id INTEGER PRIMARY KEY REFERENCES activations(id), status TEXT NOT NULL CHECK(status IN ('unassigned','unpublished','published')),
 product_id INTEGER, product_title TEXT, product_price INTEGER, publication_revision INTEGER,
 CHECK((status='unassigned' AND product_id IS NULL AND product_title IS NULL AND product_price IS NULL AND publication_revision IS NULL)
    OR (status='unpublished' AND product_id IS NOT NULL AND product_title IS NOT NULL AND publication_revision IS NULL)
    OR (status='published' AND product_id IS NOT NULL AND product_title IS NOT NULL AND publication_revision IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS product_publication_versions (
 id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL CHECK(revision>0), title TEXT NOT NULL, description TEXT NOT NULL, price INTEGER,
 body TEXT NOT NULL, draft_revision INTEGER NOT NULL, published_at TEXT NOT NULL, UNIQUE(product_id,revision)
);
INSERT OR IGNORE INTO product_publication_versions(product_id,revision,title,description,price,body,draft_revision,published_at)
 SELECT product_id,revision,title,description,price,body,draft_revision,published_at FROM product_publications;
CREATE TABLE IF NOT EXISTS virtual_activation_publication_refs (
 activation_id INTEGER PRIMARY KEY REFERENCES virtual_activation_products(activation_id) ON DELETE CASCADE,
 version_id INTEGER NOT NULL REFERENCES product_publication_versions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS product_publication_withdrawals (
 product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
 publication_revision INTEGER NOT NULL CHECK(publication_revision>0), withdrawn_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS participant_name_versions (
 participant_id INTEGER PRIMARY KEY REFERENCES participants(id), revision INTEGER NOT NULL CHECK(revision>0)
);
CREATE TABLE IF NOT EXISTS sponsor_listings (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, category TEXT NOT NULL,
 description TEXT NOT NULL, contact TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
 revision INTEGER NOT NULL CHECK(revision>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_moderation_audit (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive','remove','link','unlink')), revision INTEGER NOT NULL, created_at TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500)
);
CREATE TABLE IF NOT EXISTS sponsor_listing_versions (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id),
 revision INTEGER NOT NULL CHECK(revision>0), title TEXT NOT NULL, author TEXT NOT NULL, category TEXT NOT NULL,
 description TEXT NOT NULL, contact TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('create','edit','migration')),
 actor_id INTEGER REFERENCES principals(id), captured_at TEXT NOT NULL, UNIQUE(listing_id,revision)
);
CREATE TABLE IF NOT EXISTS sponsor_listing_archives (
 listing_id INTEGER PRIMARY KEY REFERENCES sponsor_listings(id), archived_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_listing_removals (
 listing_id INTEGER PRIMARY KEY REFERENCES sponsor_listings(id), removed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_participant_links (
 listing_id INTEGER PRIMARY KEY REFERENCES sponsor_listings(id), network_id INTEGER NOT NULL REFERENCES networks(id),
 participant_id INTEGER NOT NULL, FOREIGN KEY(participant_id,network_id) REFERENCES participants(id,network_id)
);
CREATE TABLE IF NOT EXISTS sponsor_reports (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), listing_revision INTEGER NOT NULL CHECK(listing_revision>0),
 category TEXT NOT NULL CHECK(category IN ('misleading','spam','unsafe','other')),
 description TEXT NOT NULL CHECK(length(description)<=1000), status TEXT NOT NULL CHECK(status IN ('new','reviewing','closed')),
 revision INTEGER NOT NULL CHECK(revision>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_report_events (
 id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES sponsor_reports(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 status TEXT NOT NULL CHECK(status IN ('new','reviewing','closed')), revision INTEGER NOT NULL CHECK(revision>0),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_appeals (
 id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES sponsor_reports(id), report_revision INTEGER NOT NULL CHECK(report_revision>0),
 party TEXT NOT NULL CHECK(party IN ('complainant','author')), description TEXT NOT NULL CHECK(length(description)<=1000),
 status TEXT NOT NULL CHECK(status IN ('new','reviewing','closed')), revision INTEGER NOT NULL CHECK(revision>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_appeal_events (
 id INTEGER PRIMARY KEY, appeal_id INTEGER NOT NULL REFERENCES sponsor_appeals(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 status TEXT NOT NULL CHECK(status IN ('new','reviewing','closed')), revision INTEGER NOT NULL CHECK(revision>0),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_appeal_outcomes (
 event_id INTEGER PRIMARY KEY REFERENCES sponsor_appeal_events(id),
 outcome TEXT NOT NULL CHECK(outcome IN ('upheld','changed'))
);
CREATE TABLE IF NOT EXISTS sponsor_report_outcomes (
 event_id INTEGER PRIMARY KEY REFERENCES sponsor_report_events(id),
 outcome TEXT NOT NULL CHECK(outcome IN ('confirmed','not_confirmed'))
);
PRAGMA user_version=29;
'''

AUDIT_RENAME_MIGRATION = """
DROP INDEX IF EXISTS admin_audit_cursor;
ALTER TABLE admin_audit_events RENAME TO admin_audit_events_before_rename;
CREATE TABLE admin_audit_events (
 id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('network_create','invite','product_create','product_update','product_delete','product_assign','product_unassign','participant_rename')),
 network_id INTEGER, participant_id INTEGER, product_id INTEGER, level INTEGER, created_at TEXT NOT NULL
);
INSERT INTO admin_audit_events(id,actor_id,action,network_id,participant_id,product_id,level,created_at)
 SELECT id,actor_id,action,network_id,participant_id,product_id,level,created_at FROM admin_audit_events_before_rename;
DROP TABLE admin_audit_events_before_rename;
CREATE INDEX admin_audit_cursor ON admin_audit_events(id DESC);
"""


SPONSOR_EDIT_MIGRATION = """
ALTER TABLE sponsor_moderation_audit RENAME TO sponsor_moderation_audit_before_edit;
CREATE TABLE sponsor_moderation_audit (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit')), revision INTEGER NOT NULL, created_at TEXT NOT NULL
);
INSERT INTO sponsor_moderation_audit(id,listing_id,actor_id,action,revision,created_at)
 SELECT id,listing_id,actor_id,action,revision,created_at FROM sponsor_moderation_audit_before_edit;
DROP TABLE sponsor_moderation_audit_before_edit;
"""


# Only the state present at migration is known; earlier content is never invented.
SPONSOR_BASELINE_MIGRATION = """
INSERT OR IGNORE INTO sponsor_listing_versions(listing_id,revision,title,author,category,description,contact,source,actor_id,captured_at)
 SELECT id,revision,title,author,category,description,contact,'migration',NULL,updated_at FROM sponsor_listings;
"""


SPONSOR_ARCHIVE_MIGRATION = """
ALTER TABLE sponsor_moderation_audit RENAME TO sponsor_moderation_audit_before_archive;
CREATE TABLE sponsor_moderation_audit (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive')), revision INTEGER NOT NULL, created_at TEXT NOT NULL
);
INSERT INTO sponsor_moderation_audit(id,listing_id,actor_id,action,revision,created_at)
 SELECT id,listing_id,actor_id,action,revision,created_at FROM sponsor_moderation_audit_before_archive;
DROP TABLE sponsor_moderation_audit_before_archive;
"""


SPONSOR_REMOVE_MIGRATION = """
ALTER TABLE sponsor_moderation_audit RENAME TO sponsor_moderation_audit_before_remove;
CREATE TABLE sponsor_moderation_audit (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive','remove')), revision INTEGER NOT NULL, created_at TEXT NOT NULL
);
INSERT INTO sponsor_moderation_audit(id,listing_id,actor_id,action,revision,created_at)
 SELECT id,listing_id,actor_id,action,revision,created_at FROM sponsor_moderation_audit_before_remove;
DROP TABLE sponsor_moderation_audit_before_remove;
"""

SPONSOR_NOTE_MIGRATION = "ALTER TABLE sponsor_moderation_audit ADD COLUMN note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500);"


SPONSOR_LINK_MIGRATION = """
ALTER TABLE sponsor_moderation_audit RENAME TO sponsor_moderation_audit_before_link;
CREATE TABLE sponsor_moderation_audit (
 id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES sponsor_listings(id), actor_id INTEGER NOT NULL REFERENCES principals(id),
 action TEXT NOT NULL CHECK(action IN ('create','approve','reject','return','edit','archive','unarchive','remove','link','unlink')),
 revision INTEGER NOT NULL, created_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500)
);
INSERT INTO sponsor_moderation_audit(id,listing_id,actor_id,action,revision,created_at,note)
 SELECT id,listing_id,actor_id,action,revision,created_at,note FROM sponsor_moderation_audit_before_link;
DROP TABLE sponsor_moderation_audit_before_link;
"""

def now():
    return datetime.now(timezone.utc).isoformat()

class Storage:
    def __init__(self, path):
        self.capture_activation_products=True
        self.db = sqlite3.connect(path, timeout=10, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        try:
            self.db.execute('PRAGMA foreign_keys=ON')
            version=self.db.execute('PRAGMA user_version').fetchone()[0]
            if version > 29:raise ValueError('Database version is newer than this application')
            if version == 0:
                # Never silently initialize a different application's database.
                populated=self.db.execute("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").fetchone()
                if populated:raise ValueError('Unrecognized database; refusing initialization')
            if version < 29:
                # Schema changes and the version bump are one atomic transaction.
                self.db.executescript('BEGIN IMMEDIATE;\n'+SCHEMA+('\n'+AUDIT_RENAME_MIGRATION if version and version < 18 else '')+('\n'+SPONSOR_EDIT_MIGRATION if version == 19 else '')+('\n'+SPONSOR_ARCHIVE_MIGRATION if version in (19,20,21) else '')+('\n'+SPONSOR_REMOVE_MIGRATION if version in (19,20,21,22) else '')+('\n'+SPONSOR_NOTE_MIGRATION if 19<=version<=23 else '')+('\n'+SPONSOR_LINK_MIGRATION if 19<=version<=24 else '')+('\n'+SPONSOR_BASELINE_MIGRATION if version and version < 21 else '')+'\nCOMMIT;')
        except BaseException:
            if self.db.in_transaction:self.db.rollback()
            self.db.close()
            raise

    def close(self):
        self.db.close()

    @contextmanager
    def transaction(self):
        # API idempotency wraps domain operations in an outer transaction.
        nested=self.db.in_transaction
        if nested:self.db.execute('SAVEPOINT nested_operation')
        else:self.db.execute('BEGIN IMMEDIATE')
        try:
            yield
        except BaseException:
            if nested:
                self.db.execute('ROLLBACK TO nested_operation')
                self.db.execute('RELEASE nested_operation')
            else:self.db.rollback()
            raise
        else:
            if nested:self.db.execute('RELEASE nested_operation')
            else:self.db.commit()

    @contextmanager
    def suspend_activation_product_capture(self):
        previous=self.capture_activation_products;self.capture_activation_products=False
        try:yield
        finally:self.capture_activation_products=previous

    def execute_once(self, key, request_hash, action):
        """Persist a request result atomically with its changes to make retries safe."""
        with self.transaction():
            row=self.db.execute('SELECT request_hash,response_json FROM request_idempotency WHERE request_key=?',(key,)).fetchone()
            if row:
                if row['request_hash']!=request_hash:raise ValueError('Idempotency key already used for a different request')
                return json.loads(row['response_json']),True
            result=action()
            self.db.execute('INSERT INTO request_idempotency(request_key,request_hash,response_json,created_at) VALUES(?,?,?,?)',
                            (key,request_hash,json.dumps(result,ensure_ascii=False),now()))
            return result,False

    def sponsor_listings(self):
        return [dict(row) for row in self.db.execute("""SELECT s.id,s.title,s.author,s.category,s.description,s.contact,s.status,s.revision,s.created_at,s.updated_at,
            EXISTS(SELECT 1 FROM sponsor_listing_archives a WHERE a.listing_id=s.id) AS archived,
            l.network_id AS linked_network_id,l.participant_id AS linked_participant_id,n.title AS linked_network_title,p.name AS linked_participant_name,
            COALESCE(reports.new_count,0) AS report_new_count,COALESCE(reports.reviewing_count,0) AS report_reviewing_count,COALESCE(reports.closed_count,0) AS report_closed_count
            FROM sponsor_listings s
            LEFT JOIN (SELECT listing_id,SUM(status='new') AS new_count,SUM(status='reviewing') AS reviewing_count,SUM(status='closed') AS closed_count
                       FROM sponsor_reports GROUP BY listing_id) reports ON reports.listing_id=s.id
            LEFT JOIN sponsor_participant_links l ON l.listing_id=s.id
            LEFT JOIN networks n ON n.id=l.network_id LEFT JOIN participants p ON p.id=l.participant_id AND p.network_id=l.network_id
            WHERE NOT EXISTS(SELECT 1 FROM sponsor_listing_removals r WHERE r.listing_id=s.id) ORDER BY s.id DESC LIMIT 200""")]

    def sponsor_reports(self):
        return [dict(row) for row in self.db.execute("""SELECT r.id,r.listing_id,r.listing_revision,s.title AS listing_title,r.category,r.description,r.status,r.revision,r.created_at,r.updated_at,
          EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS listing_removed,
          CASE WHEN EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) THEN NULL ELSE s.revision END AS listing_current_revision,
          CASE WHEN EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) THEN NULL ELSE EXISTS(SELECT 1 FROM sponsor_listing_archives a WHERE a.listing_id=r.listing_id) END AS listing_archived,
          COALESCE(appeals.new_count,0) AS appeal_new_count,COALESCE(appeals.reviewing_count,0) AS appeal_reviewing_count,COALESCE(appeals.closed_count,0) AS appeal_closed_count,
          (SELECT o.outcome FROM sponsor_report_events e JOIN sponsor_report_outcomes o ON o.event_id=e.id WHERE e.report_id=r.id AND e.revision=r.revision LIMIT 1) AS outcome
          FROM sponsor_reports r JOIN sponsor_listings s ON s.id=r.listing_id
          LEFT JOIN (SELECT report_id,SUM(status='new') AS new_count,SUM(status='reviewing') AS reviewing_count,SUM(status='closed') AS closed_count FROM sponsor_appeals GROUP BY report_id) appeals ON appeals.report_id=r.id
          ORDER BY r.id DESC LIMIT 200""")]

    def sponsor_appeals(self):
        return [dict(row) for row in self.db.execute("""SELECT a.id,a.report_id,a.report_revision,a.party,a.description,a.status,a.revision,a.created_at,a.updated_at,
            r.listing_id,r.revision AS current_report_revision,r.status AS current_report_status,
            (SELECT o.outcome FROM sponsor_appeal_events e JOIN sponsor_appeal_outcomes o ON o.event_id=e.id WHERE e.appeal_id=a.id AND e.revision=a.revision LIMIT 1) AS outcome,
            EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS listing_removed
            FROM sponsor_appeals a JOIN sponsor_reports r ON r.id=a.report_id ORDER BY a.id DESC LIMIT 200""")]

    def sponsor_appeal_feed(self, before_id=None, limit=21, listing_id=None, report_id=None, appeal_id=None, status=None):
        """Administrative metadata timeline; appeal texts and notes are excluded."""
        if any(value is not None and (type(value) is not int or value<1) for value in (before_id,listing_id,report_id,appeal_id)) or (status is not None and status not in ('new','reviewing','closed')) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid history request')
        sql="""SELECT e.id,e.appeal_id,a.report_id,r.listing_id,e.status,e.revision,e.created_at,p.label AS actor,
            EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS listing_removed
            FROM sponsor_appeal_events e JOIN sponsor_appeals a ON a.id=e.appeal_id
            JOIN sponsor_reports r ON r.id=a.report_id JOIN principals p ON p.id=e.actor_id""";args=[];conditions=[]
        if before_id is not None:conditions.append('e.id<?');args.append(before_id)
        if listing_id is not None:conditions.append('r.listing_id=?');args.append(listing_id)
        if report_id is not None:conditions.append('a.report_id=?');args.append(report_id)
        if appeal_id is not None:conditions.append('e.appeal_id=?');args.append(appeal_id)
        if status is not None:conditions.append('e.status=?');args.append(status)
        if conditions:sql+=' WHERE '+' AND '.join(conditions)
        sql+=' ORDER BY e.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_appeal_history(self, appeal_id):
        if type(appeal_id) is not int or appeal_id<1:raise ValueError('Invalid appeal')
        if self.db.execute('SELECT 1 FROM sponsor_appeals WHERE id=?',(appeal_id,)).fetchone() is None:raise ValueError('Appeal not found')
        return [dict(row) for row in self.db.execute("""SELECT e.id,e.status,e.revision,e.note,e.created_at,p.label AS actor,o.outcome
            FROM sponsor_appeal_events e JOIN principals p ON p.id=e.actor_id LEFT JOIN sponsor_appeal_outcomes o ON o.event_id=e.id WHERE e.appeal_id=? ORDER BY e.id DESC LIMIT 100""",(appeal_id,))]

    def create_sponsor_appeal(self, report_id, report_revision, party, description, actor_id):
        if type(report_id) is not int or report_id<1 or type(report_revision) is not int or report_revision<1 or party not in ('complainant','author') or not isinstance(description,str) or not 1<=len(description.strip())<=1000:raise ValueError('Invalid appeal')
        with self.transaction():
            if self.db.execute('SELECT COUNT(*) FROM sponsor_appeals').fetchone()[0]>=200:raise ValueError('Appeal limit reached')
            row=self.db.execute('SELECT r.revision,EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS removed FROM sponsor_reports r WHERE r.id=?',(report_id,)).fetchone()
            if row is None or row['removed']:raise ValueError('Report unavailable')
            if row['revision']!=report_revision:raise DraftConflict('Report changed')
            stamp=now();appeal=self.db.execute("INSERT INTO sponsor_appeals(report_id,report_revision,party,description,status,revision,created_at,updated_at) VALUES(?,?,?,?,'new',1,?,?)",(report_id,report_revision,party,description.strip(),stamp,stamp)).lastrowid
            self.db.execute("INSERT INTO sponsor_appeal_events(appeal_id,actor_id,status,revision,note,created_at) VALUES(?,?,'new',1,'',?)",(appeal,actor_id,stamp))
            return {'id':appeal,'revision':1,'status':'new'}

    def update_sponsor_appeal(self, appeal_id, expected_revision, status, note, actor_id, outcome=None):
        if type(appeal_id) is not int or appeal_id<1 or type(expected_revision) is not int or expected_revision<1 or status not in ('new','reviewing','closed') or not isinstance(note,str) or len(note.strip())>500:raise ValueError('Invalid appeal update')
        if outcome is not None and (not isinstance(outcome,str) or outcome not in ('upheld','changed') or status!='closed'):raise ValueError('Invalid appeal outcome')
        with self.transaction():
            row=self.db.execute("""SELECT a.status,a.revision,EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS removed
                FROM sponsor_appeals a JOIN sponsor_reports r ON r.id=a.report_id WHERE a.id=?""",(appeal_id,)).fetchone()
            if row is None:raise ValueError('Appeal not found')
            if row['revision']!=expected_revision:raise DraftConflict('Appeal changed')
            if row['removed']:raise ValueError('Listing removed')
            if row['status']==status:raise ValueError('Status unchanged')
            if expected_revision>=100:raise ValueError('Appeal history limit reached')
            revision=expected_revision+1;stamp=now()
            self.db.execute('UPDATE sponsor_appeals SET status=?,revision=?,updated_at=? WHERE id=?',(status,revision,stamp,appeal_id))
            event=self.db.execute('INSERT INTO sponsor_appeal_events(appeal_id,actor_id,status,revision,note,created_at) VALUES(?,?,?,?,?,?)',(appeal_id,actor_id,status,revision,note.strip(),stamp)).lastrowid
            if outcome is not None:self.db.execute('INSERT INTO sponsor_appeal_outcomes(event_id,outcome) VALUES(?,?)',(event,outcome))
            return {'id':appeal_id,'revision':revision,'status':status,'outcome':outcome}

    def sponsor_report_feed(self, before_id=None, limit=21, listing_id=None, report_id=None, status=None):
        """Metadata-only timeline; descriptions and notes are intentionally omitted."""
        ids=(before_id,listing_id,report_id)
        if any(value is not None and (type(value) is not int or value<1) for value in ids) or (status is not None and status not in ('new','reviewing','closed')) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid history request')
        sql="""SELECT e.id,e.report_id,r.listing_id,e.status,e.revision,e.created_at,p.label AS actor,
               EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS listing_removed
               FROM sponsor_report_events e JOIN sponsor_reports r ON r.id=e.report_id JOIN principals p ON p.id=e.actor_id""";args=[];conditions=[]
        if before_id is not None:conditions.append('e.id<?');args.append(before_id)
        if listing_id is not None:conditions.append('r.listing_id=?');args.append(listing_id)
        if report_id is not None:conditions.append('e.report_id=?');args.append(report_id)
        if status is not None:conditions.append('e.status=?');args.append(status)
        if conditions:sql+=' WHERE '+' AND '.join(conditions)
        sql+=' ORDER BY e.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_report_history(self, report_id):
        if type(report_id) is not int or report_id<1:raise ValueError('Invalid report')
        if self.db.execute('SELECT 1 FROM sponsor_reports WHERE id=?',(report_id,)).fetchone() is None:raise ValueError('Report not found')
        return [dict(row) for row in self.db.execute("""SELECT e.id,e.status,e.revision,e.note,e.created_at,p.label AS actor,o.outcome
          FROM sponsor_report_events e JOIN principals p ON p.id=e.actor_id LEFT JOIN sponsor_report_outcomes o ON o.event_id=e.id WHERE e.report_id=? ORDER BY e.id DESC LIMIT 100""",(report_id,))]

    def create_sponsor_report(self, listing_id, listing_revision, category, description, actor_id):
        if type(listing_id) is not int or listing_id<1 or type(listing_revision) is not int or listing_revision<1 or category not in ('misleading','spam','unsafe','other') or not isinstance(description,str) or not 1<=len(description.strip())<=1000:raise ValueError('Invalid report')
        with self.transaction():
            if self.db.execute('SELECT COUNT(*) FROM sponsor_reports').fetchone()[0]>=200:raise ValueError('Report limit reached')
            listing=self.db.execute('SELECT s.revision FROM sponsor_listings s WHERE s.id=? AND NOT EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=s.id)',(listing_id,)).fetchone()
            if listing is None:raise ValueError('Listing unavailable')
            if listing['revision']!=listing_revision:raise DraftConflict('Listing changed')
            stamp=now();report=self.db.execute("INSERT INTO sponsor_reports(listing_id,listing_revision,category,description,status,revision,created_at,updated_at) VALUES(?,?,?,?,'new',1,?,?)",(listing_id,listing_revision,category,description.strip(),stamp,stamp)).lastrowid
            self.db.execute("INSERT INTO sponsor_report_events(report_id,actor_id,status,revision,note,created_at) VALUES(?,?,'new',1,'',?)",(report,actor_id,stamp))
            return {'id':report,'revision':1,'status':'new'}

    def update_sponsor_report(self, report_id, expected_revision, status, note, actor_id, outcome=None):
        if type(report_id) is not int or report_id<1 or type(expected_revision) is not int or expected_revision<1 or status not in ('new','reviewing','closed') or not isinstance(note,str) or len(note.strip())>500:raise ValueError('Invalid report update')
        if outcome is not None and (not isinstance(outcome,str) or outcome not in ('confirmed','not_confirmed') or status!='closed'):raise ValueError('Invalid report outcome')
        with self.transaction():
            row=self.db.execute('SELECT r.status,r.revision,EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=r.listing_id) AS removed FROM sponsor_reports r WHERE r.id=?',(report_id,)).fetchone()
            if row is None:raise ValueError('Report not found')
            if row['revision']!=expected_revision:raise DraftConflict('Report changed')
            if row['removed']:raise ValueError('Listing removed')
            if row['status']==status:raise ValueError('Status unchanged')
            if expected_revision>=100:raise ValueError('Report history limit reached')
            revision=expected_revision+1;stamp=now()
            self.db.execute('UPDATE sponsor_reports SET status=?,revision=?,updated_at=? WHERE id=?',(status,revision,stamp,report_id))
            event=self.db.execute('INSERT INTO sponsor_report_events(report_id,actor_id,status,revision,note,created_at) VALUES(?,?,?,?,?,?)',(report_id,actor_id,status,revision,note.strip(),stamp)).lastrowid
            if outcome is not None:self.db.execute('INSERT INTO sponsor_report_outcomes(event_id,outcome) VALUES(?,?)',(event,outcome))
            return {'id':report_id,'revision':revision,'status':status,'outcome':outcome}

    def sponsor_first_level_preview(self, listing_id):
        """Read-only virtual snapshot; does not establish identity, payment or eligibility."""
        if type(listing_id) is not int or listing_id<1:raise ValueError('Invalid listing')
        row=self.db.execute("""SELECT s.id,s.revision,s.status,
            EXISTS(SELECT 1 FROM sponsor_listing_archives a WHERE a.listing_id=s.id) AS archived,
            l.network_id,l.participant_id,n.title AS network_title,n.matrix_type,p.name AS participant_name,p.active_level,
            CASE WHEN p.id IS NULL THEN NULL ELSE EXISTS(SELECT 1 FROM activations a WHERE a.participant_id=p.id AND a.level=1) END AS has_activation_record,
            CASE WHEN p.id IS NULL THEN NULL ELSE EXISTS(SELECT 1 FROM imported_networks i WHERE i.network_id=p.network_id) END AS reconstructed,
            CASE WHEN p.id IS NULL THEN NULL ELSE p.id=COALESCE((SELECT visible_root_id FROM boundary_connections b WHERE b.network_id=p.network_id),(SELECT id FROM participants r WHERE r.network_id=p.network_id AND r.parent_id IS NULL)) END AS visible_root
            FROM sponsor_listings s LEFT JOIN sponsor_participant_links l ON l.listing_id=s.id
            LEFT JOIN networks n ON n.id=l.network_id LEFT JOIN participants p ON p.id=l.participant_id AND p.network_id=l.network_id
            WHERE s.id=? AND NOT EXISTS(SELECT 1 FROM sponsor_listing_removals d WHERE d.listing_id=s.id)""",(listing_id,)).fetchone()
        if row is None:raise ValueError('Listing not found')
        result=dict(row)
        result['linked']=result['participant_id'] is not None
        if result['linked'] and result['active_level'] is None:raise ValueError('Linked participant missing')
        result['first_level_open']=None if not result['linked'] else result['active_level']>=1
        return result

    def sponsor_removal_history(self, before_id=None, limit=21):
        if (before_id is not None and (type(before_id) is not int or before_id<1)) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid history request')
        sql="""SELECT a.id,a.listing_id,a.created_at,p.label AS actor FROM sponsor_moderation_audit a
               JOIN sponsor_listing_removals r ON r.listing_id=a.listing_id
               JOIN principals p ON p.id=a.actor_id WHERE a.action='remove'""";args=[]
        if before_id is not None:sql+=' AND a.id<?';args.append(before_id)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_moderation_feed(self, before_id=None, limit=21, listing_id=None, action=None):
        """Admin-only caller: a metadata feed, not a copy of listing text or notes."""
        actions=('create','approve','reject','return','edit','archive','unarchive','remove','link','unlink')
        if (before_id is not None and (type(before_id) is not int or before_id<1)) or (listing_id is not None and (type(listing_id) is not int or listing_id<1)) or (action is not None and action not in actions) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid history request')
        sql="""SELECT a.id,a.listing_id,a.action,a.revision,a.created_at,p.label AS actor
               FROM sponsor_moderation_audit a JOIN principals p ON p.id=a.actor_id""";args=[];conditions=[]
        if before_id is not None:conditions.append('a.id<?');args.append(before_id)
        if listing_id is not None:conditions.append('a.listing_id=?');args.append(listing_id)
        if action is not None:conditions.append('a.action=?');args.append(action)
        if conditions:sql+=' WHERE '+' AND '.join(conditions)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_moderation_history(self, listing_id, before_id=None, limit=21):
        if type(listing_id) is not int or listing_id<1 or (before_id is not None and (type(before_id) is not int or before_id<1)) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid history request')
        if self.db.execute('SELECT 1 FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone() is None:raise ValueError('Listing not found')
        sql="""SELECT a.id,a.action,a.revision,a.created_at,a.note,p.label AS actor
               FROM sponsor_moderation_audit a JOIN principals p ON p.id=a.actor_id WHERE a.listing_id=?"""
        args=[listing_id]
        if before_id is not None:sql+=' AND a.id<?';args.append(before_id)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_version_history(self, listing_id, before_revision=None, limit=21):
        if type(listing_id) is not int or listing_id<1 or (before_revision is not None and (type(before_revision) is not int or before_revision<1)) or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid request')
        if self.db.execute('SELECT 1 FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone() is None:raise ValueError('Listing not found')
        sql="""SELECT v.revision,v.source,v.captured_at,p.label AS actor FROM sponsor_listing_versions v
               LEFT JOIN principals p ON p.id=v.actor_id WHERE v.listing_id=?""";args=[listing_id]
        if before_revision is not None:sql+=' AND v.revision<?';args.append(before_revision)
        sql+=' ORDER BY v.revision DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def sponsor_version(self, listing_id, revision):
        if type(listing_id) is not int or listing_id<1 or type(revision) is not int or revision<1:raise ValueError('Invalid request')
        row=self.db.execute("""SELECT v.revision,v.title,v.author,v.category,v.description,v.contact,v.source,v.captured_at,p.label AS actor
            FROM sponsor_listing_versions v LEFT JOIN principals p ON p.id=v.actor_id WHERE v.listing_id=? AND v.revision=?""",(listing_id,revision)).fetchone()
        if row is None:raise ValueError('Version not found')
        return dict(row)

    def create_sponsor_listing(self, title, author, category, description, contact, actor_id):
        limits=((title,100),(author,100),(description,1200),(contact,200))
        if any(not isinstance(value,str) or not value.strip() or len(value.strip())>limit for value,limit in limits):raise ValueError('Invalid listing')
        if category not in ('coaching','education','wellbeing','events','other'):raise ValueError('Invalid category')
        with self.transaction():
            if self.db.execute('SELECT COUNT(*) FROM sponsor_listings s WHERE NOT EXISTS(SELECT 1 FROM sponsor_listing_removals r WHERE r.listing_id=s.id)').fetchone()[0]>=200:raise ValueError('Listing limit reached')
            timestamp=now()
            listing=self.db.execute("INSERT INTO sponsor_listings(title,author,category,description,contact,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,'pending',1,?,?)",(title.strip(),author.strip(),category,description.strip(),contact.strip(),timestamp,timestamp)).lastrowid
            self.db.execute("INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at) VALUES(?,?,'create',1,?)",(listing,actor_id,timestamp))
            self.db.execute("INSERT INTO sponsor_listing_versions(listing_id,revision,title,author,category,description,contact,source,actor_id,captured_at) VALUES(?,1,?,?,?,?,?,'create',?,?)",(listing,title.strip(),author.strip(),category,description.strip(),contact.strip(),actor_id,timestamp))
            return {'id':listing,'revision':1}

    def edit_sponsor_listing(self, listing_id, expected_revision, title, author, category, description, contact, actor_id):
        if type(listing_id) is not int or listing_id<1 or type(expected_revision) is not int or expected_revision<1:raise ValueError('Invalid listing')
        limits=((title,100),(author,100),(description,1200),(contact,200))
        if any(not isinstance(value,str) or not value.strip() or len(value.strip())>limit for value,limit in limits):raise ValueError('Invalid listing')
        if category not in ('coaching','education','wellbeing','events','other'):raise ValueError('Invalid category')
        values=(title.strip(),author.strip(),category,description.strip(),contact.strip())
        with self.transaction():
            row=self.db.execute('SELECT title,author,category,description,contact,status,revision FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone()
            if row is None:raise ValueError('Listing not found')
            if row['revision']!=expected_revision:raise DraftConflict('Listing changed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_removals WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing removed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing archived')
            if tuple(row[key] for key in ('title','author','category','description','contact'))==values:raise ValueError('Listing unchanged')
            revision=expected_revision+1;timestamp=now()
            self.db.execute("UPDATE sponsor_listings SET title=?,author=?,category=?,description=?,contact=?,status='pending',revision=?,updated_at=? WHERE id=?",(*values,revision,timestamp,listing_id))
            self.db.execute("INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at) VALUES(?,?,'edit',?,?)",(listing_id,actor_id,revision,timestamp))
            self.db.execute("INSERT INTO sponsor_listing_versions(listing_id,revision,title,author,category,description,contact,source,actor_id,captured_at) VALUES(?,?,?,?,?,?,?,'edit',?,?)",(listing_id,revision,*values,actor_id,timestamp))
            return {'id':listing_id,'status':'pending','revision':revision}

    def moderate_sponsor_listing(self, listing_id, status, expected_revision, actor_id, note=''):
        if type(listing_id) is not int or listing_id<1 or type(expected_revision) is not int or expected_revision<1 or status not in ('pending','approved','rejected'):raise ValueError('Invalid moderation')
        if not isinstance(note,str) or len(note.strip())>500:raise ValueError('Invalid moderation note')
        with self.transaction():
            row=self.db.execute('SELECT status,revision FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone()
            if row is None:raise ValueError('Listing not found')
            if row['revision']!=expected_revision:raise DraftConflict('Listing changed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_removals WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing removed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing archived')
            if row['status']==status:raise ValueError('Status unchanged')
            revision=expected_revision+1;timestamp=now()
            self.db.execute('UPDATE sponsor_listings SET status=?,revision=?,updated_at=? WHERE id=?',(status,revision,timestamp,listing_id))
            self.db.execute('INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at,note) VALUES(?,?,?,?,?,?)',(listing_id,actor_id,{'pending':'return','approved':'approve','rejected':'reject'}[status],revision,timestamp,note.strip()))
            return {'id':listing_id,'status':status,'revision':revision}

    def set_sponsor_archived(self, listing_id, archived, expected_revision, actor_id):
        if type(listing_id) is not int or listing_id<1 or type(expected_revision) is not int or expected_revision<1 or type(archived) is not bool:raise ValueError('Invalid archive request')
        with self.transaction():
            row=self.db.execute('SELECT revision FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone()
            if row is None:raise ValueError('Listing not found')
            if row['revision']!=expected_revision:raise DraftConflict('Listing changed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_removals WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing removed')
            was_archived=bool(self.db.execute('SELECT 1 FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,)).fetchone())
            if was_archived==archived:raise ValueError('Archive status unchanged')
            timestamp=now();revision=expected_revision+1
            if archived:self.db.execute('INSERT INTO sponsor_listing_archives(listing_id,archived_at) VALUES(?,?)',(listing_id,timestamp))
            else:self.db.execute('DELETE FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,))
            # A restored item must be reviewed again, even if formerly approved.
            if archived:self.db.execute('UPDATE sponsor_listings SET revision=?,updated_at=? WHERE id=?',(revision,timestamp,listing_id))
            else:self.db.execute("UPDATE sponsor_listings SET status='pending',revision=?,updated_at=? WHERE id=?",(revision,timestamp,listing_id))
            self.db.execute('INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at) VALUES(?,?,?,?,?)',(listing_id,actor_id,'archive' if archived else 'unarchive',revision,timestamp))
            return {'id':listing_id,'archived':archived,'revision':revision}

    def set_sponsor_participant(self, listing_id, expected_revision, network_id, participant_id, actor_id):
        """Administrative virtual attribution, not verified identity or eligibility."""
        if type(listing_id) is not int or listing_id<1 or type(expected_revision) is not int or expected_revision<1:raise ValueError('Invalid listing')
        if not ((network_id is None and participant_id is None) or (type(network_id) is int and network_id>0 and type(participant_id) is int and participant_id>0)):raise ValueError('Invalid attribution')
        with self.transaction():
            row=self.db.execute('SELECT revision FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone()
            if row is None:raise ValueError('Listing not found')
            if row['revision']!=expected_revision:raise DraftConflict('Listing changed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_removals WHERE listing_id=?',(listing_id,)).fetchone() or self.db.execute('SELECT 1 FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing unavailable')
            existing=self.db.execute('SELECT network_id,participant_id FROM sponsor_participant_links WHERE listing_id=?',(listing_id,)).fetchone()
            if network_id is None:
                if existing is None:raise ValueError('No attribution')
                self.db.execute('DELETE FROM sponsor_participant_links WHERE listing_id=?',(listing_id,));action='unlink'
            else:
                person=self.db.execute('SELECT 1 FROM participants p WHERE p.id=? AND p.network_id=? AND NOT EXISTS(SELECT 1 FROM boundary_members b WHERE b.participant_id=p.id)',(participant_id,network_id)).fetchone()
                if person is None:raise ValueError('Participant unavailable')
                if existing is not None and (existing['network_id'],existing['participant_id'])==(network_id,participant_id):raise ValueError('Attribution unchanged')
                self.db.execute('INSERT INTO sponsor_participant_links(listing_id,network_id,participant_id) VALUES(?,?,?) ON CONFLICT(listing_id) DO UPDATE SET network_id=excluded.network_id,participant_id=excluded.participant_id',(listing_id,network_id,participant_id));action='link'
            timestamp=now();revision=expected_revision+1
            self.db.execute("UPDATE sponsor_listings SET status='pending',revision=?,updated_at=? WHERE id=?",(revision,timestamp,listing_id))
            self.db.execute('INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at) VALUES(?,?,?,?,?)',(listing_id,actor_id,action,revision,timestamp))
            return {'id':listing_id,'revision':revision,'status':'pending','linked':network_id is not None}

    def remove_sponsor_listing(self, listing_id, expected_revision, actor_id):
        """Logically remove archived content; SQLite files and old backups may retain bytes."""
        if type(listing_id) is not int or listing_id<1 or type(expected_revision) is not int or expected_revision<1:raise ValueError('Invalid removal')
        with self.transaction():
            row=self.db.execute('SELECT revision FROM sponsor_listings WHERE id=?',(listing_id,)).fetchone()
            if row is None:raise ValueError('Listing not found')
            if row['revision']!=expected_revision:raise DraftConflict('Listing changed')
            if self.db.execute('SELECT 1 FROM sponsor_listing_removals WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Listing removed')
            if not self.db.execute('SELECT 1 FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,)).fetchone():raise ValueError('Archive first')
            timestamp=now();revision=expected_revision+1
            # Notes may contain copied listing content; scrub them on removal.
            self.db.execute("UPDATE sponsor_moderation_audit SET note='' WHERE listing_id=?",(listing_id,))
            self.db.execute("UPDATE sponsor_appeal_events SET note='' WHERE appeal_id IN (SELECT a.id FROM sponsor_appeals a JOIN sponsor_reports r ON r.id=a.report_id WHERE r.listing_id=?)",(listing_id,))
            self.db.execute("UPDATE sponsor_appeals SET description='' WHERE report_id IN (SELECT id FROM sponsor_reports WHERE listing_id=?)",(listing_id,))
            self.db.execute("UPDATE sponsor_report_events SET note='' WHERE report_id IN (SELECT id FROM sponsor_reports WHERE listing_id=?)",(listing_id,))
            self.db.execute("UPDATE sponsor_reports SET description='' WHERE listing_id=?",(listing_id,))
            self.db.execute('DELETE FROM sponsor_participant_links WHERE listing_id=?',(listing_id,))
            self.db.execute('DELETE FROM sponsor_listing_versions WHERE listing_id=?',(listing_id,))
            self.db.execute('DELETE FROM sponsor_listing_archives WHERE listing_id=?',(listing_id,))
            self.db.execute("UPDATE sponsor_listings SET title='Удалено',author='Удалено',category='other',description='',contact='',status='rejected',revision=?,updated_at=? WHERE id=?",(revision,timestamp,listing_id))
            self.db.execute('INSERT INTO sponsor_listing_removals(listing_id,removed_at) VALUES(?,?)',(listing_id,timestamp))
            self.db.execute("INSERT INTO sponsor_moderation_audit(listing_id,actor_id,action,revision,created_at) VALUES(?,?,'remove',?,?)",(listing_id,actor_id,revision,timestamp))
            return {'id':listing_id,'removed':True,'revision':revision}

    def create_network(self, matrix_type, title, root_name='Вы'):
        if matrix_type not in MATRICES:
            raise ValueError('Unknown matrix type')
        with self.transaction():
            network = self.db.execute('INSERT INTO networks(matrix_type,title,created_at) VALUES(?,?,?)', (matrix_type, title, now())).lastrowid
            root = self.db.execute('INSERT INTO participants(network_id,parent_id,name,active_level) VALUES(?,NULL,?,1)', (network, root_name)).lastrowid
            # The boundary root starts open without a modeled purchase, like the browser demo.
            return network, root

    def invite(self, parent_id, name):
        with self.transaction():
            parent = self._participant(parent_id)
            if self.db.execute('SELECT 1 FROM boundary_members WHERE participant_id=?',(parent_id,)).fetchone():raise ValueError('Boundary members have unknown other branches')
            if self.db.execute('SELECT COUNT(*) FROM participants WHERE parent_id=?', (parent_id,)).fetchone()[0] >= 2:
                raise ValueError('This participant already has two direct invitations')
            child = self.db.execute('INSERT INTO participants(network_id,parent_id,name) VALUES(?,?,?)', (parent['network_id'], parent_id, name)).lastrowid
            self._activate(child, 1)
            return child

    def rename_participant(self, network_id, participant_id, name, expected_revision):
        """Change only the participant display name; callers record administrative audit."""
        if type(network_id) is not int or network_id<1 or type(participant_id) is not int or participant_id<1 or not isinstance(name,str) or name!=name.strip() or not 1<=len(name)<=100 or type(expected_revision) is not int or expected_revision<0:raise ValueError('Invalid rename')
        with self.transaction():
            person=self._participant(participant_id)
            if person['network_id']!=network_id:raise ValueError('Participant not in network')
            if self.db.execute('SELECT 1 FROM boundary_members WHERE participant_id=?',(participant_id,)).fetchone():raise ValueError('Boundary participant names cannot be changed here')
            row=self.db.execute('SELECT revision FROM participant_name_versions WHERE participant_id=?',(participant_id,)).fetchone()
            if (row['revision'] if row else 0)!=expected_revision:raise DraftConflict('Participant name changed')
            if person['name']==name:raise ValueError('Name unchanged')
            self.db.execute('UPDATE participants SET name=? WHERE id=?',(name,participant_id))
            revision=expected_revision+1
            self.db.execute('INSERT INTO participant_name_versions(participant_id,revision) VALUES(?,?) ON CONFLICT(participant_id) DO UPDATE SET revision=excluded.revision',(participant_id,revision))
            return {'revision':revision}

    def invitation_fingerprint(self, network_id, parent_id, name):
        if type(network_id) is not int or network_id<1 or type(parent_id) is not int or parent_id<1 or not isinstance(name,str) or name!=name.strip() or not 1<=len(name)<=100:raise ValueError('Invalid invitation')
        parent=self._participant(parent_id)
        if parent['network_id']!=network_id:raise ValueError('Participant not in network')
        digest=hashlib.sha256()
        digest.update(json.dumps({'algorithm':'invite-preview-v1','network_id':network_id,'parent_id':parent_id,'name':name,
            'network_snapshot':self.boundary_fingerprint(network_id,MATRICES[parent['matrix_type']])},ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf8'))
        queries=(('members','SELECT * FROM boundary_members WHERE network_id=? ORDER BY distance'),
                 ('connection','SELECT * FROM boundary_connections WHERE network_id=?'),
                 ('catalog',"""SELECT a.level,p.id,p.title,p.description,p.price,pub.revision,pub.title,pub.price,
                     w.withdrawn_at,v.id,v.body FROM product_assignments a JOIN products p ON p.id=a.product_id
                     LEFT JOIN product_publications pub ON pub.product_id=p.id
                     LEFT JOIN product_publication_withdrawals w ON w.product_id=p.id
                     LEFT JOIN product_publication_versions v ON v.product_id=p.id AND v.revision=pub.revision
                     WHERE a.network_id=? ORDER BY a.level"""))
        for label,query in queries:
            digest.update(label.encode('ascii')+b'\0')
            for row in self.db.execute(query,(network_id,)):
                digest.update(json.dumps(tuple(row),ensure_ascii=False,separators=(',',':')).encode('utf8')+b'\n')
        return digest.hexdigest()

    def preview_invitation(self, network_id, parent_id, name):
        """Run an invitation in a temporary copy; no real data or payments change."""
        copy=Storage(':memory:')
        try:
            self.db.backup(copy.db)
            fingerprint=copy.invitation_fingerprint(network_id,parent_id,name)
            count=copy.db.execute('SELECT count(*) FROM participants WHERE network_id=?',(network_id,)).fetchone()[0]
            if count>2000:return {'ready':False,'reason':'too_many_participants'}
            last=copy.db.execute('SELECT COALESCE(MAX(id),0) FROM participant_events').fetchone()[0]
            copy.invite(parent_id,name)
            events=copy.db.execute("""SELECT e.kind,e.level,e.amount,e.balance_after,p.name AS participant_name,a.amount AS activation_amount,
                v.status AS product_status,v.product_title,v.product_price,v.publication_revision
                FROM participant_events e JOIN participants p ON p.id=e.participant_id
                JOIN activations a ON a.id=e.activation_id
                LEFT JOIN virtual_activation_products v ON v.activation_id=a.id
                WHERE e.id>? AND p.network_id=? ORDER BY e.id LIMIT 201""",(last,network_id)).fetchall()
            if len(events)>200:return {'ready':False,'reason':'too_many_effects'}
            return {'ready':True,'snapshot':fingerprint,'events':[dict(row) for row in events]}
        finally:copy.close()

    def _participant(self, participant_id):
        row = self.db.execute('SELECT p.*, n.matrix_type FROM participants p JOIN networks n ON n.id=p.network_id WHERE p.id=?', (participant_id,)).fetchone()
        if row is None:
            raise ValueError('Participant not found')
        return row

    def _ledger(self, participant_id, amount, activation_id):
        self.db.execute('UPDATE participants SET balance=balance+? WHERE id=?', (amount,participant_id))
        balance = self._participant(participant_id)['balance']
        self.db.execute('INSERT INTO ledger(participant_id,kind,amount,balance_after,activation_id,created_at) VALUES(?,?,?,?,?,?)',
                        (participant_id, 'credit' if amount>0 else 'debit', amount, balance, activation_id, now()))
        activation=self.db.execute('SELECT participant_id,level FROM activations WHERE id=?',(activation_id,)).fetchone()
        self._event(participant_id,'credit' if amount>0 else 'debit',activation['level'],amount,activation_id,
                    activation['participant_id'] if activation['participant_id']!=participant_id else None)

    def _event(self, participant_id, kind, level, amount, activation_id, counterparty_id=None):
        balance=self._participant(participant_id)['balance']
        self.db.execute('INSERT INTO participant_events(participant_id,kind,level,amount,balance_after,activation_id,counterparty_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                        (participant_id,kind,level,amount,balance,activation_id,counterparty_id,now()))

    def _activate(self, participant_id, level, charge=False):
        person = self._participant(participant_id)
        if level != person['active_level'] + 1 or level > 12:
            raise ValueError('Levels must be activated in order')
        amount = MATRICES[person['matrix_type']][level-1]
        activation = self.db.execute('INSERT INTO activations(participant_id,level,amount,created_at) VALUES(?,?,?,?)', (participant_id,level,amount,now())).lastrowid
        if self.capture_activation_products:self._capture_activation_product(activation,person['network_id'],level)
        if charge:
            self._ledger(participant_id,-amount,activation)
        self.db.execute('UPDATE participants SET active_level=? WHERE id=?', (level,participant_id))
        self._event(participant_id,'activation',level,0,activation)
        owner = person
        for _ in range(level):
            owner = self._participant(owner['parent_id']) if owner['parent_id'] is not None else None
            if owner is None:
                break
        status = 'outside' if owner is None else ('credited' if owner['active_level']>=level else 'pending')
        self.db.execute('INSERT INTO rewards(activation_id,recipient_id,amount,status,created_at) VALUES(?,?,?,?,?)',
                        (activation, owner['id'] if owner else None, amount,status,now()))
        if status == 'credited':
            self._ledger(owner['id'],amount,activation)
            self._advance(owner['id'])
        elif status == 'pending':
            self._event(owner['id'],'pending',level,amount,activation,participant_id)
        else:
            self._event(participant_id,'outside',level,0,activation)
        # Newly opened level releases previously waiting rewards exactly once.
        pending = self.db.execute('SELECT r.id,r.amount,r.activation_id FROM rewards r JOIN activations a ON a.id=r.activation_id WHERE r.recipient_id=? AND r.status=? AND a.level=? ORDER BY r.id', (participant_id,'pending',level)).fetchall()
        for reward in pending:
            self.db.execute("UPDATE rewards SET status='credited' WHERE id=? AND status='pending'", (reward['id'],))
            self._ledger(participant_id,reward['amount'],reward['activation_id'])

    def _capture_activation_product(self, activation_id, network_id, level):
        assigned=self.db.execute("""SELECT p.id,p.title,p.price,pub.title AS published_title,pub.price AS published_price,pub.revision AS published_revision
            FROM product_assignments a JOIN products p ON p.id=a.product_id LEFT JOIN product_publications pub ON pub.product_id=p.id AND NOT EXISTS(SELECT 1 FROM product_publication_withdrawals w WHERE w.product_id=p.id)
            WHERE a.network_id=? AND a.level=?""",(network_id,level)).fetchone()
        if assigned is None:values=(activation_id,'unassigned',None,None,None,None)
        elif assigned['published_revision'] is None:values=(activation_id,'unpublished',assigned['id'],assigned['title'],assigned['price'],None)
        else:values=(activation_id,'published',assigned['id'],assigned['published_title'],assigned['published_price'],assigned['published_revision'])
        self.db.execute('INSERT INTO virtual_activation_products(activation_id,status,product_id,product_title,product_price,publication_revision) VALUES(?,?,?,?,?,?)',values)
        if assigned is not None and assigned['published_revision'] is not None:
            version=self.db.execute('SELECT id FROM product_publication_versions WHERE product_id=? AND revision=?',(assigned['id'],assigned['published_revision'])).fetchone()
            if version is None:raise ValueError('Published version not found')
            self.db.execute('INSERT INTO virtual_activation_publication_refs(activation_id,version_id) VALUES(?,?)',(activation_id,version['id']))

    def activation_product_history(self, participant_id):
        if type(participant_id) is not int or participant_id<1:raise ValueError('Invalid participant')
        self._participant(participant_id)
        rows=self.db.execute("""SELECT a.id AS activation_id,a.level,a.amount,a.created_at,v.status,v.product_id,v.product_title,v.product_price,v.publication_revision,
            EXISTS(SELECT 1 FROM virtual_activation_publication_refs ref WHERE ref.activation_id=a.id) AS edition_available
            FROM activations a LEFT JOIN virtual_activation_products v ON v.activation_id=a.id WHERE a.participant_id=? ORDER BY a.level""",(participant_id,))
        return [dict(row) for row in rows]

    def activation_product_edition(self, participant_id, activation_id):
        """Admin read of the exact saved edition; no entitlement is granted."""
        if type(participant_id) is not int or participant_id<1 or type(activation_id) is not int or activation_id<1:raise ValueError('Invalid request')
        row=self.db.execute("""SELECT a.level,p.revision,p.title,p.description,p.price,p.body,p.published_at
            FROM activations a JOIN virtual_activation_publication_refs r ON r.activation_id=a.id
            JOIN product_publication_versions p ON p.id=r.version_id
            WHERE a.participant_id=? AND a.id=?""",(participant_id,activation_id)).fetchone()
        if row is None:raise ValueError('Saved edition not found')
        return dict(row)

    def _advance(self, participant_id):
        while True:
            person = self._participant(participant_id)
            if person['active_level'] >= 12:
                return
            next_level = person['active_level'] + 1
            amount = MATRICES[person['matrix_type']][next_level-1]
            if person['balance'] < amount:
                return
            self._activate(participant_id, next_level, charge=True)

    def participant(self, participant_id):
        return dict(self._participant(participant_id))

    def journal(self, participant_id):
        self._participant(participant_id)
        return [dict(r) for r in self.db.execute('SELECT * FROM ledger WHERE participant_id=? ORDER BY id', (participant_id,))]

    def create_product(self, title, description, price=None):
        if not isinstance(title, str) or not 1 <= len(title.strip()) <= 100:
            raise ValueError('Product title must contain 1–100 characters')
        if not isinstance(description, str) or not 1 <= len(description.strip()) <= 2000:
            raise ValueError('Product description must contain 1–2000 characters')
        if price is not None and (type(price) is not int or not 0 <= price <= 1_000_000_000):
            raise ValueError('Price must be a whole number between 0 and 1000000000')
        with self.transaction():
            return self.db.execute('INSERT INTO products(title,description,price,created_at) VALUES(?,?,?,?)',
                                   (title.strip(),description.strip(),price,now())).lastrowid

    def update_product(self, product_id, title, description, price=None):
        if type(product_id) is not int or product_id<1:raise ValueError('Invalid product')
        if not isinstance(title,str) or not 1<=len(title.strip())<=100:raise ValueError('Invalid title')
        if not isinstance(description,str) or not 1<=len(description.strip())<=2000:raise ValueError('Invalid description')
        if price is not None and (type(price) is not int or not 0<=price<=1_000_000_000):raise ValueError('Invalid price')
        with self.transaction():
            result=self.db.execute('UPDATE products SET title=?,description=?,price=? WHERE id=?',(title.strip(),description.strip(),price,product_id))
            if result.rowcount!=1:raise ValueError('Product not found')

    def delete_product(self, product_id):
        if type(product_id) is not int or product_id<1:raise ValueError('Invalid product')
        with self.transaction():
            if self.db.execute('SELECT 1 FROM product_assignments WHERE product_id=?',(product_id,)).fetchone():
                raise ValueError('Product is still assigned')
            result=self.db.execute('DELETE FROM products WHERE id=?',(product_id,))
            if result.rowcount!=1:raise ValueError('Product not found')

    def products(self):
        return [dict(row) for row in self.db.execute('''SELECT p.*, d.revision AS draft_revision,
            CASE WHEN d.product_id IS NOT NULL THEN 1 ELSE 0 END AS has_draft,
            pub.revision AS publication_revision,
            EXISTS(SELECT 1 FROM product_publication_withdrawals w WHERE w.product_id=p.id) AS publication_withdrawn,
            CASE WHEN pub.product_id IS NOT NULL AND (pub.draft_revision IS NOT d.revision OR pub.title IS NOT p.title OR pub.description IS NOT p.description OR pub.price IS NOT p.price) THEN 1 ELSE 0 END AS publication_outdated
            FROM products p LEFT JOIN product_drafts d ON d.product_id=p.id
            LEFT JOIN product_publications pub ON pub.product_id=p.id ORDER BY p.id''')]

    def product_draft(self, product_id):
        if type(product_id) is not int or product_id<1:raise ValueError('Invalid product')
        if self.db.execute('SELECT 1 FROM products WHERE id=?',(product_id,)).fetchone() is None:
            raise ValueError('Product not found')
        row=self.db.execute('SELECT body,revision,updated_at FROM product_drafts WHERE product_id=?',(product_id,)).fetchone()
        return dict(row) if row else {'body':'','revision':0,'updated_at':None}

    def save_product_draft(self, product_id, body, expected_revision):
        if type(product_id) is not int or product_id<1 or type(expected_revision) is not int or expected_revision<0:
            raise ValueError('Invalid product or revision')
        if not isinstance(body,str) or not body.strip() or len(body)>10000 or len(body.encode('utf8'))>40000:
            raise ValueError('Draft must contain between 1 and 10000 characters')
        with self.transaction():
            current=self.product_draft(product_id)
            if current['revision']!=expected_revision:raise DraftConflict('Draft has changed')
            revision=expected_revision+1
            self.db.execute('INSERT INTO product_drafts(product_id,body,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET body=excluded.body,revision=excluded.revision,updated_at=excluded.updated_at',
                            (product_id,body,revision,now()))
            return {'revision':revision}

    def product_publication(self, product_id):
        if type(product_id) is not int or product_id<1:raise ValueError('Invalid product')
        product=self.db.execute('SELECT title,description,price FROM products WHERE id=?',(product_id,)).fetchone()
        if product is None:raise ValueError('Product not found')
        published=self.db.execute('SELECT title,description,price,body,draft_revision,revision,published_at FROM product_publications WHERE product_id=?',(product_id,)).fetchone()
        return {'current':dict(product),'published':dict(published) if published else None,
                'withdrawn':bool(self.db.execute('SELECT 1 FROM product_publication_withdrawals WHERE product_id=?',(product_id,)).fetchone())}

    def publish_product(self, product_id, expected_draft_revision, expected_publication_revision, expected_product):
        if type(product_id) is not int or product_id<1 or type(expected_draft_revision) is not int or expected_draft_revision<1 or type(expected_publication_revision) is not int or expected_publication_revision<0:
            raise ValueError('Invalid product or revision')
        if not isinstance(expected_product,dict) or set(expected_product)!={'title','description','price'} or not isinstance(expected_product['title'],str) or not isinstance(expected_product['description'],str) or (expected_product['price'] is not None and type(expected_product['price']) is not int):raise ValueError('Invalid product metadata')
        with self.transaction():
            draft=self.product_draft(product_id);state=self.product_publication(product_id)
            publication=state['published'];revision=publication['revision'] if publication else 0
            if draft['revision']!=expected_draft_revision or revision!=expected_publication_revision or state['current']!=expected_product:raise DraftConflict('Product has changed')
            product=state['current'];revision+=1;published_at=now()
            self.db.execute('''INSERT INTO product_publications(product_id,title,description,price,body,draft_revision,revision,published_at)
                VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET title=excluded.title,description=excluded.description,price=excluded.price,body=excluded.body,draft_revision=excluded.draft_revision,revision=excluded.revision,published_at=excluded.published_at''',
                (product_id,product['title'],product['description'],product['price'],draft['body'],draft['revision'],revision,published_at))
            self.db.execute('DELETE FROM product_publication_withdrawals WHERE product_id=?',(product_id,))
            self.db.execute('INSERT INTO product_publication_versions(product_id,revision,title,description,price,body,draft_revision,published_at) VALUES(?,?,?,?,?,?,?,?)',
                (product_id,revision,product['title'],product['description'],product['price'],draft['body'],draft['revision'],published_at))
            return {'revision':revision,'published_at':published_at}

    def withdraw_publication(self, product_id, expected_publication_revision):
        if type(product_id) is not int or product_id<1 or type(expected_publication_revision) is not int or expected_publication_revision<1:raise ValueError('Invalid request')
        with self.transaction():
            state=self.product_publication(product_id);published=state['published']
            if not published or published['revision']!=expected_publication_revision or state['withdrawn']:raise DraftConflict('Publication changed')
            withdrawn_at=now()
            self.db.execute('INSERT INTO product_publication_withdrawals(product_id,publication_revision,withdrawn_at) VALUES(?,?,?)',(product_id,expected_publication_revision,withdrawn_at))
            return {'withdrawn':True,'withdrawn_at':withdrawn_at}

    def product_version_history(self, product_id, before_revision=None, limit=21):
        if type(product_id) is not int or product_id<1 or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid request')
        if before_revision is not None and (type(before_revision) is not int or before_revision<1):raise ValueError('Invalid cursor')
        if self.db.execute('SELECT 1 FROM products WHERE id=?',(product_id,)).fetchone() is None:raise ValueError('Product not found')
        sql='SELECT revision,published_at FROM product_publication_versions WHERE product_id=?';args=[product_id]
        if before_revision is not None:sql+=' AND revision<?';args.append(before_revision)
        sql+=' ORDER BY revision DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def product_version(self, product_id, revision):
        if type(product_id) is not int or product_id<1 or type(revision) is not int or revision<1:raise ValueError('Invalid request')
        row=self.db.execute('SELECT revision,title,description,price,body,published_at FROM product_publication_versions WHERE product_id=? AND revision=?',(product_id,revision)).fetchone()
        if row is None:raise ValueError('Version not found')
        version=dict(row);version['body_hash']=hashlib.sha256(version['body'].encode('utf8')).hexdigest();return version

    def restore_draft_from_version(self, product_id, version_revision, expected_draft_revision, expected_body_hash):
        """Copy published text into a new draft revision, without changing publication."""
        if type(product_id) is not int or product_id<1 or type(version_revision) is not int or version_revision<1 or type(expected_draft_revision) is not int or expected_draft_revision<0 or not isinstance(expected_body_hash,str) or len(expected_body_hash)!=64 or any(c not in '0123456789abcdef' for c in expected_body_hash):raise ValueError('Invalid request')
        with self.transaction():
            edition=self.product_version(product_id,version_revision)
            if edition['body_hash']!=expected_body_hash:raise DraftConflict('Published version changed')
            return self.save_product_draft(product_id,edition['body'],expected_draft_revision)

    def assign_product(self, network_id, level, product_id):
        if type(level) is not int or not 1 <= level <= 12:
            raise ValueError('Level must be between 1 and 12')
        with self.transaction():
            network = self.db.execute('SELECT matrix_type FROM networks WHERE id=?', (network_id,)).fetchone()
            if network is None: raise ValueError('Network not found')
            product = self.db.execute('SELECT id,price FROM products WHERE id=?', (product_id,)).fetchone()
            if product is None: raise ValueError('Product not found')
            self.db.execute('INSERT INTO product_assignments(network_id,level,product_id) VALUES(?,?,?) ON CONFLICT(network_id,level) DO UPDATE SET product_id=excluded.product_id', (network_id,level,product_id))
            return {'entry': MATRICES[network['matrix_type']][level-1], 'price': product['price']}

    def unassign_product(self, network_id, level):
        if type(level) is not int or not 1 <= level <= 12:
            raise ValueError('Level must be between 1 and 12')
        with self.transaction():
            if self.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone() is None:
                raise ValueError('Network not found')
            return self.db.execute('DELETE FROM product_assignments WHERE network_id=? AND level=?',(network_id,level)).rowcount == 1

    def assignments(self, network_id):
        if self.db.execute('SELECT 1 FROM networks WHERE id=?', (network_id,)).fetchone() is None:
            raise ValueError('Network not found')
        return [dict(row) for row in self.db.execute('SELECT a.level,p.id,p.title,p.description,p.price FROM product_assignments a JOIN products p ON p.id=a.product_id WHERE a.network_id=? ORDER BY a.level',(network_id,))]

    def overview(self, participant_id):
        """Read-only snapshot; callers must enforce authorization before exposing it."""
        person = self._participant(participant_id)
        entries = MATRICES[person['matrix_type']]
        pending = self.db.execute("SELECT COALESCE(SUM(amount),0) FROM rewards WHERE recipient_id=? AND status='pending'", (participant_id,)).fetchone()[0]
        direct = self.db.execute('SELECT COUNT(*) FROM participants WHERE parent_id=?', (participant_id,)).fetchone()[0]
        next_entry = entries[person['active_level']] if person['active_level'] < len(entries) else None
        latest = self.db.execute('SELECT kind,amount,balance_after,activation_id,created_at FROM ledger WHERE participant_id=? ORDER BY id DESC LIMIT 1', (participant_id,)).fetchone()
        return {
            'participant': dict(person), 'name_revision': (self.db.execute('SELECT revision FROM participant_name_versions WHERE participant_id=?',(participant_id,)).fetchone() or [0])[0], 'pending': pending, 'direct_partners': direct,
            'reconstructed_from_import': self.db.execute('SELECT 1 FROM imported_networks WHERE network_id=?',(person['network_id'],)).fetchone() is not None,
            'next_level': person['active_level']+1 if next_entry is not None else None,
            'next_entry': next_entry,
            'amount_needed': max(0,next_entry-person['balance']) if next_entry is not None else None,
            'last_operation': dict(latest) if latest else None,
        }

    def participant_level_summary(self, participant_id):
        """Use one consistent read snapshot without acquiring a write lock."""
        if self.db.in_transaction:return self._participant_level_summary(participant_id)
        self.db.execute('BEGIN')
        try:
            result=self._participant_level_summary(participant_id);self.db.commit();return result
        except BaseException:
            self.db.rollback();raise

    def _participant_level_summary(self, participant_id):
        """Read-only per-generation virtual occupancy and recorded reward totals."""
        if type(participant_id) is not int or participant_id<1:raise ValueError('Invalid participant')
        person=self._participant(participant_id);prices=MATRICES[person['matrix_type']]
        # The depth and total bound prevent malformed external data from expanding indefinitely.
        descendants=self.db.execute("""WITH RECURSIVE branch(id,depth) AS (
                SELECT ?,0 UNION ALL
                SELECT p.id,b.depth+1 FROM branch b JOIN participants p ON p.parent_id=b.id
                WHERE p.network_id=? AND b.depth<12 LIMIT 8192
            ) SELECT depth,COUNT(*) AS total FROM branch GROUP BY depth ORDER BY depth""",(participant_id,person['network_id'])).fetchall()
        if sum(row['total'] for row in descendants)>8191 or any(row['depth'] and row['total']>2**row['depth'] for row in descendants):raise ValueError('Invalid binary tree')
        occupied={row['depth']:row['total'] for row in descendants}
        stats=self.db.execute("""SELECT a.level,r.status,COUNT(*) AS n,COALESCE(SUM(r.amount),0) AS amount
            FROM rewards r JOIN activations a ON a.id=r.activation_id
            WHERE r.recipient_id=? AND r.status IN ('credited','pending') GROUP BY a.level,r.status""",(participant_id,)).fetchall()
        by_level={(row['level'],row['status']):row for row in stats};levels=[]
        for level,price in enumerate(prices,1):
            credited=by_level.get((level,'credited'));pending=by_level.get((level,'pending'))
            credited_count=credited['n'] if credited else 0;pending_count=pending['n'] if pending else 0
            if credited_count+pending_count>2**level:raise ValueError('Invalid reward count')
            levels.append({'level':level,'entry':price,'opened':person['active_level']>=level,'slots':2**level,
                'occupied':occupied.get(level,0),'credited_count':credited_count,'credited_amount':credited['amount'] if credited else 0,
                'pending_count':pending_count,'pending_amount':pending['amount'] if pending else 0})
        return {'participant_id':participant_id,'network_id':person['network_id'],'levels':levels}

    def level_view(self, participant_id, level, offset=0, limit=32):
        """Return a bounded page of binary-tree slots without exposing another network."""
        person = self._participant(participant_id)
        if type(level) is not int or not 1 <= level <= 12:
            raise ValueError('Level must be between 1 and 12')
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise ValueError('Invalid page')
        total=2**level
        if offset >= total: raise ValueError('Offset exceeds slot count')
        members=self.db.execute('SELECT id,parent_id,name,active_level FROM participants WHERE network_id=? ORDER BY id',(person['network_id'],)).fetchall()
        children={}
        for member in members:
            if member['parent_id'] is not None: children.setdefault(member['parent_id'],[]).append(member)
        generation=[person]
        for _ in range(level):
            next_gen=[]
            for parent in generation:
                descendants=children.get(parent['id'],[]) if parent is not None else []
                next_gen.extend([descendants[0] if descendants else None, descendants[1] if len(descendants)>1 else None])
            generation=next_gen
        rows=self.db.execute('SELECT a.participant_id,r.status FROM activations a JOIN rewards r ON r.activation_id=a.id WHERE a.level=? AND r.recipient_id=?',(level,participant_id)).fetchall()
        statuses={r['participant_id']:r['status'] for r in rows}
        slots=[]
        for index,member in enumerate(generation[offset:offset+limit],start=offset+1):
            if member is None: slots.append({'position':index,'status':'empty','participant':None});continue
            activated=member['active_level']>=level
            slots.append({'position':index,'status':'active' if activated else 'awaiting_activation',
                          'participant':{'id':member['id'],'name':member['name']},
                          'reward_status':statuses.get(member['id']) if activated else None})
        return {'level':level,'open':person['active_level']>=level,'entry':MATRICES[person['matrix_type']][level-1],
                'total':total,'offset':offset,'slots':slots}

    def history(self, participant_id, limit=50, before_id=None, kind=None):
        """Read-only event history. Events created before migration are not reconstructed."""
        self._participant(participant_id)
        if type(limit) is not int or not 1 <= limit <= 100:
            raise ValueError('Limit must be between 1 and 100')
        if before_id is not None and (type(before_id) is not int or before_id < 1):
            raise ValueError('Invalid cursor')
        valid=('activation','pending','credit','debit','outside')
        if kind is not None and kind not in valid: raise ValueError('Unknown event type')
        sql='SELECT id,kind,level,amount,balance_after,activation_id,counterparty_id,created_at FROM participant_events WHERE participant_id=?'
        args=[participant_id]
        if before_id is not None: sql+=' AND id<?'; args.append(before_id)
        if kind is not None: sql+=' AND kind=?'; args.append(kind)
        sql+=' ORDER BY id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def outside_rewards(self, network_id, before_id=None, limit=21):
        """Read virtual activations without a modeled recipient; never changes balances."""
        if type(network_id) is not int or network_id<1 or type(limit) is not int or not 1<=limit<=100:
            raise ValueError('Invalid network or limit')
        if before_id is not None and (type(before_id) is not int or before_id<1):raise ValueError('Invalid cursor')
        if self.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone() is None:raise ValueError('Network not found')
        sql="""SELECT r.id, a.id AS activation_id, a.participant_id, p.name AS participant_name,
            a.level, r.amount, a.created_at FROM rewards r JOIN activations a ON a.id=r.activation_id
            JOIN participants p ON p.id=a.participant_id WHERE p.network_id=? AND r.status='outside'"""
        args=[network_id]
        if before_id is not None:sql+=' AND r.id<?';args.append(before_id)
        sql+=' ORDER BY r.id DESC LIMIT ?';args.append(limit)
        events=[dict(row) for row in self.db.execute(sql,args)]
        for event in events:
            # Walk at most the activated level; do not infer a person beyond the root.
            person=self._participant(event['participant_id']);depth=0
            boundary=self.db.execute('SELECT visible_root_id FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone()
            visible_root=boundary['visible_root_id'] if boundary else None
            while person['parent_id'] is not None and depth<event['level'] and person['id']!=visible_root:
                person=self._participant(person['parent_id']);depth+=1
            event['distance_above_root']=(event['level']-depth if ((visible_root is not None and person['id']==visible_root) or (visible_root is None and person['parent_id'] is None)) and depth<event['level'] else None)
        return events

    def boundary_owner_plans(self, network_id):
        if type(network_id) is not int or network_id<1 or not self.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone():raise ValueError('Network not found')
        return [dict(row) for row in self.db.execute('SELECT distance,name,active_level,balance,revision,updated_at FROM boundary_owner_plans WHERE network_id=? ORDER BY distance',(network_id,))]

    def connect_boundary_for_empty_network(self, network_id, expected_revisions, actor):
        """Connect prepared virtual ancestors only to a pristine network; never replay history."""
        if type(network_id) is not int or network_id<1 or not isinstance(expected_revisions,list) or len(expected_revisions)!=12 or any(type(x) is not int or x<1 for x in expected_revisions):raise ValueError('Invalid request')
        with self.transaction():
            plans=self.boundary_owner_plans(network_id)
            if self.db.execute('SELECT 1 FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone():raise ValueError('Already connected')
            if len(plans)!=12 or [p['distance'] for p in plans]!=list(range(1,13)) or [p['revision'] for p in plans]!=expected_revisions:raise DraftConflict('Plans changed')
            root=self.db.execute('SELECT p.*,n.matrix_type FROM participants p JOIN networks n ON n.id=p.network_id WHERE p.network_id=? AND p.parent_id IS NULL',(network_id,)).fetchone()
            if root is None or self.db.execute('SELECT COUNT(*) FROM participants WHERE network_id=?',(network_id,)).fetchone()[0]!=1 or root['active_level']!=1 or root['balance']!=0 or self.db.execute('SELECT 1 FROM activations WHERE participant_id=?',(root['id'],)).fetchone():raise ValueError('Only pristine networks can be connected')
            if self.db.execute('SELECT 1 FROM imported_networks WHERE network_id=?',(network_id,)).fetchone() or self.db.execute('SELECT 1 FROM participant_events WHERE participant_id=?',(root['id'],)).fetchone() or self.db.execute('SELECT 1 FROM ledger WHERE participant_id=?',(root['id'],)).fetchone():raise ValueError('Imported or previously active networks cannot be connected')
            prices=MATRICES[root['matrix_type']]
            if any(p['active_level'] and p['active_level']<12 and p['balance']>=prices[p['active_level']] for p in plans):raise ValueError('Balance would already open a level')
            self._attach_boundary(network_id,root['id'],plans,actor)
            return {'connected':True,'visible_root_id':root['id']}

    def _attach_boundary(self, network_id, root_id, plans, actor):
        self.db.execute('INSERT INTO boundary_connections(network_id,visible_root_id,actor_id,created_at) VALUES(?,?,?,?)',(network_id,root_id,actor,now()))
        ids={}
        # Temporary parent references avoid violating the one-root index; no intermediate state is committed.
        for p in plans:
            ids[p['distance']]=self.db.execute('INSERT INTO participants(network_id,parent_id,name,balance,active_level) VALUES(?,?,?,?,?)',(network_id,root_id,p['name'],p['balance'],p['active_level'])).lastrowid
        self.db.execute('UPDATE participants SET parent_id=? WHERE id=?',(ids[1],root_id))
        for distance in range(1,13):
            self.db.execute('UPDATE participants SET parent_id=? WHERE id=?',(ids.get(distance+1),ids[distance]))
            self.db.execute('INSERT INTO boundary_members(network_id,distance,participant_id) VALUES(?,?,?)',(network_id,distance,ids[distance]))
        return ids

    def boundary_owner_plan_history(self, network_id, before_id=None, limit=21):
        if type(network_id) is not int or network_id<1 or type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid request')
        if before_id is not None and (type(before_id) is not int or before_id<1):raise ValueError('Invalid cursor')
        if self.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone() is None:raise ValueError('Network not found')
        sql="""SELECT a.id,a.distance,a.revision,a.created_at,p.label AS actor FROM boundary_owner_plan_audit a
            JOIN principals p ON p.id=a.actor_id WHERE a.network_id=?"""
        args=[network_id]
        if before_id is not None:sql+=' AND a.id<?';args.append(before_id)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]

    def save_boundary_owner_plan(self, network_id, distance, name, active_level, balance, expected_revision, actor):
        if type(network_id) is not int or network_id<1 or type(distance) is not int or not 1<=distance<=12 or not isinstance(name,str) or not 1<=len(name.strip())<=100 or type(active_level) is not int or not 0<=active_level<=12 or type(balance) is not int or not 0<=balance<=1000000000 or type(expected_revision) is not int or expected_revision<0:raise ValueError('Invalid boundary owner plan')
        with self.transaction():
            self.boundary_owner_plans(network_id)
            if self.db.execute('SELECT 1 FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone():raise ValueError('Connected plans cannot be edited')
            row=self.db.execute('SELECT revision FROM boundary_owner_plans WHERE network_id=? AND distance=?',(network_id,distance)).fetchone()
            if (row['revision'] if row else 0)!=expected_revision:raise DraftConflict('Owner plan changed')
            revision=expected_revision+1;updated_at=now()
            self.db.execute("""INSERT INTO boundary_owner_plans(network_id,distance,name,active_level,balance,revision,updated_at) VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(network_id,distance) DO UPDATE SET name=excluded.name,active_level=excluded.active_level,balance=excluded.balance,revision=excluded.revision,updated_at=excluded.updated_at""",
                (network_id,distance,name.strip(),active_level,balance,revision,updated_at))
            self.db.execute('INSERT INTO boundary_owner_plan_audit(actor_id,network_id,distance,revision,created_at) VALUES(?,?,?,?,?)',(actor,network_id,distance,revision,updated_at))
            return {'revision':revision,'updated_at':updated_at}

    def preview_slot_owners(self, participant_id):
        """Illustrative ancestry from current records and unconnected owner plans."""
        if type(participant_id) is not int or participant_id<1:raise ValueError('Invalid participant')
        person=self._participant(participant_id)
        plans={p['distance']:p for p in self.boundary_owner_plans(person['network_id'])}
        connected=self.db.execute('SELECT 1 FROM boundary_connections WHERE network_id=?',(person['network_id'],)).fetchone() is not None
        ancestor=person;depth=0;positions=[]
        for level in range(1,13):
            if ancestor is not None and ancestor['parent_id'] is not None:
                ancestor=self._participant(ancestor['parent_id']);depth+=1
                boundary=self.db.execute('SELECT distance FROM boundary_members WHERE participant_id=?',(ancestor['id'],)).fetchone()
                positions.append({'level':level,'source':'connected' if boundary else 'participant','participant_id':ancestor['id'],'name':ancestor['name'],'active_level':ancestor['active_level'],'distance_above_root':boundary['distance'] if boundary else None})
            else:
                ancestor=None;distance=level-depth+(12 if connected else 0);plan=None if connected else plans.get(distance)
                positions.append({'level':level,'source':'plan' if plan else 'missing','participant_id':None,'name':plan['name'] if plan else None,'active_level':plan['active_level'] if plan else None,'distance_above_root':distance})
        return {'network_id':person['network_id'],'participant_id':participant_id,'positions':positions}

    def verified_import_archive(self, network_id):
        """Recheck the immutable browser archive; not proof of its original event timestamps."""
        row=self.db.execute("""SELECT i.source_matrix,l.source_hash,l.archived_matrices_json FROM imported_networks i
            JOIN local_imports l ON l.id=i.import_id WHERE i.network_id=?""",(network_id,)).fetchone()
        if row is None:return None
        raw=row['archived_matrices_json']
        if not isinstance(raw,str) or len(raw.encode('utf8'))>2_000_000 or hashlib.sha256(raw.encode('utf8')).hexdigest()!=row['source_hash']:return False
        try:
            matrices=json.loads(raw)
            if not isinstance(matrices,list) or len(matrices)!=2 or row['source_matrix'] not in ('start','scale'):return False
            from .preview_import import replay
            scratch=Storage(':memory:')
            try:result,_=replay(scratch,row['source_matrix'],matrices[0 if row['source_matrix']=='start' else 1])
            finally:scratch.close()
            return row['source_hash'] if result['consistent'] else False
        except (ValueError,TypeError,OverflowError,sqlite3.Error,json.JSONDecodeError):return False

    def boundary_fingerprint(self, network_id, prices, max_events=100):
        digest=hashlib.sha256()
        digest.update(json.dumps({'algorithm':'boundary-replay-v2','prices':prices,'limit':max_events},sort_keys=True,separators=(',',':')).encode('utf8'))
        queries=(('network','SELECT * FROM networks WHERE id=? ORDER BY id'),
                 ('plans','SELECT * FROM boundary_owner_plans WHERE network_id=? ORDER BY distance'),
                 ('import','SELECT i.*,l.source_hash,l.archived_matrices_json FROM imported_networks i JOIN local_imports l ON l.id=i.import_id WHERE i.network_id=?'),
                 ('people','SELECT * FROM participants WHERE network_id=? ORDER BY id'),
                 ('activations','SELECT a.* FROM activations a JOIN participants p ON p.id=a.participant_id WHERE p.network_id=? ORDER BY a.id'),
                 ('rewards','SELECT r.* FROM rewards r JOIN activations a ON a.id=r.activation_id JOIN participants p ON p.id=a.participant_id WHERE p.network_id=? ORDER BY r.id'))
        for label,query in queries:
            digest.update(label.encode('ascii')+b'\0')
            for item in self.db.execute(query,(network_id,)):
                digest.update(json.dumps(tuple(item),ensure_ascii=False,separators=(',',':')).encode('utf8')+b'\n')
        return digest.hexdigest()

    def preview_boundary_replay(self, network_id, max_events=100):
        """Simulate in an isolated in-memory copy. This is not a transaction proposal."""
        if type(network_id) is not int or network_id<1 or type(max_events) is not int or not 1<=max_events<=100:raise ValueError('Invalid request')
        copy=Storage(':memory:')
        try:
            self.db.backup(copy.db)
            plans=copy.boundary_owner_plans(network_id)
            if copy.db.execute('SELECT 1 FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone():return {'ready':False,'reason':'already_connected'}
            if len(plans)!=12 or [x['distance'] for x in plans]!=list(range(1,13)):
                return {'ready':False,'reason':'missing_plans','missing':[i for i in range(1,13) if i not in {p['distance'] for p in plans}]}
            root=copy.db.execute('SELECT p.id,n.matrix_type FROM participants p JOIN networks n ON n.id=p.network_id WHERE p.network_id=? AND p.parent_id IS NULL',(network_id,)).fetchone()
            if root is None:raise ValueError('Root not found')
            prices=MATRICES[root['matrix_type']]
            inconsistent=[p['distance'] for p in plans if p['active_level'] and p['active_level']<12 and p['balance']>=prices[p['active_level']]]
            if inconsistent:return {'ready':False,'reason':'balance_requires_opening','positions':inconsistent}
            rows=copy.db.execute('''SELECT r.id,r.activation_id,r.amount,a.level,a.participant_id,p.name AS participant_name
                FROM rewards r JOIN activations a ON a.id=r.activation_id JOIN participants p ON p.id=a.participant_id
                WHERE p.network_id=? AND r.status='outside' ORDER BY r.id LIMIT ?''',(network_id,max_events+1)).fetchall()
            if len(rows)>max_events:return {'ready':False,'reason':'too_many_events','limit':max_events}
            snapshot=copy.boundary_fingerprint(network_id,prices,max_events)
            # The temporary hierarchy exists only in this private copy and is never persisted.
            copy.db.execute('DROP INDEX one_root_per_network')
            ids={};parent=None
            for plan in reversed(plans):
                parent=copy.db.execute('INSERT INTO participants(network_id,parent_id,name,balance,active_level) VALUES(?,?,?,?,?)',
                    (network_id,parent,plan['name'],plan['balance'],plan['active_level'])).lastrowid
                ids[plan['distance']]=parent
            copy.db.execute('UPDATE participants SET parent_id=? WHERE id=?',(ids[1],root['id']))
            start_outside=copy.db.execute("SELECT COUNT(*) FROM rewards WHERE status='outside'").fetchone()[0]
            details=[]
            with copy.suspend_activation_product_capture():
                for row in rows:
                    owner=copy._participant(row['participant_id'])
                    for _ in range(row['level']):owner=copy._participant(owner['parent_id'])
                    distance=next(i for i,pid in ids.items() if pid==owner['id'])
                    status='credited' if owner['active_level']>=row['level'] else 'pending'
                    copy.db.execute('UPDATE rewards SET recipient_id=?,status=? WHERE id=?',(owner['id'],status,row['id']))
                    if status=='credited':
                        copy._ledger(owner['id'],row['amount'],row['activation_id']);copy._advance(owner['id'])
                    else:copy._event(owner['id'],'pending',row['level'],row['amount'],row['activation_id'],row['participant_id'])
                    details.append({'activation_id':row['activation_id'],'participant_name':row['participant_name'],'level':row['level'],'amount':row['amount'],'owner_distance':distance,'owner_name':owner['name'],'status':status})
            remaining=copy.db.execute("SELECT COUNT(*) FROM rewards WHERE status='outside'").fetchone()[0]
            owner_results=[]
            for plan in plans:
                person=copy._participant(ids[plan['distance']])
                pending=copy.db.execute("SELECT COALESCE(SUM(amount),0) FROM rewards WHERE recipient_id=? AND status='pending'",(person['id'],)).fetchone()[0]
                owner_results.append({'distance':plan['distance'],'name':plan['name'],'initial_level':plan['active_level'],'level':person['active_level'],'initial_balance':plan['balance'],'balance':person['balance'],'pending_from_replay':pending})
            new_outside=remaining-(start_outside-len(rows))
            archive=copy.verified_import_archive(network_id);imported=archive is not None
            return {'ready':True,'snapshot':snapshot,'events':details,'owners':owner_results,'new_outside_events':new_outside,
                    'can_apply':(bool(rows) or imported) and (not imported or bool(archive)) and new_outside==0,'imported':imported,'archive_verified':bool(archive)}
        finally:copy.close()

    def apply_boundary_replay(self, network_id, expected_snapshot, prepared, actor, accept_reconstructed=False):
        """Attach and replay only if a fresh isolated preview exactly matches, atomically."""
        if type(network_id) is not int or network_id<1 or not isinstance(expected_snapshot,str) or len(expected_snapshot)!=64 or any(c not in '0123456789abcdef' for c in expected_snapshot):raise ValueError('Invalid request')
        if not isinstance(prepared,dict) or not prepared.get('ready') or prepared.get('snapshot')!=expected_snapshot:raise DraftConflict('Preview changed')
        if type(accept_reconstructed) is not bool:raise ValueError('Invalid acknowledgement')
        if prepared.get('new_outside_events')!=0:raise ValueError('Replay would create unresolved events')
        with self.transaction():
            if self.db.execute('SELECT 1 FROM boundary_connections WHERE network_id=?',(network_id,)).fetchone():raise ValueError('Already connected')
            imported=self.db.execute('SELECT l.source_hash FROM imported_networks i JOIN local_imports l ON l.id=i.import_id WHERE i.network_id=?',(network_id,)).fetchone()
            if imported and (not accept_reconstructed or not prepared.get('imported') or not prepared.get('archive_verified')):raise ValueError('Reconstructed history requires verified archive and acknowledgement')
            root=self.db.execute('SELECT p.id,n.matrix_type FROM participants p JOIN networks n ON n.id=p.network_id WHERE p.network_id=? AND p.parent_id IS NULL',(network_id,)).fetchone()
            if root is None:raise ValueError('Network not found')
            plans=self.boundary_owner_plans(network_id)
            if len(plans)!=12 or [p['distance'] for p in plans]!=list(range(1,13)):raise DraftConflict('Plans changed')
            if self.boundary_fingerprint(network_id,MATRICES[root['matrix_type']])!=expected_snapshot:raise DraftConflict('Inputs changed')
            rows=self.db.execute("""SELECT r.id,r.activation_id,r.amount,a.level,a.participant_id,p.name AS participant_name
                FROM rewards r JOIN activations a ON a.id=r.activation_id JOIN participants p ON p.id=a.participant_id
                WHERE p.network_id=? AND r.status='outside' ORDER BY r.id LIMIT 101""",(network_id,)).fetchall()
            if (not rows and not imported) or len(rows)>100:raise ValueError('Unsupported event count')
            outside_before=self.db.execute("SELECT COUNT(*) FROM rewards WHERE status='outside'").fetchone()[0]
            ids=self._attach_boundary(network_id,root['id'],plans,actor);details=[]
            with self.suspend_activation_product_capture():
                for row in rows:
                    owner=self._participant(row['participant_id'])
                    for _ in range(row['level']):owner=self._participant(owner['parent_id'])
                    distance=next((i for i,pid in ids.items() if pid==owner['id']),None)
                    if distance is None:raise ValueError('Unexpected owner')
                    status='credited' if owner['active_level']>=row['level'] else 'pending'
                    updated=self.db.execute("UPDATE rewards SET recipient_id=?,status=? WHERE id=? AND status='outside'",(owner['id'],status,row['id']))
                    if updated.rowcount!=1:raise DraftConflict('Reward changed')
                    if status=='credited':self._ledger(owner['id'],row['amount'],row['activation_id']);self._advance(owner['id'])
                    else:self._event(owner['id'],'pending',row['level'],row['amount'],row['activation_id'],row['participant_id'])
                    details.append({'activation_id':row['activation_id'],'participant_name':row['participant_name'],'level':row['level'],'amount':row['amount'],'owner_distance':distance,'owner_name':owner['name'],'status':status})
            if details!=prepared['events']:raise DraftConflict('Replay result changed')
            outside_after=self.db.execute("SELECT COUNT(*) FROM rewards WHERE status='outside'").fetchone()[0]
            if outside_after!=outside_before-len(rows):raise DraftConflict('Unexpected outside events')
            for plan,expected in zip(plans,prepared['owners']):
                person=self._participant(ids[plan['distance']]);pending=self.db.execute("SELECT COALESCE(SUM(amount),0) FROM rewards WHERE recipient_id=? AND status='pending'",(person['id'],)).fetchone()[0]
                if (person['active_level'],person['balance'],pending)!=(expected['level'],expected['balance'],expected['pending_from_replay']):raise DraftConflict('Replay totals changed')
            self.db.execute('INSERT INTO boundary_replay_audit(network_id,actor_id,event_count,snapshot,created_at) VALUES(?,?,?,?,?)',(network_id,actor,len(rows),expected_snapshot,now()))
            if imported:self.db.execute('INSERT INTO boundary_replay_import_audit(network_id,source_hash,accepted_at) VALUES(?,?,?)',(network_id,imported['source_hash'],now()))
            for sequence,(row,detail) in enumerate(zip(rows,details),1):
                self.db.execute('INSERT INTO boundary_replay_event_details(network_id,sequence,activation_id,source_participant_id,owner_participant_id,owner_distance,level,amount,processing_status) VALUES(?,?,?,?,?,?,?,?,?)',
                    (network_id,sequence,row['activation_id'],row['participant_id'],ids[detail['owner_distance']],detail['owner_distance'],row['level'],row['amount'],detail['status']))
            for plan,expected in zip(plans,prepared['owners']):
                self.db.execute('INSERT INTO boundary_replay_owner_details(network_id,distance,owner_participant_id,initial_level,final_level,initial_balance,final_balance,final_pending) VALUES(?,?,?,?,?,?,?,?)',
                    (network_id,plan['distance'],ids[plan['distance']],expected['initial_level'],expected['level'],expected['initial_balance'],expected['balance'],expected['pending_from_replay']))
            return {'connected':True,'replayed_count':len(rows),'visible_root_id':root['id']}

    def boundary_replay_history(self, network_id):
        if type(network_id) is not int or network_id<1:raise ValueError('Invalid network')
        if self.db.execute('SELECT 1 FROM networks WHERE id=?',(network_id,)).fetchone() is None:raise ValueError('Network not found')
        head=self.db.execute('SELECT a.event_count,a.created_at,p.label AS actor FROM boundary_replay_audit a JOIN principals p ON p.id=a.actor_id WHERE a.network_id=?',(network_id,)).fetchone()
        if head is None:return {'history':None}
        events=[dict(r) for r in self.db.execute('''SELECT d.sequence,d.activation_id,d.source_participant_id,s.name AS source_name,d.owner_distance,d.level,d.amount,d.processing_status
            FROM boundary_replay_event_details d JOIN participants s ON s.id=d.source_participant_id WHERE d.network_id=? ORDER BY d.sequence''',(network_id,))]
        owners=[dict(r) for r in self.db.execute('''SELECT d.distance,p.name,d.initial_level,d.final_level,d.initial_balance,d.final_balance,d.final_pending
            FROM boundary_replay_owner_details d JOIN participants p ON p.id=d.owner_participant_id WHERE d.network_id=? ORDER BY d.distance''',(network_id,))]
        return {'history':dict(head),'reconstructed':bool(self.db.execute('SELECT 1 FROM boundary_replay_import_audit WHERE network_id=?',(network_id,)).fetchone()),'details_available':len(events)==head['event_count'] and len(owners)==12,'events':events,'owners':owners}

    def create_principal(self, label, role):
        """Local operator provisioning only; this does not authenticate anyone."""
        if not isinstance(label,str) or not 1 <= len(label.strip()) <= 100 or role not in ('admin','partner'):
            raise ValueError('Invalid principal')
        with self.transaction():
            return self.db.execute('INSERT INTO principals(label,role,created_at) VALUES(?,?,?)',(label.strip(),role,now())).lastrowid

    def grant_membership(self, principal_id, participant_id):
        with self.transaction():
            principal=self.db.execute('SELECT role,enabled FROM principals WHERE id=?',(principal_id,)).fetchone()
            if principal is None or principal['role']!='partner' or not principal['enabled']:
                raise ValueError('Enabled partner principal required')
            participant=self._participant(participant_id)
            self.db.execute('INSERT INTO principal_memberships(principal_id,network_id,participant_id) VALUES(?,?,?)',
                            (principal_id,participant['network_id'],participant_id))

    def set_principal_enabled(self, principal_id, enabled):
        if type(enabled) is not bool:raise ValueError('Expected boolean')
        with self.transaction():
            result=self.db.execute('UPDATE principals SET enabled=? WHERE id=?',(int(enabled),principal_id))
            if result.rowcount!=1:raise ValueError('Principal not found')
            if not enabled:self.db.execute('UPDATE sessions SET revoked=1 WHERE principal_id=?',(principal_id,))

    def audit_event(self, actor_id, action, network_id=None, participant_id=None, product_id=None, level=None):
        """Append within the same transaction as the administrative mutation."""
        if not self.db.in_transaction:raise ValueError('Audit event requires a transaction')
        self.db.execute('INSERT INTO admin_audit_events(actor_id,action,network_id,participant_id,product_id,level,created_at) VALUES(?,?,?,?,?,?,?)',
                        (actor_id,action,network_id,participant_id,product_id,level,now()))

    def audit_history(self, limit=20, before_id=None):
        if type(limit) is not int or not 1<=limit<=100:raise ValueError('Invalid limit')
        if before_id is not None and (type(before_id) is not int or before_id<1):raise ValueError('Invalid cursor')
        sql='SELECT a.id,a.action,a.network_id,a.participant_id,a.product_id,a.level,a.created_at,p.label AS actor FROM admin_audit_events a JOIN principals p ON p.id=a.actor_id'
        args=[]
        if before_id is not None:sql+=' WHERE a.id<?';args.append(before_id)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return [dict(row) for row in self.db.execute(sql,args)]
