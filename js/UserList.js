(function() {

  class UserList {
    constructor(type) {
      this.type = type != null ? type : "new";
      this.render = this.render.bind(this);
      this.handleRetryClick = this.handleRetryClick.bind(this);
      this.item_list = new ItemList(User, "key");
      this.users = this.item_list.items;
      this.need_update = true;
      this.limit = 5;
      this.followed_by = null;
      this.search = "";
      this.loading = false;
      this.has_more = false;
      this.query_failed = false;
      this.query_rows = null;
      this.scope = null;
    }

    handleRetryClick() {
      this.need_update = true;
      Page.projector.scheduleRender();
      return false;
    }

    update() {
      this.need_update = false;
      if (this.query_rows) this.query_rows.cancel();
      clearTimeout(this.search_timer);
      this.query_failed = false;
      const followed = this.followed_by && this.followed_by.row;
      const owner = this.suggestion_owner = this.type === "suggested" ? Page.user.auth_address : null;
      const scope = JSON.stringify([this.search, owner, followed && followed.json_id]);
      const changed = this.scope !== scope;
      if (changed) {
        this.scope = scope;
        this.item_list.sync([]);
        this.has_more = false;
      }
      let query;
      const params = {};
      const sources = PostRemoval.sqlScope("json.site");
      if (this.followed_by) {
        if (!followed || followed.json_id == null) {
          this.loading = false;
          return;
        }
        params.profile_id = followed.json_id;
        query = "SELECT follow.*, json.cert_user_id AS json_cert_user_id, json.directory AS json_directory, json.site AS json_site, json.avatar AS avatar " +
          "FROM follow JOIN json ON (json.directory = 'data/users/' || follow.auth_address AND json.file_name = 'data.json' AND json.site = follow.hub) " +
          "WHERE follow.json_id = :profile_id AND " + sources + " AND follow.date_added < " + (Time.timestamp() + 120) +
          " ORDER BY follow.date_added DESC";
      } else if (this.type === "suggested") {
        const addresses = Object.keys(Page.user.followed_users || {}).map(key => key.replace(/.*\//, ""));
        if (!addresses.length) {
          this.item_list.sync([]);
          this.has_more = this.loading = false;
          return;
        }
        params.directories = addresses.map(address => "data/users/" + address);
        params.excluded = owner ? addresses.concat(owner) : addresses;
        query = "SELECT COUNT(DISTINCT json.directory) AS num, GROUP_CONCAT(DISTINCT json.user_name) AS followed_by, follow.*, json_suggested.avatar " +
          "FROM follow JOIN json USING (json_id) " +
          "LEFT JOIN json AS json_suggested ON (json_suggested.directory = 'data/users/' || follow.auth_address AND json_suggested.site = follow.hub AND json_suggested.file_name = 'data.json') " +
          "WHERE " + sources + " AND json.directory IN :directories AND follow.auth_address NOT IN :excluded " +
          "AND follow.date_added < " + (Time.timestamp() + 120) +
          " GROUP BY follow.auth_address ORDER BY num DESC, follow.auth_address";
      } else if (this.type === "active") {
        query = "SELECT json.*, COUNT(*) AS posts FROM post JOIN json USING (json_id) " +
          "WHERE " + sources + " AND post.date_added > " + (Time.timestamp() - 60 * 60 * 24 * 7) +
          " AND post.date_added < " + (Time.timestamp() + 120) +
          " GROUP BY json.json_id ORDER BY posts DESC, json.json_id DESC";
      } else {
        query = "SELECT json.* FROM json WHERE json.file_name = 'data.json' AND json.directory LIKE 'data/users/%' AND " + sources;
        if (this.search) {
          query += " AND (json.user_name LIKE :search_like OR json.cert_user_id LIKE :search_like OR SUBSTR(json.directory, 12) LIKE :search_like)";
          params.search_like = "%" + this.search + "%";
        }
        query += " ORDER BY json.json_id DESC";
      }
      this.loading = true;
      const limit = this.limit;
      query += " LIMIT " + (limit + 1);
      const queries = this.query_rows = new QueryRows(() => {
        this.loading = false;
        this.query_failed = true;
        Page.projector.scheduleRender();
      });
      const current = () => !queries.cancelled && !this.need_update && (this.type !== "suggested" || owner === Page.user.auth_address);
      const run = () => queries.run([query, params], (rows) => {
        if (!current()) return;
        const users = new Map();
        const displayed = new Set();
        for (const row of rows.slice(0, limit)) {
          if (!row || typeof row !== "object") continue;
          const directory = row.json_directory || row.directory;
          if (typeof directory === "string" && directory.startsWith("data/users/")) {
            row.auth_address = directory.slice("data/users/".length);
          }
          if (row.json_cert_user_id) row.cert_user_id = row.json_cert_user_id;
          row.hub = row.hub || row.json_site || row.site;
          if (typeof row.auth_address !== "string" || !row.auth_address || typeof row.hub !== "string" || !PostRemoval.allowed(row.hub)) continue;
          row.key = row.hub + "/" + row.auth_address;
          if (users.has(row.key)) continue;
          if (typeof row.followed_by === "string") {
            row.followed_by = row.followed_by.split(",").find(name => !displayed.has(name));
            displayed.add(row.followed_by);
          }
          users.set(row.key, row);
        }
        const user_rows = Array.from(users.values());
        Page.resolveXidProfiles(user_rows.map(row => row.auth_address), () => {
          if (!current()) return;
          this.item_list.sync(user_rows);
          this.has_more = rows.length > limit;
          this.loading = false;
          Page.projector.scheduleRender();
        });
      });
      // Only delay typed searches. Clearing the input immediately restores
      // the directory, and a newer query cancels both retries and enrichment.
      if (this.search && changed) this.search_timer = setTimeout(run, this.search.length < 3 ? 400 : 200);
      else run();
    }

    render(type) {
      if (type == null) type = "normal";
      if (this.need_update || (this.type === "suggested" && this.suggestion_owner !== Page.user.auth_address)) this.update();
      const error = this.query_failed ? h("div.error", {key: "users-error-" + this.type, role: "status"}, [
        _("Could not update users. "), h("a.link", {href: "#Retry", onclick: this.handleRetryClick}, _("Retry"))
      ]) : null;
      if (!this.users.length) return error;
      const classname = type === "grid" ? ".grid" : type;
      return h("div.UserList.users" + classname + "." + this.type, {
        afterCreate: Animation.show
      }, [error, this.users.map((user) => user.renderList(type, this.type))]);
    }
  }

  Object.assign(UserList.prototype, LogMixin);
  window.UserList = UserList;

})();
