const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const hub = "epix1activityhub", otherHub = "epix1otherhub";

function fixture() {
  const calls = [];
  const context = vm.createContext({
    window: {}, setTimeout, clearTimeout, clearInterval,
    LogMixin: { log() {}, logStart() {}, logEnd() {} },
    Time: { timestamp: () => 100, since: () => "now" },
    Text: { sqlIn: value => JSON.stringify(value) },
    Animation: {}, _: value => value,
    h(tag, props, children) {
      if (Array.isArray(props) || typeof props === "string") {
        children = props; props = {};
      }
      return { tag, props: props || {}, children };
    },
    Post: class {},
    Page: {
      cmd: (command, params, cb) => calls.push({ command, params, cb }),
      projector: { scheduleRender() {} }, handleLinkClick() {},
      resolveXidProfiles: (addresses, cb) => cb(),
      xid_profiles: { "alice.epix": { name: "Alice" } },
      getXidDisplayName: (address, fallback) => fallback || address,
      site_info: {}, merged_sites: { [hub]: {}, [otherHub]: {} },
      local_storage: { settings: { feed_hub: otherHub } },
      on_loaded: { resolved: true },
    },
  });
  for (const name of ["utils/Deferred", "utils/ItemList", "utils/QueryRows", "ActivityList", "PostList", "ContentThread"]) {
    require("./helpers/removal-fixture.cjs")(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", name + ".js"), "utf8"), context);
    context[name.split("/").pop()] = context.window[name.split("/").pop()];
  }
  return { context, calls };
}

function activity(type = "comment", site = hub, postId = 1) {
  return { type, site, hub: null, directory: "data/users/bob.epix", user_name: "Bob",
    cert_user_id: "bob@xid.epix", subject: site + "/alice.epix_" + postId,
    subject_hub: null, subject_auth_address: null, subject_user_name: null,
    body: type === "comment" ? "A reply" : "", date_added: 50 };
}

function profile(site = hub, preferredHub = null) {
  return { site, hub: preferredHub, directory: "data/users/alice.epix", user_name: "Alice",
    cert_user_id: "alice@xid.epix" };
}

function load(f, rows, profiles) {
  const list = new f.context.ActivityList();
  let groups;
  list.queryActivities(value => { groups = value; });
  f.calls.shift().cb(rows);
  f.calls.shift().cb(profiles);
  return { list, groups };
}

function links(node) {
  if (Array.isArray(node)) return node.flatMap(links);
  if (!node || typeof node !== "object") return [];
  return [node.props?.href, ...links(node.children)].filter(Boolean);
}

for (const type of ["comment", "post_like"]) {
  test(type + " post links retain the actual hub when profile hub metadata is null", () => {
    const f = fixture();
    const { list, groups } = load(f, [activity(type)], [profile()]);
    const hrefs = links(list.renderActivity(groups[0]));
    assert.ok(hrefs.includes("?Post/" + hub + "/alice.epix/1"), JSON.stringify(hrefs));
    assert.ok(hrefs.includes("?Profile/" + hub + "/bob.epix/bob@xid.epix"));
    assert.ok(hrefs.every(href => !href.includes("/null/") && !href.includes("/undefined/")));
  });
}

test("a profile on another hub cannot redirect an activity post to that hub", () => {
  const f = fixture();
  const { list, groups } = load(f, [activity()], [profile(hub, otherHub), profile(otherHub, otherHub)]);
  const hrefs = links(list.renderActivity(groups[0]));
  assert.ok(hrefs.includes("?Post/" + hub + "/alice.epix/1"), JSON.stringify(hrefs));
  assert.ok(hrefs.includes("?Profile/" + hub + "/alice.epix/alice@xid.epix"));
});

test("grouped likes retain each post's own hub", () => {
  const f = fixture();
  const { list, groups } = load(f, [activity("post_like"), activity("post_like", otherHub, 2)],
    [profile(hub), profile(otherHub)]);
  assert.equal(groups.length, 1);
  const hrefs = links(list.renderActivity(groups[0]));
  assert.ok(hrefs.includes("?Post/" + hub + "/alice.epix/1"));
  assert.ok(hrefs.includes("?Post/" + otherHub + "/alice.epix/2"));
});

test("xID-only subjects still have a valid post target while profile data downloads", () => {
  const f = fixture();
  const { list, groups } = load(f, [activity()], []);
  assert.ok(links(list.renderActivity(groups[0])).includes("?Post/" + hub + "/alice.epix/1"));
});

test("follow activities retain the followed hub even without matching profile data", () => {
  const f = fixture();
  const row = { ...activity("follow"), subject: otherHub + "/alice.epix",
    subject_hub: otherHub, subject_auth_address: "alice.epix", subject_user_name: "Alice" };
  const { list, groups } = load(f, [row], [profile(hub, hub)]);
  assert.ok(links(list.renderActivity(groups[0])).includes("?Profile/" + otherHub + "/alice.epix/"));
});

test("activity fingerprints change when the linked post target changes", () => {
  const f = fixture();
  const first = load(f, [activity()], [profile()]);
  const second = load(f, [activity("comment", otherHub, 2)], [profile(otherHub)]);
  assert.notEqual(first.list.getContentKey(first.groups), second.list.getContentKey(second.groups));
});

test("thread queries use the linked hub independently of the home feed filter", () => {
  const f = fixture();
  const thread = new f.context.ContentThread();
  thread.setPost(hub, "alice.epix", "1");
  thread.post_list.update();
  const query = f.calls.shift();
  assert.match(query.params[0], /json\.site = :feed_hub/);
  assert.equal(query.params[1].feed_hub, hub);
  thread.setPost(otherHub, "alice.epix", "1");
  thread.post_list.update();
  assert.equal(f.calls.shift().params[1].feed_hub, otherHub);
});

test("activity queries include a comment id and align the like and follow columns", () => {
  for (const directories of ["all", ["data/users/bob.epix"]]) {
    const f = fixture();
    const list = new f.context.ActivityList();
    list.directories = directories;
    list.queryActivities(() => {});
    const branches = f.calls[0].params[0].split("UNION ALL");
    assert.equal(branches.length, directories === "all" ? 2 : 3);
    assert.match(branches[0], /date_added, comment\.comment_id AS comment_id,/);
    for (const branch of branches.slice(1)) assert.match(branch, /date_added, NULL AS comment_id,/);
  }
});

function snippet(list, group) {
  const [card] = list.renderActivity(group);
  return card.children.find(child => child.tag === "div.body").children.find(child => child.tag === "a.link.activity-reply");
}

test("a comment snippet opens its exact reply while the post and both profile links remain available", () => {
  const f = fixture();
  const row = {...activity("comment", hub, 465), comment_id: 1234567890123};
  const {list, groups} = load(f, [row], [profile(hub, otherHub)]);
  const reply = snippet(list, groups[0]);
  assert.equal(reply.children, "A reply");
  assert.equal(reply.props.onclick, f.context.Page.handleLinkClick);
  assert.equal(reply.props.href, "?Post/" + hub + "/alice.epix/465/bob.epix_1234567890123");
  const thread = new f.context.ContentThread();
  thread.setPost(...reply.props.href.split("/").slice(1));
  assert.equal(thread.post_list.filter_hub, hub);
  assert.equal(thread.post_list.focus_uri, "bob.epix_1234567890123");
  const hrefs = links(list.renderActivity(groups[0]));
  assert.ok(hrefs.includes("?Post/" + hub + "/alice.epix/465"));
  assert.ok(hrefs.includes("?Profile/" + hub + "/alice.epix/alice@xid.epix"));
  assert.ok(hrefs.includes("?Profile/" + hub + "/bob.epix/bob@xid.epix"));
});

test("legacy or malformed ids fall back to the post and an empty snippet remains usable", () => {
  for (const comment_id of [null, undefined, "", "1/other"]) {
    const f = fixture();
    const {list, groups} = load(f, [{...activity(), comment_id, body: null}], [profile()]);
    const reply = snippet(list, groups[0]);
    assert.equal(reply.props.href, "?Post/" + hub + "/alice.epix/1");
    assert.equal(reply.children, "View post");
  }
});

test("same-second replies have distinct keys and equal-length edits refresh the linked snippet", () => {
  const f = fixture();
  const list = new f.context.ActivityList();
  const refresh = (text, id) => {
    list.need_update = true;
    list.render();
    f.calls.shift().cb([{...activity(), body: text, comment_id: id}, {...activity(), comment_id: 7}]);
    f.calls.shift().cb([profile()]);
    return snippet(list, list.activities[0]);
  };
  assert.equal(refresh("Today", 0).props.href, "?Post/" + hub + "/alice.epix/1/bob.epix_0");
  const keys = list.activities.map(group => list.renderActivity(group)[0].props.key);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(refresh("Later", 0).children, "Later");
  assert.equal(refresh("Later", 12).props.href, "?Post/" + hub + "/alice.epix/1/bob.epix_12");
});
