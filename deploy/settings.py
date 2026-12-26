"""Two loopback services behind the same HTTPS reverse proxy."""
from review.settings import *

if not PUBLIC_HOST or LAN_HTTP or PUBLIC_HOST.startswith((".", "*")):
    raise RuntimeError("Set NBIM2_PUBLIC_HOST to a single HTTPS host")
ALLOWED_HOSTS = [PUBLIC_HOST]
SECURE_SSL_REDIRECT = True
SECURE_REFERRER_POLICY = "same-origin"
if not MANAGED:
    MIDDLEWARE.append("deploy.gate.trial_access")
