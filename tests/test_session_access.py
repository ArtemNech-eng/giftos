import unittest
from backend.storage import Storage
from backend.auth import Auth,AuthenticationError
from backend.access import AccessDenied
from backend.session_access import SessionAccess

class SessionAccessTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');_,self.a=self.s.create_network('start','Start');self.b=self.s.invite(self.a,'B')
        self.user=self.s.create_principal('partner','partner');self.s.grant_membership(self.user,self.a)
        self.admin=self.s.create_principal('admin','admin');self.auth=Auth(self.s)
        self.auth.set_password_local(self.user,'long enough password');self.auth.set_password_local(self.admin,'another safe password')
        self.user_token=self.auth.login('partner','long enough password');self.admin_token=self.auth.login('admin','another safe password')
        self.service=SessionAccess(self.s)
    def tearDown(self):self.s.close()
    def test_token_must_match_access_scope(self):
        self.assertEqual(self.service.overview(self.user_token,self.a)['participant']['id'],self.a)
        with self.assertRaises(AccessDenied):self.service.overview(self.user_token,self.b)
        with self.assertRaises(AccessDenied):self.service.require_admin(self.user_token)
        self.service.require_admin(self.admin_token)
        self.assertEqual(self.service.overview(self.admin_token,self.b)['participant']['id'],self.b)
        with self.assertRaises(AuthenticationError):self.service.overview('invalid',self.a)
    def test_disabling_revokes_even_after_reenable(self):
        self.s.set_principal_enabled(self.user,False);self.s.set_principal_enabled(self.user,True)
        with self.assertRaises(AuthenticationError):self.service.overview(self.user_token,self.a)
