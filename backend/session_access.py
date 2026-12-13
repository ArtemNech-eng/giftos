"""Session-bound access to virtual data. Not wired to any network endpoint.

The token is validated before a principal is used. A future HTTP layer must add
secure cookies, CSRF, rate limiting, transport security, and security review.
"""
from .auth import Auth
from .access import Access

class SessionAccess:
    def __init__(self, store):
        self.auth=Auth(store)
        self.access=Access(store)

    def overview(self, token, participant_id):
        return self.access.overview(self.auth.principal_for_session(token),participant_id)

    def history(self, token, participant_id, limit=50, before_id=None, kind=None):
        return self.access.history(self.auth.principal_for_session(token),participant_id,limit,before_id,kind)

    def slots(self, token, participant_id, level, offset=0, limit=32):
        return self.access.slots(self.auth.principal_for_session(token),participant_id,level,offset,limit)

    def require_admin(self,token):
        self.access.require_admin(self.auth.principal_for_session(token))
