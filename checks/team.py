"""One disposable team installation; only the isolated platform principal is bootstrapped here."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from threading import Thread

import django
from waitress import create_server


def main():
    root = Path(".lab/evidence")
    root.mkdir(exist_ok=True, parents=True)
    data = tempfile.mkdtemp(prefix="org-", dir=root)
    os.environ.update(NBIM2_PROFILE="managed", NBIM2_DATA_ROOT=data, DJANGO_SETTINGS_MODULE="review.settings")
    django.setup()
    from django.core.management import call_command
    from django.core.wsgi import get_wsgi_application
    from django.contrib.auth.models import User
    from django_tasks_db.management.commands.db_worker import Worker

    call_command("migrate", interactive=False, verbosity=0)
    credential = secrets.token_urlsafe(36)
    User.objects.create_superuser(username="org-review", password=credential)
    server = create_server(get_wsgi_application(), host="127.0.0.1", port=0, max_request_body_size=1 << 30)
    worker = Worker(queue_names=["*"], interval=.3, batch=False, backend_name="default", startup_delay=False,
                    max_tasks=None, worker_id="review", excluded_queue_names=[])
    Thread(target=server.run, daemon=True).start()
    thread = Thread(target=worker.run, daemon=True)
    thread.start()
    try:
        child = subprocess.run(["node", "checks/team.mjs", str(server.effective_port)], text=True, input=credential)
    finally:
        worker.running = False
        thread.join(20)
        server.close()
    return child.returncode


if __name__ == "__main__":
    raise SystemExit(main())
