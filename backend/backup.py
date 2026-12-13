"""Private offline backup utilities for the virtual SQLite database.

Backups contain all data and must never be placed in a public web directory.
Restore creates a separate file, revokes sessions and never overwrites an existing database.
"""
import argparse
import os
import sqlite3
import tempfile
from pathlib import Path

REQUIRED_TABLES={'networks','participants','activations','rewards','ledger','products',
                 'product_assignments','participant_events','request_idempotency','principals','principal_memberships','local_imports','imported_networks','principal_credentials','sessions','admin_audit_events','product_drafts','product_publications','boundary_owner_plans','boundary_owner_plan_audit','boundary_connections','boundary_members','boundary_replay_audit','boundary_replay_event_details','boundary_replay_owner_details','boundary_replay_import_audit','virtual_activation_products','product_publication_versions','virtual_activation_publication_refs','product_publication_withdrawals','participant_name_versions','sponsor_listings','sponsor_moderation_audit','sponsor_listing_versions','sponsor_listing_archives','sponsor_listing_removals','sponsor_participant_links','sponsor_reports','sponsor_report_events','sponsor_appeals','sponsor_appeal_events','sponsor_appeal_outcomes','sponsor_report_outcomes'}

def open_readonly(path):
    file=Path(path).resolve(strict=True)
    if not file.is_file():raise ValueError('Source must be a regular file')
    return sqlite3.connect(file.as_uri()+'?mode=ro',uri=True,timeout=10)

def verify_connection(db):
    version=db.execute('PRAGMA user_version').fetchone()[0]
    if version!=29:raise ValueError('Unsupported database version; initialize or migrate first')
    if db.execute('PRAGMA quick_check').fetchone()[0]!='ok':raise ValueError('Database integrity check failed')
    names={row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not REQUIRED_TABLES.issubset(names):raise ValueError('Required tables are missing')
    if db.execute('PRAGMA foreign_key_check').fetchone() is not None:raise ValueError('Foreign key check failed')
    return version

def verify(path):
    db=open_readonly(path)
    try:return verify_connection(db)
    finally:db.close()

def create(source,destination):
    destination=Path(destination)
    if not destination.parent.is_dir():raise ValueError('Destination directory must already exist')
    if destination.exists() or destination.is_symlink():raise FileExistsError('Destination already exists')
    source_db=open_readonly(source)
    temp_path=None
    try:
        verify_connection(source_db)
        fd,temp_name=tempfile.mkstemp(prefix='.matrix-backup-',suffix='.sqlite3',dir=destination.parent)
        temp_path=Path(temp_name);os.close(fd)
        dest_db=sqlite3.connect(str(temp_path))
        try:source_db.backup(dest_db)
        finally:dest_db.close()
        verify(temp_path)
        # A hard link in the same directory publishes the finished backup atomically,
        # and fails if the destination was created since our initial check.
        os.link(temp_path,destination)
        return destination
    finally:
        source_db.close()
        if temp_path is not None:temp_path.unlink(missing_ok=True)

def restore(source, destination):
    """Restore a verified backup to a new private file and revoke all copied sessions.

    This does not switch a running service to the restored database. The source and
    any existing destination remain untouched, including on failure.
    """
    destination=Path(destination)
    if not destination.parent.is_dir():raise ValueError('Destination directory must already exist')
    if destination.exists() or destination.is_symlink():raise FileExistsError('Destination already exists')
    source_db=open_readonly(source);temp_path=None
    try:
        verify_connection(source_db)
        fd,temp_name=tempfile.mkstemp(prefix='.matrix-restore-',suffix='.sqlite3',dir=destination.parent)
        temp_path=Path(temp_name);os.close(fd)
        dest_db=sqlite3.connect(str(temp_path),isolation_level=None)
        try:
            source_db.backup(dest_db)
            verify_connection(dest_db)
            # Publish a single self-contained file, not a database plus a WAL sidecar.
            mode=dest_db.execute('PRAGMA journal_mode=DELETE').fetchone()[0]
            if mode.lower()!='delete':raise ValueError('Cannot prepare a standalone database')
            dest_db.execute('BEGIN IMMEDIATE')
            try:
                dest_db.execute('UPDATE sessions SET revoked=1 WHERE revoked=0')
                dest_db.commit()
            except BaseException:
                if dest_db.in_transaction:dest_db.rollback()
                raise
        finally:dest_db.close()
        verify(temp_path)
        # Refuse races with any file or symlink created at the destination.
        os.link(temp_path,destination)
        return destination
    finally:
        source_db.close()
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
            for suffix in ('-wal','-shm','-journal'):
                Path(str(temp_path)+suffix).unlink(missing_ok=True)

def main():
    parser=argparse.ArgumentParser(description='Private SQLite backup and verification for virtual data.')
    sub=parser.add_subparsers(dest='command',required=True)
    p=sub.add_parser('create');p.add_argument('source',type=Path);p.add_argument('destination',type=Path)
    p=sub.add_parser('verify');p.add_argument('database',type=Path)
    p=sub.add_parser('restore');p.add_argument('source',type=Path);p.add_argument('destination',type=Path);p.add_argument('--confirm-restore',action='store_true',help='Required: create a separate restored file with all sessions revoked')
    args=parser.parse_args()
    try:
        if args.command=='create':
            create(args.source,args.destination);print('Backup created and verified.')
        elif args.command=='restore':
            if not args.confirm_restore:parser.error('Specify --confirm-restore to create a separate restored database.')
            restore(args.source,args.destination);print('Restored to a new file; copied sessions were revoked. Running services were not changed.')
        else:verify(args.database);print('Database verified.')
    except (ValueError,OSError,sqlite3.Error) as exc:
        parser.exit(2,f'Backup operation failed: {exc}\n')

if __name__=='__main__':main()
