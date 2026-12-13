"""Internal policy primitives, not authentication or a public endpoint.

The caller must obtain principal_id from a verified server-side identity, never
from an untrusted request. No current API route accepts or authenticates one.
"""
class AccessDenied(Exception):
    pass

class Access:
    def __init__(self, store):
        self.store=store

    def _principal(self, principal_id):
        if type(principal_id) is not int:
            raise AccessDenied('Access denied')
        row=self.store.db.execute('SELECT id,role,enabled FROM principals WHERE id=?',(principal_id,)).fetchone()
        if row is None or not row['enabled']:raise AccessDenied('Access denied')
        return row

    def require_admin(self, principal_id):
        if self._principal(principal_id)['role']!='admin':raise AccessDenied('Access denied')

    def _owned(self, principal_id, participant_id):
        principal=self._principal(principal_id)
        if principal['role']=='admin':return True
        return self.store.db.execute('SELECT 1 FROM principal_memberships WHERE principal_id=? AND participant_id=?',
                                     (principal_id,participant_id)).fetchone() is not None

    def overview(self, principal_id, participant_id):
        if not self._owned(principal_id,participant_id):raise AccessDenied('Access denied')
        result=self.store.overview(participant_id)
        # Parent identifiers are not needed for the partner's own summary.
        if self._principal(principal_id)['role']!='admin':result['participant'].pop('parent_id',None)
        return result

    def history(self, principal_id, participant_id, limit=50, before_id=None, kind=None):
        if not self._owned(principal_id,participant_id):raise AccessDenied('Access denied')
        events=self.store.history(participant_id,limit,before_id,kind)
        if self._principal(principal_id)['role']!='admin':
            for event in events:event.pop('counterparty_id',None)
        return events

    def slots(self, principal_id, participant_id, level, offset=0, limit=32):
        if not self._owned(principal_id,participant_id):raise AccessDenied('Access denied')
        result=self.store.level_view(participant_id,level,offset,limit)
        if self._principal(principal_id)['role']!='admin':
            # Until a disclosure policy is agreed, don't expose other identities.
            for slot in result['slots']:
                if slot['participant'] is not None:slot['participant']={'occupied':True}
        return result
