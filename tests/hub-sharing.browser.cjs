// Optional full browser regression. The wrapper, signing, transfers and
// announcements below are simulated in memory. Each browser context runs the
// actual app and queries only its own SQLite index. No live node is contacted.
const { chromium, firefox } = require("playwright");
const path = require("node:path");
process.chdir(path.join(__dirname, ".."));
const assert = require("node:assert/strict");
const fs = require("fs"),
  { DatabaseSync } = require("node:sqlite");
const read = (file) => JSON.parse(fs.readFileSync(file));
const manifest = read("content.json"),
  schema = read("dbschema.json"),
  settings = manifest.settings;
const source = Object.keys(settings.default_hubs)[0],
  target = "epix1searchd8hcnyfacvklmszzxwx9ptnf5rde04xf";
// Start with the older featured hub's starter so setup has to supply
// the missing feed descriptions and per-author record merge rules.
const starter = read("hub-xite/content.json-default"),
  users = read("hub-xite/data-default/users/content-default.json");
delete starter.feeds;
for (const r of ["permissions", "permission_rules"]) delete users.user_contents[r][".*"].merge_files;
const network = new Map(),
  errors = [],
  clients = [],
  origin = "http://127.0.0.1:18918/";
let serial = 400;
network.set(source + "/content.json", {
  ...starter,
  address: source,
  inner_path: "content.json",
  admin_xid: "first.epix",
});
for (const name of ["alice", "bob", "cara"]) {
  network.set(source + "/data/users/" + name + ".epix/data.json", {
    hub: source,
    user_name: name,
    follow: [],
    comment: [],
    post_like: {},
    next_follow_id: 1,
  });
  network.set(source + "/data/users/" + name + ".epix/content.json", { user: name });
}
function query(files, p) {
  let [sql, params = {}] = Array.isArray(p) ? p : [p];
  // Rebuild the small, local view from this client's files. The app sends
  // the actual SQL with the node's WHERE ? shorthand for arrays.
  const db = new DatabaseSync(":memory:");
  db.exec(
    "create table json (json_id INTEGER PRIMARY KEY, site TEXT, directory TEXT, file_name TEXT, cert_user_id TEXT, cert_auth_type TEXT, user_name TEXT, hub TEXT, avatar TEXT, intro TEXT)",
  );
  for (const [name, { cols }] of Object.entries(schema.tables))
    db.exec("create table " + name + " (" + cols.map((c) => c.join(" ")).join(",") + ")");
  let id = 0;
  for (const [file, profile] of files) {
    const match = file.match(/^([^/]+)\/(data\/users\/([^/]+))\/data.json$/);
    if (!match) continue;
    const [, site, directory, who] = match;
    const name = who.replace(/\.epix$/, "");
    db.prepare("insert into json values (?,?,?,?,?,?,?,?,?,?)").run(
      ++id,
      site,
      directory,
      "data.json",
      name + "@xid.epix",
      "xid",
      name,
      profile.hub,
      null,
      null,
    );
    const folder = site + "/" + directory + "/";
    for (const [table, entries] of Object.entries({
      hub_announce: profile.hub_announce,
      post: files.get(folder + "posts.json")?.post,
      comment: files.get(folder + "comments.json")?.post,
    })) {
      const cols = schema.tables[table].cols.map((c) => c[0]);
      for (const row of entries || [])
        db.prepare("insert into " + table + " values (" + cols.map(() => "?").join(",") + ")").run(
          ...cols.map((c) => (c === "json_id" ? id : (row[c] ?? null))),
        );
    }
  }
  try {
    if (sql.includes("WHERE ?")) {
      let args = [];
      let clause = Object.entries(params)
        .map(([k, v]) => {
          assert.match(k, /^\w+$/);
          args.push(...v);
          return k + " IN (" + v.map(() => "?").join(",") + ")";
        })
        .join(" AND ");
      return db.prepare(sql.replace("WHERE ?", "WHERE " + clause)).all(...args);
    }
    const stmt = db.prepare(sql);
    return stmt.all(params || {});
  } finally {
    db.close();
  }
}
// Serialized into the outer page. EpixFrame talks to it by postMessage.
function wrapper() {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-modals allow-top-navigation");
  Object.assign(frame.style, { width: "100%", height: "100%", border: 0, display: "block" });
  document.body.style.cssText = "height:100vh;margin:0";
  window.send = (data) => frame.contentWindow.postMessage(data, "*");
  window.addEventListener("message", async (e) => {
    if (e.source !== frame.contentWindow) return;
    let { cmd, params: p, id } = e.data;
    const reply = (result) => window.send({ cmd: "response", to: id, result });
    if (["innerReady", "wrapperSetViewport"].includes(cmd)) return;
    if (cmd === "wrapperGetState") return reply(history.state);
    if (cmd === "wrapperPushState" || cmd === "wrapperReplaceState") {
      history[cmd === "wrapperPushState" ? "pushState" : "replaceState"](
        p[0],
        "",
        p[2] === undefined ? location.href : "?" + p[2],
      );
      return;
    }
    const result = await window.api(cmd, p);
    reply(result);
  });
  window.addEventListener("popstate", (e) =>
    window.send({ cmd: "wrapperPopState", params: { href: location.href, state: e.state } }),
  );
  frame.src = "/index.html?wrapper_nonce=fixture";
  document.body.append(frame);
}
async function open(browser, name, width) {
  const page = await browser.newPage({ viewport: { width, height: 910 } });
  const c = {
    page,
    name,
    sites: new Set([source]),
    files: new Map(),
    storage: null,
    calls: [],
    owned: new Set(),
    follows: {},
  };
  clients.push(c);
  const { sites, files, owned } = c;
  // Only published versions reach readers who seed the corresponding hub.
  const sync = (site) => {
    for (const [key, value] of network)
      if (key.startsWith(site + "/")) files.set(key, structuredClone(value));
  };
  c.sync = sync;
  sync(source);
  c.push = async (address, file) =>
    page.evaluate(
      ({ address, file }) =>
        window.send({
          cmd: "setSiteInfo",
          params: {
            address,
            event: file ? ["file_done", file] : ["site_done", address],
            tasks: 0,
            bad_files: 0,
          },
        }),
      { address, file },
    );
  const inner = (p) =>
    String(typeof p === "string" ? p : Array.isArray(p) ? p[0] : p.inner_path).replace(
      /^merged-EpixPost\//,
      "",
    );
  const info = () => ({
    address: manifest.address,
    content: { address: manifest.address, settings },
    settings: { permissions: ["Merger:EpixPost"] },
    xid_directory: name + ".epix",
    auth_address: "epix1" + name,
    cert_user_id: name + "@xid.epix",
  });
  const rows = () =>
    Object.fromEntries(
      [...sites].map((address) => [
        address,
        {
          address,
          privatekey: owned.has(address),
          settings: { own: owned.has(address) },
          content: files.get(address + "/content.json"),
          peers: 3,
          tasks: 0,
          bad_files: 0,
        },
      ]),
    );
  const request = (cmd, p) => {
    c.calls.push(cmd);
    switch (cmd) {
      case "serverInfo":
        return { user_settings: { language: "en" } };
      case "siteInfo":
        return info();
      case "wrapperGetLocalStorage":
        return c.storage;
      case "wrapperSetLocalStorage":
        c.storage = p;
        return null;
      case "wrapperNotification":
        if (p[0] === "error") errors.push(p[1]);
        return null;
      case "wrapperConfirm":
        return 1;
      case "mergerSiteList":
        return rows();
      case "xidResolveBatch":
        return {};
      case "OptionalHelpList":
        return {};
      case "OptionalHelp":
        return "ok";
      case "feedListFollow":
        return c.follows;
      case "feedFollow":
        c.follows = p[0];
        return "ok";
      case "dbQuery":
        return query(files, p);
      case "siteClone": {
        assert.equal(p.redirect, false);
        assert.equal(p.address, source);
        assert.equal(name, "alice");
        assert.ok(!sites.has(target));
        owned.add(target);
        sites.add(target);
        files.set(target + "/content.json", {
          ...starter,
          cloned_from: source,
          inner_path: "content.json",
          address: target,
          files: { "index.html": {}, "data-default/users/content-default.json": {} },
        });
        files.set(target + "/data/users/content.json", {
          ...users,
          address: target,
          inner_path: "data/users/content.json",
        });
        return { address: target };
      }
      case "mergerSiteAdd": {
        assert.equal(p, target);
        assert.ok(network.has(p + "/content.json"));
        assert.ok(network.has(p + "/data/users/content.json"));
        setTimeout(async () => {
          sync(p);
          sites.add(p);
          await c.push(p);
        }, 160);
        return "ok";
      }
      case "fileGet":
        return inner(p) === "removals.json"
          ? fs.readFileSync("removals.json", "utf8")
          : files.has(inner(p))
            ? JSON.stringify(files.get(inner(p)))
            : null;
      case "recordSign":
        return { ...p[0], author: name + ".epix", post_id: ++serial, signature: "test" };
      case "fileWrite": {
        const k = inner(p),
          site = k.split("/")[0];
        assert.ok(sites.has(site));
        const file = k.slice(site.length + 1);
        if (!["content.json", "data/users/content.json"].includes(file))
          assert.ok(file.startsWith("data/users/" + name + ".epix/"), file);
        else assert.ok(owned.has(site));
        const data = JSON.parse(Buffer.from(p[1], "base64").toString("utf8"));
        if (data.record_format === "epix-orset-1") {
          const rules = files.get(site + "/data/users/content.json").user_contents.permission_rules[".*"]
            .merge_files;
          assert.equal(rules?.[file.split("/").pop()]?.class, "epix-orset-1");
          data.post = [...(files.get(k)?.post || []), ...data.post];
        }
        files.set(k, data);
        return "ok";
      }
      case "sitePublish": {
        const path = inner(p),
          site = path.split("/")[0],
          file = path.slice(site.length + 1);
        if (["content.json", "data/users/content.json"].includes(file)) {
          assert.equal(p.privatekey, "stored");
          assert.ok(owned.has(site));
          network.set(path, structuredClone(files.get(path)));
        } else {
          const dir = site + "/data/users/" + name + ".epix/";
          assert.ok(path.startsWith(dir));
          files.set(dir + "content.json", { user: name });
          for (const [k, v] of files) if (k.startsWith(dir)) network.set(k, structuredClone(v));
          for (const peer of clients)
            if (peer !== c && peer.sites.has(site)) {
              peer.sync(site);
              setTimeout(() => peer.push(site, file), 10);
            }
        }
        return "ok";
      }
      default:
        throw new Error("unsupported " + cmd);
    }
  };
  await page.exposeFunction("api", (cmd, p) => {
    try {
      return request(cmd, p);
    } catch (e) {
      console.error("REQUEST ERROR", cmd, JSON.stringify(p).slice(0, 180), e.message.slice(0, 200));
      errors.push(e.message);
      return { error: e.message };
    }
  });
  page.on("pageerror", (e) => {
    console.error(name, "PAGE ERROR", e.stack?.slice(0, 380));
    errors.push(e.message);
  });
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url()),
      file = u.pathname.slice(1);
    if (u.origin !== new URL(origin).origin) return r.abort();
    if (!file)
      return r.fulfill({
        contentType: "text/html",
        body:
          "<!doctype html><meta charset=utf-8><body><script>(" + wrapper.toString() + ")()</script></body>",
      });
    if (!/^(index\.html|(?:js|img|css)\/[a-zA-Z0-9/_.-]+)$/.test(file) || !fs.existsSync(file))
      return r.abort();
    return r.fulfill({ path: file });
  });
  page.setDefaultTimeout(10000);
  c.load = async () => {
    await page.goto(origin);
    c.f = page.frames()[1];
    await c.f.waitForSelector("body.loaded");
    await c.f.waitForFunction(
      () => Page.user?.hub && Page.merged_sites_loaded && PostRemoval.allowed(Page.user.hub),
    );
  };
  await c.load();
  return c;
}
async function nav(c, name) {
  await c.f
    .locator('nav a[href="?' + name + '"]:visible')
    .first()
    .click();
}
async function compose(c, body) {
  const { f } = c;
  await f.locator(".fake-input").first().click();
  await f.locator(".composer-modal .hub-select").selectOption(target);
  await f.locator(".composer-modal textarea").fill(body);
  await f.locator(".composer-submit").click();
  await f.locator(".composer-modal").waitFor({ state: "detached" });
  await f.locator(".post-list .post").filter({ hasText: body }).first().waitFor();
}
async function run(browser) {
  const a = await open(browser, "alice", 1280),
    b = await open(browser, "bob", 390);
  await nav(a, "Hubs");
  await a.f.locator(".button-create-hub").click();
  await a.f.locator(".hub-create-name").fill("Aspen Trail Club");
  await a.f.locator(".hub-create-description").fill("Routes and trail reports");
  await a.f.locator(".hub-create-actions .button").click();
  await a.f.locator(".hub-create-modal").waitFor({ state: "detached" });
  const hubCard = (c) => c.f.locator(".hub-detail").filter({ hasText: "Aspen Trail Club" });
  await hubCard(a).locator(".badge-joined").waitFor();
  assert.equal(a.calls.filter((cmd) => cmd === "mergerSiteAdd").length, 0);
  assert.equal(network.get(target + "/content.json").admin_xid, "alice.epix");
  assert.equal(network.get(source + "/data/users/alice.epix/data.json").hub_announce[0].address, target);
  console.log("Passed — Alice created and announced a hub without leaving EpixPost");
  await nav(a, "Home");
  await compose(a, "Upper loop is clear");
  await compose(a, "Meet at the trailhead at nine");
  assert.equal(network.get(target + "/data/users/alice.epix/posts.json").post.length, 2);
  await nav(b, "Hubs");
  await hubCard(b).locator(".hub-actions button").waitFor();
  assert.equal(b.sites.has(target), false);
  await hubCard(b).locator(".hub-actions button").click();
  await hubCard(b).getByText("Join", { exact: true }).click();
  await hubCard(b).locator(".badge-joined").waitFor();
  assert.equal(await b.f.evaluate(() => Page.user.hub), source);
  assert.equal(b.calls.filter((cmd) => cmd === "mergerSiteAdd").length, 1);
  console.log("Passed — Bob discovered, downloaded and joined it while keeping his default hub");
  await nav(b, "Home");
  await b.f.getByText("Upper loop is clear", { exact: true }).first().waitFor();
  await compose(b, "I can bring a map");
  const post = (c) => c.f.locator(".post-list .post").filter({ hasText: "Upper loop is clear" }).first();
  await post(b).locator("a.added").first().click();
  await b.f.locator(".thread .comment-create textarea").first().fill("Is it muddy?");
  await b.f.locator(".thread .comment-create .button-submit").first().click();
  await b.f.locator(".thread .comment:not(.pending)").filter({ hasText: "Is it muddy?" }).waitFor();
  assert.ok(network.has(target + "/data/users/bob.epix/comments.json"));
  await a.load();
  await a.f.getByText("I can bring a map", { exact: true }).first().waitFor();
  await post(a).locator("a.added").first().click();
  const reply = a.f.locator(".comment").filter({ hasText: "Is it muddy?" }).first();
  await reply.locator(".icon-reply").click();
  await reply.locator("textarea").fill("Dry today.");
  await reply.locator(".button-submit").click();
  await a.f.locator(".thread .comment.nested:not(.pending)").filter({ hasText: "Dry today." }).waitFor();
  await b.load();
  await post(b).locator("a.added").first().click();
  await b.f.locator(".thread .nested").filter({ hasText: "Dry today." }).waitFor();
  assert.equal(network.get(target + "/data/users/alice.epix/posts.json").post.length, 2);
  assert.equal(network.get(target + "/data/users/bob.epix/posts.json").post.length, 1);
  assert.equal(
    network.get(target + "/data/users/alice.epix/comments.json").post[0].reply_to,
    "bob.epix_" + network.get(target + "/data/users/bob.epix/comments.json").post[0].comment_id,
  );
  console.log(
    "Passed — Both accounts posted, read each other’s posts and exchanged a nested reply after reload",
  );
  const c = await open(browser, "cara", 820);
  // Cara has the default hub but has not received the announcement yet.
  for (const [k, v] of c.files) if (k.endsWith("/data.json")) delete v.hub_announce;
  await nav(c, "Hubs");
  await c.f.locator(".hub-add input").fill(target);
  await c.f.locator(".hub-add .button").click();
  const preview = c.f.locator(".hub-discover").filter({ hasText: "Hub preview" });
  await preview.waitFor();
  assert.ok(!c.sites.has(target));
  await preview.locator(".hub-actions button").click();
  await hubCard(c).getByText("Join", { exact: true }).waitFor();
  await nav(c, "Home");
  await c.f.getByText("I can bring a map", { exact: true }).first().waitFor();
  console.log("Passed — Cara could preview by address, download and read without joining");
  assert.deepEqual(errors, []);
}
(async () => {
  const ff = process.env.BROWSER === "firefox";
  const browser = await (ff ? firefox : chromium).launch({
    headless: true,
    executablePath: process.env.BROWSER_PATH,
  });
  try {
    await run(browser);
  } catch (e) {
    console.error("FAIL", e.stack?.slice(0, 750));
    process.exitCode = 1;
    for (const c of clients) {
      console.log(c.name, (await c.f.evaluate(() => document.body.innerText)).slice(0, 480));
    }
  } finally {
    await browser.close();
  }
})();
