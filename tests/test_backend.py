import unittest
from backend.storage import Storage, DraftConflict

class MatrixStorageTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:')
        self.net,self.root=self.s.create_network('start','Матрица')
    def tearDown(self): self.s.close()

    def test_activations_and_network_propagation(self):
        a=self.s.invite(self.root,'A'); b=self.s.invite(self.root,'B')
        self.assertEqual((self.s.participant(self.root)['active_level'],self.s.participant(self.root)['balance']),(2,200))
        children=[self.s.invite(parent,str(i)) for parent in (a,b) for i in range(2)]
        self.assertEqual(self.s.participant(self.root)['balance'],200)
        for child in children:
            self.s.invite(child,'X');self.s.invite(child,'Y')
        root=self.s.participant(self.root)
        self.assertEqual((root['active_level'],root['balance']),(3,900))
        self.assertEqual([row['amount'] for row in self.s.journal(self.root)],[300,300,-400,400,400,-900,400,400])

    def test_limit_and_rollback(self):
        self.s.invite(self.root,'A');self.s.invite(self.root,'B')
        with self.assertRaises(ValueError): self.s.invite(self.root,'C')
        self.assertEqual(self.s.db.execute('SELECT COUNT(*) FROM participants').fetchone()[0],3)
        self.assertEqual(self.s.participant(self.root)['balance'],200)

    def test_pending_then_open(self):
        a=self.s.invite(self.root,'A');child=self.s.invite(a,'B')
        # Reach an early activation with a modeled credit while root is still closed.
        with self.s.transaction():
            self.s.db.execute('UPDATE participants SET balance=400 WHERE id=?',(child,))
            self.s._advance(child)
        row=self.s.db.execute("SELECT status FROM rewards r JOIN activations a ON a.id=r.activation_id WHERE a.participant_id=? AND a.level=2",(child,)).fetchone()
        self.assertEqual(row['status'],'pending')
        self.s.invite(self.root,'C')
        self.assertEqual(self.s.participant(self.root)['balance'],600)
        self.assertEqual(self.s.db.execute("SELECT COUNT(*) FROM rewards WHERE recipient_id=? AND status='pending'",(self.root,)).fetchone()[0],0)

    def test_two_networks_are_isolated(self):
        _,other=self.s.create_network('scale','Масштаб')
        self.s.invite(other,'A');self.s.invite(other,'B')
        self.assertEqual(self.s.participant(other)['balance'],23333)
        self.assertEqual(self.s.participant(self.root)['balance'],0)

if __name__=='__main__':unittest.main()

class CatalogStorageTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.network,_=self.s.create_network('start','Start')
    def tearDown(self): self.s.close()
    def test_product_assignment_and_isolation(self):
        product=self.s.create_product('Курс','Практики',500)
        self.assertEqual(self.s.assign_product(self.network,1,product),{'entry':300,'price':500})
        self.assertEqual(self.s.assignments(self.network)[0]['title'],'Курс')
        with self.assertRaises(ValueError):self.s.assign_product(self.network,13,product)
        with self.assertRaises(ValueError):self.s.assign_product(self.network,2,999)
        self.assertEqual(len(self.s.assignments(self.network)),1)
        self.s.unassign_product(self.network,1);self.assertEqual(self.s.assignments(self.network),[])
    def test_invalid_products_rejected(self):
        for price in (-1,True,1.5,1_000_000_001):
            with self.assertRaises(ValueError):self.s.create_product('Курс','Описание',price)
        with self.assertRaises(ValueError):self.s.create_product(' ','Описание')
        self.assertEqual(self.s.products(),[])

class ReadModelTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.network,self.root=self.s.create_network('start','Start')
    def tearDown(self): self.s.close()
    def test_overview_and_binary_slot_positions(self):
        left=self.s.invite(self.root,'A');right=self.s.invite(self.root,'B');grandchild=self.s.invite(right,'C')
        overview=self.s.overview(self.root)
        self.assertEqual((overview['participant']['balance'],overview['direct_partners'],overview['next_entry'],overview['amount_needed']),(200,2,900,700))
        slots=self.s.level_view(self.root,2)['slots']
        self.assertEqual([s['status'] for s in slots],['empty','empty','awaiting_activation','empty'])
        self.assertEqual(slots[2]['participant']['id'],grandchild)
        self.assertEqual(len(self.s.level_view(self.root,12,4064,32)['slots']),32)
    def test_invalid_pagination(self):
        for offset,limit in [(-1,1),(0,101),(2,1)]:
            with self.assertRaises(ValueError):self.s.level_view(self.root,1,offset,limit)

class EventHistoryTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');_,self.root=self.s.create_network('start','Start')
    def tearDown(self):self.s.close()
    def test_history_pagination_and_filter(self):
        self.s.invite(self.root,'A');self.s.invite(self.root,'B')
        history=self.s.history(self.root)
        self.assertEqual([x['kind'] for x in history],['outside','activation','debit','credit','credit'])
        self.assertEqual([x['balance_after'] for x in history],[200,200,200,600,300])
        self.assertEqual(len(self.s.history(self.root,kind='credit')),2)
        first=self.s.history(self.root,limit=2)
        second=self.s.history(self.root,limit=2,before_id=first[-1]['id'])
        self.assertEqual(first+second,history[:4])
        with self.assertRaises(ValueError):self.s.history(self.root,kind='unknown')

class BoundaryPositionTests(unittest.TestCase):
    def test_owner_position_counts_from_root_without_guessing_identity(self):
        s=Storage(':memory:')
        try:
            network,root=s.create_network('start','test')
            child=s.invite(root,'A');s.invite(root,'B')
            with s.transaction():
                s.db.execute('UPDATE participants SET balance=400 WHERE id=?',(child,))
                s._advance(child)
            rows=s.outside_rewards(network)
            self.assertEqual({(r['participant_id'],r['level'],r['distance_above_root']) for r in rows}, {(root,2,2),(child,2,1)})
            self.assertEqual(s.participant(root)['balance'],200)
        finally:s.close()

