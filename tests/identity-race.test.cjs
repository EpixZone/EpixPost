const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function fixture() {
  const calls = [];
  const context = vm.createContext({
    window: { EpixFrame: class {} },
    maquette: { h() {} },
    LogMixin: { log() {}, logStart() {}, logEnd() {} },
    Text: { fileEncode: JSON.stringify },
    Time: { timestamp: () => 100 },
    _: (value) => value,
    Page: null,
  });
  for (const file of ["utils/Deferred.js", "User.js", "AnonUser.js", "utils/HubActions.js"]) {
    require("./helpers/removal-fixture.cjs")(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", file), "utf8"), context);
    Object.assign(context, context.window);
  }
  context.User.prototype.randNonce = () => "nonce";
  const source = fs.readFileSync(path.join(__dirname, "../js/EpixPost.js"), "utf8");
  vm.runInContext(source.replace("window.Page = new EpixPost();", "window.EpixPost = EpixPost;")
    .replace("window.Page.createProjector();", ""), context);
  const Page = Object.create(context.window.EpixPost.prototype);
  Object.assign(Page, {
    address: "post",
    user: false,
    user_hubs: {},
    user_check_generation: 0,
    user_check_callbacks: [],
    xid_profiles: {},
    local_storage: { settings: {}, followed_users: {} },
    merged_sites: { "default-hub": {content: {merged_type: "EpixPost"}} },
    projector: { scheduleRender() {} },
    content: { update() {} },
    shell: { follows: {}, saveFollows() {} },
    on_local_storage: new context.Deferred(),
    on_site_info: new context.Deferred(),
    noteHubProgress() {},
    log() {},
    cmd(command, params, cb) { calls.push({ command, params, cb }); },
  });
  Page.on_local_storage.resolve();
  context.Page = Page;
  const take = (command, match = () => true) => {
    const index = calls.findIndex((call) => call.command === command && match(call));
    assert.notEqual(index, -1, `Expected pending ${command}`);
    return calls.splice(index, 1)[0];
  };
  const info = (name) => ({
    address: "post",
    auth_address: "epix1" + (name || "anonymous"),
    xid_directory: name ? name + ".epix" : null,
    cert_user_id: name ? name + "@xid.epix" : null,
    settings: { permissions: ["Merger:EpixPost"] },
    content: { settings: { default_hubs: { "default-hub": {} } } },
    event: ["cert_changed", name],
  });
  const row = (name) => ({
    site: name + "-hub", hub: name + "-hub", json_id: name === "alice" ? 1 : 2,
    directory: "data/users/" + name + ".epix", user_name: name,
    cert_user_id: name + "@xid.epix",
  });
  const resolveXid = (name) => {
    take("xidResolveBatch", (call) => call.params[0][0] === "epix1" + name)
      .cb({ ["epix1" + name]: { name, tld: "epix" } });
  };
  const resolveInfo = () => {
    for (let i = 0; i < 3; i++) take("dbQuery").cb([]);
  };
  const finishProfile = (name) => {
    take("dbQuery").cb([row(name)]);
    resolveXid(name);
    resolveInfo();
  };
  return { Page, User: context.User, HubActions: context.HubActions, calls, take, info, row, resolveXid, resolveInfo, finishProfile };
}

test("late profile queries cannot replace the selected account and boot callbacks finish", () => {
  const { Page, calls, take, info, row, finishProfile } = fixture();
  const completed = [];
  Page.site_info = info("alice");
  Page.checkUser((found) => completed.push([Page.user.auth_address, found]));
  const alice = take("dbQuery");
  Page.setSiteInfo(info("bob"));
  finishProfile("bob");
  assert.equal(Page.user.row.user_name, "bob");
  assert.deepEqual(completed, [["bob.epix", true]]);
  const before = calls.length;
  alice.cb([row("alice")]);
  assert.equal(Page.user.hub, "bob-hub");
  assert.equal(Page.user.auth_address, "bob.epix");
  assert.deepEqual(Object.keys(Page.user_hubs), ["bob-hub"]);
  assert.equal(calls.length, before, "stale lookup launches no profile work");
});

test("a profile refresh retains pending post edits only for the same identity", () => {
  const { Page, info, row, take, resolveInfo, finishProfile } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  finishProfile("alice");
  const edits = new Map([["hub-alice_1", {clock: 10, body: "Updated"}]]);
  Page.saved_post_edits = edits;
  const firstUser = Page.user;
  Page.checkUser();
  take("dbQuery").cb([row("alice")]);
  resolveInfo();
  assert.notEqual(Page.user, firstUser);
  assert.equal(Page.saved_post_edits, edits);
  Page.setSiteInfo(info("bob"));
  assert.equal(Page.saved_post_edits, null);
});

test("a logout clears the active account before pending profile replies return", () => {
  const { Page, take, info, row } = fixture();
  let completed = 0;
  Page.site_info = info("alice");
  Page.checkUser(() => completed++);
  const alice = take("dbQuery");
  Page.setSiteInfo(info(null));
  alice.cb([row("alice")]);
  assert.equal(Page.user.auth_address, null);
  assert.equal(Page.user.hub, null);
  assert.deepEqual(Object.keys(Page.user_hubs), []);
  assert.equal(completed, 1);
});

test("an old xID resolution cannot start profile reads for a newer account", () => {
  const { Page, calls, take, info, row, resolveXid, finishProfile } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([row("alice")]);
  Page.setSiteInfo(info("bob"));
  finishProfile("bob");
  resolveXid("alice");
  assert.equal(Page.user.xid_profile.name, "bob");
  assert.equal(Page.user.row.user_name, "bob");
  assert.equal(calls.filter((call) => call.command === "dbQuery").length, 0);
});

test("late follow and like reads cannot complete a superseded profile", () => {
  const { Page, calls, take, info, row, resolveXid, finishProfile } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([row("alice")]);
  resolveXid("alice");
  const oldInfo = [take("dbQuery"), take("dbQuery"), take("dbQuery")];
  Page.setSiteInfo(info("bob"));
  finishProfile("bob");
  const before = calls.length;
  oldInfo.forEach((call) => call.cb([]));
  assert.equal(Page.user.auth_address, "bob.epix");
  assert.equal(calls.length, before, "no old migrations start");
});

test("newer checks of the same account win even when its identity has not changed", () => {
  const { Page, take, info, row, finishProfile } = fixture();
  let completed = 0;
  Page.site_info = info("alice");
  Page.checkUser(() => completed++);
  const old = take("dbQuery");
  Page.checkUser(() => completed++);
  finishProfile("alice");
  old.cb([{ ...row("alice"), hub: "old-hub", site: "old-hub" }]);
  assert.equal(Page.user.hub, "alice-hub");
  assert.equal(completed, 2);
});

test("a full siteInfo refresh detects a switch without a cert_changed event", () => {
  const { Page, take, info, finishProfile } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  const old = take("dbQuery");
  const bob = info("bob");
  delete bob.event;
  Page.setSiteInfo(bob);
  finishProfile("bob");
  old.cb([]);
  assert.equal(Page.user.auth_address, "bob.epix");
});

test("profile creation does not write after its file check outlives an account switch", () => {
  const { Page, calls, take, info } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([]);
  const existing = take("fileGet");
  assert.equal(existing.params.inner_path, "merged-EpixPost/default-hub/data/users/alice.epix/data.json");
  Page.setSiteInfo(info("bob"));
  existing.cb(null);
  assert.equal(calls.some((call) => call.command === "fileWrite"), false);
});

test("profile creation does not publish if the account switches during the write", () => {
  const { Page, calls, take, info } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([]);
  take("fileGet").cb(null);
  const write = take("fileWrite");
  Page.setSiteInfo(info(null));
  write.cb("ok");
  assert.equal(calls.some((call) => call.command === "sitePublish"), false);
  assert.equal(Page.user.auth_address, null);
});

test("a new profile still writes, publishes, and resolves its original boot callback", () => {
  const { Page, take, info, row, resolveXid, resolveInfo } = fixture();
  let completed = 0;
  Page.site_info = info("alice");
  Page.checkUser(() => completed++);
  take("dbQuery").cb([]);
  take("fileGet").cb(null);
  take("fileWrite").cb("ok");
  const publish = take("sitePublish");
  assert.equal(publish.params.inner_path, "merged-EpixPost/default-hub/data/users/alice.epix/data.json");
  publish.cb("ok");
  take("dbQuery").cb([row("alice")]);
  resolveXid("alice");
  resolveInfo();
  assert.equal(Page.user.auth_address, "alice.epix");
  assert.equal(completed, 1);
});

for (const kind of ["post", "comment"]) {
  test(`a delayed legacy ${kind} read cannot sign records after switching accounts`, () => {
    const { Page, calls, take, info, finishProfile } = fixture();
    Page.site_info = info("alice");
    Page.checkUser();
    finishProfile("alice");
    const reads = [take("fileGet"), take("fileGet")];
    Page.setSiteInfo(info("bob"));
    reads[kind === "post" ? 0 : 1].cb(JSON.stringify({ [kind]: [{ post_id: 1, comment_id: 2, body: "legacy" }] }));
    assert.equal(calls.some((call) => call.command === "recordSign"), false);
    assert.equal(calls.some((call) => call.command === "fileGet"), false);
  });
}


test("a siteInfo reply requested before a switch cannot restore the old certificate", () => {
  const { Page, take, info, finishProfile } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  finishProfile("alice");
  Page.updateSiteInfo();
  const oldInfo = take("siteInfo");
  Page.setSiteInfo(info("bob"));
  finishProfile("bob");
  oldInfo.cb(info("alice"));
  assert.equal(Page.site_info.cert_user_id, "bob@xid.epix");
  assert.equal(Page.user.auth_address, "bob.epix");
});

test("a same-account refresh during profile creation still allows its publish", () => {
  const { Page, take, info } = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([]);
  take("fileGet").cb(null);
  const write = take("fileWrite");
  Page.checkUser();
  write.cb("ok");
  const publish = take("sitePublish");
  assert.equal(publish.params.inner_path, "merged-EpixPost/default-hub/data/users/alice.epix/data.json");
});

for (const kind of ["post", "comment"]) {
  test(`an in-flight legacy ${kind} signature is discarded after an account switch`, () => {
    const { Page, calls, take, info, finishProfile } = fixture();
    Page.site_info = info("alice");
    Page.checkUser();
    finishProfile("alice");
    const reads = [take("fileGet"), take("fileGet")];
    reads[kind === "post" ? 0 : 1].cb(JSON.stringify({ [kind]: [{ post_id: 1, comment_id: 2, body: "legacy" }] }));
    take("fileGet").cb(null);
    const sign = take("recordSign");
    Page.setSiteInfo(info("bob"));
    sign.cb({ ...sign.params[0], signature: "signed" });
    assert.equal(calls.some((call) => call.command === "fileWrite"), false);
    assert.equal(calls.some((call) => call.command === "sitePublish"), false);
  });
}

test("a profile publish failure completes boot without reporting a selected profile", () => {
  const { Page, calls, take, info } = fixture();
  const completed = [];
  Page.site_info = info("alice");
  Page.checkUser((found) => completed.push(found));
  take("dbQuery").cb([]);
  take("fileGet").cb(null);
  take("fileWrite").cb("ok");
  take("sitePublish").cb({ error: "Signing failed" });
  assert.deepEqual(completed, [false]);
  assert.equal(Page.user.auth_address, null);
  assert.equal(calls.some((call) => call.command === "dbQuery"), false);
});

test("profile bootstrap never downloads an unseeded default hub", () => {
  const {Page, calls, take, info} = fixture();
  Page.merged_sites = {};
  Page.site_info = info("alice");
  let completed;
  Page.checkUser(found => { completed = found; });
  take("dbQuery").cb([]);
  assert.equal(completed, false);
  assert.equal(calls.some(call => ["mergerSiteAdd", "fileWrite", "sitePublish"].includes(call.command)), false);
});

test("profile bootstrap respects removed defaults and a chosen seeded hub", () => {
  for (const chosen of [null, "chosen-hub"]) {
    const {Page, calls, take, info} = fixture();
    Page.site_info = info("alice");
    Page.local_storage.settings.removed_hubs = {"default-hub": true};
    if (chosen) {
      Page.local_storage.settings.hub = chosen;
      Page.merged_sites[chosen] = {content: {merged_type: "EpixPost"}};
    }
    Page.checkUser(); take("dbQuery").cb([]);
    if (chosen) assert.equal(take("fileGet").params.inner_path, "merged-EpixPost/chosen-hub/data/users/alice.epix/data.json");
    else assert.equal(calls.some(call => call.command === "fileGet"), false);
    assert.equal(calls.some(call => call.command === "mergerSiteAdd"), false);
  }
});

test("following updates the button on write and refreshes the signed feed after publication", () => {
  const { Page, User, take } = fixture();
  Page.user = new User({hub: "default-hub", auth_address: "alice.epix"});
  const target = new User({hub: "default-hub", auth_address: "dice.epix"});
  Page.needSite = () => {};
  let refreshes = 0;
  Page.content.update = () => { refreshes++; };
  target.handleFollowClick();
  take("fileGet").cb(JSON.stringify({follow: [], next_follow_id: 1}));
  take("fileWrite").cb("ok");
  assert.equal(target.submitting_follow, false);
  assert.ok(target.isFollowed());
  assert.equal(refreshes, 0);
  take("sitePublish").cb("ok");
  assert.equal(refreshes, 1);
});

test("automatic profile creation waits for a verified complete hub, even after its manifest arrives", () => {
  for (const state of ["requesting", "downloading", "error", "unavailable", "missing files"]) {
    const {Page, calls, take, info} = fixture();
    Page.site_info = info("alice");
    if (state === "missing files") Page.merged_sites["default-hub"].bad_files = 1;
    else Page.hub_downloads = new Map([["default-hub", {state}]]);
    Page.checkUser();
    take("dbQuery").cb([]);
    assert.equal(calls.some(call => call.command === "fileGet"), false, state);
  }
});

test("a hub removed during the profile file check is never seeded over", () => {
  const {Page, calls, take, info} = fixture();
  Page.site_info = info("alice");
  Page.checkUser();
  take("dbQuery").cb([]);
  Page.local_storage.settings.removed_hubs = {"default-hub": true};
  take("fileGet").cb(null);
  assert.equal(calls.some(call => call.command === "fileWrite"), false);
});

test("manual profile creation never overwrites data left without a signed manifest", () => {
  for (const data of ["", '{"follow":[{}]}', {error:"disconnected"}, undefined]) {
    const {Page, HubActions, take, info, calls} = fixture();
    Page.site_info = info("alice");
    const results = [];
    HubActions.joinHub("default-hub", null, result => results.push(result));
    take("fileGet").cb(null);
    const check = take("fileGet");
    assert.match(check.params.inner_path, /alice\.epix\/data\.json$/);
    check.cb(data);
    assert.deepEqual(results, [false]);
    assert.equal(calls.some(c => c.command === "fileWrite"), false);
  }
});

test("manual joins release the UI without publishing across account switches", () => {
  for (const stage of ["check", "write", "publish"]) {
    const {Page, HubActions, take, info, calls} = fixture();
    Page.site_info = info("alice");
    const results = [];
    HubActions.joinHub("default-hub", null, result => results.push(result));
    take("fileGet").cb(null);
    const check = take("fileGet");
    if (stage === "check") Page.site_info = info("bob");
    check.cb(null);
    if (stage !== "check") {
      const write = take("fileWrite");
      if (stage === "write") Page.site_info = info("bob");
      write.cb("ok");
      if (stage === "publish") {
        Page.site_info = info("bob");
        take("sitePublish").cb("ok");
      }
    }
    assert.deepEqual(results, [false]);
    assert.equal(calls.some(c => ["fileWrite", "sitePublish", "dbQuery"].includes(c.command)), false);
  }
});

test("manual joining publishes a genuinely new profile on the selected hub", () => {
  const {Page, HubActions, take, info} = fixture();
  Page.site_info = info("alice");
  const results = [];
  HubActions.joinHub("default-hub", null, result => results.push(result));
  take("fileGet").cb(null);
  take("fileGet").cb(null);
  const write = take("fileWrite");
  assert.equal(write.params[0], "merged-EpixPost/default-hub/data/users/alice.epix/data.json");
  assert.equal(JSON.parse(write.params[1]).hub, "default-hub");
  write.cb("ok");
  take("sitePublish").cb("ok");
  assert.deepEqual(results, [true]);
  take("dbQuery");
});

test("joining a hub keeps the selected posting destination regardless of merger row order", () => {
  for (const reverse of [false, true]) {
    for (const selected of [undefined, "alice-hub"]) {
      const {Page, info, row, take, resolveXid, resolveInfo} = fixture();
      Page.site_info = info("alice");
      Page.local_storage.settings.hub = selected;
      const rows = [row("alice"), {...row("alice"), site: "default-hub", hub: "default-hub"}];
      Page.checkUser();
      take("dbQuery").cb(reverse ? rows.reverse() : rows);
      resolveXid("alice");
      resolveInfo();
      assert.equal(Page.user.hub, selected || "default-hub");
      assert.equal(Object.keys(Page.user_hubs).length, 2);
    }
  }
});
