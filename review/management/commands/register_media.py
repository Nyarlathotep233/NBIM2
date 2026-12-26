from uuid import UUID

from django.core.management.base import BaseCommand, CommandError

from review.models import MediaSource, Project
from review.remote_media import media_address


class Command(BaseCommand):
    help = "Authorize one trusted GLB, glTF, FBX, image or video URL for a project."

    def add_arguments(self, parser):
        parser.add_argument("project", type=UUID)
        parser.add_argument("url")

    def handle(self, project, url, **options):
        try:
            media_address(url)
        except ValueError as e:
            raise CommandError(str(e)) from e
        if not Project.objects.filter(id=project).exists():
            raise CommandError("项目不存在。")
        source, _ = MediaSource.objects.get_or_create(project_id=project, endpoint=url)
        self.stdout.write(str(source.id))
