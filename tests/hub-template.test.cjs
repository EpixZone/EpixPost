const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const installRemovalFixture = require("./helpers/removal-fixture.cjs");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const rootDefault = JSON.parse(read("hub-xite/content.json-default"));
const usersDefault = JSON.parse(read("hub-xite/data-default/users/content-default.json"));
const app = "epix1p0stmcza0xjkvv0vnjlk0ypr7xsunt4lxkhgcm";
const source = "epix12fdtj0j77kltvdw2eqfzw392mr34r2al22mqrf";
const address = "epix1talk58lw26c0cyrtuu8axptne2p6zf33s7xxwu";
const include = "data/users/content.json";

function fixture() {
  const defaults = {[source]: {title: "Epix Post Hub"}};
  const context = vm.createContext({
    window: {}, _: text => text,
    Page: {address: app, site_info: {content: {settings: {default_hubs: defaults}}}}
  });
  const policy = installRemovalFixture(context);
  for (const file of ["HubActions", "HubCommunity"]) {
    vm.runInContext(read("js/utils/" + file + ".js"), context);
    Object.assign(context, context.window);
  }
  // siteClone signs the root and initialized include and retains the user
  // default in files. The root default itself is consumed by the node.
  const content = {
    ...structuredClone(rootDefault), address, inner_path: "content.json", cloned_from: source,
    title: "My Epix Post Hub", address_index: 124, modified: 1789000000,
    signs: {[address]: "root-signature"}, files_merkle_root: "root-hash", bundles: {test: 1},
    files: {"index.html": {size: 73}, "data-default/users/content-default.json": {size: 376}}
  };
  const users = {
    ...structuredClone(usersDefault), address, inner_path: include,
    signs: {[address]: "users-signature"}, modified: 1789000001
  };
  // These are the only differences in the older featured hub's starter files.
  delete content.feeds;
  delete users.user_contents.permission_rules[".*"].merge_files;
  delete users.user_contents.permissions[".*"].merge_files;
  const site = {address, privatekey: true, settings: {own: true},
    content: {address, merged_type: "EpixPost", cloned_from: source, admin_xid: ""}};
  const input = {address, source, content, users, site, admin: "owner.epix",
    title: "My new hub", description: "Welcome!"};
  const prepare = () => structuredClone(context.HubTemplate.prepare(input));
  return {context, input, prepare, defaults, policy};
}

test("upgrades old generated manifests to both current hub-xite templates without mutating the clone", () => {
  const {input, prepare} = fixture();
  const before = structuredClone(input);
  const {root, users} = prepare();
  assert.deepEqual(input, before);
  assert.deepEqual(root, {...before.content, ...rootDefault, address,
    admin_xid: input.admin, title: input.title, description: input.description});
  assert.deepEqual(users, {...before.users, user_contents: usersDefault.user_contents});
});

test("a current clone and retries after either write retain the node's metadata and the same admin", () => {
  const {input, prepare} = fixture();
  const first = prepare();
  input.content = structuredClone(first.root);
  assert.deepEqual(prepare(), first, "retry after writing only the root");
  input.site.content.admin_xid = input.admin;
  input.users = first.users;
  assert.deepEqual(prepare(), first, "retry after writing both manifests");
  input.site.content.admin_xid = input.content.admin_xid = "";
  assert.deepEqual(prepare(), first, "new clone of the current starter");
  input.title = undefined;
  input.description = "";
  assert.equal(prepare().root.description, "");
  assert.equal(prepare().root.title, first.root.title);
});

test("requires the correct approved source, canonical new target and node-owned signing key", () => {
  for (const change of [
    f => delete f.defaults[source],
    f => f.defaults[address] = {},
    f => f.input.source = address,
    f => f.input.address = address.toUpperCase(),
    f => f.input.address = app,
    f => f.input.site.address = source,
    f => f.input.site.content.address = source,
    f => f.input.site.settings.own = false,
    f => f.input.site.privatekey = false,
    f => f.input.site.content.merged_type = "AnotherApp",
    f => f.input.site.content.cloned_from = app,
    f => f.policy.decisions.set(source, {status: "removed"}),
    f => f.policy.decisions.set(address, {status: "verification_unavailable"})
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.prepare, /verify the new hub/, String(change));
  }
});

test("never replaces an unrelated manifest, a different administrator or a customized hub policy", () => {
  for (const change of [
    f => f.content.address = source,
    f => f.content.inner_path = include,
    f => f.content.cloned_from = app,
    f => f.content.clone_root = "another-template",
    f => f.content.merged_type = "AnotherApp",
    f => delete f.content.files["index.html"],
    f => delete f.content.files["data-default/users/content-default.json"],
    f => f.content.includes = {},
    f => f.content.includes[include].signers = [source],
    f => f.content.feeds = {custom: {}},
    f => f.users.address = app,
    f => f.users.inner_path = "content.json",
    f => f.users.user_contents.permission_rules[".*"].max_size = 42,
    f => f.users.user_contents.permissions["other.epix"] = false,
    f => f.users.user_contents.cert_signers = {},
    f => f.admin = "",
    f => f.admin = "../other",
    f => f.content.admin_xid = "other.epix",
    f => f.site.content.admin_xid = "other.epix"
  ]) {
    const {input, prepare} = fixture();
    change(input);
    assert.throws(prepare, /template|settings have changed/, String(change));
  }
});

