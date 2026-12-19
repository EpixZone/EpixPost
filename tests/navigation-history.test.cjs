const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Model the real wrapper's history payload, verified in EpixNet at
// 2fd8b7c061f103ad77acd585118b9043b66cb03f, ui/media/all.js:
// {cmd: "wrapperPopState", params: {href: document.location.href, state: e.state}}.
// Use the vendored frame's actual message dispatcher and EpixPost's routing.
function fixture() {
  const entries = [{ href: "http://post.epix/", state: null }], calls = [];
  const classes = new Set(["loaded"]);
  let position = 0, rendered = "feed";
  const context = {
    console: { log() {} },
    location: { pathname: "/", href: entries[0].href },
    document: { location: { host: "post.epix" }, body: { classList: {
      add: value => classes.add(value), remove: value => classes.delete(value)
    } } },
    marked: { Renderer: class {} },
    maquette: { h() {} },
    setTimeout() {}, clearTimeout() {},
    pageXOffset: 0, pageYOffset: 0,
    scroll(x, y) { context.pageXOffset = x; context.pageYOffset = y; },
    requestAnimationFrame(cb) { cb(); },
    $() { return {}; }
  };
  context.window = context;
  vm.createContext(context);
  for (const file of ["lib/epixframe.js", "utils/Deferred.js", "utils/Text.js"]) {
    require("./helpers/removal-fixture.cjs")(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", file), "utf8"), context);
  }
  const source = fs.readFileSync(path.join(__dirname, "../js/EpixPost.js"), "utf8");
  vm.runInContext(source.replace("window.Page = new EpixPost();", "window.EpixPost = EpixPost;")
    .replace("window.Page.createProjector();", ""), context);
  const page = Object.create(context.EpixPost.prototype);
  const clone = value => JSON.parse(JSON.stringify(value));
  // Object.create skips EpixFrame's constructor, so set the listener map it
  // would create: _onMessage emits the matching on() event after each hook.
  Object.assign(page, {
    _listeners: {},
    history_state: {}, params: { urls: [""] }, shell: {},
    on_loaded: new context.Deferred(), on_user_info: new context.Deferred(),
    log() {}, markLoaded() { classes.add("loaded"); },
    cmd(command, params) {
      calls.push({ command, params: clone(params) });
      if (command !== "wrapperPushState" && command !== "wrapperReplaceState") return;
      const href = params[2] == null ? entries[position].href : "http://post.epix/?" + params[2];
      const entry = { href, state: clone(params[0]) };
      if (command === "wrapperPushState") {
        entries.splice(position + 1);
        entries.push(entry);
        position++;
      } else entries[position] = entry;
    },
    projector: {
      detach() {},
      replace(target, render) { render(); },
      scheduleRender() { page.content.render(); }
    }
  });
  page.on_loaded.resolve();
  page.on_user_info.resolve();
  for (const name of ["feed", "hubs", "users", "settings", "profile", "thread", "create_profile"]) {
    page["content_" + name] = {
      render() { rendered = name; if (!page.on_loaded.resolved) page.on_loaded.resolve(); },
      update() { page.projector.scheduleRender(); },
      setUser(hub, address) { this.auth_address = address; return { filter() {} }; },
      setPost() { return true; }
    };
  }
  page.content = page.content_feed;
  context.Page = page;
  function pop(href, state) {
    page._onMessage({ data: { cmd: "wrapperPopState", params: { href, state: clone(state) } } });
  }
  function travel(delta) {
    position += delta;
    assert.ok(entries[position], "history entry exists");
    pop(entries[position].href, entries[position].state);
  }
  return { page, calls, entries, classes, context, pop, travel,
    get rendered() { return rendered; }, get position() { return position; } };
}

test("Back reaches the initial entry when browser history has null state", () => {
  const f = fixture();
  f.page.setUrl("?Hubs");
  assert.equal(f.rendered, "hubs");
  f.travel(-1);
  assert.equal(f.rendered, "feed");
  assert.equal(f.page.history_state.url, "");
  assert.ok(f.classes.has("loaded"));
});

test("Back adopts the destination state before the next link click", () => {
  const f = fixture();
  f.page.navigate("?Hubs");
  f.context.pageYOffset = 240;
  f.page.navigate("?Users");
  f.travel(-1);
  assert.equal(f.rendered, "hubs");
  assert.equal(f.page.history_state.url, "Hubs");
  assert.equal(f.page.history_state.scrollTop, 240);
  f.page.navigate("?Users");
  assert.equal(f.rendered, "users", "the old destination must not be mistaken for the current route");
  assert.equal(f.entries[f.position - 1].state.url, "Hubs");
});

test("Back and Forward route profiles and threads without creating history entries", () => {
  const f = fixture();
  f.page.navigate("?Profile/hub/alice.epix/Alice");
  f.page.navigate("?Post/hub/alice.epix/7");
  const calls = f.calls.length, length = f.entries.length;
  f.travel(-1);
  assert.equal(f.rendered, "profile");
  f.travel(1);
  assert.equal(f.rendered, "thread");
  assert.equal(f.page.history_state.url, "Post/hub/alice.epix/7");
  assert.equal(f.entries.length, length);
  assert.equal(f.calls.length, calls, "history traversal must not push or replace entries");
});

test("a null-state deep link routes from the wrapper URL without its fragment", () => {
  const f = fixture();
  f.pop("http://post.epix/?Settings#Account", null);
  assert.equal(f.rendered, "settings");
  assert.equal(f.page.history_state.url, "Settings");
});

test("an explicitly empty route is preserved and a queryless URL means the feed", () => {
  const f = fixture();
  f.page.navigate("?Users");
  f.pop("http://post.epix/?Settings", { url: "", scrollTop: 10 });
  assert.equal(f.rendered, "feed");
  assert.equal(f.page.history_state.url, "");
  f.pop("http://post.epix/#latest", { scrollTop: 80 });
  assert.equal(f.page.params.url, "");
  assert.equal(f.page.history_state.url, "");
  assert.equal(f.context.pageYOffset, 80);
});

test("Back between feed aliases renders again and restores scrolling", () => {
  const f = fixture();
  f.page.navigate("?Home");
  f.pop("http://post.epix/", { url: "", scrollTop: 120 });
  assert.ok(f.classes.has("loaded"), "the unchanged feed view must finish its loading cycle");
  assert.equal(f.context.pageYOffset, 120);
});

test("opening a comment preserves its position after the thread has rendered", () => {
  const f = fixture();
  f.context.pageYOffset = 1500;
  const comment = { id: "alice.epix_2", getBoundingClientRect: () => ({ top: 250 }) };
  f.page.content_thread.focus_uri = comment.id;
  f.context.document.getElementById = id => {
    assert.equal(id, comment.id);
    return { getBoundingClientRect: () => ({ top: 850 }) };
  };
  f.context.scrollBy = (x, y) => { f.context.pageYOffset += y; };
  f.page.navigate("?Post/hub/alice.epix/1/" + comment.id, comment);
  assert.equal(f.rendered, "thread");
  assert.equal(f.context.pageYOffset, 2100);
  f.travel(-1);
  assert.equal(f.context.pageYOffset, 1500);
});

test("Forward refocuses a reply until that entry has its own saved position", () => {
  const f = fixture();
  const id = "alice.epix_12";
  let focused = 0;
  f.page.content_thread.focus_uri = id;
  f.context.document.getElementById = () => ({
    focus() { focused++; },
    scrollIntoView() { f.context.pageYOffset = 580; }
  });
  f.page.navigate("?Post/hub/alice.epix/1/" + id);
  assert.equal(f.context.pageYOffset, 580);
  assert.equal(f.page.history_state.epixPostDepth, 1);
  f.travel(-1);
  assert.equal(f.context.pageYOffset, 0);
  f.travel(1);
  assert.equal(f.context.pageYOffset, 580);
  assert.equal(focused, 2);
  f.context.pageYOffset = 900;
  f.page.setUrl("?Hubs");
  f.travel(-1);
  assert.equal(f.context.pageYOffset, 900, "a saved scroll offset wins over the reply anchor");
  assert.equal(focused, 2);
});

test("a deep reply link waits for the hub to arrive and never steals focus after leaving", () => {
  const f = fixture();
  const id = "alex.epix_20";
  let target, scrolls = 0;
  f.page.content_thread.focus_uri = id;
  f.context.document.getElementById = () => target;
  f.pop("http://post.epix/?Post/hub/alice.epix/1/" + id, null);
  assert.equal(f.page.reply_anchor.id, id);
  target = {scrollIntoView() { scrolls++; }};
  f.page.positionReply();
  f.page.positionReply();
  assert.equal(scrolls, 1, "background renders do not keep jumping to a reply");
  target = null;
  f.pop("http://post.epix/?Post/hub/alice.epix/1/" + id, null);
  f.page.navigate("?Users");
  target = {scrollIntoView() { scrolls++; }};
  f.page.positionReply();
  assert.equal(scrolls, 1);
});

test("navigation during boot mounts the final view once, including repeated aliases", () => {
  const f = fixture();
  f.page.on_user_info = new f.context.Deferred();
  f.page.content = null;
  const mounted = [];
  f.page.projector.detach = () => assert.fail("cannot detach an unmounted view");
  f.page.projector.replace = (_, render) => mounted.push(render);
  f.page.projector.scheduleRender = () => {};
  f.page.route("Users");
  f.page.route("");
  f.page.route("Home");
  f.page.on_user_info.resolve();
  assert.deepEqual(mounted, [f.page.content_feed.render]);
});

test("a late profile lookup cannot replace the reader's next page", () => {
  const f = fixture();
  let complete;
  f.page.content_profile.findUser = (name, callback) => { complete = callback; };
  f.page.navigate("?ProfileName/alice");
  f.page.navigate("?Hubs");
  complete({getLink: () => "?Profile/hub/alice.epix"});
  assert.equal(f.rendered, "hubs");
  assert.equal(f.page.history_state.url, "Hubs");
});

test("modified clicks remain native and partial links cannot select an undefined user or hub", () => {
  const f = fixture();
  for (const modifier of [{ctrlKey: true}, {metaKey: true}, {shiftKey: true}, {altKey: true}, {which: 2}]) {
    assert.equal(f.page.handleLinkClick({...modifier, currentTarget: {search: "?Users"}}), true);
  }
  assert.equal(f.calls.length, 0);
  for (const url of ["?Post/hub", "?Post//alice.epix/1", "?Profile", "?ProfileName", "?%E0%A4%A"]) {
    f.page.navigate(url);
    assert.equal(f.rendered, "feed", url);
  }
  assert.equal(f.context.Text.sqlIn(["Alex's", 123]), "('Alex''s','123')");
});
