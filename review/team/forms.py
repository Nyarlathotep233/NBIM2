from django import forms
from django.contrib.auth.models import User
from django.db.models import F, Q

from ..model_library import create_project
from ..models import Account, Company, Membership, Project, Tenant


class TenantForm(forms.ModelForm):
    adminName = forms.CharField(label="租户管理员账号", max_length=150)

    class Meta:
        model = Tenant
        fields = ("name", "remark", "active")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if not self.instance._state.adding:
            del self.fields["adminName"]

    def clean(self):
        data = super().clean()
        keys = {value for value in (data.get("name"), data.get("remark")) if value}
        if Tenant.objects.exclude(pk=self.instance.pk).filter(Q(name__in=keys) | Q(remark__in=keys)).exists():
            raise forms.ValidationError("该名称或账套号已用于其他租户登录。")
        return data

    def save(self):
        if not self.instance._state.adding and "active" in self.changed_data:
            self.instance.generation = F("generation") + 1
        return super().save()


class ScopedForm(forms.ModelForm):
    def __init__(self, *args, tenant, **kwargs):
        self.tenant = tenant
        super().__init__(*args, **kwargs)


class CompanyForm(ScopedForm):
    class Meta:
        model = Company
        fields = ("name", "industry", "scale", "address", "remark")

    def save(self):
        self.instance.tenant = self.tenant
        return super().save()


class ProjectForm(ScopedForm):
    class Meta:
        model = Project
        fields = ("company", "name", "type", "status", "address", "remark")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["company"].queryset = Company.objects.filter(tenant=self.tenant).order_by("name", "pk")

    def save(self):
        if self.instance._state.adding:
            return create_project(tenant=self.tenant, **self.cleaned_data)
        return super().save()


class AccountForm(ScopedForm):
    email = forms.EmailField(label="邮箱", required=False, max_length=254)
    active = forms.BooleanField(label="启用", required=False, initial=True)

    class Meta:
        model = Account
        fields = ("username", "nickname", "mobile", "email", "is_admin", "active", "remark")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if not self.instance._state.adding:
            self.initial.update(email=self.instance.user.email, active=self.instance.user.is_active)

    def clean_username(self):
        name = self.cleaned_data["username"]
        if Account.objects.filter(tenant=self.tenant, username=name).exclude(pk=self.instance.pk).exists():
            raise forms.ValidationError("该账号已在本租户使用。")
        return name

    def save(self):
        self.instance.tenant = self.tenant
        user = self.instance.user
        if not self.instance._state.adding and "active" in self.changed_data:
            self.instance.generation = F("generation") + 1
        user.email = self.cleaned_data["email"]
        user.is_active = self.cleaned_data["active"]
        user.save(update_fields=["email", "is_active"])
        return super().save()


class ProjectChoice(forms.ModelChoiceField):
    def label_from_instance(self, obj):
        return f"{obj.company.name} / {obj.name} · {str(obj.pk)[:8]}"


class UserChoice(forms.ModelChoiceField):
    def label_from_instance(self, obj):
        return str(obj.account)


class MemberForm(ScopedForm):
    project = ProjectChoice(queryset=None, label="项目")
    user = UserChoice(queryset=None, label="成员")
    edit = forms.TypedChoiceField(label="项目权限", choices=[("0", "浏览"), ("1", "编辑")],
                                  coerce=lambda v: v == "1")

    class Meta:
        model = Membership
        fields = ("project", "user", "edit")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["project"].queryset = Project.objects.filter(
            tenant=self.tenant, company__tenant=self.tenant).select_related("company").order_by("company__name", "name")
        self.fields["user"].queryset = User.objects.select_related("account").filter(
            account__tenant=self.tenant).order_by("account__username")
        if not self.instance._state.adding:
            self.fields["project"].disabled = self.fields["user"].disabled = True
            self.initial["edit"] = str(int(self.instance.edit))

    def validate_unique(self):
        if "project" in self.cleaned_data and "user" in self.cleaned_data and Membership.objects.filter(
            project=self.cleaned_data["project"], user=self.cleaned_data["user"]
        ).exclude(pk=self.instance.pk).exists():
            self.add_error("user", "成员已加入该项目，可在列表中编辑权限。")
