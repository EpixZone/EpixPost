(function() {

  function bindXidAvatar(element, options, selector, props) {
    EpixAvatar.bind(element, props.key, Number(props["data-avatar-size"]), { background: true });
  }

  class User {
    constructor(row, item_list) {
      this.item_list = item_list;
      this.triggerCertXid = this.triggerCertXid.bind(this);
      this.resolveMyXidName = this.resolveMyXidName.bind(this);
      this.resolveXidName = this.resolveXidName.bind(this);
      this.renderList = this.renderList.bind(this);
      this.renderGridCard = this.renderGridCard.bind(this);
      this.handleCardClick = this.handleCardClick.bind(this);
      this.getHandle = this.getHandle.bind(this);
      this.handleMuteClick = this.handleMuteClick.bind(this);
      this.download = this.download.bind(this);
      this.handleFollowClick = this.handleFollowClick.bind(this);
      this.renderAvatar = this.renderAvatar.bind(this);
      this.hasHelp = this.hasHelp.bind(this);
      this.updateInfo = this.updateInfo.bind(this);
      this.getDirectory = this.getDirectory.bind(this);
      this.getDisplayIntro = this.getDisplayIntro.bind(this);
      this.getDisplayName = this.getDisplayName.bind(this);
      if (row) {
        this.setRow(row);
      }
      this.likes = {};
      // comment_uri -> true for comments THIS user has liked
      this.comment_likes = {};
      this.followed_users = {};
      this.submitting_follow = false;
    }

    setRow(row) {
      var ref;
      this.row = row;
      this.hub = row.hub;
      this.auth_address = row.auth_address;
      if ((ref = Page.xid_profiles) != null ? ref[this.auth_address] : void 0) {
        return this.xid_profile = Page.xid_profiles[this.auth_address];
      }
    }

    getDisplayName() {
      var ref, ref1, ref2;
      if ((ref = this.xid_profile) != null ? ref.name : void 0) {
        return this.xid_profile.name + "." + this.xid_profile.tld;
      }
      if (this.auth_address && this.auth_address.indexOf(".") > 0) {
        return this.auth_address;
      }
      if ((ref1 = this.row) != null ? ref1.user_name : void 0) {
        return this.row.user_name;
      }
      if ((ref2 = this.row) != null ? ref2.cert_user_id : void 0) {
        return this.row.cert_user_id;
      }
      // Fresh profiles carry no user_name and the db row's cert columns only
      // appear after a full rebuild; fall back to our own selected cert.
      if (this.auth_address && Page.site_info && Page.site_info.auth_address === this.auth_address && Page.site_info.cert_user_id) {
        return Page.site_info.cert_user_id.replace(/@.*/, "");
      }
      if (this.auth_address) {
        return this.auth_address.slice(0, 16) + "...";
      }
      return _("Unknown");
    }

    getDisplayIntro() {
      var ref, ref1;
      if ((ref = this.xid_profile) != null ? ref.bio : void 0) {
        return this.xid_profile.bio;
      }
      if ((ref1 = this.row) != null ? ref1.intro : void 0) {
        return this.row.intro;
      }
      return "";
    }

    // Short second line under the display name: the cert id, or a truncated
    // address when there is no cert.
    getHandle() {
      var ref;
      var cert = (ref = this.row) != null ? ref.cert_user_id : void 0;
      if (cert) {
        return cert;
      }
      if (this.auth_address && this.auth_address.length > 24) {
        return this.auth_address.slice(0, 14) + "..." + this.auth_address.slice(-6);
      }
      return this.auth_address || "";
    }

    getDirectory() {
      var profile, ref, ref1;
      if (this.auth_address === ((ref = Page.site_info) != null ? ref.auth_address : void 0)) {
        return Page.site_info.xid_directory || this.auth_address;
      }
      profile = (ref1 = Page.xid_profiles) != null ? ref1[this.auth_address] : void 0;
      if ((profile != null ? profile.name : void 0) && (profile != null ? profile.tld : void 0)) {
        return profile.name + "." + profile.tld;
      }
      return this.auth_address;
    }

    get(site, auth_address, cb) {
      var params, user_dir;
      if (cb == null) {
        cb = null;
      }
      user_dir = this.getDirectory();
      params = {
        site: site,
        directory: "data/users/" + user_dir
      };
      return Page.cmd("dbQuery", ["SELECT * FROM json WHERE site = :site AND directory = :directory ORDER BY file_name = 'data.json' DESC LIMIT 1", params], (res) => {
        var params2, row;
        row = Array.isArray(res) && res[0];
        if (row) {
          if (row.user_name === "") {
            row.user_name = row.cert_user_id;
          }
          row.auth_address = auth_address;
          row.hub = row.hub || site;
          this.setRow(row);
          return typeof cb === "function" ? cb(row) : void 0;
        } else if (user_dir !== auth_address) {
          params2 = {
            site: site,
            directory: "data/users/" + auth_address
          };
          return Page.cmd("dbQuery", ["SELECT * FROM json WHERE site = :site AND directory = :directory ORDER BY file_name = 'data.json' DESC LIMIT 1", params2], (res2) => {
            var row2;
            row2 = Array.isArray(res2) && res2[0];
            if (row2) {
              if (row2.user_name === "") {
                row2.user_name = row2.cert_user_id;
              }
              row2.auth_address = auth_address;
              row2.hub = row2.hub || site;
              this.setRow(row2);
              return typeof cb === "function" ? cb(row2) : void 0;
            } else {
              return cb(false);
            }
          });
        } else {
          return cb(false);
        }
      });
    }

    updateInfo(cb) {
      var p_comment_likes, p_followed_users, p_likes, user_dir;
      if (cb == null) {
        cb = null;
      }
      this.logStart("Info loaded");
      p_likes = new Deferred();
      p_comment_likes = new Deferred();
      p_followed_users = new Deferred();
      Page.cmd("dbQuery", ["SELECT * FROM follow WHERE json_id = " + this.row.json_id], (res) => {
        var j, len, row;
        this.followed_users = {};
        for (j = 0, len = res.length; j < len; j++) {
          row = res[j];
          this.followed_users[row.hub + "/" + row.auth_address] = row;
        }
        return p_followed_users.resolve();
      });
      user_dir = this.getDirectory();
      Page.cmd("dbQuery", ["SELECT post_like.* FROM json LEFT JOIN post_like USING (json_id) WHERE directory = 'data/users/" + user_dir + "' AND post_uri IS NOT NULL"], (res) => {
        var j, len, row;
        this.likes = {};
        for (j = 0, len = res.length; j < len; j++) {
          row = res[j];
          this.likes[row.post_uri] = true;
        }
        return p_likes.resolve();
      });
      Page.cmd("dbQuery", ["SELECT comment_like.* FROM json LEFT JOIN comment_like USING (json_id) WHERE directory = 'data/users/" + user_dir + "' AND comment_uri IS NOT NULL"], (res) => {
        var j, len, row;
        this.comment_likes = {};
        if (res && !res.error) {
          for (j = 0, len = res.length; j < len; j++) {
            row = res[j];
            this.comment_likes[row.comment_uri] = true;
          }
        }
        return p_comment_likes.resolve();
      });
      return Deferred.join(p_followed_users, p_likes, p_comment_likes).then(() => {
        this.logEnd("Info loaded");
        return typeof cb === "function" ? cb(true) : void 0;
      });
    }

    isFollowed() {
      return Page.user.followed_users[this.hub + "/" + this.auth_address];
    }

    isSeeding() {
      return Page.merged_sites[this.hub];
    }

    hasHelp(cb) {
      return Page.cmd("OptionalHelpList", [this.hub], (helps) => {
        if (!helps || typeof helps !== "object" || Array.isArray(helps) || helps.error) {
          return cb(false, false);
        }
        return cb(Object.prototype.hasOwnProperty.call(helps, "data/users/" + this.getDirectory()), true);
      });
    }

    getPath(site) {
      var user_dir;
      if (site == null) {
        site = this.hub;
      }
      user_dir = this.getDirectory();
      return "merged-EpixPost/" + site + "/data/users/" + user_dir;
    }

    getLink() {
      return "?Profile/" + this.hub + "/" + this.auth_address + "/" + (this.row.cert_user_id || '');
    }

    getAvatarLink() {
      var cache_invalidation, ref, user_dir;
      if (this.row.avatar && this.row.avatar.match(/^https?:\/\//)) {
        return this.row.avatar;
      }
      cache_invalidation = "";
      if (this.auth_address === ((ref = Page.user) != null ? ref.auth_address : void 0)) {
        cache_invalidation = "?" + Page.cache_time;
      }
      user_dir = this.getDirectory();
      return "merged-EpixPost/" + this.hub + "/data/users/" + user_dir + "/avatar." + this.row.avatar + cache_invalidation;
    }

    getDefaultData() {
      // Posts live in posts.json (a signed-CRDT merge file), NOT here - so a
      // profile seed can never overwrite them. data.json keeps profile-adjacent
      // state (comments/follows/likes) that is still last-writer-wins for now.
      return {
        "next_comment_id": 1,
        "next_follow_id": 1,
        "hub": this.hub,
        "post_like": {},
        "comment": [],
        "follow": []
      };
    }

    // A 128-bit random nonce (hex) - the entropy that makes a post_id unique.
    randNonce() {
      var a = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(a);
      return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
    }

    // Read this user's posts.json (all signed record versions).
    getPosts(site, cb) {
      return Page.cmd("fileGet", [this.getPath(site) + "/posts.json", false], (data) => {
        var container;
        container = data ? JSON.parse(data) : null;
        if (!container || !container.post) {
          container = { "record_format": "epix-orset-1", "post": [] };
        }
        return cb(container);
      });
    }

    // Write ONE signed record to posts.json and publish. The node union-merges
    // the record into the on-disk set (so this never overwrites other posts)
    // and signs+bumps the user content.json, which propagates the merge.
    // Edits use after_write to display the locally accepted signed record.
    // Existing create/delete callers wait for the publication attempt.
    savePost(record, site, after_publish, after_write, isCurrent) {
      if (site == null) site = this.hub;
      var container = { "record_format": "epix-orset-1", "post": [record] };
      return Page.cmd("fileWrite", [this.getPath(site) + "/posts.json", Text.fileEncode(container)], (res_write) => {
        if (after_write) after_write(res_write, record);
        if (res_write !== "ok") {
          if (after_publish) after_publish(res_write);
          return;
        }
        Page.content.update();
        if (isCurrent && !isCurrent()) {
          if (after_publish) after_publish(false, true);
          return;
        }
        return this.publishPost(site, after_publish);
      });
    }

    // The record is already on disk. A failed publish can be retried without
    // minting another nonce and creating a duplicate post.
    publishPost(site, cb) {
      return Page.cmd("sitePublish", {inner_path: this.getPath(site) + "/content.json"}, (result) => {
        if (cb) cb(result, true);
      });
    }

    // Build + sign a NEW version of an existing post (an edit or a tombstone)
    // and save it. The immutable post_id/nonce/date_added carry over; clock and
    // supersedes are derived from what is on disk so the merge orders it after
    // every version this device has seen.
    editPost(post_id, changes, cb, site = this.hub) {
      return this.getPosts(site, (container) => {
        var maxClock = 0, orig = null;
        container.post.forEach((r) => {
          if (r.post_id === post_id) {
            if (r.clock > maxClock) {
              maxClock = r.clock;
            }
            if (!orig || (r.clock || 0) >= (orig.clock || 0)) {
              orig = r;
            }
          }
        });
        if (!orig) {
          if (cb) cb({ error: _("Could not find this post on its hub.") });
          return;
        }
        var record = {
          "post_id": post_id,
          "nonce": orig.nonce || this.randNonce(),
          "clock": Math.max(maxClock + 1, Date.now()),
          "supersedes": maxClock,
          "deleted": changes.deleted === true,
          "body": changes.deleted ? "" : (changes.body != null ? changes.body : orig.body),
          "date_added": orig.date_added
        };
        if (!changes.deleted) {
          record["date_edited"] = Time.timestamp();
          if (orig.meta != null) {
            record["meta"] = orig.meta;
          }
        }
        return Page.cmd("recordSign", [record], (signed) => {
          if (!signed || signed.error) {
            if (cb) cb(signed);
            return;
          }
          if (changes.deleted) return this.savePost(signed, site, cb);
          return this.savePost(signed, site, null, cb);
        });
      });
    }

    getData(site, cb, onError) {
      return Page.cmd("fileGet", [this.getPath(site) + "/data.json", false], (data) => {
        try {
          data = JSON.parse(data);
        } catch (error) {
          if (onError) return onError();
          throw error;
        }
        if (onError && (!data || typeof data !== "object" || Array.isArray(data))) return onError();
        if (data == null) {
          data = {
            "next_comment_id": 1,
            "hub": this.hub,
            "post_like": {},
            "comment": []
          };
        }
        return cb(data);
      });
    }

    renderAvatar(attrs, size = 40, selector = "a.avatar") {
      if (this.hub && !PostRemoval.allowed(this.hub)) {
        // Callers may pass profile links and identifying titles. Clear those
        // attributes as well as the image when a previously visible hub changes.
        attrs = attrs || {};
        Object.keys(attrs).forEach((key) => delete attrs[key]);
        attrs.style = "background-image: url('img/default-avatar.svg')";
        return h("span.avatar", attrs);
      }
      var avatar_url, ref, ref1, ref2, ref3, ref4, ref5;
      if (attrs == null) {
        attrs = {};
      }
      avatar_url = ((ref = this.xid_profile) != null ? ref.avatar : void 0) || ((ref1 = Page.xid_profiles) != null ? (ref2 = ref1[this.auth_address]) != null ? ref2.avatar : void 0 : void 0);
      if (avatar_url) {
        // Each source owns its DOM node. A late thumbnail reply cannot paint
        // a locally uploaded avatar or a removed hub's fallback.
        attrs.key = avatar_url;
        attrs["data-avatar-size"] = String(size);
        attrs.afterCreate = bindXidAvatar;
        attrs.afterUpdate = bindXidAvatar;
      } else if (((ref3 = this.row) != null ? ref3.avatar : void 0) && this.row.avatar.match(/^https?:\/\//)) {
        attrs.style = "background-image: url(" + JSON.stringify(this.row.avatar) + ")";
      } else if (this.isSeeding() && (((ref4 = this.row) != null ? ref4.avatar : void 0) === "png" || ((ref5 = this.row) != null ? ref5.avatar : void 0) === "jpg")) {
        attrs.style = "background-image: url('" + (this.getAvatarLink()) + "')";
      } else {
        // Flat fallback: solid color derived from the address plus the
        // display name's initial (no gradients)
        attrs.style = "background-color: " + Text.toColor(this.auth_address || "");
        var name = this.getDisplayName();
        var initial = name && name !== _("Unknown") ? name.charAt(0).toUpperCase() : "?";
        return h(selector + ".letter", attrs, initial);
      }
      return h(selector, attrs);
    }

    // cb fires once the file is written (the node has it, still unsigned);
    // cb_published once the sign + publish round-trip is over, with the
    // sitePublish result ("ok", or {error}).
    save(data, site, cb, cb_published, isCurrent) {
      if (site == null) {
        site = this.hub;
      }
      if (cb == null) {
        cb = null;
      }
      if (isCurrent && !isCurrent()) return;
      var reject = () => {
        var failure = {error: _("The hub is unavailable under the current removal policy.")};
        if (cb) cb(failure);
        if (cb_published) cb_published(failure);
      };
      if (!PostRemoval.allowed(site) || (data.hub && !PostRemoval.allowed(data.hub))) { reject(); return; }
      if (Array.isArray(data.hub_announce)) {
        // This is the selected author's next signed profile version. Do not
        // re-announce targets that are now removed when saving other fields.
        data = Object.assign({}, data, {hub_announce: data.hub_announce.filter((row) => PostRemoval.check(row.address).status !== "removed")});
        if (data.hub_announce.some((row) => !PostRemoval.allowed(row.address))) { reject(); return; }
      }
      var inner_path = this.getPath(site) + "/data.json";
      return Page.cmd("fileWrite", [inner_path, Text.fileEncode(data)], (res_write) => {
        if (isCurrent && !isCurrent()) return;
        if (typeof cb === "function") {
          cb(res_write);
        }
        if (isCurrent && !isCurrent()) return;
        if (res_write !== "ok") { if (cb_published) cb_published(res_write); return; }
        if (!PostRemoval.allowed(site) || (data.hub_announce || []).some((row) => !PostRemoval.allowed(row.address))) {
          if (cb_published) cb_published({error: _("The removal policy changed before publication. Save again after verification.")});
          return;
        }
        return Page.cmd("sitePublish", {
          "inner_path": inner_path
        }, (res_sign) => {
          if (isCurrent && !isCurrent()) return;
          // A write may temporarily disappear from the signed index until publication.
          // Refresh now so the writing page reads the accepted profile and feed.
          Page.content.update();
          this.log("Save result", res_write, res_sign);
          if (typeof cb_published === "function") {
            cb_published(res_sign);
          }
        });
      });
    }

    like(site, post_uri, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("Like", site, post_uri);
      this.likes[post_uri] = true;
      return this.getData(site, (data) => {
        data.post_like[post_uri] = Time.timestamp();
        return this.save(data, site, (res) => {
          if (cb) {
            return cb(res);
          }
        });
      });
    }

    dislike(site, post_uri, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("Dislike", site, post_uri);
      delete this.likes[post_uri];
      return this.getData(site, (data) => {
        delete data.post_like[post_uri];
        return this.save(data, site, (res) => {
          if (cb) {
            return cb(res);
          }
        });
      });
    }

    // Read this user's comments.json (all signed record versions).
    getComments(site, cb) {
      return Page.cmd("fileGet", [this.getPath(site) + "/comments.json", false], (data) => {
        var container;
        container = data ? JSON.parse(data) : null;
        if (!container || !container.post) {
          container = { "record_format": "epix-orset-1", "post": [] };
        }
        return cb(container);
      });
    }

    // Write ONE signed comment record to comments.json and publish. The node
    // union-merges the record into the on-disk set (so this never overwrites
    // another comment) and validates a merge file by each record's OWN
    // signature rather than by a whole-file digest in content.json - which is
    // why the comment reaches the database on the write itself, instead of
    // waiting for the sign + publish round-trip the way a plain file must.
    // cb(res, record) fires on the write, cb_published once publishing is over.
    saveComment(record, site, cb, cb_published) {
      if (site == null) site = this.hub;
      if (cb == null) cb = null;
      var container = { "record_format": "epix-orset-1", "post": [record] };
      return Page.cmd("fileWrite", [this.getPath(site) + "/comments.json", Text.fileEncode(container)], (res_write) => {
        if (typeof cb === "function") cb(res_write, record);
        if (res_write !== "ok") return;
        Page.content.update();
        return Page.cmd("sitePublish", { "inner_path": this.getPath(site) + "/content.json" }, (res_pub) => {
          this.log("saveComment", res_write, res_pub);
          if (typeof cb_published === "function") {
            cb_published(res_pub);
          }
        });
      });
    }

    // A new comment is a fresh signed record. The node fills in `author` and
    // the derived immutable CRDT key, then signs it. `comment_id` stays the
    // app-level identity that the comment URI and every reply_to are built
    // from, minted from the millisecond clock the way Epix Talk mints its own,
    // so permalinks and reply targets survive the move off data.json.
    // cb(res, record); cb_published as in saveComment.
    comment(site, post_uri, body, cb, reply_to, cb_published) {
      if (cb == null) {
        cb = null;
      }
      if (reply_to == null) {
        reply_to = null;
      }
      var record = {
        "nonce": this.randNonce(),
        "clock": Date.now(),
        "supersedes": 0,
        "deleted": false,
        "comment_id": Date.now(),
        "post_uri": post_uri,
        "body": body,
        "date_added": Time.timestamp()
      };
      if (reply_to) {
        record["reply_to"] = reply_to;
      }
      return Page.cmd("recordSign", [record], (signed) => {
        if (!signed || signed.error) {
          if (cb) {
            cb(signed || false, record);
          }
          return;
        }
        return this.saveComment(signed, site, cb, cb_published);
      });
    }

    // Build + sign a NEW version of an existing comment (an edit or a
    // tombstone) and save it. The immutable origin (post_id/nonce/date_added)
    // and the comment's place in the thread (post_uri/reply_to) carry over;
    // clock and supersedes come from what is on disk, so the merge orders this
    // version after every one this device has seen. A delete is a signed
    // tombstone, NOT a splice: absence is not deletion on the network.
    // cb(true/false); false when this device holds no such comment.
    editComment(comment_id, changes, cb, site = this.hub) {
      if (cb == null) cb = null;
      return this.getComments(site, (container) => {
        var maxClock = 0, orig = null;
        container.post.forEach((r) => {
          if (r.comment_id === comment_id) {
            if (r.clock > maxClock) {
              maxClock = r.clock;
            }
            if (!orig || (r.clock || 0) >= (orig.clock || 0)) {
              orig = r;
            }
          }
        });
        if (!orig) {
          if (cb) cb(false);
          return;
        }
        var record = {
          "nonce": orig.nonce ? orig.nonce : this.randNonce(),
          "clock": Math.max(maxClock + 1, Date.now()),
          "supersedes": maxClock,
          "deleted": changes.deleted === true,
          "comment_id": comment_id,
          "post_uri": orig.post_uri,
          "body": changes.deleted ? "" : (changes.body != null ? changes.body : orig.body),
          "date_added": orig.date_added
        };
        if (orig.post_id != null) {
          record["post_id"] = orig.post_id;
        }
        if (orig.reply_to) {
          record["reply_to"] = orig.reply_to;
        }
        return Page.cmd("recordSign", [record], (signed) => {
          if (!signed || signed.error) {
            if (cb) cb(false);
            return;
          }
          return this.saveComment(signed, site, (res) => {
            if (cb) cb(res === "ok");
          });
        });
      });
    }

    // Read this user's comment_likes.json (all signed record versions).
    getCommentLikes(site, cb) {
      return Page.cmd("fileGet", [this.getPath(site) + "/comment_likes.json", false], (data) => {
        var container;
        container = data ? JSON.parse(data) : null;
        if (!container || !container.post) {
          container = { "record_format": "epix-orset-1", "post": [] };
        }
        return cb(container);
      });
    }

    // Like or unlike a comment. A like is a KEYED signed record: the node
    // derives a stable per-(author, comment_uri) CRDT key, so liking again
    // supersedes rather than piling up, and an unlike is a signed tombstone
    // for that same key. One like per user per comment falls out of the key,
    // not out of any check the client has to make.
    //
    // cb(true/false) fires on the WRITE, not on the publish. Signing and
    // publishing a user content.json takes seconds, and the node serializes
    // them, so a like queued behind a comment used to sit disabled for ten
    // seconds for work the reader does not care about: the record is already
    // on disk and already theirs. cb_published reports the network outcome
    // for anyone who does care.
    toggleCommentLike(comment_uri, liked, cb, cb_published) {
      if (cb == null) cb = null;
      if (liked) {
        this.comment_likes[comment_uri] = true;
      } else {
        delete this.comment_likes[comment_uri];
      }
      return this.getCommentLikes(this.hub, (container) => {
        var maxClock = 0, orig = null;
        container.post.forEach((r) => {
          if (r.key === comment_uri) {
            if (r.clock > maxClock) {
              maxClock = r.clock;
            }
            if (!orig || (r.clock || 0) >= (orig.clock || 0)) {
              orig = r;
            }
          }
        });
        var record = {
          "key": comment_uri,
          "nonce": orig && orig.nonce ? orig.nonce : this.randNonce(),
          "clock": Math.max(maxClock + 1, Date.now()),
          "supersedes": maxClock,
          "deleted": !liked,
          "comment_uri": comment_uri,
          // Names the reaction for the hub's EDX reaction feed, which counts
          // per target and kind.
          "reaction": "like",
          "date_added": Time.timestamp()
        };
        return Page.cmd("recordSign", [record], (signed) => {
          if (!signed || signed.error) {
            if (cb) cb(false);
            return;
          }
          var container_out = { "record_format": "epix-orset-1", "post": [signed] };
          return Page.cmd("fileWrite", [this.getPath(this.hub) + "/comment_likes.json", Text.fileEncode(container_out)], (res_write) => {
            Page.content.update();
            if (cb) cb(res_write === "ok");
            return Page.cmd("sitePublish", { "inner_path": this.getPath(this.hub) + "/content.json" }, (res_pub) => {
              this.log("toggleCommentLike", comment_uri, liked, res_write, res_pub);
              if (typeof cb_published === "function") {
                cb_published(res_pub);
              }
            });
          });
        });
      });
    }

    // One-time-ish migration of legacy data.json `comment[]` into comments.json.
    // ADDITIVE and per-comment idempotent: signs only legacy comments not
    // already in comments.json (keeping their legacy comment_id, so existing
    // permalinks and every reply_to pointing at them keep resolving), and NEVER
    // strips data.json.comment[] - that last-writer-wins write could clobber
    // comments from a device whose data has not synced here yet. Runs in the
    // background on load; converges as data syncs.
    migrateComments(cb, isCurrent) {
      if (cb == null) cb = null;
      if (isCurrent && !isCurrent()) return;
      var done = () => { if (cb) cb(); };
      return this.getData(this.hub, (data) => {
        if (isCurrent && !isCurrent()) return;
        var legacy = (data && data.comment) || [];
        if (!legacy.length) return done();
        return this.getComments(this.hub, (container) => {
          if (isCurrent && !isCurrent()) return;
          var have = {};
          container.post.forEach((r) => { have[r.comment_id] = true; });
          var todo = legacy.filter((c) => !have[c.comment_id]);
          if (!todo.length) return done();
          var signed = [];
          var i = 0;
          var signNext = () => {
            if (isCurrent && !isCurrent()) return;
            if (i >= todo.length) {
              if (!signed.length) return done();
              // One union-write + one publish for the whole batch.
              var merged = { "record_format": "epix-orset-1", "post": signed };
              return Page.cmd("fileWrite", [this.getPath(this.hub) + "/comments.json", Text.fileEncode(merged)], () => {
                if (isCurrent && !isCurrent()) return;
                Page.content.update();
                return Page.cmd("sitePublish", { "inner_path": this.getPath(this.hub) + "/content.json" }, () => done());
              });
            }
            var c = todo[i++];
            var record = {
              "nonce": this.randNonce(),
              "clock": 1,
              "supersedes": 0,
              "deleted": false,
              "comment_id": c.comment_id,
              "post_uri": c.post_uri,
              "body": c.body,
              "date_added": c.date_added
            };
            if (c.reply_to != null) record["reply_to"] = c.reply_to;
            return Page.cmd("recordSign", [record], (s) => {
              if (isCurrent && !isCurrent()) return;
              if (s && !s.error) signed.push(s);
              return signNext();
            });
          };
          return signNext();
        });
      });
    }

    // Announce a hub in the user's data.json so other users can discover it
    // on the Hubs page. The announce lands on the default hub when the user
    // has a profile there (widest audience), otherwise on the user's active
    // hub. One entry per hub address: announcing again replaces the old one.
    announceHub(hub_address, title, description, cb, isCurrent) {
      if (!PostRemoval.allowed(hub_address)) {
        if (cb) cb({error: PostRemoval.message(PostRemoval.check(hub_address))});
        return;
      }
      if (cb == null) {
        cb = null;
      }
      var target = null;
      var ref, ref1, ref2;
      var default_hubs = ((ref = Page.site_info) != null ? (ref1 = ref.content) != null ? (ref2 = ref1.settings) != null ? ref2.default_hubs : void 0 : void 0 : void 0) || {};
      for (var address in default_hubs) {
        if (PostRemoval.allowed(address) && Page.user_hubs && Page.user_hubs[address]) {
          target = address;
          break;
        }
      }
      if (!target) {
        target = this.hub;
      }
      this.log("Announcing hub", hub_address, "on", target);
      if (!PostRemoval.allowed(target)) { if (cb) cb({error: PostRemoval.message(PostRemoval.check(target))}); return; }
      const stillCurrent = () => {
        if (!isCurrent || isCurrent()) return true;
        if (cb) cb({error: _("The account changed before the hub was announced.")});
        return false;
      };
      const readFailed = () => {
        if (cb) cb({error: _("Could not read your existing profile to announce the hub.")});
      };
      return this.getData(target, (data) => {
        if (!stillCurrent()) return;
        if (!PostRemoval.allowed(hub_address) || !PostRemoval.allowed(target)) {
          if (cb) cb({error: _("The hub is unavailable under the current removal policy.")});
          return;
        }
        if (data.hub_announce == null) data.hub_announce = [];
        if (!Array.isArray(data.hub_announce) ||
            data.hub_announce.some(entry => !entry || typeof entry.address !== "string")) return readFailed();
        var row = {
          "address": hub_address,
          "title": title,
          "description": description || "",
          "date_added": Time.timestamp()
        };
        var replaced = false;
        for (var i = 0; i < data.hub_announce.length; i++) {
          if (data.hub_announce[i].address === hub_address) {
            data.hub_announce[i] = row;
            replaced = true;
          }
        }
        if (!replaced) {
          data.hub_announce.push(row);
        }
        return this.save(data, target, null, cb, stillCurrent);
      }, readFailed);
    }

    checkContentJson(cb, isCurrent) {
      return Page.cmd("fileGet", [this.getPath(this.hub) + "/content.json", false], (res) => {
        if (isCurrent && !isCurrent()) return cb(false);
        let content_json;
        try { content_json = JSON.parse(res); }
        catch { return cb(false); }
        if (!content_json || typeof content_json !== "object" || Array.isArray(content_json)) return cb(false);
        if (content_json.optional) return cb("ok");
        content_json.optional = "(?!avatar).*jpg";
        return Page.cmd("fileWrite", [this.getPath(this.hub) + "/content.json", Text.fileEncode(content_json)], cb);
      });
    }

    fileWrite(file_name, content_base64, cb, isCurrent) {
      return this.checkContentJson((result) => {
        if (result !== "ok") return cb(result);
        if (isCurrent && !isCurrent()) return cb(false);
        return Page.cmd("fileWrite", [this.getPath(this.hub) + "/" + file_name, content_base64], cb);
      }, isCurrent);
    }

    // One-time-ish migration of legacy data.json `post[]` into posts.json.
    // ADDITIVE and per-post idempotent: signs only legacy posts not already in
    // posts.json (keeping their legacy post_id for URL/edit continuity), and
    // NEVER strips data.json.post[] (that LWW write could clobber posts not yet
    // synced). Runs in the background on load; converges as data syncs.
    migratePosts(cb, isCurrent) {
      if (cb == null) cb = null;
      if (isCurrent && !isCurrent()) return;
      var done = () => { if (cb) cb(); };
      return this.getData(this.hub, (data) => {
        if (isCurrent && !isCurrent()) return;
        var legacy = (data && data.post) || [];
        if (!legacy.length) return done();
        return this.getPosts(this.hub, (container) => {
          if (isCurrent && !isCurrent()) return;
          var have = {};
          container.post.forEach((r) => { have[r.post_id] = true; });
          var todo = legacy.filter((p) => !have[p.post_id]);
          if (!todo.length) return done();
          var signed = [];
          var i = 0;
          var signNext = () => {
            if (isCurrent && !isCurrent()) return;
            if (i >= todo.length) {
              // One union-write + one publish for the whole batch.
              var merged = { "record_format": "epix-orset-1", "post": signed };
              if (!signed.length) return done();
              return Page.cmd("fileWrite", [this.getPath(this.hub) + "/posts.json", Text.fileEncode(merged)], () => {
                if (isCurrent && !isCurrent()) return;
                Page.content.update();
                return Page.cmd("sitePublish", { "inner_path": this.getPath(this.hub) + "/content.json" }, () => done());
              });
            }
            var p = todo[i++];
            var record = {
              "post_id": p.post_id,
              "nonce": this.randNonce(),
              "clock": 1,
              "supersedes": 0,
              "deleted": false,
              "body": p.body,
              "date_added": p.date_added
            };
            if (p.meta != null) record["meta"] = p.meta;
            return Page.cmd("recordSign", [record], (s) => {
              if (isCurrent && !isCurrent()) return;
              if (s && !s.error) signed.push(s);
              return signNext();
            });
          };
          return signNext();
        });
      });
    }

    post(body, meta, image_base64, cb, isCurrent) {
      // A new post is a fresh signed record. The node fills in `author` and the
      // derived immutable `post_id`, then signs it; savePost union-merges it
      // into posts.json (never overwriting other posts) and publishes.
      var record = {
        "nonce": this.randNonce(),
        "clock": Date.now(),
        "supersedes": 0,
        "deleted": false,
        "body": body,
        "date_added": Time.timestamp()
      };
      if (meta) {
        record["meta"] = Text.jsonEncode(meta);
      }
      return Page.cmd("recordSign", [record], (signed) => {
        if (!signed || signed.error || signed.post_id == null || (isCurrent && !isCurrent())) {
          if (cb) cb(false);
          return;
        }
        var afterImage = (result) => {
          if (result !== "ok" || (isCurrent && !isCurrent())) {
            if (cb) cb(false);
            return;
          }
          return this.savePost(signed, this.hub, cb, null, isCurrent);
        };
        // The image is keyed by the node-derived post_id.
        if (image_base64) {
          return this.fileWrite(signed.post_id + ".jpg", image_base64, afterImage, isCurrent);
        }
        return afterImage("ok");
      });
    }

    followUser(hub, auth_address, user_name, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("Following", hub, auth_address);
      this.download();
      return this.getData(this.hub, (data) => {
        var follow_row;
        follow_row = {
          "follow_id": data.next_follow_id,
          "hub": hub,
          "auth_address": auth_address,
          "user_name": user_name,
          "date_added": Time.timestamp()
        };
        data.follow.push(follow_row);
        this.followed_users[hub + "/" + auth_address] = true;
        data.next_follow_id += 1;
        this.save(data, this.hub, (res) => {
          if (cb) {
            return cb(res);
          }
        });
        return Page.needSite(hub);
      });
    }

    unfollowUser(hub, auth_address, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("UnFollowing", hub, auth_address);
      delete this.followed_users[hub + "/" + auth_address];
      return this.getData(this.hub, (data) => {
        var follow, follow_index, i, j, len, ref;
        ref = data.follow;
        for (i = j = 0, len = ref.length; j < len; i = ++j) {
          follow = ref[i];
          if (follow.hub === hub && follow.auth_address === auth_address) {
            follow_index = i;
          }
        }
        data.follow.splice(follow_index, 1);
        return this.save(data, this.hub, (res) => {
          if (cb) {
            return cb(res);
          }
        });
      });
    }

    handleFollowClick(e) {
      this.submitting_follow = true;
      if (!this.isFollowed()) {
        Page.user.followUser(this.hub, this.auth_address, this.row.user_name, (res) => {
          this.submitting_follow = false;
          return Page.projector.scheduleRender();
        });
      } else {
        Page.user.unfollowUser(this.hub, this.auth_address, (res) => {
          this.submitting_follow = false;
          return Page.projector.scheduleRender();
        });
      }
      return false;
    }

    download() {
      if (!Page.merged_sites[this.hub]) {
        return Page.cmd("mergerSiteAdd", this.hub, () => {
          return Page.updateSiteInfo();
        });
      }
    }

    handleMuteClick(e) {
      Page.cmd("muteAdd", [this.auth_address, this.row.cert_user_id, "Muted from [page](/" + Page.address + "/?" + Page.history_state.url + ")"]);
      return false;
    }

    // Clicks anywhere on a grid card open the profile. Nested links (follow
    // button, avatar, name) handle themselves; the click still bubbles here,
    // so skip anything that came from an anchor.
    handleCardClick(e) {
      if (e.target && e.target.closest && e.target.closest("a")) {
        return true;
      }
      return Page.navigate(this.getLink());
    }

    // Compact centered card for the Users page grid. list_type is the
    // UserList type ("active", "suggested", ...) the card is rendered in.
    renderGridCard(list_type) {
      if (!PostRemoval.allowed(this.hub)) return null;
      var intro, link, meta, name, title;
      link = this.getLink();
      if (this.isFollowed()) {
        title = _("Unfollow");
      } else {
        title = _("Follow");
      }
      name = this.getDisplayName();
      // The "active" query counts the user's posts from the last 7 days; the
      // other user list queries have no date_added column (json table), so
      // only show Time.since for a real timestamp (follower lists have one).
      if (list_type === "active" && this.row.posts) {
        meta = this.row.posts + " " + _("posts this week");
      } else if (typeof this.row.date_added === "number" && isFinite(this.row.date_added)) {
        meta = Time.since(this.row.date_added);
      } else {
        meta = null;
      }
      intro = this.getDisplayIntro();
      return h("div.user.card.grid", {
        key: this.hub + "/" + this.auth_address,
        classes: {
          followed: this.isFollowed(),
          notseeding: !this.isSeeding()
        },
        onclick: this.handleCardClick
      }, [
        h("a.button.button-follow", {
          href: link,
          onclick: this.handleFollowClick,
          title: title,
          classes: {
            loading: this.submitting_follow
          }
        }, "+"), this.renderAvatar({
          href: link,
          onclick: Page.handleLinkClick
        }, 56), h("a.name.link", {
          href: link,
          onclick: Page.handleLinkClick
        }, name), meta ? h("div.meta", meta) : void 0,
        this.row.followed_by ? h("div.intro.followedby", [
          _("Followed by") + " ", h("a.name.link", {
            href: "?ProfileName/" + this.row.followed_by,
            onclick: Page.handleLinkClick
          }, this.row.followed_by)
        ]) : intro ? h("div.intro", intro) : void 0
      ]);
    }

    renderList(type, list_type) {
      if (!PostRemoval.allowed(this.hub)) return null;
      var followed, link, seeding, title;
      if (type == null) {
        type = "normal";
      }
      if (list_type == null) {
        list_type = null;
      }
      if (type === "grid") {
        return this.renderGridCard(list_type);
      }
      link = this.getLink();
      followed = this.isFollowed();
      seeding = this.isSeeding();
      if (followed) {
        title = _("Unfollow");
      } else {
        title = _("Follow");
      }
      return h("div.user", {
        key: this.hub + "/" + this.auth_address,
        classes: {
          followed: followed,
          notseeding: !seeding
        },
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp
      }, [
        h("a.button.button-follow", {
          href: link,
          onclick: this.handleFollowClick,
          title: title,
          classes: {
            loading: this.submitting_follow
          }
        }, "+"), h("a", {
          href: link,
          onclick: Page.handleLinkClick
        }, this.renderAvatar()), h("div.nameline", [
          h("a.name.link", {
            href: link,
            onclick: Page.handleLinkClick
          }, this.getDisplayName())
        ]), this.row.followed_by ? h("div.intro.followedby", [
          _("Followed by") + " ", h("a.name.link", {
            href: "?ProfileName/" + this.row.followed_by,
            onclick: Page.handleLinkClick
          }, this.row.followed_by)
        ]) : h("div.intro", this.getDisplayIntro())
      ]);
    }

    resolveXidName(name, cb) {
      if (cb == null) {
        cb = null;
      }
      return Page.cmd("xidResolveName", [name], (result) => {
        if (result != null ? result.address : void 0) {
          return typeof cb === "function" ? cb(result.address) : void 0;
        } else {
          return typeof cb === "function" ? cb(false) : void 0;
        }
      });
    }

    resolveMyXidName(cb) {
      if (cb == null) {
        cb = null;
      }
      if (!this.auth_address) {
        if (typeof cb === "function") {
          cb(false);
        }
        return;
      }
      return Page.cmd("xidResolve", [this.auth_address], (result) => {
        if (result != null ? result.name : void 0) {
          return typeof cb === "function" ? cb(result.name) : void 0;
        } else {
          return typeof cb === "function" ? cb(false) : void 0;
        }
      });
    }

    triggerCertXid() {
      Page.cmd("certXid", {}, (res) => {
        return this.log("certXid result", res);
      });
      return false;
    }
  }

  Object.assign(User.prototype, LogMixin);
  window.User = User;

})();
