import re

import pytest
import synthetic as syn
from conftest import click_image, click_timeline, files, settle, state

VIEW = "JSON.stringify(viewer.image.view)"


def track_table(page):
    return state(page, "s.dataset.trackIds.map(i => { const t = s.dataset.tracks.get(i);"
                       "return [t.id, t.parent, t.sourceLineageId, t.start, t.end, t.objects[0].objectId]; })")


def load(page, tif, xml):
    page.set_input_files("#files", files(tif, xml))
    page.wait_for_selector("#status.ok, #empty.error")
    settle(page)  # the page is redrawn one frame after the status changes
    return None if page.locator("#empty").is_hidden() else page.locator("#empty").inner_text()


# ---- Data ----

@pytest.mark.parametrize("endian", [">", "<"])
def test_pixels_keep_order_and_values(page, endian):
    assert load(page, syn.tiff(endian=endian), syn.xml()) is None
    for t, c, y, x in [(0, 0, 0, 0), (0, 2, 3, 59), (7, 1, 39, 0), (11, 2, 39, 59)]:
        assert state(page, f"s.dataset.images.plane({t},{c})[{y * syn.W + x}]") == syn.pixel(t, c, y, x)


def test_tracks_are_split_at_divisions_with_stable_ids(loaded):
    expected = [[1, None, 0, 0, 4, 100], [2, 1, 0, 5, 8, 205], [3, 1, 0, 5, 11, 305], [4, None, 7, 0, 11, 400]]
    assert track_table(loaded) == expected
    reordered = {7: syn.LINKS[7][::-1], 0: syn.LINKS[0][::-1]}
    assert load(loaded, syn.tiff(), syn.xml(links=reordered)) is None
    assert track_table(loaded) == expected
    assert state(loaded, "s.dataset.stats") == {
        "spots": 29, "withoutOutline": 2, "untracked": 1, "tracks": 4, "lineages": 2, "divisions": 1}


def test_outline_is_offset_from_spot_and_scaled_by_pixel_size(page):
    assert load(page, syn.tiff(), syn.xml(pixel_size=0.5)) is not None  # spots now lie outside
    small = [syn.spot(1, 0, 10, 5, radius=4.0)]
    assert load(page, syn.tiff(), syn.xml(spots=small, links={}, pixel_size=0.5)) is None
    o = "s.dataset.objectsByFrame[0][0]"
    assert state(page, f"[{o}.x, {o}.y, {o}.radius, {o}.geometry.points[0], {o}.geometry.points[1]]") == [20, 10, 8, 28, 10]


def test_abnormal_links_are_reported(page):
    links = {0: syn.CHAIN(range(100, 105)) + [(104, 9999), (101, 100)],
             7: [(400, 401), (401, 403), (404, 403), (404, 405), (404, 205), (404, 305)],
             8: [(406, 407), (407, 407), (408, 409), (208, 409)]}
    assert load(page, syn.tiff(), syn.xml(links=links)) is None
    text = "\n".join(state(page, "s.dataset.issues"))
    for words in ("9999 does not exist", "back in time", "repeated", "skips 1 frame", "merge here", "both spots are in frame 7", "splits into"):
        assert words in text, words
    assert state(page, "s.dataset.stats.spots") == 29
    assert page.locator("#issues").is_visible()


@pytest.mark.parametrize("tif, xml, words", [
    (lambda: b"not a tiff", syn.xml, "not a TIFF"),
    (lambda: syn.tiff()[:-5000], syn.xml, "damaged or incomplete"),
    (lambda: syn.tiff(compression=5), syn.xml, "Compressed"),
    (lambda: syn.tiff(t=1, slices=12), syn.xml, "12 Z slices"),
    (lambda: syn.tiff(description="other"), syn.xml, "no ImageJ dimension"),
    (syn.tiff, lambda: syn.xml()[:-300], "XML file is damaged"),
    (syn.tiff, lambda: b"<a/>", "not written by TrackMate"),
    (syn.tiff, lambda: syn.xml(w=99), "width is 60 in the TIFF and 99"),
    (syn.tiff, lambda: syn.xml(t=20), "number of frames"),
    (syn.tiff, lambda: syn.xml(spots=syn.SPOTS + [syn.spot(1, 12, 5, 5)]), "frame 12"),
])
def test_bad_input_is_explained_and_does_not_affect_the_next_load(loaded, tif, xml, words):
    message = load(loaded, tif(), xml())
    assert message and words in message
    assert state(loaded, "s.dataset") is None
    assert load(loaded, syn.tiff(), syn.xml()) is None
    assert state(loaded, "[s.frame, s.trackId]") == [0, None]


