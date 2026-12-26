"""Isolated loopback profiles. Never serve workspaces and team accounts from one store."""
import os
from pathlib import Path
import re
import secrets

BASE_DIR = Path(__file__).resolve().parent.parent
DIST = Path(os.environ.get("NBIM2_DIST", BASE_DIR / "dist")).resolve()
PROFILE = os.environ.get("NBIM2_PROFILE", "lab")
if PROFILE not in ("lab", "managed"):
    raise ValueError("NBIM2_PROFILE must be lab or managed")
MANAGED = PROFILE == "managed"
PORT = int(os.environ.get("NBIM2_PORT", 7418 if MANAGED else 7416))
DATA_ROOT = Path(os.environ.get("NBIM2_DATA_ROOT", BASE_DIR / ".lab")).resolve()
LAB = DATA_ROOT / "managed" if MANAGED else DATA_ROOT
LAB.mkdir(exist_ok=True, parents=True)
MEDIA_ROOT = LAB / "private"
key = LAB / "django.secret"
if not key.exists():
    with key.open("x", encoding="ascii") as f:
        f.write(secrets.token_urlsafe(48))
SECRET_KEY = key.read_text(encoding="ascii")
ALLOWED_HOSTS = ["127.0.0.1", "localhost", "[::1]"]
# Set only on the two private loopback upstreams of the unified workspace.
PUBLIC_HOST = os.environ.get("NBIM2_PUBLIC_HOST")
LAN_HTTP = bool(PUBLIC_HOST) and os.environ.get("NBIM2_LAN_HTTP") == "1"
if PUBLIC_HOST:
    ALLOWED_HOSTS.append(PUBLIC_HOST)
    SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = not LAN_HTTP
ROOT_URLCONF = "review.urls"
INSTALLED_APPS = [
    "django.contrib.auth", "django.contrib.contenttypes", "django.contrib.sessions", "review",
    "django_tasks", "django_tasks_db",
]
TASKS = {"default": {"BACKEND": "django_tasks_db.DatabaseBackend"}}
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "review.policy.headers",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": LAB / "nbim2.sqlite3",
                         "OPTIONS": {"timeout": 15}}}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
SESSION_COOKIE_NAME = "nbim2_study"
CSRF_COOKIE_NAME = "nbim2_csrf"
SESSION_COOKIE_SAMESITE = "Strict"
CSRF_COOKIE_SAMESITE = "Strict"
CSRF_FAILURE_VIEW = "review.policy.csrf_error"

if MANAGED:
    LANGUAGE_CODE = "zh-hans"
    TIME_ZONE = "UTC"
    LOGIN_URL = "/login/"
    LOGIN_REDIRECT_URL = "/projects/"
    LOGOUT_REDIRECT_URL = LOGIN_URL
    SESSION_COOKIE_NAME = "nbim2_team"
    CSRF_COOKIE_NAME = "nbim2_team_csrf"
    MIDDLEWARE.append("review.team.identity.account_guard")
    TEMPLATES = [{
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": [
            "django.template.context_processors.request", "django.contrib.auth.context_processors.auth",
        ]},
    }]
    AUTH_PASSWORD_VALIDATORS = [
        {"NAME": "django.contrib.auth.password_validation." + validator}
        for validator in ("UserAttributeSimilarityValidator", "MinimumLengthValidator",
                          "CommonPasswordValidator", "NumericPasswordValidator")
    ]

# Ports on a single host share cookie names. Preserve existing installations
# by opting in only when running another trusted local copy alongside one.
COOKIE_NAMESPACE = os.environ.get("NBIM2_COOKIE_NAMESPACE")
if COOKIE_NAMESPACE:
    if not re.fullmatch(r"[A-Za-z0-9-]+", COOKIE_NAMESPACE):
        raise ValueError("NBIM2_COOKIE_NAMESPACE must use only ASCII letters, digits and hyphens")
    SESSION_COOKIE_NAME += "_" + COOKIE_NAMESPACE
    CSRF_COOKIE_NAME += "_" + COOKIE_NAMESPACE

# Insecure origins cannot replace a matching Secure cookie from a prior HTTPS visit.
if LAN_HTTP:
    SESSION_COOKIE_NAME += "_http"
    CSRF_COOKIE_NAME += "_http"
