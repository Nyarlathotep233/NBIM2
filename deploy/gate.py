"""Cloud entry for the shared trial only. No principal or team permissions are granted here."""
from hashlib import sha256
from os import environ
import re
from pathlib import Path
from secrets import compare_digest

from django.http import HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_POST

HERE = Path(__file__).resolve().parent
COOKIE = '__Host-nbim2_trial'
AGE = 86400
DIGEST = environ.get('NBIM2_TRIAL_DIGEST', '')
if not re.fullmatch('[0-9a-f]{64}', DIGEST):
    raise RuntimeError("Missing trial digest")
SALT = 'trial:' + DIGEST

@require_POST
@csrf_protect
def enter(request):
    value = request.POST.get('key', '')
    if not compare_digest(sha256(value.encode()).hexdigest(), DIGEST):
        return JsonResponse({'error':'体验口令不正确，请核对完整链接或口令。'}, status=403)
    response = JsonResponse({'ok': True})
    response.set_signed_cookie(COOKIE, 'trial', salt=SALT, secure=True, httponly=True,
                               max_age=AGE, samesite='Lax', path='/')
    return response

def trial_access(get_response):
    def process(request):
        if request.path.startswith('/assets/'):
            return get_response(request)
        if request.path == '/experience/access.js':
            return HttpResponse((HERE/'access.js').read_bytes(), content_type='text/javascript; charset=utf-8')
        if request.path == '/experience/' and request.method == 'POST':
            return enter(request)
        if request.path != '/experience/' and request.get_signed_cookie(
                COOKIE, default=None, salt=SALT, max_age=AGE) == 'trial':
            return get_response(request)
        if request.method in ('GET','HEAD') and request.path in ('/', '/experience/', '/host', '/view/'):
            html = (HERE/'experience.html').read_text('utf8')
            return HttpResponse(html.replace('CSRF_VALUE', get_token(request)))
        return JsonResponse({'error': '请使用体验链接或口令进入公共体验广场。'}, status=403)
    return process
