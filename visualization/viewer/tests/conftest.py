"""Serve the built site under a sub-path, like GitHub Pages, and open it in Chrome."""
import functools
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import build  # noqa: E402
import synthetic  # noqa: E402

PREFIX = "/some-repository/"


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        return super().translate_path(path[len(PREFIX) - 1:] if path.startswith(PREFIX) else "/missing")

    def log_message(self, *args):
        pass


@pytest.fixture(scope="session")
def site(tmp_path_factory):
    dist = tmp_path_factory.mktemp("site") / "dist"
    build.build(dist)
    return dist


@pytest.fixture(scope="session")
def url(site):
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(site)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}{PREFIX}"
    server.shutdown()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome")
        yield browser
        browser.close()


@pytest.fixture
def page(browser, url):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.problems = []
    page.on("pageerror", lambda e: page.problems.append(str(e)))
    page.on("console", lambda m: m.type == "error" and page.problems.append(m.text))
    page.on("response", lambda r: r.status >= 400 and page.problems.append(f"{r.status} {r.url}"))
    page.goto(url)
    yield page
    assert page.problems == []
    page.close()


def files(tif=None, xml=None, stem="demo"):
    chosen = []
    if tif is not None:
        chosen.append({"name": f"{stem}.tif", "mimeType": "image/tiff", "buffer": tif})
    if xml is not None:
        chosen.append({"name": f"{stem}.xml", "mimeType": "text/xml", "buffer": xml})
    return chosen


@pytest.fixture
def loaded(page):
    page.set_input_files("#files", files(synthetic.tiff(), synthetic.xml()))
    page.wait_for_selector("#status.ok")
    settle(page)
    return page


def settle(page):
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def state(page, expression):
    settle(page)
    return page.evaluate(f"() => {{ const s = viewer.state; return {expression}; }}")


def click_image(page, x, y, **kwargs):
    """Click image pixel (x, y)."""
    settle(page)
    px, py = page.evaluate("([x, y]) => viewer.image.toScreen(x, y)", [x, y])
    page.locator("#canvas").click(position={"x": px, "y": py}, **kwargs)
    settle(page)


def click_timeline(page, frame, selector="#ruler", index=0):
    settle(page)
    x = page.evaluate("f => viewer.timeline.x(f)", frame) + page.locator("#time-area").bounding_box()["x"]
    box = page.locator(selector).nth(index).bounding_box()
    page.mouse.click(x, box["y"] + box["height"] / 2)
    settle(page)
