import time
import unittest
from backend.storage import Storage
from backend.auth import Auth,AuthenticationError

class LocalAuthTests(unittest.TestCase):
    def setUp(self):
        self.s=Storage(':memory:');self.user=self.s.create_principal('person','partner');self.auth=Auth(self.s);self.auth.set_password_local(self.user,'a strong enough password')
    def tearDown(self):self.s.close()
    def test_login_session_rotation_and_revocation(self):
        token=self.auth.login('person','a strong enough password');self.assertEqual(self.auth.principal_for_session(token),self.user)
        raw=self.s.db.execute('SELECT token_hash FROM sessions').fetchone()[0];self.assertNotEqual(raw,token.encode())
        self.auth.set_password_local(self.user,'a different safe password')
        with self.assertRaises(AuthenticationError):self.auth.principal_for_session(token)
        token=self.auth.login('person','a different safe password');self.auth.logout(token)
        with self.assertRaises(AuthenticationError):self.auth.principal_for_session(token)
    def test_failed_attempts_lockout_and_disabled(self):
        for _ in range(5):
            with self.assertRaises(AuthenticationError):self.auth.login('person','incorrect password')
        with self.assertRaises(AuthenticationError):self.auth.login('person','a strong enough password')
        self.assertGreater(self.s.db.execute('SELECT locked_until FROM principal_credentials').fetchone()[0],int(time.time()))
        self.s.set_principal_enabled(self.user,False)
        with self.assertRaises(AuthenticationError):self.auth.login('person','a strong enough password')
    def test_missing_and_expired(self):
        with self.assertRaises(AuthenticationError):self.auth.login('unknown','a strong enough password')
        token=self.auth.login('person','a strong enough password');self.s.db.execute('UPDATE sessions SET expires_at=0')
        with self.assertRaises(AuthenticationError):self.auth.principal_for_session(token)
