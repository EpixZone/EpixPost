const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function fixture() {
  const calls = [];
  const page = {
    projector: {scheduleRender() {}}, content: {update() {}},
    local_storage: {settings: {}}, user_identity_generation: 0,
    getUserIdentity() { return this.site_info.xid_directory; },
    getHubTitle(address) { return address; },
    canJoinHub(address) { return this.merged_sites[address] && context.PostRemoval.allowed(address); },
    cmd(name, args, cb) { calls.push({name, args, cb}); }
  };
  const context = vm.createContext({
    Page: page, window: {}, LogMixin: {log() {}}, Time: {timestamp: () => 10},
    Text: {fileEncode: JSON.stringify, jsonEncode: JSON.stringify},
    _: s => s, RateLimit() {}, setTimeout() {}, Uploadable: class {}
  });
  require("./helpers/removal-fixture.cjs")(context);
  for (const file of ["lib/maquette", "lib/clone", "utils/Autosize", "utils/ImagePreview", "User", "ComposerModal"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", file + ".js"), "utf8"), context);
    Object.assign(context, context.window);
  }
  context.h = context.maquette.h;
  context.User.prototype.randNonce = () => "unique";
  const composer = new context.ComposerModal();
  function login(name) {
    page.user_identity_generation++;
    page.site_info = {auth_address: name, xid_directory: name + ".epix"};
    page.user = new context.User({auth_address: name, hub: "home"});
    page.user.renderAvatar = () => {};
    page.user_hubs = {home: {site: "home"}, other: {site: "other"}};
    page.merged_sites = {home: {}, other: {}};
  }
  function open(body) {
    composer.open();
    composer.field_post.node = {isConnected: false};
    if (body) composer.handleInput({target: {value: body}});
  }
  function take(name) {
    const call = calls.shift();
    assert.equal(call?.name, name);
    return call;
  }
  function sign() {
    const {args, cb} = take("recordSign");
    cb({...args[0], post_id: 21, sign: "signed"});
  }
  login("alice");
  return {page, composer, calls, login, open, take, sign};
}

test("a draft keeps its chosen hub across feed changes and a publish retry never creates another post", () => {
  const {composer, page, calls, take, sign, open} = fixture();
  page.local_storage.settings.feed_hub = "other";
  open("Hello there");
  composer.close();
  delete page.local_storage.settings.feed_hub;
  open();
  composer.handlePostSubmit();
  composer.handlePostSubmit();
  sign();
  const write = take("fileWrite");
  assert.equal(write.args[0], "merged-EpixPost/other/data/users/alice.epix/posts.json");
  assert.equal(JSON.parse(write.args[1]).post[0].body, "Hello there");
  write.cb("ok");
  const publish = take("sitePublish");
  assert.equal(publish.args.inner_path, "merged-EpixPost/other/data/users/alice.epix/content.json");
  publish.cb({error:"offline"});
  assert.equal(composer.field_post.attrs.value, "Hello there");
  assert.equal(composer.visible, true);
  assert.match(composer.draft.error, /Saved locally/);
  composer.handlePostSubmit();
  const retry = take("sitePublish");
  assert.equal(retry.args.inner_path, publish.args.inner_path);
  retry.cb("ok");
  assert.equal(composer.visible, false);
  assert.deepEqual(calls, []);
  open();
  assert.equal(composer.field_post.attrs.value, null);
  assert.equal(composer.getPostUser().hub, "home");
});

test("a missing hub does not silently redirect an existing draft, even with only one other profile", () => {
  const {composer, page, calls, open, take} = fixture();
  open("For a specific hub");
  composer.handleHubChange({target:{value:"other"}});
  delete page.user_hubs.other;
  composer.handlePostSubmit();
  assert.deepEqual(calls, []);
  assert.equal(composer.renderHubSelect().properties.value, "");
  assert.equal(composer.field_post.attrs.value, "For a specific hub");
  composer.handleHubChange({target:{value:"home"}});
  composer.handlePostSubmit();
  take("recordSign").cb({error:"refused"});
  assert.equal(composer.visible, true);
  assert.equal(composer.field_post.loading, false);
  assert.equal(composer.field_post.attrs.value, "For a specific hub");
});

test("a feed outside the reader's memberships still identifies the actual posting hub", () => {
  const {composer, page, open} = fixture();
  delete page.user_hubs.other;
  page.local_storage.settings.feed_hub = "other";
  open();
  assert.equal(composer.renderHubSelect().properties.value, "home");
  assert.equal(composer.getPostUser().hub, "home");
});

test("switching accounts isolates drafts and stops writes after an old signature returns", () => {
  const {login, composer, open, sign, calls} = fixture();
  open("Alice draft");
  composer.handlePostSubmit();
  login("bob");
  assert.equal(composer.render(), undefined);
  open("Bob draft");
  sign();
  assert.deepEqual(calls, []);
  assert.equal(composer.field_post.attrs.value, "Bob draft");
  login("alice");
  open();
  assert.equal(composer.field_post.attrs.value, "Alice draft");
  assert.equal(composer.field_post.loading, false);
});

test("a hub change after writing stops publication and retains the locally saved draft", () => {
  const {page, composer, calls, open, sign, take} = fixture();
  open("Published only to the chosen hub");
  composer.handlePostSubmit();
  sign();
  delete page.merged_sites.home;
  take("fileWrite").cb("ok");
  assert.deepEqual(calls, []);
  assert.equal(composer.draft.saved, true);
  assert.equal(composer.visible, true);
});

for (const stage of ["manifest read", "manifest write", "image write", "record write"]) {
  test("a failed " + stage + " keeps the draft and never publishes a partial post", () => {
    const {composer, calls, open, sign, take} = fixture();
    open("Photo from today");
    const image = composer.draft.image;
    image.base64uri = "data:image/jpeg;base64,AQID";
    image.preview_data = "10,10,0,0";
    composer.handlePostSubmit();
    sign();
    const read = take("fileGet");
    if (stage === "manifest read") read.cb(null);
    else {
      read.cb("{}");
      const manifest = take("fileWrite");
      assert.match(manifest.args[0], /content\.json$/);
      manifest.cb(stage === "manifest write" ? {error:stage} : "ok");
      if (stage !== "manifest write") {
        const file = take("fileWrite");
        assert.match(file.args[0], /21\.jpg$/);
        file.cb(stage === "image write" ? {error:stage} : "ok");
        if (stage === "record write") take("fileWrite").cb({error:stage});
      }
    }
    assert.deepEqual(calls, []);
    assert.equal(composer.field_post.attrs.value, "Photo from today");
    assert.equal(composer.draft.image, image);
    assert.equal(composer.field_post.loading, false);
    assert.equal(composer.visible, true);
    assert.match(composer.draft.error, /Could not save/);
  });
}
