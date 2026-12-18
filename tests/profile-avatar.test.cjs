const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const wrapperOrigin = "https://post.epix";

function avatarFixture() {
  let now = 0;
  const calls = [], Page = {
    xid_profiles: {}, user_identity_generation: 1,
    cmd(name, params, cb) { assert.equal(name, "wrapperAvatarThumbnailVersion"); cb({ version: 1, origin: wrapperOrigin }); },
  };
  const parent = { postMessage(message, target, [port]) {
    calls.push({ name: message.cmd, params: message.params, target, cb(value) { port.postMessage(value); port.close(); } });
  } };
  const context = vm.createContext({
    Date: { now: () => now }, window: { Page, parent }, Page, URL, MessageChannel, setTimeout, clearTimeout, LogMixin: {},
    h: (selector, properties) => ({ selector, properties }), PostRemoval: { allowed: () => true },
  });
  function load(relative) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", relative), "utf8"), context);
  }
  load("js/lib/epix-avatar.js");
  context.EpixAvatar = context.window.EpixAvatar;
  load("js/User.js");
  return { context, Page, calls, avatar: context.EpixAvatar, advance(ms) { now += ms; } };
}

test("xID profile cards reuse a thumbnail while hub-owned photos keep their own URL", { timeout: 3000 }, async () => {
  const { context, calls } = avatarFixture();
  const user = new context.window.User({ hub: "hub", auth_address: "alice.epix", avatar: "https://images.example/hub.jpg" });
  user.xid_profile = { avatar: "https://images.example/xid.png" };
  const { properties } = user.renderAvatar({}, 80);
  assert.equal(properties.style, undefined);
  const first = { style: {} };
  let painted;
  const second = { style: { set backgroundImage(value) { painted(value); } } };
  const secondPaint = new Promise(resolve => { painted = resolve; });
  properties.afterCreate(first, null, "a.avatar", properties);
  properties.afterUpdate(first, null, "a.avatar", properties);
  properties.afterCreate(second, null, "a.avatar", properties);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "wrapperGetAvatarThumbnail");
  assert.equal(calls[0].target, wrapperOrigin);
  assert.equal(calls[0].params.url, user.xid_profile.avatar);
  assert.equal(calls[0].params.size, 80);
  const thumbnail = "data:image/png;base64,QQ==";
  calls[0].cb({ thumbnail });
  assert.equal(await secondPaint, 'url("' + thumbnail + '")');
  assert.equal(first.style.backgroundImage, 'url("' + thumbnail + '")');

  const remounted = { style: {} };
  properties.afterCreate(remounted, null, "a.avatar", properties);
  await new Promise(setImmediate);
  assert.equal(remounted.style.backgroundImage, first.style.backgroundImage);
  assert.equal(calls.length, 1, "returning to this profile must not ask the wrapper again");

  user.xid_profile = null;
  const hub = user.renderAvatar({}, 80);
  assert.notEqual(hub.properties.key, properties.key);
  assert.equal(hub.properties.afterCreate, undefined);
  assert.match(hub.properties.style, /https:\/\/images\.example\/hub\.jpg/);
});

test("the rail and top bar show the account initial when no photo is available", () => {
  const Page = {xid_profiles: {}, merged_sites: {}};
  const context = vm.createContext({
    window: {}, Page, LogMixin: {}, PostRemoval: {allowed: () => true},
    _: text => text, Text: {toColor: () => "navy"},
    h: (selector, attrs, text) => ({selector, attrs, text})
  });
  for (const name of ["User", "Shell"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", name + ".js"), "utf8"), context);
  }
  Page.user = new context.window.User({hub: "hub", auth_address: "alice.epix"});
  const shell = Object.create(context.window.Shell.prototype);
  for (const selector of ["a.avatar", "span.avatar"]) {
    const avatar = shell.renderAccountAvatar(selector, 36);
    assert.equal(avatar.selector, selector + ".letter");
    assert.equal(avatar.text, "A");
  }
});

test("successful thumbnails expire and never cross sizes, URLs, frames or identities", { timeout: 3000 }, async () => {
  const { avatar, calls, Page, advance } = avatarFixture();
  const source = "https://images.example/photo.png", thumbnail = "data:image/png;base64,QQ==";
  async function request(url, size, frame, result) {
    const before = calls.length;
    const promise = avatar.get(url, size, frame);
    await new Promise(setImmediate);
    assert.equal(calls.length, before + 1);
    calls[before].cb({ thumbnail: result });
    return promise;
  }
  assert.equal(await request(source, 48, Page, "malformed"), null);
  assert.equal(await request(source, 48, Page, thumbnail), thumbnail);
  assert.equal(await avatar.get(source, 48, Page), thumbnail);
  await request(source, 40, Page, thumbnail);
  await request(source + "?changed", 48, Page, thumbnail);
  await request(source, 48, { ...Page }, thumbnail);
  advance(5 * 60 * 1000);
  await request(source, 48, Page, thumbnail);
  Page.user_identity_generation++;
  await request(source, 48, Page, thumbnail);
});

test("a new identity cannot reuse an outstanding avatar request or its late reply", { timeout: 3000 }, async () => {
  const { avatar, calls, Page } = avatarFixture();
  const source = "https://images.example/photo.png";
  const element = { style: {} }, options = { background: true };
  const old = avatar.bind(element, source, 48, options);
  await new Promise(setImmediate);
  Page.user_identity_generation++;
  const current = avatar.bind(element, source, 48, options);
  await new Promise(setImmediate);
  assert.equal(calls.length, 2);
  const thumbnail = "data:image/png;base64,Qg==";
  calls[1].cb({ thumbnail });
  await current;
  calls[0].cb({ thumbnail: "data:image/png;base64,QQ==" });
  await old;
  assert.equal(element.style.backgroundImage, 'url("' + thumbnail + '")');
  assert.equal(await avatar.get(source, 48), thumbnail);
});

test("the thumbnail cache evicts the least recently used entry", { timeout: 3000 }, async () => {
  const { avatar, calls } = avatarFixture();
  const thumbnail = "data:image/png;base64,QQ==";
  const source = i => "https://images.example/" + i + ".png";
  async function fill(i) {
    const result = avatar.get(source(i), 48);
    await new Promise(setImmediate);
    assert.equal(calls.at(-1).params.url, source(i));
    calls.at(-1).cb({ thumbnail });
    await result;
  }
  for (let i = 0; i < 96; i++) await fill(i);
  await avatar.get(source(0), 48);
  await fill(96);
  await avatar.get(source(0), 48);
  await fill(1);
  assert.equal(calls.length, 98);
});
