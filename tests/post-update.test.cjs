const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// A small DOM adapter lets the bundled Maquette renderer enforce its real
// property-update rules without introducing a browser dependency to the suite.
class Element {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.style = {};
    this.attributes = {};
    this.value = "";
    this.offsetHeight = 100;
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name)
    };
  }
  appendChild(node) { return this.insertBefore(node); }
  insertBefore(node, before) {
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    return node;
  }
  replaceChild(node, old) { this.insertBefore(node, old); this.removeChild(old); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() { return { top: 0, height: this.offsetHeight }; }
  get textContent() { return this.text || this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) { this.text = String(value); this.childNodes.length = 0; }
}

function fixture() {
  const frames = [];
  const document = {
    createElement: tag => new Element(tag),
    createTextNode: text => ({ textContent: text, parentNode: null }),
    body: { scrollHeight: 1000 }, activeElement: null,
    querySelector: () => null
  };
  const context = vm.createContext({
    console, document,
    window: { scrollY: 0, getComputedStyle: () => ({}) },
    requestAnimationFrame: cb => { frames.push(cb); return frames.length; },
    cancelAnimationFrame() {}, setTimeout() {}, clearTimeout() {}, clearInterval() {},
    LogMixin: { log() {}, logStart() {}, logEnd() {} }, _: value => value,
    Time: { timestamp: () => 100, since: () => "now", date: () => "today" },
    Text: { renderMarked: value => value }, Maxheight: { apply() {} },
    User: class { constructor(row) { Object.assign(this, row); } },
    Page: {
      user: { auth_address: "alice", likes: {}, comment_likes: {}, getDisplayName: () => "Alice" },
      handleLinkClick() {}, xid_profiles: {},
      getXidDisplayName: (address, fallback) => fallback || address
    }
  });
  for (const name of ["lib/maquette", "lib/clone", "utils/Animation", "utils/Autosize", "Post", "ActivityList"]) {
    require("./helpers/removal-fixture.cjs")(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", name + ".js"), "utf8"), context);
    const exported = name.split("/").pop();
    if (context.window[exported]) context[exported] = context.window[exported];
  }
  context.h = context.maquette.h;
  context.Page.projector = context.maquette.createProjector();
  const mount = new Element("main");
  let clicks = 0;
  const click = () => { clicks += 1; return false; };
  return {
    context,
    mount(render) {
      context.Page.projector.append(mount, () => context.h("div", [
        context.h("button", { onclick: click }, "Clicks: " + clicks), render()
      ]));
    },
    render() {
      context.Page.projector.scheduleRender();
      while (frames.length) frames.shift()();
    },
    assertResponsive() {
      mount.childNodes[0].childNodes[0].onclick();
      this.render();
      assert.equal(mount.childNodes[0].childNodes[0].textContent, "Clicks: 1");
    }
  };
}

function post(f, noanim = false) {
  const row = {
    key: "bob_1", post_id: 1, site: "epix1hub", directory: "data/users/bob",
    body: "A post", date_added: 50, comments: []
  };
  const item = new f.context.Post(row, { noanim });
  // Keep unrelated header/profile lookups out of this renderer regression.
  item.renderHeader = () => f.context.h("div.header", "Bob");
  item.renderActions = () => f.context.h("div.actions", "Actions");
  return item;
}

function comment(id) {
  return {
    directory: "data/users/bob", hub: "epix1hub", cert_user_id: "bob@xid.epix",
    user_name: "Bob", comment_id: id, body: "Reply " + id, date_added: id
  };
}

function exerciseRefresh(f, setMode) {
  // A normal frame, background sync, then a post submission's normal refresh.
  f.render();
  setMode(true);
  f.render();
  setMode(false);
  assert.doesNotThrow(() => f.render());
  // A failed Maquette render permanently stops subsequent UI updates.
  f.assertResponsive();
}

for (const initiallyQuiet of [false, true]) {
  const suffix = initiallyQuiet ? " (mounted during background sync)" : "";
  test("post cards remain interactive after background sync followed by posting" + suffix, () => {
    const f = fixture();
    const item = post(f, initiallyQuiet);
    f.mount(item.render);
    exerciseRefresh(f, value => { item.item_list.noanim = value; });
  });

  test("comments and open reply fields survive the post refresh" + suffix, () => {
    const f = fixture();
    const item = post(f, initiallyQuiet);
    const row = comment(1);
    item.getCommentState(item.getCommentUri(row)).open = true;
    f.mount(() => item.renderComment(row, { children: {} }));
    exerciseRefresh(f, value => { item.item_list.noanim = value; });
  });

  test("pending comments survive the post refresh" + suffix, () => {
    const f = fixture();
    const item = post(f, initiallyQuiet);
    f.mount(() => item.renderPendingComment({ uri: "alice_2", body: "Sending", date_added: 2 }));
    exerciseRefresh(f, value => { item.item_list.noanim = value; });
  });

  test("comment lists, their editor and more button survive the post refresh" + suffix, () => {
    const f = fixture();
    const item = post(f, initiallyQuiet);
    item.row.comments = [comment(1), comment(2), comment(3), comment(4)];
    item.commenting = true;
    f.mount(item.renderComments);
    exerciseRefresh(f, value => { item.item_list.noanim = value; });
  });

  test("activity rows remain interactive after background sync followed by posting" + suffix, () => {
    const f = fixture();
    const list = new f.context.ActivityList();
    list.need_update = false;
    list.noanim = initiallyQuiet;
    list.activities = [[{
      type: "comment", site: "epix1hub", auth_address: "bob", user_name: "Bob",
      cert_user_id: "bob@xid.epix", post_id: 1, body: "A reply", date_added: 50,
      subject: { hub: "epix1hub", auth_address: "alice", user_name: "Alice" }
    }]];
    f.mount(list.render);
    exerciseRefresh(f, value => { list.noanim = value; });
  });
}

test("background entry does not read layout or change styles", () => {
  const f = fixture();
  const untouched = new Proxy({}, {
    get() { assert.fail("Disabled entry animation touched its element"); },
    set() { assert.fail("Disabled entry animation changed its element"); }
  });
  f.context.window.getComputedStyle = () => assert.fail("Disabled entry animation measured styles");
  f.context.setTimeout = () => assert.fail("Disabled entry animation scheduled a timer");
  f.context.Animation.slideDown(untouched, { animate_noanim: true });
});

test("background exit removes the element immediately without measuring or animating", () => {
  const f = fixture();
  const untouched = new Proxy({}, {
    get() { assert.fail("Disabled exit animation touched its element"); },
    set() { assert.fail("Disabled exit animation changed its element"); }
  });
  f.context.setTimeout = () => assert.fail("Disabled exit animation scheduled a timer");
  let removals = 0;
  f.context.Animation.slideUp(untouched, () => { removals += 1; }, { animate_noanim: true });
  assert.equal(removals, 1);
});

function animationFixture() {
  const f = fixture();
  const node = new Element("div");
  const timers = [];
  const listeners = {};
  node.addEventListener = (name, listener) => { listeners[name] = listener; };
  node.removeEventListener = name => { delete listeners[name]; };
  f.context.setTimeout = cb => { timers.push(cb); };
  f.context.window.getComputedStyle = () => ({
    marginTop: "10px", marginBottom: "10px", paddingTop: "10px", paddingBottom: "10px",
    borderTopWidth: "1px", borderBottomWidth: "1px"
  });
  return { ...f, node, timers, listeners };
}

for (const props of [{}, { animate_noanim: false }]) {
  const suffix = Object.keys(props).length ? " with animations explicitly enabled" : " without an animation flag";
  test("normal entry still animates and clears temporary styles" + suffix, () => {
    const f = animationFixture();
    f.context.Animation.slideDown(f.node, props);
    assert.equal(f.node.style.height, "0px");
    assert.equal(f.node.style.opacity, "0");
    f.timers.shift()();
    assert.equal(f.node.style.height, "100px");
    assert.equal(f.node.style.opacity, "1");
    f.listeners.transitionend();
    assert.equal(f.node.style.height, null);
    assert.equal(f.node.style.opacity, null);
    assert.equal(f.listeners.transitionend, undefined);
  });

  test("normal exit waits for the transition before removal" + suffix, () => {
    const f = animationFixture();
    let removals = 0;
    f.context.Animation.slideUp(f.node, () => { removals += 1; }, props);
    assert.equal(f.node.style.height, "100px");
    assert.equal(removals, 0);
    f.timers.shift()();
    assert.equal(f.node.style.height, "0px");
    assert.equal(f.node.style.opacity, "0");
    assert.equal(removals, 0);
    f.listeners.transitionend({ propertyName: "opacity", elapsedTime: 0.6 });
    assert.equal(removals, 0);
    f.timers.shift()();
    assert.equal(removals, 1);
    assert.equal(f.listeners.transitionend, undefined);
  });
}

function replyChain(item, length) {
  item.item_list.thread_mode = true;
  item.row.comments = Array.from({ length }, (_, i) => ({
    ...comment(i + 1), reply_to: i ? "bob_" + i : null
  }));
}

function nodes(view, selector) {
  if (Array.isArray(view)) return Array.from(view).flatMap(node => nodes(node, selector));
  if (!view) return [];
  const matches = view.vnodeSelector === selector ? [view] : [];
  return matches.concat(nodes(view.children, selector));
}

function replyIds(item) {
  return nodes(item.render(), "div.comment").map(node => node.properties.id);
}

test("deep threads render inline at a bounded width and keep sibling branches separate", () => {
  const f = fixture();
  const item = post(f);
  replyChain(item, 12);
  item.row.comments.push({ ...comment(13), reply_to: "bob_1" }, comment(14));
  const view = item.render();
  const branches = nodes(view, "div.thread-branch");
  assert.equal(branches.length, 2);
  assert.equal(branches[0].children.length, 13, "descendants share a flat branch");
  const rows = nodes(view, "div.comment");
  assert.equal(rows[11].properties["data-depth"], "3");
  assert.equal(rows[12].properties["data-depth"], "1");
  assert.equal(nodes(rows[11], "a.reply-parent")[0].properties.href, "?Post/epix1hub/bob/1/bob_11");
  const toggle = nodes(rows[1], "button.replies-toggle")[0];
  assert.equal(toggle.properties["aria-expanded"], "true");
  assert.equal(toggle.text, "10");
  const state = item.getCommentState("bob_4");
  state.open = true;
  state.field.attrs.value = "Keep this draft";
  f.mount(item.render);
  toggle.properties.onclick();
  f.render();
  assert.deepEqual(replyIds(item), ["bob_1", "bob_2", "bob_13", "bob_14"]);
  toggle.properties.onclick();
  f.render();
  assert.equal(replyIds(item).length, 14);
  assert.equal(state.field.node.value, "Keep this draft");
  f.assertResponsive();
});

test("focused replies show one parent, expandable history and only their own branch", () => {
  const f = fixture();
  const item = post(f);
  replyChain(item, 9);
  item.row.comments.push({ ...comment(10), reply_to: "bob_2" });
  item.item_list.focus_uri = "bob_7";
  f.mount(item.render);
  assert.deepEqual(replyIds(item), ["bob_6", "bob_7", "bob_8", "bob_9"]);
  const rows = nodes(item.render(), "div.comment");
  assert.equal(rows[1].properties.classes.focused, true);
  assert.equal(rows[1].properties.tabindex, "-1");
  assert.equal(rows[1].properties["data-depth"], "0");
  assert.equal(nodes(item.render(), "textarea.autosize").length, 0, "no misleading post-level composer");
  const toggle = nodes(item.render(), "button.thread-context-toggle")[0];
  toggle.properties.onclick();
  f.render();
  assert.equal(replyIds(item).length, 9);
  toggle.properties.onclick();
  f.render();
  assert.deepEqual(replyIds(item), ["bob_6", "bob_7", "bob_8", "bob_9"]);
  item.item_list.focus_uri = "bob_missing";
  f.render();
  assert.equal(replyIds(item).length, 10);
  assert.equal(nodes(item.render(), "p.thread-unavailable").length, 1);
  f.assertResponsive();
});

test("reply parent links move focus in place and preserve modified link clicks", () => {
  const f = fixture();
  const item = post(f);
  replyChain(item, 3);
  const parentLink = nodes(item.render(), "a.reply-parent")[1];
  const events = [];
  f.context.document.getElementById = id => ({
    focus() { events.push("focus " + id); },
    scrollIntoView(options) { events.push(options.block); }
  });
  const event = { currentTarget: { getAttribute: name => parentLink.properties[name] } };
  assert.equal(parentLink.properties.onclick({ ...event, ctrlKey: true }), true);
  assert.equal(parentLink.properties.onclick(event), false);
  assert.deepEqual(events, ["focus bob_2", "center"]);
});

test("very long branches have stack-safe counts, paging and direct access to the last reply", () => {
  const f = fixture();
  const item = post(f);
  replyChain(item, 15000);
  item.item_list.thread_mode = false;
  assert.equal(nodes(item.render(), "a.replies-chip.link")[0].text, "14999 replies");
  item.item_list.thread_mode = true;
  const view = item.render();
  assert.equal(nodes(view, "div.comment").length, 50);
  nodes(view, "button.thread-more")[0].properties.onclick();
  assert.equal(replyIds(item).length, 100);
  item.item_list.focus_uri = "bob_15000";
  assert.deepEqual(replyIds(item), ["bob_14999", "bob_15000"]);
});

test("malformed reply targets and cycles cannot lose rows or create duplicate controls", () => {
  const f = fixture();
  const item = post(f);
  item.item_list.thread_mode = true;
  item.row.comments = [
    { ...comment(1), reply_to: "bob_2" }, { ...comment(2), reply_to: "bob_1" },
    { ...comment(3), reply_to: "bob_3" }, { ...comment(4), reply_to: "__proto__" },
    { ...comment(5), reply_to: "constructor" }, { ...comment(5), reply_to: "bob_missing" },
    null, { comment_id: 6 }
  ];
  assert.deepEqual(replyIds(item).sort(), ["bob_1", "bob_2", "bob_3", "bob_4", "bob_5"]);
  item.item_list.focus_uri = "bob_1";
  assert.deepEqual(replyIds(item), ["bob_1", "bob_2"]);
  assert.equal(nodes(item.render(), "button.replies-toggle")[0].text, "1");
});

test("a nested reply preserves a hyphenated post author and cannot be submitted twice", () => {
  const f = fixture();
  const item = post(f);
  item.setRow({ ...item.row, key: "epix1hub-bob-jr.epix_1", directory: "data/users/bob-jr.epix" });
  replyChain(item, 4);
  const state = item.getCommentState("bob_3");
  state.open = state.collapsed = true;
  state.field.attrs.value = "Keep the target";
  let write;
  let follows = 0;
  item.follow = () => { follows++; };
  f.context.Page.user.getDirectory = () => "alice.epix";
  f.context.Page.user.comment = (site, postUri, body, cb, parent) => {
    assert.equal(write, undefined, "only one write");
    assert.deepEqual([site, postUri, body, parent], ["epix1hub", "bob-jr.epix_1", "Keep the target", "bob_3"]);
    write = cb;
  };
  f.mount(item.render);
  item.handleReplySubmit("bob_3");
  f.render();
  item.handleReplySubmit("bob_3");
  write("ok", { comment_id: 5, body: "Keep the target", date_added: 5 });
  f.render();
  assert.equal(follows, 1);
  assert.equal(state.open, false);
  assert.equal(state.collapsed, false);
  assert.equal(item.pending_comments["alice.epix_5"].reply_to, "bob_3");
  assert.equal(nodes(item.render(), "div.comment.pending").length, 1);
  f.assertResponsive();
});

test("editing an xID reply uses the post's hub and preserves its parent", () => {
  const f = fixture();
  for (const name of ["utils/Editable", "User"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", name + ".js"), "utf8"), f.context);
  }
  f.context.Editable = f.context.window.Editable;
  const user = f.context.Page.user = new f.context.window.User({ auth_address: "alice", hub: "epix1other" });
  f.context.Page.site_info = { auth_address: "alice", xid_directory: "alice.epix" };
  const item = post(f);
  replyChain(item, 2);
  item.row.comments[1].directory = "data/users/alice.epix";
  item.render();
  const editable = item.editable_comments["alice.epix_2"];
  assert.ok(editable);
  user.getComments = (site, cb) => {
    assert.equal(site, "epix1hub");
    cb({ post: [{ ...item.row.comments[1], nonce: "original", post_uri: "bob_1", clock: 1 }] });
  };
  f.context.Page.cmd = (command, params, cb) => {
    assert.equal(command, "recordSign");
    cb(params[0]);
  };
  user.saveComment = (record, site, cb) => {
    assert.deepEqual([site, record.reply_to, record.post_uri, record.body], ["epix1hub", "bob_1", "bob_1", "Edited"]);
    cb("ok");
  };
  let saved;
  editable.handleSave("Edited", ok => { saved = ok; });
  assert.equal(saved, true);
});

test("an empty keyboard shortcut or a failed reply never publishes or follows the post", () => {
  const f = fixture();
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/User.js"), "utf8"), f.context);
  const user = f.context.Page.user = new f.context.window.User({ auth_address: "alice", hub: "epix1hub" });
  user.randNonce = () => "nonce";
  f.context.Text.fileEncode = JSON.stringify;
  const calls = [];
  f.context.Page.cmd = (name, args, cb) => {
    calls.push(name);
    if (name === "recordSign") cb(args[0]);
    if (name === "fileWrite") cb({ error: "Write failed" });
  };
  const item = post(f);
  replyChain(item, 2);
  const state = item.getCommentState("bob_2");
  state.open = true;
  f.mount(item.render);
  const shortcut = { which: 13, ctrlKey: true };
  state.field.handleKeydown(shortcut);
  assert.deepEqual(calls, []);
  state.field.attrs.value = "Try again later";
  state.field.handleKeydown(shortcut);
  assert.deepEqual(calls, ["recordSign", "fileWrite", "wrapperNotification"]);
  assert.equal(state.open, true);
  assert.equal(state.field.loading, false);
  assert.equal(state.field.attrs.value, "Try again later");
  f.assertResponsive();
});

test("malformed media cannot break feed loading or hide the post and replies", () => {
  const f = fixture();
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/utils/ItemList.js"), "utf8"), f.context);
  f.context.PostMeta = class {
    constructor(post, meta) { this.meta = meta; }
    render() { return f.context.h("div.media", "Video"); }
  };
  const list = new f.context.window.ItemList(f.context.Post, "key");
  const base = post(f).row;
  const inputs = ["{", "null", "[]", '{"img":{}}', '{"img":"invalid,10,aaa,b"}',
    '{"img":false,"magnet":"magnet:?xt=test"}', '{"img":"160,90,fff,0"}'];
  list.sync(inputs.map((meta, index) => ({ ...base, key: "bob_" + index, meta, comments: [comment(1)] })));
  assert.equal(list.items.length, inputs.length);
  for (const item of list.items.slice(0, 5)) {
    assert.equal(item.meta, null);
    item.renderHeader = () => null;
    const view = item.render();
    assert.equal(nodes(view, "div.body")[0].properties.innerHTML, base.body);
    assert.deepEqual(replyIds(item), ["bob_1"]);
  }
  assert.equal(list.items[5].meta.meta.magnet, "magnet:?xt=test");
  assert.equal(list.items[6].meta.meta.img, "160,90,fff,0");
});