def test_files_can_be_chosen_one_by_one(page):
    page.set_input_files("#files", files(syn.tiff()))
    assert "Now choose the TrackMate XML" in page.locator("#empty").inner_text()
    page.set_input_files("#files", files(None, syn.xml(), stem="other"))
    page.wait_for_selector("#status.ok")
    assert "file names differ" in state(page, "s.dataset.issues[0]")


def test_open_data_stays_until_a_complete_pair_is_chosen(loaded):
    page = loaded
    page.locator("#track-list .row").nth(0).click()
    page.set_input_files("#files", [{"name": "a.png", "mimeType": "image/png", "buffer": b"x"}])
    assert "not supported" in page.locator("#status").inner_text()
    page.set_input_files("#files", files(None, syn.xml(links={})))
    assert "Now choose the TIFF" in page.locator("#status").inner_text()
    assert state(page, "[s.trackId, s.dataset.stats.tracks]") == [1, 4]
    page.set_input_files("#files", files(syn.tiff()))
    page.wait_for_selector("#status.ok")
    assert state(page, "[s.trackId, s.dataset.stats.tracks]") == [None, 0]


def test_tall_family_can_be_dragged_vertically(page):
    # Every spot of a 12-frame backbone also has a one-frame side branch.
    backbone = [syn.spot(f, f, 20, 20) for f in range(12)]
    sides = [syn.spot(100 + f, f, 40, 20) for f in range(1, 12)]
    links = {0: syn.CHAIN(range(12)) + [(f - 1, 100 + f) for f in range(1, 12)]}
    assert load(page, syn.tiff(), syn.xml(spots=backbone + sides, links=links)) is None
    page.locator("#track-list .row").nth(0).click()
    settle(page)
    box = page.locator("#tree-scroll").bounding_box()
    page.mouse.move(box["x"] + 900, box["y"] + 150)
    page.mouse.down()
    page.mouse.move(box["x"] + 900, box["y"] + 50, steps=4)
    page.mouse.up()
    assert page.evaluate("document.querySelector('#tree-scroll').scrollTop") > 50


def test_small_screen_keeps_the_track_list_usable(loaded):
    loaded.set_viewport_size({"width": 1280, "height": 720})
    settle(loaded)
    assert loaded.locator("#track-list").bounding_box()["height"] > 90
    assert loaded.evaluate("(e => e.scrollHeight <= e.clientHeight)(document.querySelector('#sidebar'))")


def test_tab_moves_between_contrast_fields(loaded):
    boxes = loaded.locator(".channel input[type=number]")
    boxes.nth(0).fill("5")
    loaded.keyboard.press("Tab")
    settle(loaded)
    assert loaded.evaluate("document.activeElement.ariaLabel") == "Red max"
    assert state(loaded, "s.channels[0].min") == 5


def test_file_text_is_never_html(page):
    page.set_input_files("#files", files(syn.tiff(), syn.xml(), stem="<img src=x>"))
    page.wait_for_selector("#status.ok")
    assert page.locator("#filename").inner_text() == "<img src=x>.tif"


def test_constant_and_zero_channels_get_a_valid_range(page):
    assert load(page, syn.tiff(value=lambda t, c, y, x: 0 if c == 0 else 65535), syn.xml()) is None
    assert state(page, "s.channels.map(c => [c.min, c.max])") == [[0, 1], [65534, 65535], [65534, 65535]]


# ---- Selection and time ----

def test_division_keeps_selection_view_and_tree(loaded):
    page = loaded
    click_timeline(page, 4)
    page.locator("#canvas").hover(position={"x": 300, "y": 200})
    page.mouse.wheel(0, -300)
    view = state(page, VIEW)
    click_image(page, 20, 20)
    assert state(page, "[s.trackId, s.scope, s.frame]") == [1, "lineage", 4]
    tree = page.locator("#tree").inner_html()
    for _ in range(3):
        page.keyboard.press("ArrowRight")
        assert state(page, "[s.trackId, s.frame]") == [1, 5]
        assert "001 is not present" in page.locator("#note").inner_text()
        page.keyboard.press("ArrowLeft")
        assert state(page, "[s.trackId, s.frame]") == [1, 4]
    assert page.locator("#tree").inner_html() == tree
    assert state(page, VIEW) == view


