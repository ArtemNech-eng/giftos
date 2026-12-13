import sqlite3
import unittest
from backend.storage import Storage
from backend.access import Access,AccessDenied

class AccessPolicyTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.n,self.a=self.s.create_network('start','One');self.b=self.s.invite(self.a,'B')
        self.admin=self.s.create_principal('operator','admin');self.partner=self.s.create_principal('member','partner');self.other=self.s.create_principal('other','partner')
        self.s.grant_membership(self.partner,self.a);self.s.grant_membership(self.other,self.b);self.access=Access(self.s)
    def tearDown(self):self.s.close()
    def test_scope_and_redaction(self):
        self.assertEqual(self.access.overview(self.partner,self.a)['participant']['id'],self.a)
        self.assertNotIn('parent_id',self.access.overview(self.partner,self.a)['participant'])
        with self.assertRaises(AccessDenied):self.access.overview(self.partner,self.b)
        self.assertEqual(self.access.overview(self.admin,self.b)['participant']['id'],self.b)
        self.assertEqual(self.access.slots(self.partner,self.a,1)['slots'][0]['participant'],{'occupied':True})
        self.assertEqual(self.access.slots(self.admin,self.a,1)['slots'][0]['participant']['name'],'B')
        self.assertNotIn('counterparty_id',self.access.history(self.partner,self.a)[0])
    def test_revocation_and_grants(self):
        with self.assertRaises(AccessDenied):self.access.require_admin(self.partner)
        self.access.require_admin(self.admin)
        with self.assertRaises(sqlite3.IntegrityError):self.s.grant_membership(self.other,self.a)
        self.s.set_principal_enabled(self.partner,False)
        with self.assertRaises(AccessDenied):self.access.overview(self.partner,self.a)
        with self.assertRaises(AccessDenied):self.access.overview(999999,self.a)