class BoundaryReplayPreviewTests(unittest.TestCase):
    def test_read_only_replay_with_automatic_opening_and_pending(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','test');admin=s.create_principal('admin','admin')
            first=s.invite(root,'A');s.invite(root,'B') # root level 2, missing owner 2
            with s.transaction():
                s.db.execute('UPDATE participants SET balance=400 WHERE id=?',(first,));s._advance(first) # owner 1, level 2
            self.assertEqual(s.preview_boundary_replay(net)['reason'],'missing_plans')
            for distance in range(1,13):s.save_boundary_owner_plan(net,distance,f'Owner {distance}',2 if distance==1 else 1,500 if distance==1 else 0,0,admin)
            before=[tuple(r) for r in s.db.execute('SELECT * FROM rewards ORDER BY id')]
            preview=s.preview_boundary_replay(net)
            self.assertTrue(preview['ready']);self.assertEqual(len(preview['events']),2)
            self.assertEqual([e['status'] for e in preview['events']],['pending','credited'])
            first_owner=preview['owners'][0];self.assertEqual((first_owner['balance'],first_owner['level']),(0,3))
            self.assertEqual(preview['owners'][3]['pending_from_replay'],900)
            self.assertEqual(preview['owners'][1]['pending_from_replay'],400)
            self.assertEqual([tuple(r) for r in s.db.execute('SELECT * FROM rewards ORDER BY id')],before)
            self.assertEqual(s.participant(root)['balance'],200)
        finally:s.close()

    def test_inconsistent_input_blocks_preview(self):
        s=Storage(':memory:')
        try:
            net,_=s.create_network('start','test');admin=s.create_principal('admin','admin')
            for i in range(1,13):s.save_boundary_owner_plan(net,i,str(i),1,400 if i==1 else 0,0,admin)
            self.assertEqual(s.preview_boundary_replay(net)['reason'],'balance_requires_opening')
        finally:s.close()

class BoundaryReplaySnapshotTests(unittest.TestCase):
    def test_fingerprint_changes_with_relevant_inputs_but_not_other_networks(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','One');other,other_root=s.create_network('start','Other');admin=s.create_principal('admin','admin')
            for i in range(1,13):s.save_boundary_owner_plan(net,i,f'Owner {i}',1,0,0,admin)
            first=s.preview_boundary_replay(net)['snapshot'];self.assertEqual(first,s.preview_boundary_replay(net)['snapshot'])
            s.invite(other_root,'Other child');self.assertEqual(first,s.preview_boundary_replay(net)['snapshot'])
            s.invite(root,'Child');changed=s.preview_boundary_replay(net)['snapshot'];self.assertNotEqual(first,changed)
            s.save_boundary_owner_plan(net,1,'New name',1,0,1,admin);self.assertNotEqual(changed,s.preview_boundary_replay(net)['snapshot'])
        finally:s.close()

class SlotOwnerPreviewTests(unittest.TestCase):
    def test_ancestors_and_unconnected_boundary_plans(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Test');admin=s.create_principal('admin','admin')
            child=s.invite(root,'A');grandchild=s.invite(child,'B')
            s.save_boundary_owner_plan(net,1,'Above',3,0,0,admin)
            before=s.participant(root)['balance'];result=s.preview_slot_owners(grandchild)['positions']
            self.assertEqual((result[0]['source'],result[0]['participant_id']),( 'participant',child))
            self.assertEqual((result[1]['source'],result[1]['participant_id']),( 'participant',root))
            self.assertEqual((result[2]['source'],result[2]['name'],result[2]['distance_above_root']),('plan','Above',1))
            self.assertEqual((result[3]['source'],result[3]['distance_above_root']),('missing',2))
            self.assertEqual(s.participant(root)['balance'],before)
        finally:s.close()

class ConnectedBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.net,self.root=self.s.create_network('start','Network');self.admin=self.s.create_principal('admin','admin')
        for i in range(1,13):self.s.save_boundary_owner_plan(self.net,i,str(i),2,500 if i==2 else 0,0,self.admin)
    def tearDown(self):self.s.close()
    def test_future_rewards_reach_connected_owners_and_advance(self):
        self.s.connect_boundary_for_empty_network(self.net,[1]*12,self.admin)
        members={r['distance']:r['participant_id'] for r in self.s.db.execute('SELECT * FROM boundary_members')}
        self.s.invite(self.root,'A');self.s.invite(self.root,'B')
        owner=self.s.participant(members[2]);self.assertEqual((owner['active_level'],owner['balance']),(3,0))
        self.assertEqual(self.s.db.execute("SELECT SUM(amount) FROM rewards WHERE recipient_id=? AND status='pending'",(members[5],)).fetchone()[0],900)
        self.assertEqual(self.s.participant(self.root)['balance'],200)
        self.assertEqual(self.s.preview_slot_owners(self.root)['positions'][1]['source'],'connected')
        with self.assertRaises(ValueError):self.s.invite(members[1],'unknown branch')
        with self.assertRaises(ValueError):self.s.save_boundary_owner_plan(self.net,1,'other',2,0,1,self.admin)
    def test_existing_network_and_stale_plan_rejected_without_changes(self):
        with self.assertRaises(DraftConflict):self.s.connect_boundary_for_empty_network(self.net,[2]+[1]*11,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM participants').fetchone()[0],1)
        self.s.invite(self.root,'A')
        with self.assertRaises(ValueError):self.s.connect_boundary_for_empty_network(self.net,[1]*12,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)

class ApplyBoundaryReplayTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.net,self.root=self.s.create_network('start','Test');self.admin=self.s.create_principal('admin','admin')
        self.a=self.s.invite(self.root,'A');self.s.invite(self.root,'B')
        with self.s.transaction():self.s.db.execute('UPDATE participants SET balance=400 WHERE id=?',(self.a,));self.s._advance(self.a)
        for i in range(1,13):self.s.save_boundary_owner_plan(self.net,i,str(i),2 if i==1 else 1,500 if i==1 else 0,0,self.admin)
    def tearDown(self):self.s.close()
    def test_apply_matches_preview_and_future_rewards(self):
        product=self.s.create_product('Product','Description',900);self.s.assign_product(self.net,3,product)
        before=self.s.preview_boundary_replay(self.net);self.assertTrue(before['can_apply'])
        applied=self.s.apply_boundary_replay(self.net,before['snapshot'],before,self.admin);self.assertEqual(applied['replayed_count'],2)
        members={r['distance']:r['participant_id'] for r in self.s.db.execute('SELECT * FROM boundary_members')}
        self.assertEqual((self.s.participant(members[1])['active_level'],self.s.participant(members[1])['balance']),(3,0))
        self.assertIsNone(self.s.activation_product_history(members[1])[0]['status'])  # reconstructed opening, not a historical product assignment
        self.assertEqual(self.s.db.execute("SELECT SUM(amount) FROM rewards WHERE recipient_id=? AND status='pending'",(members[2],)).fetchone()[0],400)
        self.assertEqual(self.s.db.execute("SELECT SUM(amount) FROM rewards WHERE recipient_id=? AND status='pending'",(members[4],)).fetchone()[0],900)
        self.assertEqual(self.s.db.execute('SELECT event_count FROM boundary_replay_audit').fetchone()[0],2)
        history=self.s.boundary_replay_history(self.net);self.assertTrue(history['details_available']);self.assertEqual(len(history['events']),2);self.assertEqual(history['owners'][0]['final_level'],3)
        with self.assertRaises(ValueError):self.s.apply_boundary_replay(self.net,before['snapshot'],before,self.admin)
    def test_detail_write_failure_rolls_back_all_changes(self):
        preview=self.s.preview_boundary_replay(self.net)
        self.s.db.execute("CREATE TRIGGER block_replay BEFORE INSERT ON boundary_replay_event_details BEGIN SELECT RAISE(ABORT,'failure'); END")
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError):self.s.apply_boundary_replay(self.net,preview['snapshot'],preview,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_replay_audit').fetchone()[0],0)
        self.assertEqual(self.s.db.execute("SELECT count(*) FROM rewards WHERE status='outside'").fetchone()[0],2)

    def test_stale_and_unexpected_outcome_roll_back(self):
        preview=self.s.preview_boundary_replay(self.net)
        import copy
        invalid=copy.deepcopy(preview);invalid['owners'][0]['balance']+=1
        with self.assertRaises(DraftConflict):self.s.apply_boundary_replay(self.net,preview['snapshot'],invalid,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)
        self.assertEqual(self.s.db.execute("SELECT count(*) FROM rewards WHERE status='outside'").fetchone()[0],2)
        self.s.save_boundary_owner_plan(self.net,1,'changed',2,500,1,self.admin)
        with self.assertRaises(DraftConflict):self.s.apply_boundary_replay(self.net,preview['snapshot'],preview,self.admin)
        self.assertEqual(self.s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)

class BoundaryReplayBlockingTests(unittest.TestCase):
    def test_replay_rejects_incomplete_and_empty_inputs(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Test');admin=s.create_principal('admin','admin')
            for i in range(1,13):s.save_boundary_owner_plan(net,i,str(i),1,0,0,admin)
            empty=s.preview_boundary_replay(net);self.assertFalse(empty['can_apply'])
            with self.assertRaises(ValueError):s.apply_boundary_replay(net,empty['snapshot'],empty,admin)
            s.invite(root,'A');s.invite(root,'B');prepared=s.preview_boundary_replay(net)
            prepared['new_outside_events']=1
            with self.assertRaises(ValueError):s.apply_boundary_replay(net,prepared['snapshot'],prepared,admin)
            self.assertEqual(s.db.execute('SELECT count(*) FROM boundary_connections').fetchone()[0],0)
        finally:s.close()

class ActivationProductSnapshotTests(unittest.TestCase):
    def test_snapshot_is_immutable_and_does_not_grant_purchase(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');product=s.create_product('Published title','Description',300)
            s.save_product_draft(product,'Private text',0)
            s.publish_product(product,1,0,{'title':'Published title','description':'Description','price':300})
            s.update_product(product,'Changed draft title','New description',400)
            s.assign_product(net,1,product);child=s.invite(root,'Child')
            row=s.activation_product_history(child)[0]
            self.assertEqual((row['status'],row['product_title'],row['product_price'],row['publication_revision']),('published','Published title',300,1))
            self.assertNotIn('body',row)
            s.unassign_product(net,1);s.delete_product(product)
            after=s.activation_product_history(child)[0];self.assertEqual(after,{**row,'edition_available':0})
        finally:s.close()
    def test_unassigned_unpublished_and_automatic_activation(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');product=s.create_product('Draft product','Description',None)
            s.assign_product(net,2,product)
            first=s.invite(root,'A');s.invite(root,'B')
            self.assertEqual(s.activation_product_history(first)[0]['status'],'unassigned')
            self.assertEqual(s.activation_product_history(root)[0]['status'],'unpublished')
            self.assertEqual(s.activation_product_history(root)[0]['product_title'],'Draft product')
        finally:s.close()
    def test_suspension_restores_even_on_error(self):
        s=Storage(':memory:')
        try:
            with self.assertRaises(ValueError):
                with s.suspend_activation_product_capture():raise ValueError()
            self.assertTrue(s.capture_activation_products)
        finally:s.close()

class PublishedEditionTests(unittest.TestCase):
    def test_edition_is_stable_for_new_activation_and_deleted_with_product(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');pid=s.create_product('Course','Description',300)
            s.save_product_draft(pid,'First version',0);s.publish_product(pid,1,0,{'title':'Course','description':'Description','price':300})
            s.assign_product(net,1,pid);child=s.invite(root,'A')
            s.save_product_draft(pid,'Second version',1);s.publish_product(pid,2,1,{'title':'Course','description':'Description','price':300})
            self.assertEqual(s.product_version(pid,1)['body'],'First version');self.assertEqual(s.product_version(pid,2)['body'],'Second version')
            self.assertEqual([v['revision'] for v in s.product_version_history(pid)], [2,1])
            row=s.activation_product_history(child)[0];self.assertEqual((row['publication_revision'],row['edition_available']),(1,1))
            s.unassign_product(net,1);s.delete_product(pid)
            self.assertEqual(s.activation_product_history(child)[0]['edition_available'],0)
            self.assertEqual(s.db.execute('SELECT count(*) FROM product_publication_versions').fetchone()[0],0)
        finally:s.close()
    def test_migration_preserves_latest_but_does_not_guess_old_links(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'db';s=Storage(path);net,root=s.create_network('start','Network');pid=s.create_product('Course','Description',300)
            s.save_product_draft(pid,'Latest',0);s.publish_product(pid,1,0,{'title':'Course','description':'Description','price':300});s.assign_product(net,1,pid);child=s.invite(root,'A')
            s.db.execute('DROP TABLE virtual_activation_publication_refs');s.db.execute('DROP TABLE product_publication_versions');s.db.execute('PRAGMA user_version=15');s.close()
            s=Storage(path)
            try:self.assertEqual(s.product_version(pid,1)['body'],'Latest');self.assertEqual(s.activation_product_history(child)[0]['edition_available'],0)
            finally:s.close()

class ActivationEditionReadTests(unittest.TestCase):
    def test_exact_version_is_scoped_to_activation_and_removed_with_product(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');p=s.create_product('Курс','Описание',300)
            s.save_product_draft(p,'Материал один',0);s.publish_product(p,1,0,{'title':'Курс','description':'Описание','price':300});s.assign_product(net,1,p)
            first=s.invite(root,'A');activation=s.activation_product_history(first)[0]['activation_id']
            s.save_product_draft(p,'Материал два',1);s.publish_product(p,2,1,{'title':'Курс','description':'Описание','price':300})
            self.assertEqual(s.activation_product_edition(first,activation)['body'],'Материал один')
            with self.assertRaises(ValueError):s.activation_product_edition(root,activation)
            s.unassign_product(net,1);s.delete_product(p)
            with self.assertRaises(ValueError):s.activation_product_edition(first,activation)
        finally:s.close()

class RestorePublishedEditionTests(unittest.TestCase):
    def test_restores_only_draft_body_and_preserves_publication(self):
        s=Storage(':memory:')
        try:
            product=s.create_product('Original','Description',300);meta={'title':'Original','description':'Description','price':300}
            s.save_product_draft(product,'First text',0);s.publish_product(product,1,0,meta)
            s.save_product_draft(product,'Second text',1);s.publish_product(product,2,1,meta)
            digest=s.product_version(product,1)['body_hash']
            result=s.restore_draft_from_version(product,1,2,digest);self.assertEqual(result['revision'],3)
            self.assertEqual(s.product_draft(product)['body'],'First text')
            self.assertEqual(s.product_publication(product)['published']['body'],'Second text')
            self.assertEqual(s.product_publication(product)['published']['revision'],2)
            self.assertEqual(s.product_publication(product)['current'],meta)
            with self.assertRaises(DraftConflict):s.restore_draft_from_version(product,1,2,digest)
            with self.assertRaises(ValueError):s.restore_draft_from_version(product,99,3,digest)
            with self.assertRaises(DraftConflict):s.restore_draft_from_version(product,1,3,'0'*64)
            self.assertEqual(s.product_draft(product)['revision'],3)
        finally:s.close()

class WithdrawalTests(unittest.TestCase):
    def test_withdrawal_preserves_prior_edition_and_disables_future_capture(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');p=s.create_product('Course','Description',300);meta={'title':'Course','description':'Description','price':300}
            s.save_product_draft(p,'First edition',0);s.publish_product(p,1,0,meta);s.assign_product(net,1,p)
            first=s.invite(root,'A');old=s.activation_product_history(first)[0]
            s.withdraw_publication(p,1)
            self.assertTrue(s.product_publication(p)['withdrawn']);self.assertTrue(s.products()[0]['publication_withdrawn'])
            with self.assertRaises(DraftConflict):s.withdraw_publication(p,1)
            second=s.invite(root,'B');after=s.activation_product_history(second)[0]
            self.assertEqual((after['status'],after['edition_available']),('unpublished',0))
            self.assertEqual(s.activation_product_edition(first,old['activation_id'])['body'],'First edition')
            s.publish_product(p,1,1,meta);self.assertFalse(s.product_publication(p)['withdrawn'])
            third=s.invite(first,'C');current=s.activation_product_history(third)[0]
            self.assertEqual((current['status'],current['publication_revision'],current['edition_available']),('published',2,1))
            self.assertEqual(s.product_version(p,1)['body'],'First edition')
        finally:s.close()

class InvitationPreviewTests(unittest.TestCase):
    def test_preview_no_side_effects_and_detects_relevant_changes(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');p=s.create_product('Course','Description',300)
            s.save_product_draft(p,'Material',0);s.publish_product(p,1,0,{'title':'Course','description':'Description','price':300});s.assign_product(net,1,p)
            first=s.invite(root,'A');before=s.participant(root)['balance']
            preview=s.preview_invitation(net,root,'B');self.assertTrue(preview['ready'])
            self.assertEqual(s.participant(root)['balance'],before)
            self.assertEqual(s.db.execute('SELECT count(*) FROM participants WHERE network_id=?',(net,)).fetchone()[0],2)
            self.assertEqual(preview['events'][0]['product_status'],'published')
            self.assertTrue(any(e['kind']=='debit' and e['participant_name']=='Вы' and e['amount']==-400 for e in preview['events']))
            self.assertEqual(preview['snapshot'],s.invitation_fingerprint(net,root,'B'))
            self.assertNotEqual(preview['snapshot'],s.invitation_fingerprint(net,root,'Other'))
            other,other_root=s.create_network('start','Other');s.invite(other_root,'X')
            self.assertEqual(preview['snapshot'],s.invitation_fingerprint(net,root,'B'))
            s.withdraw_publication(p,1);self.assertNotEqual(preview['snapshot'],s.invitation_fingerprint(net,root,'B'))
        finally:s.close()

class ParticipantRenameTests(unittest.TestCase):
    def test_name_revision_prevents_stale_or_aba_edits_without_touching_balances(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');child=s.invite(root,'A');before=s.participant(root)['balance']
            self.assertEqual(s.rename_participant(net,child,'B',0)['revision'],1)
            self.assertEqual(s.rename_participant(net,child,'A',1)['revision'],2)
            with self.assertRaises(DraftConflict):s.rename_participant(net,child,'C',0)
            with self.assertRaises(ValueError):s.rename_participant(net+999,child,'C',2)
            self.assertEqual(s.participant(child)['name'],'A');self.assertEqual(s.overview(child)['name_revision'],2)
            self.assertEqual(s.participant(root)['balance'],before)
        finally:s.close()

class ParticipantLevelSummaryTests(unittest.TestCase):
    def test_occupied_credited_and_pending_then_released(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network');a=s.invite(root,'A');grandchild=s.invite(a,'G')
            with s.transaction():s.db.execute('UPDATE participants SET balance=400 WHERE id=?',(grandchild,));s._advance(grandchild)
            before=s.participant(root)['balance'];levels=s.participant_level_summary(root)['levels']
            self.assertEqual(len(levels),12);self.assertEqual((levels[0]['occupied'],levels[0]['credited_count'],levels[0]['credited_amount']),(1,1,300))
            self.assertEqual((levels[1]['occupied'],levels[1]['opened'],levels[1]['pending_count'],levels[1]['pending_amount']),(1,False,1,400))
            self.assertEqual(s.participant(root)['balance'],before)
            s.invite(root,'B');levels=s.participant_level_summary(root)['levels']
            self.assertEqual((levels[0]['occupied'],levels[0]['credited_count'],levels[0]['credited_amount']),(2,2,600))
            self.assertEqual((levels[1]['opened'],levels[1]['credited_count'],levels[1]['credited_amount'],levels[1]['pending_amount']),(True,1,400,0))
            self.assertEqual(levels[11]['slots'],4096)
        finally:s.close()
    def test_rejects_nonbinary_tree_and_preserves_nested_transaction(self):
        s=Storage(':memory:')
        try:
            net,root=s.create_network('start','Network')
            with self.assertRaises(RuntimeError):
                with s.transaction():
                    s.participant_level_summary(root)
                    self.assertTrue(s.db.in_transaction);raise RuntimeError()
            for i in range(3):s.db.execute('INSERT INTO participants(network_id,parent_id,name) VALUES(?,?,?)',(net,root,str(i)))
            with self.assertRaises(ValueError):s.participant_level_summary(root)
            self.assertFalse(s.db.in_transaction)
        finally:s.close()
