"""Record the administrative decision, not every ORM field touched by a form."""
from ..models import AccessRecord, Account, Membership, Tenant


def state(item):
    if isinstance(item, Membership):
        return {"项目权限": "编辑" if item.edit else "浏览"}
    if isinstance(item, Account):
        return {"管理权限": "租户管理员" if item.is_admin else "普通用户",
                "账号状态": "启用" if item.user.is_active else "停用"}
    if isinstance(item, Tenant):
        return {"租户状态": "启用" if item.active else "停用"}
    return {}


def record(request, item, before, *, removed=False, reset=False):
    """Call inside the same atomic block as the change. Keep names as of the event."""
    after = {} if removed else state(item)
    if not reset and before == after:
        return
    member = isinstance(item, Membership)
    account = item.user.account if member else item if isinstance(item, Account) else None
    tenant = account.tenant if account else item
    context = {
        "tenant": tenant, "actor": request.user,
        "actor_name": request.account.username if request.account else "平台管理员",
        "subject": account.user if account else None,
        "subject_name": account.username if account else tenant.name,
    }
    if member:
        context.update(project_id=item.project_id, project_name=item.project.name)
    if reset:
        AccessRecord.objects.create(**context, action="重设密码")
        return
    for action in dict.fromkeys((*before, *after)):
        old, new = before.get(action, ""), after.get(action, "")
        if old != new:
            AccessRecord.objects.create(**context, action=action, before=old, after=new)
