"""Validate or reconstruct a browser matrix. Does not modify an existing network."""
import argparse
import json
from pathlib import Path
from .storage import Storage

MAX_BYTES=2_000_000

def read_export(path):
    path=Path(path)
    if path.stat().st_size>MAX_BYTES:raise ValueError('File is too large')
    with path.open('r',encoding='utf-8') as f:
        doc=json.load(f,parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Invalid numeric value')))
    return matrices_from_document(doc)

def matrices_from_document(doc):
    if not isinstance(doc,dict) or doc.get('format')!='giftos-local-matrices' or type(doc.get('version')) is not int or doc.get('version')!=1:
        raise ValueError('Unsupported export format')
    matrices=doc.get('matrices')
    if not isinstance(matrices,list) or len(matrices)!=2:raise ValueError('Expected two matrices')
    return matrices

def replay(store, kind, network):
    # Rebuilt activations are not proof of product assignments at the original time.
    with store.suspend_activation_product_capture():
        return _replay(store, kind, network)

def _replay(store, kind, network):
    people=network.get('people') if isinstance(network,dict) else None
    if not isinstance(people,list) or not 1<=len(people)<=200:raise ValueError('Invalid participant count')
    mapping={}
    root=people[0]
    if not isinstance(root,dict) or type(root.get('id')) is not int or root['id']!=0 or root.get('parent') is not None:raise ValueError('Invalid root')
    def name_for(person):
        name=person.get('name')
        if not isinstance(name,str) or not 1<=len(name.strip())<=100 or name!=name.strip():raise ValueError('Invalid participant name')
        return name
    network_id,root_id=store.create_network(kind,'Импорт: '+('Старт' if kind=='start' else 'Масштаб'),name_for(root));mapping[0]=root_id
    for person in people[1:]:
        if not isinstance(person,dict):raise ValueError('Invalid participant')
        pid,parent=person.get('id'),person.get('parent')
        if type(pid) is not int or pid<=0 or pid in mapping or type(parent) is not int or parent not in mapping:raise ValueError('Invalid tree ordering')
        mapping[pid]=store.invite(mapping[parent],name_for(person))
    mismatches=[]
    for p in people:
        if type(p.get('balance')) is not int or p['balance']<0 or type(p.get('active')) is not int:raise ValueError('Invalid participant state')
        paid=p.get('paid',[]);released=p.get('released',[])
        if not isinstance(paid,list) or not isinstance(released,list) or len(paid)>12 or len(released)>12 or any(x is not None and type(x) is not bool for x in paid+released):
            raise ValueError('Invalid activation state')
        calculated=store.participant(mapping[p['id']])
        records=store.db.execute('SELECT a.level,r.status FROM activations a JOIN rewards r ON r.activation_id=a.id WHERE a.participant_id=?',(mapping[p['id']],)).fetchall()
        statuses={r['level']-1:r['status'] for r in records}
        paid_matches=all((i<len(paid) and paid[i] is True)==(statuses.get(i) in ('pending','credited')) for i in range(12))
        released_matches=all((i<len(released) and released[i] is True)==(statuses.get(i)=='credited') for i in range(12))
        balance_matches=calculated['balance']==p['balance'];level_matches=calculated['active_level']==p['active']
        if not all((paid_matches,released_matches,balance_matches,level_matches)):
            mismatches.append({'participant_id':p['id'],'balance_matches':balance_matches,'level_matches':level_matches,'paid_matches':paid_matches,'released_matches':released_matches})
    return {'matrix':kind,'participants':len(people),'consistent':not mismatches,'mismatches':mismatches},network_id

def validate_matrices(matrices):
    result=[];store=Storage(':memory:')
    try:
        for kind,network in zip(('start','scale'),matrices):result.append(replay(store,kind,network)[0])
    finally:store.close()
    return result

def validate(path):
    return validate_matrices(read_export(path))

def main():
    parser=argparse.ArgumentParser(description='Check a browser export without writing to the database.')
    parser.add_argument('file',type=Path);args=parser.parse_args()
    try:result=validate(args.file)
    except (ValueError,OSError,json.JSONDecodeError) as exc:parser.exit(2,f'Cannot validate export: {exc}\n')
    print(json.dumps({'imported':False,'matrices':result},ensure_ascii=False,indent=2))
    if not all(x['consistent'] for x in result):raise SystemExit(1)

if __name__=='__main__':main()
