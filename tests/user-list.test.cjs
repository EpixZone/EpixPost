const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function fixture({deferProfiles = false} = {}) {
  const queries = [], profiles = [], timers = new Map();
  let nextId = 0;
  const context = vm.createContext({
    window: {}, console, LogMixin: {}, Animation: {}, Time: {timestamp: () => 1000000},
    _: value => value, h: (tag, ...children) => ({tag, children}),
    setTimeout(fn, delay) { timers.set(++nextId, {fn, delay}); return nextId; },
    clearTimeout(id) { timers.delete(id); },
    User: class {
      constructor(row) { this.row = row; }
      renderList() { return this.row; }
    },
    Page: {
      user: {auth_address: null, followed_users: {}},
      merged_sites: {epix1hub: {}, epix1removed: {}},
      projector: {scheduleRender() {}}, on_loaded: {resolved: true},
      cmd(command, params, cb) {
        assert.equal(command, "dbQuery");
        const [sql, args] = Array.isArray(params) ? params : [params, {}];
        queries.push({sql, args, cb});
      },
      resolveXidProfiles(addresses, cb) { if (deferProfiles) profiles.push(cb); else cb(); }
    }
  });
  const policy = require("./helpers/removal-fixture.cjs")(context);
  policy.decisions.set("epix1removed", {status: "removed"});
  for (const file of ["utils/QueryRows", "utils/ItemList", "UserList", "ContentUsers"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", file + ".js"), "utf8"), context);
    Object.assign(context, context.window);
  }
  function take(match) {
    const index = queries.findIndex(q => match.test(q.sql));
    assert.notEqual(index, -1, "Expected a query matching " + match);
    return queries.splice(index, 1)[0];
  }
  function tick(delay) {
    const entry = [...timers].find(([, timer]) => timer.delay === delay);
    assert.ok(entry, "Expected a " + delay + "ms timer");
    timers.delete(entry[0]);
    entry[1].fn();
  }
  const page = new context.ContentUsers();
  function search(value) { page.handleSearchInput({target: {value}}); return page.render(); }
  return {context, page, take, tick, queries, profiles, timers, search};
}
const row = name => ({site: "epix1hub", directory: "data/users/" + name + ".epix"});
const count = /^SELECT COUNT\(DISTINCT directory\)/, recent = /^SELECT json\.\* FROM json/;

test("empty and pending directories never start a count query on every render", () => {
  const f = fixture();
  f.page.render();
  const initial = f.take(count);
  assert.match(initial.sql, /json.site IN \('epix1hub'\)/);
  assert.doesNotMatch(initial.sql, /epix1removed/);
  for (let i = 0; i < 3; i++) f.page.render();
  assert.equal(f.queries.length, 2);
  initial.cb([{num: 0}]);
  f.take(recent).cb([]);
  f.take(/FROM post/).cb([]);
  for (let i = 0; i < 3; i++) f.page.render();
  assert.equal(f.page.num_users_total, 0);
  assert.equal(f.queries.length, 0);
  assert.equal(f.page.user_list_suggested.loading, false);
  assert.equal(f.timers.size, 0);
});

test("count refresh ignores old snapshots and handles missing or malformed results", () => {
  const f = fixture();
  f.page.render();
  const old = f.take(count);
  f.page.update(); f.page.render();
  f.take(count).cb(null);
  f.tick(2000);
  f.take(count).cb([{num: 9}]);
  old.cb([{num: 0}]);
  f.page.update(); f.page.render();
  f.take(count).cb([]);
  f.page.render();
  assert.equal(f.page.num_users_total, 9);
  assert.equal(f.queries.filter(q => count.test(q.sql)).length, 0);
});

test("search cancels pending keystrokes, old queries and late profile lookups", () => {
  const f = fixture({deferProfiles: true});
  f.page.render();
  const old = f.take(recent);
  f.search("a"); f.search("al"); f.search("alice");
  assert.equal(f.timers.size, 1);
  f.tick(200);
  const alice = f.take(recent);
  assert.equal(alice.args.search_like, "%alice%");
  assert.match(alice.sql, /SUBSTR\(json.directory/);
  alice.cb([row("alice")]);
  const pending = f.search("bob");
  assert.match(JSON.stringify(pending), /Searching/);
  old.cb([row("eve")]);
  assert.equal(f.profiles.length, 1);
  f.tick(200);
  f.take(recent).cb([row("bob")]);
  f.profiles[1]();
  f.profiles[0]();
  const list = f.page.user_list_recent;
  assert.equal(list.users.length, 1);
  assert.equal(list.users[0].row.key, "epix1hub/bob.epix", "the cert may still be downloading");
  assert.equal(list.loading, false);
  f.search("q");
  assert.equal(list.users.length, 0);
  f.search("");
  assert.equal(f.timers.size, 0);
  assert.doesNotMatch(f.take(recent).sql, /search_like/);
});

test("an empty search and a failed search have distinct states, and retry can recover", () => {
  const f = fixture();
  f.search("bob");
  f.tick(200);
  for (const delay of [2000, 4000, 8000, 15000, 15000]) {
    f.take(recent).cb({error: "database is rebuilding"});
    f.tick(delay);
  }
  f.take(recent).cb(null);
  const failed = JSON.stringify(f.page.render());
  assert.match(failed, /Could not update users/);
  assert.doesNotMatch(failed, /No matching users/);
  assert.equal(f.timers.size, 0);
  f.page.user_list_recent.handleRetryClick();
  f.page.render();
  f.take(recent).cb([]);
  const empty = JSON.stringify(f.page.render());
  assert.match(empty, /No matching users/);
  assert.doesNotMatch(empty, /Could not update users/);
});

test("account changes clear recommendations and ignore the old account's responses", () => {
  const f = fixture();
  const list = f.page.user_list_suggested;
  const {Page} = f.context;
  Page.user = {auth_address: "alice.epix", followed_users: {"epix1hub/o'neil.epix": true}};
  list.render();
  const first = f.take(/FROM follow/);
  assert.doesNotMatch(first.sql, /o'neil/);
  assert.deepEqual([...first.args.excluded], ["o'neil.epix", "alice.epix"]);
  first.cb([row("suggestion")]);
  assert.equal(list.users.length, 1);
  list.update();
  const old = f.take(/FROM follow/);
  Page.user = {auth_address: null, followed_users: {}};
  list.render();
  old.cb([row("old")]);
  assert.equal(list.users.length, 0);
  assert.equal(list.loading, false);
  assert.equal(f.queries.length, 0);
});

test("Show more requires an extra row and ignores repeated clicks until the page loads", () => {
  const f = fixture();
  f.page.render();
  const first = f.take(recent);
  assert.match(first.sql, /LIMIT 25$/);
  first.cb(Array.from({length: 25}, (_, i) => row("user" + i)));
  assert.equal(f.page.user_list_recent.users.length, 24);
  assert.match(JSON.stringify(f.page.render()), /Show more/);
  f.page.handleRecentMoreClick(); f.page.handleRecentMoreClick();
  f.page.render();
  const next = f.take(recent);
  assert.match(next.sql, /LIMIT 49$/);
  next.cb(Array.from({length: 48}, (_, i) => row("user" + i)));
  assert.doesNotMatch(JSON.stringify(f.page.render()), /Show more/);
});