def test_selecting_from_list_and_relatives(loaded):
    page = loaded
    click_timeline(page, 9)
    view = state(page, VIEW)
    page.locator("#track-list .row").nth(0).click()
    assert state(page, "[s.trackId, s.frame]") == [1, 4]
    page.locator("#selected-body button", has_text="003").click()
    assert state(page, "[s.trackId, s.frame]") == [3, 5]
    assert re.sub(r"\s+", " ", page.locator("#selected-body").inner_text()) == \
        "Track ID 003 Lineage ID 0 Parent 001 Children — Start 5 End 11 Duration 7 frames"
    page.keyboard.press("ArrowRight")
    page.locator("#selected-body button", has_text="001").click()
    assert state(page, "[s.trackId, s.frame]") == [1, 4]
    click_timeline(page, 7, ".bar[data-track='2']")
    assert state(page, "[s.trackId, s.frame]") == [2, 7]
    assert state(page, VIEW) == view
    page.keyboard.press("Escape")
    assert state(page, "[s.trackId, s.scope, s.frame]") == [None, "all", 7]
    assert page.locator(".bar").count() == 0


def test_filters_change_only_the_list(loaded):
    page = loaded
    rows = lambda: (settle(page), page.locator("#track-list .row").all_inner_texts())[1]
    assert [r.split()[0] for r in rows()] == ["001", "002", "003", "004"]
    page.locator("#track-list .row").nth(0).click()
    page.check("#current-only")
    assert [r.split()[0] for r in rows()] == ["001", "004"]
    for _ in range(10):
        page.keyboard.press("ArrowRight")
    assert [r.split()[0] for r in rows()] == ["003", "004"]
    assert state(page, "s.trackId") == 1 and page.locator(".bar").count() == 3
    page.uncheck("#current-only")
    page.fill("#search", "2")
    assert [r.split()[0] for r in rows()] == ["002"]
    page.keyboard.press("ArrowLeft")  # typing: must not change the frame
    page.keyboard.press("p")
    assert state(page, "[s.frame, s.playing]") == [10, False]


def test_untracked_spot(loaded):
    click_timeline(loaded, 3)
    click_image(loaded, 50, 8)
    text = loaded.locator("#selected-body").inner_text()
    assert "Untracked" in text and "900" in text
    assert state(loaded, "s.trackId") is None


def test_overlay_range(loaded):
    page = loaded
    click_timeline(page, 6)
    page.locator("#track-list .row").nth(1).click()
    drawn = """() => { const seen = []; const v = viewer.image; const f = v.drawObject;
        v.drawObject = o => seen.push(o.trackId); v.draw(); v.drawObject = f; return seen.sort(); }"""
    settle(page)
    assert page.evaluate(drawn) == [2, 3]
    for scope, expected in [("all", [2, 3, 4]), ("selected", [2]), ("lineage", [2, 3])]:
        page.click(f"#scope [data-scope={scope}]")
        settle(page)
        assert page.evaluate(drawn) == expected


def test_playback_stops_at_the_end(loaded):
    page = loaded
    click_timeline(page, 9)
    page.keyboard.press("p")
    page.wait_for_selector("#play[aria-label=Pause]")
    page.wait_for_selector("#play[aria-label=Play]")
    assert state(page, "s.frame") == 11
    page.keyboard.press("ArrowRight")
    assert state(page, "s.frame") == 11


def test_space_toggles_playback(loaded):
    page = loaded
    page.keyboard.down("Space")
    page.keyboard.down("Space")  # key repeat: must not toggle again
    page.keyboard.up("Space")
    assert state(page, "[s.playing, s.peek]") == [True, False]
    page.keyboard.press("Space")
    assert state(page, "s.playing") is False
    # A focused button or checkbox must not also react to the key.
    page.click("#play")
    assert state(page, "s.playing") is True
    page.keyboard.press("Space")
    assert state(page, "s.playing") is False
    page.click("#layer-seg")
    page.keyboard.press("Space")
    assert state(page, "[s.playing, s.layers.segmentation]") == [True, False]
    page.keyboard.press("Space")
    # Typing in the search box must not start playback.
    page.click("#search")
    page.keyboard.press("Space")
    assert state(page, "s.playing") is False


