"""Run with NBIM2_PROFILE=managed, separately from the lab workspace tests."""
import secrets
from unittest.mock import patch
from uuid import uuid4

from django.conf import settings
from django.contrib.auth.models import User
from django.db import OperationalError
from django.test import Client, TestCase

from review.ingest import PermissionLost, authorized
from review.model_library import create_project
from review.models import AccessRecord, Account, Company, Conversion, LoginRecord, Membership, Project, Tenant


class TeamIsolation(TestCase):
    @classmethod
    def setUpTestData(cls):
        if not settings.MANAGED:
            raise AssertionError("Run checks.team_access with NBIM2_PROFILE=managed")
        cls.a = Tenant.objects.create(name="一所", remark="A")
        cls.b = Tenant.objects.create(name="二所", remark="B")
        cls.here = Company.objects.create(tenant=cls.a, name="甲")
        cls.there = Company.objects.create(tenant=cls.b, name="乙")
        cls.first = create_project(tenant=cls.a, company=cls.here, name="第一项目", type=1)
        cls.second = create_project(tenant=cls.b, company=cls.there, name="第二项目", type=1)
        cls.url = f"/manage/{cls.a.pk}/"
        cls.foreign = f"/manage/{cls.b.pk}/"
        cls.secret = secrets.token_urlsafe(32)
        cls.accounts = []
        for tenant, name in ((cls.a, "admin"), (cls.a, "reader"), (cls.b, "admin")):
            u = User.objects.create_user(uuid4().hex, password=cls.secret)
            cls.accounts.append(Account.objects.create(user=u, tenant=tenant, username=name, is_admin=name=="admin"))
        cls.admin, cls.reader, cls.other = cls.accounts
        cls.member = Membership.objects.create(user=cls.reader.user, project=cls.first, edit=False)
        cls.resource = f"/api/projects/{cls.first.pk}/"

    def login(self, username="admin"):
        c = Client(enforce_csrf_checks=True)
        csrf = c.get("/api/session").json()["csrf"]
        res = c.post("/login/", {"tenantName": "A", "username": username, "password": self.secret},
                     HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(res.status_code, 302)
        c.defaults["HTTP_X_CSRFTOKEN"] = c.get("/api/session").json()["csrf"]
        return c

    def test_routes(self):
        c = Client(enforce_csrf_checks=True)
        self.assertEqual(c.get("/api/workspaces").status_code, 404)
        self.assertEqual(c.get(self.resource).status_code, 401)
        self.assertEqual(c.post("/login/").status_code, 403)
        c = self.login()
        self.assertEqual(c.get(self.url+"members/").status_code, 200)
        self.assertEqual(c.get("/manage/tenants/").status_code, 404)
        self.assertEqual(c.get(self.foreign+"members/").status_code, 404)
        self.assertEqual(c.get(self.resource).status_code, 404)
        self.assertEqual(c.get("/projects/?company=oops").status_code, 404)
        self.assertEqual(c.get("/api/session").json()["projects"], [])
        self.assertEqual(c.get(self.url+"accounts/"+str(self.other.pk)+"/reset/").status_code, 404)
        self.assertNotContains(c.get(self.url+"accounts/"), self.admin.user.username)
        self.assertEqual(c.get("/logout/").status_code, 405)
        self.assertEqual(c.post("/logout/").status_code, 302)
        self.assertEqual(c.get(self.resource).status_code, 401)
        self.assertEqual(LoginRecord.objects.get().user_id, self.admin.user_id)

    def test_membership(self):
        c = self.login("reader")
        self.assertEqual(c.get("/manage/").status_code, 404)
        self.assertEqual(c.post(self.url+"members/new/").status_code, 404)
        self.assertEqual(c.get(self.resource).status_code, 200)
        self.assertEqual(c.post(self.resource+"versions").status_code, 403)
        Membership.objects.create(project=self.second, user=self.reader.user, edit=True)
        invalid = create_project(tenant=self.a, company=self.there, name="不一致", type=1)
        Membership.objects.create(project=invalid, user=self.reader.user, edit=True)
        self.assertEqual(c.get("/api/session").json()["projects"], [
            {"project_id": str(self.first.pk), "name": "第一项目", "edit": False}])
        for project in (invalid, self.second):
            self.assertEqual(c.get(f"/api/projects/{project.pk}/").status_code, 404)
            with self.assertRaises(PermissionLost):
                authorized(Conversion(project=project, submitted_by=self.reader.user))

    def test_selectors(self):
        c = self.login()
        form = self.url+"members/new/"
        self.assertNotContains(c.get(form), self.second.name)
        for user, project in ((self.reader, self.second), (self.other, self.first), (self.reader, self.first)):
            r = c.post(form, {"project": project.pk, "user": user.pk, "edit": 1})
            self.assertTrue(r.context["form"].errors)
        self.assertEqual(Membership.objects.count(), 1)
        r = c.post(self.url+"projects/new/", {"company": self.there.pk, "name": "校核", "type": 1, "status": 1})
        self.assertIn("company", r.context["form"].errors)
        self.assertEqual(Project.objects.count(), 2)
        r = c.post(self.url+"members/"+str(self.member.pk)+"/", {
            "project": self.second.pk, "user": self.other.pk, "edit": 1})
        self.assertEqual(r.status_code, 302)
        self.member.refresh_from_db()
        self.assertTrue(self.member.edit)
        self.assertEqual(self.member.user_id, self.reader.user_id)
        self.assertEqual(self.member.project_id, self.first.pk)

    def test_access_timeline_and_completed_project(self):
        platform = User.objects.create_superuser(username="platform", password=self.secret)
        staff = Client()
        staff.force_login(platform)
        admin = self.login()
        reader = self.login("reader")
        audit = self.url+"access/"
        for c in (staff, admin):
            self.assertEqual(c.get(self.resource).status_code, 404)
            self.assertEqual(c.get("/api/session").json()["projects"], [])
        self.assertEqual(reader.get(audit).status_code, 404)
        self.assertEqual(admin.get(self.foreign+"access/").status_code, 404)
        self.assertEqual(admin.get(audit+"new/").status_code, 404)
        self.assertEqual(admin.post(self.url+"members/new/", {
            "project": self.first.pk, "user": self.admin.pk, "edit": "1"}).status_code, 302)
        grant = Membership.objects.get(user=self.admin.user)
        url = self.url+f"members/{grant.pk}/"
        self.assertEqual(admin.get(self.resource).status_code, 200)
        self.assertEqual(admin.post(self.url+f"projects/{self.first.pk}/", {
            "name": self.first.name, "company": self.here.pk, "type": 1, "status": 1}).status_code, 302)
        self.first.refresh_from_db()
        self.assertEqual(self.first.status, 1)
        authorized(Conversion(submitted_by=self.admin.user, project=self.first))
        self.assertEqual(staff.get(self.resource).status_code, 404)
        for edit in ("1", "0"):
            self.assertEqual(admin.post(url, {"edit": edit}).status_code, 302)
        self.assertEqual(admin.post(self.resource+"versions").status_code, 403)
        self.assertEqual(admin.post(url+"remove/").status_code, 302)
        self.assertEqual(admin.get(self.resource).status_code, 404)
        rows = AccessRecord.objects.filter(tenant=self.a, project_id=self.first.pk,
                                           actor=self.admin.user, subject=self.admin.user)
        self.assertEqual(list(rows.order_by("pk").values_list("before", "after")),
                         [("", "编辑"), ("编辑", "浏览"), ("浏览", "")])
        self.assertContains(admin.get(audit), "本人", count=3)
        self.assertContains(staff.get(audit), self.first.name)
        self.assertNotContains(staff.get(self.foreign+"access/"), self.first.name)

    def test_failed_grant_or_removal_is_atomic(self):
        c = self.login()
        with patch.object(AccessRecord.objects, "create", side_effect=OperationalError("audit unavailable")):
            r = c.post(self.url+"members/new/", {
                "user": self.admin.pk, "project": self.first.pk, "edit": "1"})
            self.assertContains(r, "保存失败")
            self.assertEqual(r.context["form"]["edit"].value(), "1")
            self.assertFalse(Membership.objects.filter(user=self.admin.user).exists())
            r = c.post(self.url+f"members/{self.member.pk}/remove/")
            self.assertContains(r, "未能移出")
            self.assertTrue(Membership.objects.filter(pk=self.member.pk).exists())
        self.assertFalse(AccessRecord.objects.exists())

    def test_admin_changes_without_credentials(self):
        c = self.login()
        target = self.url+f"accounts/{self.reader.pk}/"
        secret = secrets.token_urlsafe(34)
        self.assertEqual(c.post(target+"reset/", {"new_password1": secret,
                                                  "new_password2": secret}).status_code, 302)
        r = c.post(target, {"username": self.reader.username, "is_admin": "on", "mobile": "12345678910",
                            "email": "review@example.com", "remark": "非权限字段"})
        self.assertEqual(r.status_code, 302)
        rows = AccessRecord.objects.filter(tenant=self.a, subject=self.reader.user).order_by("pk")
        self.assertEqual(list(rows.values_list("action", "before", "after")), [
            ("重设密码", "", ""), ("管理权限", "普通用户", "租户管理员"), ("账号状态", "启用", "停用")])
        for part in (secret, "12345678910", "review@example.com", "非权限字段", self.reader.user.password):
            self.assertNotIn(part, str(list(rows.values())))
        self.assertContains(c.get(self.url+"access/?q=reader"), "重设密码")
        self.assertEqual(AccessRecord.objects.count(), 3)

    def test_disabled_user_and_jobs(self):
        c = self.login()
        other = self.login("reader")
        self.member.edit = True
        self.member.save()
        job = Conversion(submitted_by=self.reader.user, project=self.first)
        authorized(job)
        target = self.url+f"accounts/{self.reader.pk}/"
        fields = {"username": "reviewer", "tenant": self.b.pk, "is_superuser": True, "email": "reader@example.com"}
        self.assertEqual(c.post(target, fields).status_code, 302)
        with self.assertRaises(PermissionLost):
            authorized(job)
        self.assertEqual(c.post(target, {**fields, "active": "on"}).status_code, 302)
        self.assertEqual(other.get(self.resource).status_code, 401)
        self.reader.refresh_from_db()
        self.assertFalse(self.reader.user.is_superuser)
        self.assertEqual(self.reader.tenant_id, self.a.pk)
        self.assertEqual(self.reader.user.email, fields["email"])
        self.assertEqual(self.login("reviewer").get(self.resource).status_code, 200)
