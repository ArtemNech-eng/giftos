"""Initialize a local SQLite database. No web server or public access is enabled."""
import argparse
from pathlib import Path
from .storage import Storage

def main():
    parser = argparse.ArgumentParser(description='Initialize local virtual matrix storage (no public API).')
    parser.add_argument('database', type=Path, help='SQLite file path; keep outside public web directories')
    args = parser.parse_args()
    if args.database.exists():
        parser.error('Database already exists; refusing to overwrite or change it')
    args.database.parent.mkdir(parents=True, exist_ok=True)
    store = Storage(str(args.database))
    store.close()
    args.database.chmod(0o600)
    print(f'Local database initialized: {args.database}')

if __name__ == '__main__':
    main()
