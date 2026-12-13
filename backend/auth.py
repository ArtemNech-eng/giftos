"""Local credential/session primitives; not exposed through any network endpoint.

Before real-world use: independent security review, transport security, CSRF and
origin controls, rate limits beyond per-account lockout, session cookies, recovery,
and a full user lifecycle are required. Never log passwords or session tokens.
"""
import hashlib
import hmac
import secrets
import time
from .storage import now

class AuthenticationError(Exception):pass

class Auth:
    SESSION_SECONDS=12*60*60
    LOCK_SECONDS=15*60
    FAIL_LIMIT=5
    _DUMMY_SALT=bytes.fromhex('927ca2ed0d7ab1cb9e4e53a9055c2867')

    def __init__(self,store):self.store=store

    @staticmethod
    def _hash(password,salt):
        return hashlib.scrypt(password.encode('utf-8'),salt=salt,n=16384,r=8,p=1,dklen=32)

    def set_password_local(self,principal_id,password):
        """Provision locally; the caller is responsible for administrative authorization."""
        if not isinstance(password,str) or len(password)<12 or len(password.encode('utf-8'))>1024:
            raise ValueError('Password must have at least 12 characters and at most 1024 bytes')
        salt=secrets.token_bytes(16);digest=self._hash(password,salt)
        with self.store.transaction():
            principal=self.store.db.execute('SELECT enabled FROM principals WHERE id=?',(principal_id,)).fetchone()
            if principal is None or not principal['enabled']:raise ValueError('Enabled principal required')
            self.store.db.execute('INSERT INTO principal_credentials(principal_id,salt,password_hash,updated_at) VALUES(?,?,?,?) ON CONFLICT(principal_id) DO UPDATE SET salt=excluded.salt,password_hash=excluded.password_hash,failed_attempts=0,locked_until=0,updated_at=excluded.updated_at',(principal_id,salt,digest,now()))
            self.store.db.execute('UPDATE sessions SET revoked=1 WHERE principal_id=?',(principal_id,))

    def login(self,label,password):
        """Return a random token once; no network route calls this method yet."""
        if not isinstance(label,str) or not isinstance(password,str) or len(label)>100 or len(password.encode('utf-8'))>1024:
            raise AuthenticationError('Invalid credentials')
        record=self.store.db.execute('SELECT p.id,p.enabled,c.salt,c.password_hash,c.locked_until FROM principals p JOIN principal_credentials c ON c.principal_id=p.id WHERE p.label=?',(label,)).fetchone()
        salt=record['salt'] if record else self._DUMMY_SALT
        computed=self._hash(password,salt)
        # Recheck mutable fields inside the transaction; password rotation invalidates this attempt.
        with self.store.transaction():
            if record is None:raise AuthenticationError('Invalid credentials')
            current=self.store.db.execute('SELECT p.enabled,c.salt,c.password_hash,c.failed_attempts,c.locked_until FROM principals p JOIN principal_credentials c ON c.principal_id=p.id WHERE p.id=?',(record['id'],)).fetchone()
            moment=int(time.time())
            if not current or not current['enabled'] or current['salt']!=record['salt'] or current['locked_until']>moment:
                raise AuthenticationError('Invalid credentials')
            if not hmac.compare_digest(computed,current['password_hash']):
                count=current['failed_attempts']+1
                locked=moment+self.LOCK_SECONDS if count>=self.FAIL_LIMIT else 0
                # Commit the failed attempt before returning the generic failure.
                self.store.db.execute('UPDATE principal_credentials SET failed_attempts=?,locked_until=? WHERE principal_id=?',(count,locked,record['id']))
                failed=True
            else:
                self.store.db.execute('UPDATE principal_credentials SET failed_attempts=0,locked_until=0 WHERE principal_id=?',(record['id'],))
                token=secrets.token_urlsafe(32);token_hash=hashlib.sha256(token.encode('ascii')).digest()
                self.store.db.execute('INSERT INTO sessions(token_hash,principal_id,created_at,expires_at) VALUES(?,?,?,?)',(token_hash,record['id'],moment,moment+self.SESSION_SECONDS))
                failed=False
        if failed:raise AuthenticationError('Invalid credentials')
        return token

    def principal_for_session(self,token):
        if not isinstance(token,str) or not token.isascii() or len(token)>128 or len(token)<32:raise AuthenticationError('Invalid session')
        digest=hashlib.sha256(token.encode('ascii')).digest()
        row=self.store.db.execute('SELECT s.principal_id FROM sessions s JOIN principals p ON p.id=s.principal_id WHERE s.token_hash=? AND s.revoked=0 AND s.expires_at>? AND p.enabled=1',(digest,int(time.time()))).fetchone()
        if not row:raise AuthenticationError('Invalid session')
        return row['principal_id']

    def logout(self,token):
        if not isinstance(token,str) or not token.isascii() or not 32<=len(token)<=128:return
        digest=hashlib.sha256(token.encode('ascii')).digest()
        with self.store.transaction():self.store.db.execute('UPDATE sessions SET revoked=1 WHERE token_hash=?',(digest,))