def test_timeline_zoom_and_image_zoom_are_independent(loaded):
    page = loaded
    page.locator("#track-list .row").nth(0).click()
    view = state(page, VIEW)
    page.click("#time-in")
    zoomed = page.evaluate("viewer.timeline.range")
    assert zoomed[1] - zoomed[0] == pytest.approx(8)
    assert state(page, VIEW) == view
    page.locator("#canvas").hover(position={"x": 200, "y": 200})
    page.mouse.wheel(0, -300)
    page.locator("#track-list .row").nth(3).click()
    settle(page)
    assert page.evaluate("viewer.timeline.range") == zoomed
    page.click("#time-fit")
    assert page.evaluate("viewer.timeline.range") == [-0.5, 11.5]


def test_dragging_the_playhead(loaded):
    page = loaded
    page.locator("#track-list .row").nth(3).click()
    settle(page)
    box = page.locator("#time-area").bounding_box()
    at = lambda f: box["x"] + page.evaluate("f => viewer.timeline.x(f)", f)
    page.mouse.move(at(0), box["y"] + box["height"] - 10)
    page.mouse.down()
    page.mouse.move(at(6), box["y"] + 60, steps=5)
    assert state(page, "[s.frame, s.trackId]") == [6, 4]
    page.mouse.move(at(6) + 5000, box["y"] + 60, steps=3)
    page.mouse.up()
    assert state(page, "s.frame") == 11


def test_fit_and_double_click(loaded):
    page = loaded
    fit = state(page, VIEW)
    page.locator("#canvas").hover(position={"x": 300, "y": 200})
    page.mouse.wheel(0, -200)
    assert state(page, VIEW) != fit
    page.click("#fit")
    assert state(page, VIEW) == fit
    page.locator("#canvas").hover(position={"x": 300, "y": 200})
    page.mouse.wheel(0, -200)
    assert state(page, VIEW) != fit
    click_image(page, 45, 15, click_count=2)
    assert state(page, VIEW) == fit


def test_dragging_does_not_move_the_image(loaded):
    page = loaded
    box = page.locator("#canvas").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    for zoom in (0, -200):
        page.mouse.move(x, y)
        page.mouse.wheel(0, zoom)
        before = state(page, VIEW)
        page.mouse.down()
        page.mouse.move(x + 90, y + 60, steps=5)
        page.mouse.up()
        assert state(page, VIEW) == before
        assert state(page, "s.trackId") is None


def test_zoom_keeps_the_point_under_the_mouse(loaded):
    page = loaded
    box = page.locator("#canvas").bounding_box()
    px, py = box["width"] / 2 + 40, box["height"] / 2 - 30
    under = lambda: page.evaluate("([x, y]) => viewer.image.toImage(x, y)", [px, py])
    page.mouse.move(box["x"] + px, box["y"] + py)
    # Zoom in first, so that the image covers the canvas in both directions.
    for _ in range(3):
        page.mouse.wheel(0, -200)
        settle(page)
    before = under()
    page.mouse.wheel(0, -200)
    settle(page)
    assert under() == pytest.approx(before, abs=0.01)  # the browser rounds mouse positions to 1/64 px


def test_zooming_out_elsewhere_leaves_no_gap_and_ends_at_fit(loaded):
    page = loaded
    fit = state(page, VIEW)
    box = page.locator("#canvas").bounding_box()
    gap = """(() => { const i = viewer.image, v = i.view, n = s.dataset.images.shape;
      const side = (offset, size, room) => size <= room ? Math.abs(offset - (room - size) / 2) : Math.max(offset, room - size - offset);
      return Math.max(side(v.tx, n.x * v.scale, i.canvas.clientWidth), side(v.ty, n.y * v.scale, i.canvas.clientHeight)); })()"""
    page.mouse.move(box["x"] + 5, box["y"] + 5)
    for _ in range(4):
        page.mouse.wheel(0, -200)
        assert state(page, gap) < 1e-6
    page.mouse.move(box["x"] + box["width"] - 5, box["y"] + box["height"] - 5)
    for _ in range(6):
        page.mouse.wheel(0, 200)
        assert state(page, gap) < 1e-6
    assert state(page, VIEW) == fit


# ---- Channels and trajectories ----

BITMAP = "[...viewer.image.bitmap.getContext('2d').getImageData(30, 30, 1, 1).data]"


