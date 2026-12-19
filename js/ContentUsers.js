(function() {

  class ContentUsers {
    constructor() {
      this.update = this.update.bind(this);
      this.render = this.render.bind(this);
      this.handleSearchInput = this.handleSearchInput.bind(this);
      this.handleRecentMoreClick = this.handleRecentMoreClick.bind(this);
      this.handleSuggestedMoreClick = this.handleSuggestedMoreClick.bind(this);
      this.user_list_suggested = new UserList("suggested");
      this.user_list_suggested.limit = 9;
      // "Most active" is a weekly top list: capped, no paging
      this.user_list_active = new UserList("active");
      this.user_list_active.limit = 12;
      this.user_list_recent = new UserList("recent");
      this.user_list_recent.limit = 24;
      this.loaded = true;
      this.need_update = true;
      this.search = "";
      this.num_users_total = null;
      this.count_query = null;
    }

    handleSuggestedMoreClick() {
      return this.showMore(this.user_list_suggested, 9);
    }

    handleRecentMoreClick() {
      return this.showMore(this.user_list_recent, 24);
    }

    showMore(list, amount) {
      if (list.loading || list.need_update || !list.has_more) return false;
      list.limit += amount;
      list.need_update = true;
      Page.projector.scheduleRender();
      return false;
    }

    handleSearchInput(e) {
      this.search = e.target.value;
      const recent = this.user_list_recent;
      const term = this.search.trim();
      if (term === recent.search) return;
      recent.search = term;
      recent.limit = 24;
      recent.need_update = true;
      Page.projector.scheduleRender();
    }

    updateCount() {
      // A zero count is a normal result while the first hub is downloading.
      // Refresh only on a page update, never on the render the count triggers.
      if (this.count_query) this.count_query.cancel();
      this.count_query = new QueryRows(() => {});
      this.count_query.run("SELECT COUNT(DISTINCT directory) AS num FROM json WHERE file_name = 'data.json' AND directory LIKE 'data/users/%' AND " + PostRemoval.sqlScope("json.site"), (rows) => {
        const count = rows[0] && rows[0].num;
        if (!Number.isSafeInteger(count) || count < 0 || count === this.num_users_total) return;
        this.num_users_total = count;
        Page.projector.scheduleRender();
      });
    }

    renderMore(list, handler) {
      if (!list.has_more || list.query_failed) return;
      if (list.loading) return h("span.more", {key: list.type, role: "status"}, _("Loading..."));
      return h("a.more." + list.type, {href: "#", onclick: handler}, _("Show more..."));
    }

    render() {
      if (this.loaded && !Page.on_loaded.resolved) {
        Page.on_loaded.resolve();
      }
      if (this.need_update) {
        this.need_update = false;
        this.updateCount();
        this.user_list_recent.need_update = true;
        this.user_list_active.need_update = true;
        this.user_list_suggested.need_update = true;
      }
      const recent = this.user_list_recent;
      const searching = !!recent.search;
      const suggestions = !searching && this.user_list_suggested.render("grid");
      const results = recent.render("grid");
      return h("div#Content.center.content-users", [
        h("input.text.big.search", {
          type: "search",
          placeholder: _("Search in users..."),
          "aria-label": _("Search in users..."),
          value: this.search,
          oninput: this.handleSearchInput
        }), !searching ? [
          this.user_list_suggested.users.length > 0 ? h("h2.suggested", _("Suggested users")) : void 0,
          suggestions,
          this.renderMore(this.user_list_suggested, this.handleSuggestedMoreClick),
          this.user_list_active.users.length > 0 ? h("h2.active", _("Most active")) : void 0,
          this.user_list_active.render("grid"),
          recent.users.length > 0 ? h("h2.recent", _("New users in Epix Post")) : void 0
        ] : void 0,
        results,
        this.renderMore(recent, this.handleRecentMoreClick),
        searching && !recent.users.length && !recent.query_failed ? h("p", {role: "status"},
          recent.loading ? _("Searching...") : _("No matching users.")) : void 0,
        !searching && recent.users.length && this.num_users_total != null ? h("h5", {
          style: "text-align: center"
        }, _("Total:") + " " + this.num_users_total + " " + _("registered users")) : void 0
      ]);
    }

    update() {
      this.need_update = true;
      return Page.projector.scheduleRender();
    }
  }

  Object.assign(ContentUsers.prototype, LogMixin);
  window.ContentUsers = ContentUsers;

})();
