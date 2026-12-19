(function() {

  class PostList {
    constructor() {
      this.handleRetryClick = this.handleRetryClick.bind(this);
      this.queryComments = this.queryComments.bind(this);
      this.queryLikes = this.queryLikes.bind(this);
      this.update = this.update.bind(this);
      this.getContentKey = this.getContentKey.bind(this);
      this.handleMoreClick = this.handleMoreClick.bind(this);
      this.addScrollwatcher = this.addScrollwatcher.bind(this);
      this.storeMoreTag = this.storeMoreTag.bind(this);
      this.render = this.render.bind(this);
      this.item_list = new ItemList(Post, "key");
      this.posts = this.item_list.items;
      this.need_update = true;
      this.directories = [];
      // Main feed list (set by ContentFeed): honors the feed hub filter.
      // Profile/thread lists ignore that setting; threads set filter_hub.
      this.is_feed = false;
      this.loaded = false;
      this.hide_empty = false;
      this.filter_post_ids = null;
      this.filter_hub = null;
      this.limit = 10;
      // Skip enter/exit animations on background sync refreshes
      this.noanim = false;
      // Thread view (ContentThread): render posts with the full reply tree;
      // focus_uri selects the comment whose ancestors/replies get shown
      this.thread_mode = false;
      this.focus_uri = null;
      this.content_key = null;
      this.content_scope = null;
      this.query_rows = null;
      this.query_failed = false;
    }

    queryComments(queries, post_uris, cb) {
      var query = "SELECT post_uri, comment.body, comment.date_added, comment.comment_id, comment.reply_to, json.cert_auth_type, json.cert_user_id, json.user_name, json.hub, json.directory, json.site FROM comment LEFT JOIN json USING (json_id) WHERE ? AND date_added < " + (Time.timestamp() + 120) + " ORDER BY date_added DESC";
      queries.run([query, { post_uri: post_uris }], cb);
    }

    // Like counts for a set of comments, keyed by comment_uri
    // (<user directory>_<comment_id>), the same uri reply_to and permalinks
    // use. Tombstoned (unliked) records never reach the table, so a plain
    // COUNT is the live total.
    queryCommentLikes(queries, comment_uris, cb) {
      if (!comment_uris.length) {
        return cb([]);
      }
      var query = "SELECT comment_uri, COUNT(*) AS likes FROM comment_like WHERE ? GROUP BY comment_uri";
      queries.run([query, { comment_uri: comment_uris }], cb, "comment_like");
    }

    queryLikes(queries, post_uris, cb) {
      var query = "SELECT post_uri, COUNT(*) AS likes FROM post_like WHERE ? GROUP BY post_uri";
      queries.run([query, { post_uri: post_uris }], cb);
    }

    // Keep identical refreshes cheap without discarding equal-length edits.
    getContentKey(rows) {
      return JSON.stringify(rows);
    }

    // The thread's explicit hub or the main feed's selected hub. The value
    // is bound as a query param and strictly validated (address shape +
    // still seeded) before it gets near the SQL.
    getFeedHub() {
      var ref, ref1;
      var feed_hub = this.filter_hub;
      if (!feed_hub) {
        if (!this.is_feed) return null;
        feed_hub = (ref = Page.local_storage) != null ? ((ref1 = ref.settings) != null ? ref1.feed_hub : void 0) : void 0;
      }
      if (!feed_hub || !/^epix1[a-z0-9]+$/.test(feed_hub)) {
        return null;
      }
      if (!Page.merged_sites || !Page.merged_sites[feed_hub] || !PostRemoval.allowed(feed_hub)) {
        return null;
      }
      return feed_hub;
    }

    update() {
      this.need_update = false;
      if (this.query_rows) this.query_rows.cancel();
      this.query_failed = false;
      const queries = this.query_rows = new QueryRows(() => {
        this.query_failed = true;
        if (!this.loaded && !Page.on_loaded.resolved) {
          Page.setLoadingProgress(75, _("Could not load the feed. Retry loading."));
          const retry = document.getElementById("loading-retry");
          if (retry) retry.hidden = false;
        }
        Page.projector.scheduleRender();
      });
      var param = {};
      var where;
      if (this.directories === "all") {
        where = "WHERE post_id IS NOT NULL AND post.date_added < " + (Time.timestamp() + 120) + " ";
      } else {
        where = "WHERE directory IN " + Text.sqlIn(this.directories) + " AND post_id IS NOT NULL AND post.date_added < " + (Time.timestamp() + 120) + " ";
      }
      if (this.filter_post_ids) {
        where += "AND post_id IN " + Text.sqlIn(this.filter_post_ids) + " ";
      }
      var feed_hub = this.getFeedHub();
      const scope = JSON.stringify([this.directories, this.filter_post_ids, feed_hub]);
      if (scope !== this.content_scope) {
        this.content_scope = scope;
        this.item_list.sync([]);
        this.content_key = null;
        this.loaded = false;
        this.has_more = false;
      }
      if (feed_hub) {
        where += "AND json.site = :feed_hub ";
        param.feed_hub = feed_hub;
      }
      where += "AND " + PostRemoval.sqlScope("json.site") + " ";
      var query = "SELECT * FROM post LEFT JOIN json ON (post.json_id = json.json_id) " + where + " ORDER BY date_added DESC LIMIT " + (this.limit + 1);
      this.logStart("Update");
      queries.run([query, param], (rows) => {
        // A post served by several hubs renders once per hub on purpose:
        // hubs are separate communities (each row's key includes the site).
        // Only use the extra row to decide whether to show the More link.
        const has_more = rows.length > this.limit;
        if (has_more) rows = rows.slice(0, this.limit);
        var post_uris = [];
        var all_addresses = [];
        for (var j = 0; j < rows.length; j++) {
          var row = rows[j];
          row["key"] = row["site"] + "-" + row["directory"].replace("data/users/", "") + "_" + row["post_id"];
          row["post_uri"] = row["directory"].replace("data/users/", "") + "_" + row["post_id"];
          // Keep key order stable whichever enrichment query finishes first.
          row.comments = undefined;
          row.likes = 0;
          post_uris.push(row["post_uri"]);
          var addr = row["directory"].replace("data/users/", "");
          if (addr) all_addresses.push(addr);
        }
        var p_comments = new Deferred();
        var p_likes = new Deferred();
        this.queryComments(queries, post_uris, (comment_rows) => {
          var comment_db = {};
          var comment_uris = [];
          for (var k = 0; k < comment_rows.length; k++) {
            var comment_row = comment_rows[k];
            var ckey = comment_row.site + "/" + comment_row.post_uri;
            if (comment_db[ckey] == null) comment_db[ckey] = [];
            comment_db[ckey].push(comment_row);
            var c_addr = comment_row.directory != null ? comment_row.directory.replace("data/users/", "") : void 0;
            if (c_addr) all_addresses.push(c_addr);
            if (c_addr) comment_uris.push(c_addr + "_" + comment_row.comment_id);
          }
          // Counts come in one query for every comment on the page, not one
          // per comment, so a busy thread is still a single round trip.
          this.queryCommentLikes(queries, comment_uris, (like_rows) => {
            var clike_db = {};
            for (var m = 0; m < like_rows.length; m++) {
              clike_db[like_rows[m]["comment_uri"]] = like_rows[m]["likes"];
            }
            for (var n = 0; n < comment_rows.length; n++) {
              var cr = comment_rows[n];
              var cdir = cr.directory != null ? cr.directory.replace("data/users/", "") : "";
              cr["likes"] = clike_db[cdir + "_" + cr.comment_id] || 0;
            }
            for (var l = 0; l < rows.length; l++) {
              var row = rows[l];
              row["comments"] = comment_db[row.site + "/" + row.post_uri];
              var ref1;
              if (((ref1 = this.filter_post_ids) != null ? ref1.length : void 0) === 1 && String(row.post_id) === String(this.filter_post_ids[0])) {
                row.selected = true;
              }
            }
            p_comments.resolve();
          });
        });
        this.queryLikes(queries, post_uris, (like_rows) => {
          var like_db = {};
          for (var k = 0; k < like_rows.length; k++) {
            like_db[like_rows[k]["post_uri"]] = like_rows[k]["likes"];
          }
          for (var l = 0; l < rows.length; l++) {
            rows[l]["likes"] = like_db[rows[l]["post_uri"]];
          }
          p_likes.resolve();
        });
        Deferred.join(p_comments, p_likes).then(() => {
          var content_key = this.getContentKey(rows);
          if (this.loaded && content_key === this.content_key) {
            if (this.has_more !== has_more) {
              this.has_more = has_more;
              Page.projector.scheduleRender();
              if (has_more) this.addScrollwatcher();
            }
            this.logEnd("Update (unchanged)");
            return;
          }
          Page.resolveXidProfiles(all_addresses, () => {
            if (queries.cancelled) return;
            this.content_key = content_key;
            this.has_more = has_more;
            this.item_list.sync(rows);
            this.loaded = true;
            this.logEnd("Update");
            Page.projector.scheduleRender();
            if (this.has_more) this.addScrollwatcher();
          });
        });
      });
    }

    handleRetryClick() {
      this.update();
      Page.projector.scheduleRender();
      return false;
    }

    handleMoreClick() {
      this.limit += 10;
      this.update();
      return false;
    }

    addScrollwatcher() {
      setTimeout(() => {
        for (var i = 0; i < Page.scrollwatcher.items.length; i++) {
          if (Page.scrollwatcher.items[i][1] === this.tag_more) {
            Page.scrollwatcher.items.splice(i, 1);
            break;
          }
        }
        Page.scrollwatcher.add(this.tag_more, (tag) => {
          if (tag.getBoundingClientRect().top === 0) return;
          this.limit += 10;
          this.need_update = true;
          Page.projector.scheduleRender();
        });
      }, 2000);
    }

    storeMoreTag(elem) { this.tag_more = elem; }

    render() {
      // Post rows read these off the shared ItemList (their item_list ref)
      this.item_list.noanim = this.noanim;
      this.item_list.thread_mode = this.thread_mode;
      this.item_list.focus_uri = this.focus_uri;
      if (this.need_update) this.update();
      const error = this.query_failed ? h("div.error", [
        _("Could not update the feed. "),
        h("a.link", { href: "#Retry", onclick: this.handleRetryClick }, _("Retry"))
      ]) : null;
      if (!this.posts.length) {
        if (error) return error;
        if (!this.loaded || this.hide_empty) {
          return null;
        } else {
          return h("div.post-list", [
            h("div.post-list-empty", {
              enterAnimation: Animation.slideDown, exitAnimation: Animation.slideUp
            }, [h("h2", _("No posts yet")), h("a", { href: "?Users", onclick: Page.handleLinkClick }, _("Let's follow some users!"))])
          ]);
        }
      }
      return [
        error,
        h("div.post-list", this.posts.slice(0, this.limit).map((post) => {
          try { return post.render(); } catch (err) {
            Debug.formatException(err);
            return h("div.error", { key: post.row.key }, [_("Post render error:") + " " + err.message]);
          }
        })),
        this.has_more ? h("a.more.small", {
          href: "#More", onclick: this.handleMoreClick,
          enterAnimation: Animation.slideDown, exitAnimation: Animation.slideUp,
          afterCreate: this.storeMoreTag
        }, _("Show more posts...")) : void 0
      ];
    }
  }

  Object.assign(PostList.prototype, LogMixin);
  window.PostList = PostList;

})();
