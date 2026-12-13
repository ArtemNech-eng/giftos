"""Conservative browser headers shared by the demo and admin gateways.

No frame-ancestor restriction is set here because preview environments may embed
pages. Deployment must separately assess framing, TLS, cookies and proxy trust.
"""
CSP=("default-src 'self'; script-src 'self'; "
     "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
     "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; "
     "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")

def add_browser_headers(handler):
    handler.send_header('Content-Security-Policy',CSP)
    handler.send_header('X-Content-Type-Options','nosniff')
    handler.send_header('Referrer-Policy','no-referrer')
    handler.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()')
