"""Organization administration is scoped independently from project access."""
from uuid import UUID, uuid4

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import SetPasswordForm
from django.contrib.auth.models import User
from django.core.paginator import Paginator
from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.debug import sensitive_post_parameters
from django.views.decorators.http import require_GET, require_http_methods

from ..models import AccessRecord, Account, Company, LoginRecord, Membership, Project, Tenant
from . import audit
from .forms import AccountForm, CompanyForm, MemberForm, ProjectForm, TenantForm


def page(request, rows):
    return Paginator(rows, 30).get_page(request.GET.get("page"))


@login_required
@require_GET
def projects(request):
    if request.user.is_superuser:
        return redirect("/manage/")
    rows = Membership.current().filter(user=request.user).select_related("project__company")
    companies = Company.objects.filter(pk__in=rows.values("project__company_id")).order_by("name", "pk")
    q = request.GET.get("q", "").strip()
    company = request.GET.get("company", "")
    if company:
        try:
            company_id = UUID(company)
        except ValueError:
            raise Http404
        rows = rows.filter(project__company=get_object_or_404(companies, pk=company_id))
    if q:
        rows = rows.filter(Q(project__name__icontains=q) | Q(project__address__icontains=q))
    default_backend = "webgl2" if settings.LAN_HTTP else "webgpu"
    return render(request, "team/projects.html", {
        "q": q, "company": company, "companies": companies,
        "unified": bool(settings.PUBLIC_HOST),
        "backend": "webgl2" if request.GET.get("backend", default_backend) == "webgl2" else "webgpu",
        "rows": page(request, rows.order_by("project__company__name", "project__name", "pk")),
    })


SECTIONS = {
    "tenants": ("租户", TenantForm),
    "companies": ("企业", CompanyForm),
    "projects": ("项目", ProjectForm),
    "accounts": ("账号", AccountForm),
    "members": ("项目成员", MemberForm),
    "logins": ("登录记录", None),
    "access": ("权限记录", None),
}


def scope(section, tenant):
    if section == "tenants":
        return Tenant.objects.all().order_by("name")
    if section == "companies":
        return Company.objects.filter(tenant=tenant).order_by("name", "pk")
    if section == "projects":
        return Project.objects.filter(tenant=tenant, company__tenant=tenant).select_related("company").order_by(
            "company__name", "name", "pk")
    if section == "accounts":
        return Account.objects.filter(tenant=tenant).select_related("user").order_by("username")
    if section == "members":
        return Membership.objects.filter(project__tenant=tenant, project__company__tenant=tenant,
                                         user__account__tenant=tenant).select_related(
            "project__company", "user__account").order_by("project__name", "user__account__username", "pk")
    if section == "access":
        return AccessRecord.objects.filter(tenant=tenant).order_by("-created", "-pk")
    return LoginRecord.objects.filter(user__account__tenant=tenant).select_related("user__account").order_by(
        "-created", "-pk")


def search(section, query):
    if section == "tenants":
        return Q(name__icontains=query) | Q(remark__icontains=query)
    if section == "projects":
        return Q(name__icontains=query) | Q(company__name__icontains=query)
    if section == "companies":
        return Q(name__icontains=query)
    if section == "accounts":
        return Q(username__icontains=query) | Q(nickname__icontains=query)
    if section == "access":
        return (Q(actor_name__icontains=query) | Q(subject_name__icontains=query) | Q(project_name__icontains=query)
                | Q(action__icontains=query))
    users = Q(user__account__username__icontains=query) | Q(user__account__nickname__icontains=query)
    return users | Q(project__name__icontains=query) if section == "members" else users


@login_required
@require_GET
def manage(request):
    if request.user.is_superuser:
        return redirect("/manage/tenants/")
    if not request.account.is_admin:
        raise Http404
    return redirect(f"/manage/{request.account.tenant_id}/companies/")


@login_required
@require_http_methods(["GET", "POST"])
@sensitive_post_parameters()
def directory(request, section, tenant_id=None, action=None, pk=None):
    if section not in SECTIONS:
        raise Http404
    if not request.user.is_superuser:
        if not request.account.is_admin or tenant_id != request.account.tenant_id:
            raise Http404
    if (section == "tenants") != (tenant_id is None):
        raise Http404
    tenant = get_object_or_404(Tenant, pk=tenant_id) if tenant_id else None
    label, editor = SECTIONS[section]
    rows = scope(section, tenant)
    base = f"/manage/{tenant_id}/" if tenant else "/manage/"
    context = {"section": section, "can_add": editor is not None, "title": label, "tenant": tenant, "base": base,
               "tabs": [(key, values[0]) for key, values in SECTIONS.items() if key != "tenants"],
               "listing": base + section + "/"}
    if action is None:
        q = request.GET.get("q", "").strip()
        if q:
            rows = rows.filter(search(section, q))
        return render(request, "team/list.html", {**context, "q": q, "rows": page(request, rows)})
    if not editor:
        raise Http404
    obj = get_object_or_404(rows, pk=pk) if pk is not None else None
    data = request.POST if request.method == "POST" else None
    password = None
    if action == "reset":
        form = SetPasswordForm(obj.user, data=data)
        context["title"] = f"重设密码 · {obj.username}"
    elif action == "remove":
        if data is not None:
            try:
                with transaction.atomic():
                    member = get_object_or_404(rows.select_for_update(), pk=pk)
                    audit.record(request, member, audit.state(member), removed=True)
                    member.delete()
            except (IntegrityError, OperationalError):
                context["error"] = "未能移出该成员，请重试。"
            else:
                return redirect(context["listing"])
        return render(request, "team/form.html", {**context, "title": "移出项目", "member": obj})
    else:
        kwargs = {"tenant": tenant} if tenant else {}
        form = editor(data=data, instance=obj, **kwargs)
        if not obj and section in ("tenants", "accounts"):
            password = SetPasswordForm(User(username=uuid4().hex), data=data)
        context["title"] = ("编辑" if obj else "新增") + label
    if data is not None:
        valid = form.is_valid()
        if password:
            valid = password.is_valid() and valid
        if valid:
            try:
                with transaction.atomic():
                    # ModelForm validation already mutated obj. Read the persisted
                    # permissions under the write transaction, including on retry.
                    before = audit.state(get_object_or_404(rows.select_for_update(), pk=pk)) if pk is not None else {}
                    if password:
                        user = password.save()
                        if section == "accounts":
                            form.instance.user = user
                    item = form.save()
                    if password and section == "tenants":
                        admin = Account.objects.create(tenant=item, user=user, username=form.cleaned_data["adminName"],
                                                       is_admin=True)
                        audit.record(request, admin, {})
                    if action == "reset":
                        audit.record(request, obj, before, reset=True)
                    else:
                        audit.record(request, item, before)
            except (IntegrityError, OperationalError):
                form.add_error(None, "保存失败，请检查数据是否冲突后重试。")
            else:
                return redirect(context["listing"])
    return render(request, "team/form.html", {**context, "form": form, "password": password})