def test_holding_b_shows_brightfield_and_restores_channels(loaded):
    page = loaded
    page.locator(".channel input[type=number]").nth(1).fill("9000")
    page.keyboard.press("Enter")
    page.locator(".channel input[type=checkbox]").nth(1).click()  # also leaves focus on a checkbox
    before = state(page, "JSON.stringify(s.channels)")
    assert '"max":9000' in before
    pixels = state(page, BITMAP)
    page.keyboard.down("b")
    page.keyboard.down("b")  # key repeat
    r, g, b, _ = state(page, BITMAP)
    assert r == g == b
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowLeft")
    page.keyboard.up("b")
    assert state(page, "JSON.stringify(s.channels)") == before
    assert state(page, BITMAP) == pixels
    page.keyboard.down("b")
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    assert state(page, "s.peek") is False
    page.keyboard.up("b")


def test_invalid_contrast_is_rejected(loaded):
    box = loaded.locator(".channel input[type=number]").nth(0)
    old = box.input_value()
    box.fill("65000")
    loaded.keyboard.press("Enter")
    assert box.input_value() == old


def test_trajectories(loaded):
    page = loaded
    module = page.evaluate("performance.getEntriesByType('resource').find(r => r.name.endsWith('image-view.js')).name")
    paths = f"""async () => {{ const m = await import('{module}');
        return m.trajectories(viewer.state).map(p => [p.trackId, p.points[0].frame, p.points.at(-1).frame]); }}"""
    click_timeline(page, 6)
    page.locator("#track-list .row").nth(1).click()
    page.check("#layer-traj")
    page.fill("#tail", "4")
    page.keyboard.press("Enter")
    settle(page)
    assert page.evaluate(paths) == [[1, 3, 4], [2, 5, 6], [3, 5, 6]]
    page.click("#scope [data-scope=selected]")
    page.select_option("#traj-mode", "full")
    settle(page)
    assert page.evaluate(paths) == [[2, 5, 8]]
    page.keyboard.press("ArrowRight")
    assert state(page, "[s.frame, s.trajectory.mode]") == [7, "full"]


# ---- Privacy ----

def test_works_offline_and_sends_nothing(page):
    requests = []
    page.on("request", lambda r: requests.append(r.url))
    page.context.set_offline(True)
    assert load(page, syn.tiff(), syn.xml()) is None
    page.keyboard.press("ArrowRight")
    page.locator("#track-list .row").nth(0).click()
    assert state(page, "s.frame") == 1
    assert requests == []
    assert page.evaluate("[localStorage.length, sessionStorage.length, document.cookie, location.search + location.hash]") == [0, 0, "", ""]


def test_policy_blocks_outgoing_requests(page):
    assert page.evaluate("fetch('https://example.com').then(() => 'sent', () => 'blocked')") == "blocked"
    page.problems.clear()  # Chrome logs the blocked request


def test_site_contains_only_listed_files(site):
    import build
    found = {re.sub(r"^app-\w+/", "", str(p.relative_to(site))) for p in site.rglob("*") if p.is_file()}
    assert found == {"index.html", *build.FILES}


# ---- Clearing the selection and outline style ----

def test_clicking_the_selected_track_again_clears_the_selection(loaded):
    page = loaded
    row = page.locator("#track-list .row").nth(1)
    page.locator("#canvas").hover(position={"x": 300, "y": 200})
    page.mouse.wheel(0, -200)
    row.click()
    assert state(page, "[s.trackId, s.scope]") == [2, "lineage"]
    before = state(page, f"[s.frame, {VIEW}]")
    row.click()
    assert state(page, "[s.trackId, s.scope]") == [None, "all"]
    assert state(page, f"[s.frame, {VIEW}]") == before
    assert page.locator("#track-list .row[aria-selected=true]").count() == 0
    row.click()
    page.locator("#track-list .row").nth(3).click()  # another track: switch, do not clear
    assert state(page, "s.trackId") == 4


def test_outlines_are_solid_white_with_a_dark_edge(loaded):
    page = loaded
    page.mouse.move(2, 2)
    strokes = state(page, """(() => {
      const { image } = viewer, { ctx } = image, seen = [];
      ctx.stroke = function () { seen.push([this.strokeStyle, this.lineWidth]); };
      image.draw();
      delete ctx.stroke;
      return seen; })()""")
    assert strokes and len(strokes) % 2 == 0
    for edge, line in zip(strokes[::2], strokes[1::2]):
        assert edge == ["rgba(0, 0, 0, 0.75)", 4]
        assert line == ["#ffffff", 2]
