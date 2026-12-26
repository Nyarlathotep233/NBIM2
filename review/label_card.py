"""Accepted label markup. No browser or external resources at validation time."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re

_POLICY = json.loads(Path(__file__).with_name("label-policy.json").read_text("utf-8"))
_LINK = re.compile(_POLICY["unsafeCss"], re.IGNORECASE)


def check_css(css):
    if _LINK.search(css):
        raise ValueError("样式不能引用外部资源、导入或转义代码。")


class _Markup(HTMLParser):
    needs_image = False

    def handle_starttag(self, tag, attrs):
        if tag not in _POLICY["tags"]:
            raise ValueError("标签模板中包含不支持的元素。")
        for name, value in attrs:
            if name == "src" and tag == "img" and value == "{{image}}":
                continue
            if name not in _POLICY["attributes"]:
                raise ValueError("标签模板中包含不支持的属性。")
            if name == "style":
                check_css(value or "")
        if tag == "img" and ("src", "{{image}}") not in attrs:
            raise ValueError("图片须使用项目图像占位符。")
        if tag == "img":
            self.needs_image = True


def check_card(card):
    check_css(card["css"])
    parser = _Markup()
    parser.feed(card["html"])
    parser.close()
    if "image" not in card and parser.needs_image:
        raise ValueError("请选择标签的项目图像。")
