from pathlib import Path

from django.contrib.auth.views import LogoutView, PasswordChangeView
from django.urls import path
from django.views.static import serve

from . import views
from .identity import PlatformForm, SignIn

urlpatterns = [
    path("portal.css", serve, {"document_root": Path(__file__).parent, "path": "portal.css"}),
    path("projects.js", serve, {"document_root": Path(__file__).parent, "path": "projects.js"}),
    path("login/", SignIn.as_view()),
    path("platform/login/", SignIn.as_view(authentication_form=PlatformForm, next_page="/manage/",
                                           extra_context={"platform": True})),
    path("logout/", LogoutView.as_view()),
    path("password/", PasswordChangeView.as_view(template_name="team/form.html", success_url="/projects/")),
    path("projects/", views.projects),
    path("manage/", views.manage),
    path("manage/<uuid:tenant_id>/accounts/<int:pk>/reset/", views.directory,
         {"section": "accounts", "action": "reset"}),
    path("manage/<uuid:tenant_id>/members/<int:pk>/remove/", views.directory,
         {"section": "members", "action": "remove"}),
]
for key in views.SECTIONS:
    prefix = ("manage/" if key == "tenants" else "manage/<uuid:tenant_id>/") + key + "/"
    urlpatterns.append(path(prefix, views.directory, {"section": key}))
    if views.SECTIONS[key][1]:
        converter = "int" if key in ("accounts", "members") else "uuid"
        urlpatterns.extend([
            path(prefix + "new/", views.directory, {"section": key, "action": "add"}),
            path(prefix + f"<{converter}:pk>/", views.directory, {"section": key, "action": "edit"}),
        ])