function ownerFixture() {
  const {context, input} = fixture();
  Object.assign(context, {LogMixin: {log() {}}, Time: {timestamp: () => 111}, Text: {fileEncode: JSON.stringify}});
  for (const name of ["HubCommunityView", "ContentHubs", "User"]) {
    vm.runInContext(read("js/" + name + ".js"), context);
    Object.assign(context, context.window);
  }
  const Page = context.Page;
  const prefix = "merged-EpixPost/" + address + "/";
  const profile = "data/users/" + input.admin + "/data.json";
  const original = "merged-EpixPost/" + source + "/" + profile;
  const files = new Map([
    [original, JSON.stringify({hub: source, follow: ["friend.epix"]})],
    [prefix + "content.json", JSON.stringify(input.content)],
    [prefix + include, JSON.stringify(input.users)]
  ]);
  const calls = [];
  const state = {files, original, prefix, profile: prefix + profile, calls, Page};
  Object.assign(Page.site_info, {auth_address: input.admin, xid_directory: input.admin, cert_user_id: "owner@xid.epix"});
  Object.assign(Page, {
    user_identity_generation: 1, local_storage: {settings: {}}, user_hubs: {[source]: {}},
    on_user_info: {then() {}}, xid_profiles: {}, projector: {scheduleRender() {}}, content: {update() {}},
    getUserIdentity() { return this.site_info.auth_address; },
    saveLocalStorage() {}, setHubRemoved() {}, checkUser() {}, updateSiteInfo(cb) { cb(); },
    cmd(command, params, cb) {
      calls.push({command, params});
      const path = params.inner_path || params[0];
      let result = "ok";
      switch (command) {
        case "siteClone": result = {address}; break;
        case "mergerSiteList": result = {[address]: input.site}; break;
        case "fileGet": result = files.get(path) ?? null; break;
        case "fileWrite": files.set(path, params[1]); break;
        case "sitePublish":
          if (path === state.failPublish) result = {error: "Publish interrupted"};
          else if (path === prefix + "content.json") input.site.content.admin_xid = input.admin;
          break;
        case "wrapperNotification": break;
        default: throw new Error("Unexpected command " + command);
      }
      state.onCommand?.(command, path);
      if (cb) return cb(result);
      return result?.error ? Promise.reject(result) : Promise.resolve(result);
    }
  });
  Page.user = new context.User({auth_address: input.admin, hub: source});
  state.owner = new context.ContentHubs();
  state.create = () => state.owner.finishHubSetup(null, {source, title: input.title, description: input.description});
  return state;
}

test("interrupted policy publication resumes the same clone before creating and announcing a profile", async () => {
  const f = ownerFixture();
  f.failPublish = f.prefix + include;
  await f.create();
  assert.equal(f.Page.local_storage.pending_hub.address, address);
  assert.equal(f.files.has(f.profile), false);
  assert.equal(JSON.parse(f.files.get(f.original)).hub_announce, undefined);
  assert.equal(f.owner.creating, false);
  f.failPublish = null;
  await f.owner.finishHubSetup(address);
  assert.equal(f.Page.local_storage.pending_hub, undefined);
  assert.deepEqual(f.calls.filter(c => c.command === "siteClone").map(c => structuredClone(c.params)),
    [{address: source, redirect: false}]);
  assert.equal(f.calls.some(c => c.command === "mergerSiteAdd"), false);
  assert.equal(JSON.parse(f.files.get(f.profile)).hub, address);
  const announced = JSON.parse(f.files.get(f.original));
  assert.deepEqual(announced.follow, ["friend.epix"]);
  assert.deepEqual(announced.hub_announce, [{address, title: "My new hub", description: "Welcome!", date_added: 111}]);
});

test("retry republishes an interrupted profile without replacing it or duplicating announcements", async () => {
  const f = ownerFixture();
  f.failPublish = f.profile;
  await f.create();
  assert.equal(f.Page.local_storage.pending_hub.address, address);
  const profile = {...JSON.parse(f.files.get(f.profile)), follow: ["new-friend.epix"]};
  f.files.set(f.profile, JSON.stringify(profile));
  f.failPublish = f.original;
  await f.owner.finishHubSetup(address);
  assert.equal(f.Page.local_storage.pending_hub.address, address);
  f.failPublish = null;
  await f.owner.finishHubSetup(address);
  assert.equal(f.Page.local_storage.pending_hub, undefined);
  assert.deepEqual(JSON.parse(f.files.get(f.profile)), profile);
  assert.equal(JSON.parse(f.files.get(f.original)).hub_announce.length, 1);
  assert.equal(f.calls.filter(c => c.command === "fileWrite" && c.params[0] === f.profile).length, 1);
});

test("a failed read of the original profile leaves the announcement pending without replacing data", async () => {
  for (const value of [null, "{", "[]", '{"hub_announce":{}}', '{"hub_announce":[null]}']) {
    const f = ownerFixture();
    f.files.set(f.original, value);
    await f.create();
    assert.equal(f.Page.local_storage.pending_hub.address, address);
    assert.equal(f.files.get(f.original), value);
    assert.equal(f.calls.some(c => c.command === "fileWrite" && c.params[0] === f.original), false);
    assert.match(f.calls.at(-1).params[1], /Could not read your existing profile/);
  }
});

test("changing accounts during a write blocks publishing and automatic or manual takeover", async () => {
  const f = ownerFixture();
  f.onCommand = command => {
    if (command !== "fileWrite") return;
    f.Page.user_identity_generation++;
    f.Page.site_info.auth_address = "someone-else.epix";
  };
  await f.create();
  assert.equal(f.calls.some(c => c.command === "sitePublish"), false);
  assert.equal(f.Page.local_storage.pending_hub.identity, "owner.epix");
  const before = f.calls.length;
  f.owner.resume_attempted = {};
  f.owner.checkPendingHub();
  await f.owner.finishHubSetup(address);
  assert.equal(f.calls.length, before);
});
