"""Resolve a tenant login to one Django principal. No guest or platform fallback."""
from django import forms
from django.conf import settings
from django.contrib.auth import logout
from django.contrib.auth.forms import AuthenticationForm
from django.contrib.auth.models import User
from django.contrib.auth.views import LoginView
from django.db.models import Q

from ..models import Account, LoginRecord, Tenant


class PlatformForm(AuthenticationForm):
    def confirm_login_allowed(self, user):
        super().confirm_login_allowed(user)
        if not user.is_superuser:
            raise self.get_invalid_login_error()


class TeamForm(AuthenticationForm):
    tenantName = forms.CharField(label="账套号或租户名称", max_length=255, widget=forms.TextInput(
        attrs={"autofocus": True, "autocomplete": "organization"}))
    username = forms.CharField(label="账号", max_length=150, widget=forms.TextInput(
        attrs={"autocomplete": "username"}))
    field_order = ["tenantName", "username", "password"]
    error_messages = {**AuthenticationForm.error_messages, "invalid_login": "请检查账套、账号和密码。"}

    def clean_username(self):
        key = self.cleaned_data.get("tenantName")
        if not key:
            return None
        try:
            tenant = Tenant.objects.get(Q(name=key) | Q(remark=key))
            self.account = Account.objects.select_related("user", "tenant").get(
                tenant=tenant, tenant__active=True, username=self.cleaned_data["username"])
        except (Tenant.DoesNotExist, Tenant.MultipleObjectsReturned, Account.DoesNotExist):
            # Same cost as Django's ModelBackend for an unknown username.
            User().set_password(self.data.get("password", ""))
            raise self.get_invalid_login_error()
        return self.account.user.username

    def confirm_login_allowed(self, user):
        super().confirm_login_allowed(user)
        if user.pk != self.account.user_id or user.is_superuser:
            raise self.get_invalid_login_error()


def generation(account):
    return [account.generation, account.tenant.generation]


class SignIn(LoginView):
    template_name = "team/login.html"
    authentication_form = TeamForm

    def get_context_data(self, **kwargs):
        return super().get_context_data(unified=bool(settings.PUBLIC_HOST), **kwargs)

    def form_valid(self, form):
        response = super().form_valid(form)
        if isinstance(form, TeamForm):
            self.request.session["nbim2_generation"] = generation(form.account)
        LoginRecord.objects.create(user=form.get_user())
        return response


def account_guard(get_response):
    def process(request):
        request.account = None
        if request.user.is_authenticated and not request.user.is_superuser:
            account = Account.objects.select_related("tenant").filter(user=request.user, tenant__active=True).first()
            if not account or request.session.get("nbim2_generation") != generation(account):
                logout(request)
            else:
                request.account = account
        return get_response(request)
    return process
