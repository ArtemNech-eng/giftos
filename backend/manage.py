"""Local-only administration of an isolated virtual database; never expose this as an API."""
import argparse
import json
from pathlib import Path
from .storage import Storage

def main():
    parser = argparse.ArgumentParser(description='Local virtual matrix administration (no network access).')
    parser.add_argument('--database', required=True, type=Path, help='Path to an existing database outside the web root')
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('network-create'); p.add_argument('matrix',choices=['start','scale']);p.add_argument('title');p.add_argument('--root-name',default='Вы')
    p = sub.add_parser('invite');p.add_argument('parent',type=int);p.add_argument('name')
    p = sub.add_parser('participant');p.add_argument('id',type=int)
    p = sub.add_parser('journal');p.add_argument('id',type=int)
    p = sub.add_parser('history');p.add_argument('id',type=int);p.add_argument('--limit',type=int,default=50);p.add_argument('--before',type=int);p.add_argument('--kind',choices=['activation','pending','credit','debit','outside'])
    p = sub.add_parser('overview');p.add_argument('id',type=int)
    p = sub.add_parser('slots');p.add_argument('id',type=int);p.add_argument('level',type=int);p.add_argument('--offset',type=int,default=0);p.add_argument('--limit',type=int,default=32)
    p = sub.add_parser('product-create');p.add_argument('title');p.add_argument('description');p.add_argument('--price',type=int)
    sub.add_parser('products')
    p = sub.add_parser('assign');p.add_argument('network',type=int);p.add_argument('level',type=int);p.add_argument('product',type=int)
    p = sub.add_parser('unassign');p.add_argument('network',type=int);p.add_argument('level',type=int)
    p = sub.add_parser('assignments');p.add_argument('network',type=int)
    args=parser.parse_args()
    if not args.database.is_file():parser.error('Database does not exist. Initialize it using python -m backend first.')
    store=Storage(str(args.database))
    try:
        if args.command=='network-create':
            network,root=store.create_network(args.matrix,args.title,args.root_name);result={'network_id':network,'root_id':root}
        elif args.command=='invite': result={'participant_id':store.invite(args.parent,args.name)}
        elif args.command=='participant': result=store.participant(args.id)
        elif args.command=='journal': result=store.journal(args.id)
        elif args.command=='history': result=store.history(args.id,args.limit,args.before,args.kind)
        elif args.command=='overview': result=store.overview(args.id)
        elif args.command=='slots': result=store.level_view(args.id,args.level,args.offset,args.limit)
        elif args.command=='product-create': result={'product_id':store.create_product(args.title,args.description,args.price)}
        elif args.command=='products': result=store.products()
        elif args.command=='assign': result=store.assign_product(args.network,args.level,args.product)
        elif args.command=='unassign': store.unassign_product(args.network,args.level);result={'ok':True}
        else: result=store.assignments(args.network)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except ValueError as exc:
        parser.exit(2,f'Ошибка: {exc}\n')
    finally:
        store.close()

if __name__=='__main__':main()
