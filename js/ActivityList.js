(function() {

  class ActivityList {
    constructor() {
      this.handleRetryClick = this.handleRetryClick.bind(this);
      this.handleMoreClick = this.handleMoreClick.bind(this);
      this.renderActivity = this.renderActivity.bind(this);
      this.render = this.render.bind(this);
      this.update = this.update.bind(this);
      this.activities = null;
      this.directories = [];
      // Main feed list (set by ContentFeed): honors the feed hub filter.
      // The profile page's list keeps it false and stays unfiltered.
      this.is_feed = false;
      this.need_update = true;
      this.limit = 10;
      this.found = 0;
      this.loading = true;
      this.update_timer = null;
      this.noanim = false;
      this.content_key = null;
      this.content_scope = null;
      this.query_rows = null;
      this.query_failed = false;
    }

    // Include the reply target and body, even when a replacement comment
    // has the same timestamp or an edit keeps the same number of characters.
    getContentKey(row_groups) {
      return JSON.stringify(row_groups);
    }

    // The feed's hub filter, or null. Same validation as PostList.getFeedHub:
    // bound as a query param, address shape checked, must still be seeded.
    getFeedHub() {
      if (!this.is_feed) {
        return null;
      }
      var ref, ref1;
      var feed_hub = (ref = Page.local_storage) != null ? ((ref1 = ref.settings) != null ? ref1.feed_hub : void 0) : void 0;
      if (!feed_hub || !/^epix1[a-z0-9]+$/.test(feed_hub)) {
        return null;
      }
      if (!Page.merged_sites || !Page.merged_sites[feed_hub] || !PostRemoval.allowed(feed_hub)) {
        return null;
      }
      return feed_hub;
    }

    queryActivities(cb) {
      if (this.query_rows) this.query_rows.cancel();
      this.query_failed = false;
      const queries = this.query_rows = new QueryRows(() => {
        this.query_failed = true;
        Page.projector.scheduleRender();
      });
      var where;
      if (this.directories === "all") {
        where = "WHERE date_added > " + (Time.timestamp() - 60 * 60 * 24 * 2) + " AND date_added < " + (Time.timestamp() + 120) + " ";
      } else {
        where = "WHERE json.directory IN " + Text.sqlIn(this.directories) + " AND date_added < " + (Time.timestamp() + 120) + " ";
      }
      var feed_hub = this.getFeedHub();
      const scope = JSON.stringify([this.directories, feed_hub]);
      if (scope !== this.content_scope) {
        this.content_scope = scope;
        this.activities = null;
        this.content_key = null;
        this.found = 0;
      }
      if (feed_hub) {
        where += "AND json.site = :feed_hub ";
      }
      where += "AND " + PostRemoval.sqlScope("json.site") + " ";
      var query = "SELECT\n 'comment' AS type, json.*,\n json.site || '/' || post_uri AS subject, body, date_added, comment.comment_id AS comment_id,\n NULL AS subject_auth_address, NULL AS subject_hub, NULL AS subject_user_name\nFROM\n json\nLEFT JOIN comment USING (json_id)\n " + where + "\n\nUNION ALL\n\nSELECT\n 'post_like' AS type, json.*,\n json.site || '/' || post_uri AS subject, '' AS body, date_added, NULL AS comment_id,\n NULL AS subject_auth_address, NULL AS subject_hub, NULL AS subject_user_name\nFROM\n json\nLEFT JOIN post_like USING (json_id)\n " + where;
      if (this.directories !== "all") {
        query += "UNION ALL\n\nSELECT\n 'follow' AS type, json.*,\n follow.hub || '/' || follow.auth_address AS subject, '' AS body, date_added, NULL AS comment_id,\n follow.auth_address AS subject_auth_address, follow.hub AS subject_hub, follow.user_name AS subject_user_name\nFROM\n json\nLEFT JOIN follow USING (json_id)\n " + where;
      }
      query += "\nORDER BY date_added DESC\nLIMIT " + (this.limit + 1);
      var params = {};
      if (feed_hub) {
        params.feed_hub = feed_hub;
      }
      this.logStart("Update");
      queries.run([query, params], (rows) => {
        var directories = [];
        rows = rows.filter(function(row) { return row.subject; });
        var all_addresses = [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          row.auth_address = row.directory.replace("data/users/", "");
          // The subject URI identifies the hub containing the post (or the
          // followed profile). Profile metadata can be absent or name a
          // different preferred hub, so it must not replace this target.
          row.subject_hub = row.subject.split("/")[0];
          var subject_address = row.subject.replace(/_.*/, "").replace(/.*\//, "");
          row.post_id = row.subject.replace(/.*_/, "").replace(/.*\//, "");
          row.subject_address = subject_address;
          var directory = "data/users/" + subject_address;
          if (directories.indexOf(directory) < 0) directories.push(directory);
          if (row.auth_address) all_addresses.push(row.auth_address);
          if (subject_address) all_addresses.push(subject_address);
        }
        queries.run(["SELECT * FROM json WHERE ?", { directory: directories }], (subject_rows) => {
          var subject_db = {};
          for (var j = 0; j < subject_rows.length; j++) {
            var subject_row = subject_rows[j];
            subject_row.auth_address = subject_row.directory.replace("data/users/", "");
            subject_db[subject_row.site + "/" + subject_row.auth_address] = subject_row;
          }
          for (var k = 0; k < rows.length; k++) {
            var row = rows[k];
            row.subject = Object.assign({}, subject_db[row.subject_hub + "/" + row.subject_address], {
              auth_address: row.subject_address,
              hub: row.subject_hub
            });
            if (row.subject.user_name == null) row.subject.user_name = row.subject_user_name;
          }
          var last_row = null;
          var row_group = [];
          var row_groups = [];
          for (var l = 0; l < rows.length; l++) {
            var row = rows[l];
            if (!last_row || (row.auth_address === (last_row != null ? last_row.auth_address : void 0) && row.type === (last_row != null ? last_row.type : void 0) && (row.type === "post_like" || row.type === "follow"))) {
              row_group.push(row);
            } else {
              row_groups.push(row_group);
              row_group = [row];
            }
            last_row = row;
          }
          if (row_group.length) row_groups.push(row_group);
          Page.resolveXidProfiles(all_addresses, () => {
            if (queries.cancelled) return;
            this.found = rows.length;
            this.logEnd("Update");
            cb(row_groups);
          });
        });
      });
    }

    handleRetryClick() {
      this.update(0);
      return false;
    }

    handleMoreClick() {
      this.limit += 20;
      this.update(0);
      return false;
    }

    renderActivity(activity_group) {
      activity_group = activity_group.filter((item) => PostRemoval.allowedRow(item) && PostRemoval.allowedRow(item.subject));
      if (!activity_group.length) return [];
      var back = [];
      var now = Time.timestamp();
      var activity = activity_group[0];
      var ref;
      if (!activity.subject.user_name && !((ref = Page.xid_profiles[activity.subject.auth_address]) != null ? ref.name : void 0)) {
        return back;
      }
      var activity_user_link = "?Profile/" + activity.site + "/" + activity.auth_address + "/" + (activity.cert_user_id || '');
      var subject_user_link = "?Profile/" + activity.subject.hub + "/" + activity.subject.auth_address + "/" + (activity.subject.cert_user_id || '');
      var subject_post_link = "?Post/" + activity.subject.hub + "/" + activity.subject.auth_address + "/" + activity.post_id;
      var activity_display_name = Page.getXidDisplayName(activity.auth_address, activity.user_name);
      var subject_display_name = Page.getXidDisplayName(activity.subject.auth_address, activity.subject.user_name);
      var body;
      if (activity.type === "post_like") {
        body = [
          h("a.link", { href: activity_user_link, onclick: Page.handleLinkClick }, activity_display_name),
          " " + _("liked") + " ",
          h("a.link", { href: subject_user_link, onclick: Page.handleLinkClick }, subject_display_name),
          "'s ",
          h("a.link", { href: subject_post_link, onclick: Page.handleLinkClick }, _("post", "like post"))
        ];
        if (activity_group.length > 1) {
          var more_items = activity_group.slice(1, 11);
          for (var i = 0; i < more_items.length; i++) {
            var activity_more = more_items[i];
            var s_user_link = "?Profile/" + activity_more.subject.hub + "/" + activity_more.subject.auth_address + "/" + (activity_more.subject.cert_user_id || '');
            var s_post_link = "?Post/" + activity_more.subject.hub + "/" + activity_more.subject.auth_address + "/" + activity_more.post_id;
            body.push(", ");
            body.push(h("a.link", { href: s_user_link, onclick: Page.handleLinkClick }, Page.getXidDisplayName(activity_more.subject.auth_address, activity_more.subject.user_name)));
            body.push("'s ");
            body.push(h("a.link", { href: s_post_link, onclick: Page.handleLinkClick }, _("post", "like post")));
          }
        }
      } else if (activity.type === "comment") {
        // The post belongs to the subject. The reply URI uses the comment
        // author's directory and app-level id, just like Post.getCommentUri.
        const has_id = activity.comment_id != null && /^\d+$/.test(activity.comment_id);
        const target = has_id ? subject_post_link + "/" + activity.auth_address + "_" + activity.comment_id : subject_post_link;
        const text = typeof activity.body === "string" ? activity.body.trim() : "";
        const snippet = text.length > 100 ? text.slice(0, 100) + "…" : text;
        body = [
          h("a.link", { href: activity_user_link, onclick: Page.handleLinkClick }, activity_display_name),
          " " + _("commented on") + " ",
          h("a.link", { href: subject_user_link, onclick: Page.handleLinkClick }, subject_display_name),
          "'s ",
          h("a.link", { href: subject_post_link, onclick: Page.handleLinkClick }, _("post", "comment post")),
          ": ",
          h("a.link.activity-reply", { href: target, onclick: Page.handleLinkClick },
            snippet || (has_id ? _("View reply") : _("View post")))
        ];
      } else if (activity.type === "follow") {
        body = [
          h("a.link", { href: activity_user_link, onclick: Page.handleLinkClick }, activity_display_name),
          " " + _("started following") + " ",
          h("a.link", { href: subject_user_link, onclick: Page.handleLinkClick }, subject_display_name)
        ];
        if (activity_group.length > 1) {
          var more_items = activity_group.slice(1, 11);
          for (var j = 0; j < more_items.length; j++) {
            var activity_more = more_items[j];
            var s_user_link = "?Profile/" + activity_more.subject.hub + "/" + activity_more.subject.auth_address + "/" + (activity_more.subject.cert_user_id || '');
            body.push(", ");
            body.push(h("a.link", { href: s_user_link, onclick: Page.handleLinkClick }, Page.getXidDisplayName(activity_more.subject.auth_address, activity_more.subject.user_name)));
          }
        }
      } else {
        body = activity.body;
      }
      var title;
      if (activity.body) {
        title = Time.since(activity.date_added) + " - " + (activity.body.length > 500 ? activity.body.slice(0, 501) + "..." : activity.body);
      } else {
        title = Time.since(activity.date_added);
      }
      var icon;
      if (activity.type === "post_like") {
        icon = "icon-heart.icon-heart-filled";
      } else if (activity.type === "comment") {
        icon = "icon-comment";
      } else if (activity.type === "follow") {
        icon = "icon-users";
      } else {
        icon = "icon-home";
      }
      back.push(h("div.activity", {
        key: JSON.stringify([activity.type, activity.site, activity.auth_address, activity.date_added,
          activity.subject.hub, activity.subject.auth_address, activity.post_id, activity.comment_id, activity_group.length]),
        title: title,
        classes: { latest: now - activity.date_added < 600 },
        animate_noanim: this.noanim,
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp
      }, [
        h("div.activity-icon." + icon),
        h("div.body", body),
        h("div.activity-time", Time.since(activity.date_added))
      ]));
      return back;
    }

    render() {
      if (this.need_update) {
        this.need_update = false;
        this.queryActivities((res) => {
          var content_key = this.getContentKey(res);
          if (this.activities !== null && content_key === this.content_key) {
            return;
          }
          this.content_key = content_key;
          this.activities = res;
          Page.projector.scheduleRender();
        });
      }
      const error = this.query_failed ? h("div.error", [
        _("Could not update activity. "),
        h("a.link", { href: "#Retry", onclick: this.handleRetryClick }, _("Retry"))
      ]) : null;
      if (this.activities === null) return error;
      return h("div.activity-list", [
        error,
        this.activities.length > 0 ? h("h2", {
          enterAnimation: Animation.slideDown,
          exitAnimation: Animation.slideUp
        }, _("Activity feed")) : void 0,
        h("div.items", [
          h("div.bg-line"),
          this.activities.slice(0, this.limit).map(this.renderActivity)
        ]),
        this.found > this.limit ? h("a.more.small", {
          href: "#More", onclick: this.handleMoreClick,
          enterAnimation: Animation.slideDown, exitAnimation: Animation.slideUp
        }, _("Show more...")) : void 0
      ]);
    }

    update(delay) {
      if (delay == null) delay = 600;
      if (this.query_rows) this.query_rows.cancel();
      clearInterval(this.update_timer);
      if (!this.need_update) {
        this.update_timer = setTimeout(() => {
          this.need_update = true;
          Page.projector.scheduleRender();
        }, delay);
      }
    }
  }

  Object.assign(ActivityList.prototype, LogMixin);
  window.ActivityList = ActivityList;

})();
