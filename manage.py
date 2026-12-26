import os
import sys

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "review.settings")

def serve():
    from django.conf import settings
    from django.core.wsgi import get_wsgi_application
    from waitress import serve

    serve(get_wsgi_application(), host="127.0.0.1", port=settings.PORT,
          url_scheme="https" if settings.SESSION_COOKIE_SECURE else "http", max_request_body_size=1 << 30)


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    elif sys.argv[1:2] == ["local"]:
        from review.local import control

        control(sys.argv[2:], serve)
    else:
        from django.core.management import execute_from_command_line

        execute_from_command_line(sys.argv)
