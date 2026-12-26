from functools import wraps
from django.conf import settings
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.http import require_http_methods

from .models import Membership


def error(message, status):
    return JsonResponse({"error": message}, status=status)


def csrf_error(request, reason=""):
    return error("会话校验失败，请在原窗口重新打开工作区。", 403)


def headers(get_response):
    def process(request):
        request.get_host()
        response = get_response(request)
        response["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        if not request.path.startswith("/assets/"):
            response["Cache-Control"] = "private, no-store"
        return response
    return process


# Only the explicitly published trial store has this passwordless service principal.
# It is never logged in, and is not a visitor identity.
PUBLIC_AUTHOR = "nbim2-public-trial"


def public_member():
    if settings.MANAGED:
        return None
    return Membership.current().select_related("user").filter(user__username=PUBLIC_AUTHOR).first()


def project_scope(*methods):
    def wrap(view):
        @wraps(view)
        def scoped(request, project_id, **kwargs):
            member = public_member()
            if member is not None:
                if project_id != member.project_id:
                    raise Http404
                request.user = member.user
            else:
                if not request.user.is_authenticated:
                    return error("当前会话未登录。", 401)
                member = get_object_or_404(Membership.current(), user=request.user, project_id=project_id)
            if request.method != "GET" and not member.edit:
                return error("当前成员仅有查看权限。", 403)
            request.membership = member
            return view(request, project_id, **kwargs)
        return require_http_methods(methods)(scoped)
    return wrap
