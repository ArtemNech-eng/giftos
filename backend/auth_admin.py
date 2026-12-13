"""Set up the first local admin without accepting passwords through CLI arguments."""
import argparse
import getpass
import sqlite3
import sys
from pathlib import Path
from .storage import Storage
from .auth import Auth

def main():
    parser=argparse.ArgumentParser(description='Local first-admin setup; no public registration.')
    parser.add_argument('--database',required=True,type=Path)
    parser.add_argument('label',help='Administrator login name (not a password)')
    args=parser.parse_args()
    if not args.database.is_file():parser.error('Database must already exist')
    if not sys.stdin.isatty():parser.error('An interactive terminal is required for password input')
    first=getpass.getpass('Administrator password: ');second=getpass.getpass('Repeat password: ')
    if first!=second:parser.error('Passwords do not match')
    store=Storage(args.database)
    try:
        with store.transaction():
            if store.db.execute("SELECT 1 FROM principals WHERE role='admin' LIMIT 1").fetchone():
                raise ValueError('An administrator already exists')
            principal=store.create_principal(args.label,'admin')
            Auth(store).set_password_local(principal,first)
        print('Local administrator created. Browser login is not enabled.')
    except (ValueError,sqlite3.Error) as exc:parser.exit(2,f'Cannot set up administrator: {exc}\n')
    finally:store.close()

if __name__=='__main__':main()
