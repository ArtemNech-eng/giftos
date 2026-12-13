"""Explicit offline import into new networks; never overwrite existing networks."""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path
from .storage import Storage,now
from .backup import verify
from .preview_import import read_export,replay

def import_into(store,matrices):
    """Create two networks atomically; caller must authorize and obtain consent."""
    canonical=json.dumps(matrices,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
    if len(canonical.encode('utf8'))>2_000_000:raise ValueError('Import is too large')
    digest=hashlib.sha256(canonical.encode('utf8')).hexdigest()
    with store.transaction():
        if store.db.execute('SELECT 1 FROM local_imports WHERE source_hash=?',(digest,)).fetchone():raise ValueError('This export was already imported')
        import_id=store.db.execute('INSERT INTO local_imports(source_hash,archived_matrices_json,imported_at) VALUES(?,?,?)',(digest,canonical,now())).lastrowid
        result=[]
        for kind,network in zip(('start','scale'),matrices):
            checked,network_id=replay(store,kind,network)
            if not checked['consistent']:raise ValueError(f'{kind}: balances, levels or reward states differ; import cancelled')
            store.db.execute('INSERT INTO imported_networks(network_id,import_id,source_matrix) VALUES(?,?,?)',(network_id,import_id,kind))
            result.append({'matrix':kind,'network_id':network_id,'participants':checked['participants']})
        return {'import_id':import_id,'networks':result}

def import_matrices(database,file):
    database=Path(database)
    if not database.is_file():raise ValueError('Database must already exist')
    verify(database)
    matrices=read_export(file)
    store=Storage(database)
    try:return import_into(store,matrices)
    finally:store.close()

def main():
    parser=argparse.ArgumentParser(description='Import browser matrices into NEW isolated networks; original history is archived.')
    parser.add_argument('--database',type=Path,required=True);parser.add_argument('--file',type=Path,required=True)
    parser.add_argument('--confirm-import',action='store_true',help='Required: understand that two new networks will be created')
    args=parser.parse_args()
    if not args.confirm_import:parser.error('Specify --confirm-import after reviewing the preview and backup.')
    try:result=import_matrices(args.database,args.file)
    except (ValueError,OSError,sqlite3.Error) as exc:parser.exit(2,f'Import cancelled: {exc}\n')
    print(json.dumps(result,ensure_ascii=False,indent=2))

if __name__=='__main__':main()
