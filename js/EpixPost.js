(function() {

  var EpixFrame = window.EpixFrame;

  window.h = maquette.h;

  class EpixPost extends EpixFrame {
    constructor() {
      super();
      this.signSiteContent = this.signSiteContent.bind(this);
      this.autoCreateXidProfile = this.autoCreateXidProfile.bind(this);
      this.checkUser = this.checkUser.bind(this);
      this.getXidDisplayBio = this.getXidDisplayBio.bind(this);
      this.getXidDisplayAvatar = this.getXidDisplayAvatar.bind(this);
      this.getXidDisplayName = this.getXidDisplayName.bind(this);
      this.getHubTitle = this.getHubTitle.bind(this);
      this.resolveXidProfiles = this.resolveXidProfiles.bind(this);
      this.needSite = this.needSite.bind(this);
      this.noteHubProgress = this.noteHubProgress.bind(this);
      this.hubSyncActive = this.hubSyncActive.bind(this);
      this.requestMergerPermission = this.requestMergerPermission.bind(this);
      this.updateSiteInfo = this.updateSiteInfo.bind(this);
      this.updateContentNoanim = this.updateContentNoanim.bind(this);
      this.onOpenWebsocket = this.onOpenWebsocket.bind(this);
      this.startContent = this.startContent.bind(this);
      this.handleLinkClick = this.handleLinkClick.bind(this);
      this.navigate = this.navigate.bind(this);
      this.renderContent = this.renderContent.bind(this);
    }

    init() {
      this.params = {};
      // Guards startContent: the language load and the safety timer race to
      // begin the content path, and only the first may win.
      this.content_started = false;
      this.content_bootstrap_started = false;
      this.merged_sites = {};
      this.merged_sites_retry = null;  // Backoff (ms) while the node cannot list them yet
      this.merged_sites_loaded = false;
      this.site_info_generation = 0;
      this.site_info_callbacks = [];
      this.first_hub_checked = false;
      // Live download of a hub we merged: see noteHubProgress. Cleared by
      // going quiet, so this is how long without an event counts as finished.
      this.HUB_SYNC_IDLE = 15000;
      // The longer window used while we KNOW more is coming but nothing has
      // landed yet: right after mergerSiteAdd (peers still being dialed) and
      // after a file_added marker (a fetch pass just started). Dialing a
      // fresh hub's peers over Tor is routinely 30-60s of dead air; with only
      // the short idle the bar flapped on and off through every pass.
      this.HUB_SYNC_WAIT = 120000;
      // A hub we asked the node to add stays "downloading" until the node
      // says the add is over (a `site_done` event), not until its events go
      // quiet. A real download's own gaps - a slow file mid-clone, the dial
      // before the user-content pass - run longer than any sane idle timeout,
      // and dropping the bar in one of those gaps showed an empty feed that
      // looked finished. This cap only guards against a lost signal.
      this.HUB_SYNC_MAX = 900000;
      this.hub_adds = new Map();
      this.hub_downloads = new Map();
      this.HUB_REQUEST_TIMEOUT = 30000;
      this.hub_sync = null;
      this.hub_sync_timer = null;
      this.site_info = null;
      this.server_info = null;
      this.address = null;
      this.user = false;
      this.user_hubs = {};
      this.user_check_generation = 0;
      this.user_check_callbacks = [];
      this.user_identity = null;
      this.user_identity_generation = 0;
      this.user_loaded = false;
      this.xid_site = "epix1xauthduuyn63k6kj54jzgp4l8nnjlhrsyaku8c";
      this.cache_time = Time.timestamp();
      this.xid_profiles = {};
      this.reply_anchor = null;
      this.on_site_info = new Deferred();
      this.on_local_storage = new Deferred();
      this.on_user_info = new Deferred();
      this.on_loaded = new Deferred();
      this.local_storage = null;
      this.on_site_info.then(() => {
        this.setLoadingProgress(35, _("Loading your settings..."));
      });
      this.on_local_storage.then(() => {
        this.maybeDownloadFirstHub();
        this.setLoadingProgress(55, _("Checking your account..."));
        this.checkUser(() => {
          this.on_user_info.resolve();
        });
      });
      this.on_user_info.then(() => {
        this.setLoadingProgress(75, _("Loading feed..."));
      });
      // Ask for the Merger permission as soon as site info lands, rather than
      // waiting for the onboarding card's button. Without it no hub can be
      // added, so the feed is empty and every later onboarding step is
      // blocked - a visitor who does not notice the card just sees a dead
      // app. The wrapper draws its own grant dialog and answers immediately
      // when the permission is already held, so this is a no-op on every
      // visit after the grant. The card stays as the way back for anyone who
      // dismisses the dialog.
      this.on_site_info.then(() => {
        if (this.sitePermissions().indexOf("Merger:EpixPost") < 0) {
          this.requestMergerPermission();
        }
      });
    }

    createProjector() {
      this.projector = maquette.createProjector();
      this.shell = new Shell();
      this.composer = this.shell.composer;
      this.overlay = new Overlay();
      this.content_feed = new ContentFeed();
      this.content_users = new ContentUsers();
      this.content_profile = new ContentProfile();
      this.content_thread = new ContentThread();
      this.content_create_profile = new ContentCreateProfile();
      this.content_hubs = new ContentHubs();
      this.content_settings = new ContentSettings();
      this.scrollwatcher = new Scrollwatcher();
      var url = base.href.includes("?") ? base.href.replace(/.*?\?/, "").split("#")[0] : "";
      this.history_state.url = url;
      this.route(url);
      this.markLoaded = () => {
        this.log("onloaded");
        this.setLoadingProgress(100, _("Ready!"));
        this.hideLoading();
        window.requestAnimationFrame(() => {
          document.body.classList.add("loaded");
        });
      };
      this.on_loaded.then(this.markLoaded);
      this.projector.replace($("#Shell"), this.shell.render);
      this.projector.replace($("#Overlay"), this.overlay.render);
      this.loadLocalStorage();
      setInterval(function() {
        Page.projector.scheduleRender();
      }, 60 * 1000);
      // History can recreate this iframe while its wrapper stays connected.
      // That wrapper may not repeat the open notification, so begin once
      // the projector is ready. The wrapper queues reads until connected.
      this.onOpenWebsocket();
    }

    setLoadingProgress(percent, label) {
      var bar = document.getElementById("loading-bar-fill");
      var step = document.getElementById("loading-step");
      if (bar) bar.style.width = percent + "%";
      if (step) step.textContent = label;
    }

    hideLoading() {
      var overlay = document.getElementById("loading-overlay");
      if (overlay) {
        overlay.classList.add("fade-out");
        setTimeout(function() {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 500);
      }
    }

    renderContent() {
      if (this.site_info) {
        return h("div#Content", this.content.render());
      } else {
        return h("div#Content");
      }
    }

    route(query, commentTop, restoring = false) {
      var changed, content;
      this.reply_anchor = null;
      this.params = Text.queryParse(query);
      if (!Array.isArray(this.params.urls)) {
        // Query with only key=val pairs (no path part): route to the feed
        this.params.urls = [""];
      }
      this.log("Route", this.params);
      if (this.shell) {
        this.shell.title = null;
      }
      if (this.params.urls[0] === "Create+profile") {
        content = this.content_create_profile;
      } else if (this.params.urls[0] === "Users") {
        content = this.content_users;
      } else if (this.params.urls[0] === "Hubs") {
        content = this.content_hubs;
        this.content_hubs.need_update = true;
      } else if (this.params.urls[0] === "Settings") {
        content = this.content_settings;
        this.content_settings.need_update = true;
      } else if (this.params.urls[0] === "ProfileName" && this.params.urls[1]) {
        const params = this.params;
        this.on_user_info.then(() => {
          if (this.params !== params) return;
          this.content_profile.findUser(params.urls[1], (user) => {
            if (this.params === params) this.setUrl(user ? user.getLink() : "?Hubs", "replace");
          });
        });
      } else if (this.params.urls[0] === "Profile" && this.params.urls[1] && this.params.urls[2]) {
        content = this.content_profile;
        changed = content.hub !== this.params.urls[1] || content.auth_address !== this.params.urls[2];
        this.content_profile.setUser(this.params.urls[1], this.params.urls[2]).filter(null);
      } else if (this.params.urls[0] === "Post" && this.params.urls[1] && this.params.urls[2] && this.params.urls[3]) {
        content = this.content_thread;
        changed = content.setPost(this.params.urls[1], this.params.urls[2], this.params.urls[3], this.params.urls[4]);
        if (this.params.urls[4] && !restoring) {
          this.reply_anchor = {id: this.params.urls[4], top: commentTop};
          this.on_loaded.then(() => this.positionReply());
        }
      } else {
        content = this.content_feed;
      }
      if (!content) return;
      if (this.content === content && !changed) {
        // Aliases such as ?Home and the initial empty query reuse a view.
        this.projector.scheduleRender();
        return;
      }
      if (this.content) {
        if (this.on_user_info.resolved) this.projector.detach(this.content.render);
        content.need_update = true;
      }
      this.content = content;
      const mount = this.pending_mount = {};
      this.on_user_info.then(() => {
        if (mount !== this.pending_mount) return;
        this.projector.replace($("#Content"), content.render);
        this.projector.scheduleRender();
      });
    }

    // An unseeded deep link can finish loading its shell before the reply
    // arrives. Keep its anchor until the actual comment exists, or we leave.
    positionReply() {
      const anchor = this.reply_anchor;
      if (!anchor || anchor.scheduled) return;
      anchor.scheduled = true;
      window.requestAnimationFrame(() => {
        anchor.scheduled = false;
        if (this.reply_anchor !== anchor || this.content !== this.content_thread ||
            this.content.focus_uri !== anchor.id) return;
        const target = document.getElementById(anchor.id);
        if (!target || (target.matches && !target.matches(".comment.focused"))) return;
        this.reply_anchor = null;
        if (target.focus) target.focus({preventScroll: true});
        if (anchor.top == null) target.scrollIntoView({block: "center"});
        else window.scrollBy(0, target.getBoundingClientRect().top - anchor.top);
      });
    }

    beginNavigation() {
      // Each route gets its own completion callbacks. Late responses from a
      // previous view must not move the reader on the new page.
      this.on_loaded = new Deferred();
      this.on_loaded.then(this.markLoaded);
    }

    setUrl(url, mode = "push", comment) {
      url = url.replace(/.*?\?/, "");
      if (this.history_state.url === url) {
        if (!comment) window.scroll(window.pageXOffset, 0);
        this.content.update();
        return false;
      }
      const top = comment && comment.getBoundingClientRect().top;
      const push = mode !== "replace";
      if (push) {
        this.history_state.scrollTop = window.pageYOffset;
        this.cmd("wrapperReplaceState", [this.history_state, null]);
      }
      this.history_state = {
        // Absence of a saved offset lets Forward focus a linked reply.
        url: url,
        epixPostDepth: (this.history_state.epixPostDepth || 0) + (push ? 1 : 0)
      };
      this.cmd(push ? "wrapperPushState" : "wrapperReplaceState", [this.history_state, "", url]);
      if (!comment) window.scroll(window.pageXOffset, 0);
      this.beginNavigation();
      this.route(url, top);
      return false;
    }

    handleLinkClick(e) {
      if (e.which === 2 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return true;
      return this.navigate(e.currentTarget.search);
    }

    navigate(url, comment) {
      return this.setUrl(url, "push", comment);
    }

    createUrl(key, val) {
      var params, k;
      params = JSON.parse(JSON.stringify(this.params));
      if (typeof key === "object") {
        for (k in key) {
          params[k] = key[k];
        }
      } else {
        params[key] = val;
      }
      return "?" + Text.queryEncode(params);
    }

    loadLocalStorage() {
      this.on_site_info.then(() => {
        this.logStart("Loaded localstorage");
        this.cmd("wrapperGetLocalStorage", [], (local_storage) => {
          this.local_storage = local_storage;
          this.logEnd("Loaded localstorage");
          if (this.local_storage == null) {
            this.local_storage = {};
          }
          if (this.local_storage.followed_users == null) {
            this.local_storage.followed_users = {};
          }
          if (this.local_storage.settings == null) {
            this.local_storage.settings = {};
          }
          this.on_local_storage.resolve(this.local_storage);
        });
      });
    }

    saveLocalStorage(cb) {
      if (cb == null) cb = null;
      this.logStart("Saved localstorage");
      if (this.local_storage) {
        this.cmd("wrapperSetLocalStorage", this.local_storage, (res) => {
          this.logEnd("Saved localstorage");
          if (typeof cb === "function") cb(res);
        });
      }
    }

    onOpenWebsocket(e) {
      if (this.content_started) {
        // A reconnect (the node restarted, or the socket dropped): the boot
        // path below runs once per page, so refresh what it loaded. A tab
        // that booted while the node still answered "Not a merger xite"
        // otherwise kept an empty hub list for the life of the page and sat
        // on "Connecting to Epix Post Hub..." through every restart.
        this.log("Websocket reopened, refreshing site info");
        this.updateSiteInfo(() => {
          if (this.content) {
            this.content.update();
          }
        });
        return;
      }
      if (this.content_bootstrap_started) return;
      this.content_bootstrap_started = true;
      this.cmd("wrapperSetViewport", "width=device-width, initial-scale=1");
      this.setLoadingProgress(15, _("Loading site info..."));
      // The language file must land BEFORE the content path starts. Nearly
      // every component resolves its labels through _() once, when it is
      // constructed, so anything built before the translations arrive keeps
      // English for the life of the page. That reads exactly like "the
      // language file was ignored" - and it is why ADDING one looked like it
      // did nothing, while an already-loaded language seemed fine: what
      // differed was how much had been constructed by the time the file
      // landed. Epix Talk gates its whole boot on the same call for the same
      // reason. Three places here used to paper over it by re-resolving on
      // render; gating means no new component has to remember that.
      this.cmd("serverInfo", {}, (server_info) => {
        this.setServerInfo(server_info);
        var lang = server_info != null ? (server_info.user_settings != null ? server_info.user_settings.language : void 0) : void 0;
        loadLanguage(lang, this.startContent);
      });
      // serverInfo is the node answering about itself, so it effectively
      // always returns - but a boot wedged on it would leave a blank page
      // forever, which is worse than an untranslated one. Start regardless if
      // it has not answered by then.
      setTimeout(this.startContent, 5000);
    }

    // Begin the content path. Runs ONCE, whichever of the language load or
    // the safety timer reaches it first.
    startContent() {
      if (this.content_started) {
        return;
      }
      this.content_started = true;
      this.updateSiteInfo();
      this.projector.scheduleRender();
    }

    // The granted permission list, [] until a full siteInfo has landed. The
    // node also pushes MINIMAL setSiteInfo events (a mid-clone progress shape
    // whose settings is just {size: 0}); reading .permissions off those threw
    // and killed whatever handler did it - notably the boot-time permission
    // prompt, which then never appeared.
    sitePermissions() {
      var settings = (this.site_info != null ? this.site_info.settings : void 0) || {};
      return settings.permissions || [];
    }

    updateSiteInfo(cb) {
      // A grant, reconnect or new hub can supersede a pending refresh. Keep
      // the callers, but never let an older empty list replace a newer one.
      if (!this.site_info_callbacks) this.site_info_callbacks = [];
      if (typeof cb === "function") this.site_info_callbacks.push(cb);
      var generation = this.site_info_generation = (this.site_info_generation || 0) + 1;
      var identity_generation = this.user_identity_generation;
      this.merged_sites_loaded = false;
      if (this.merged_sites_timer) clearTimeout(this.merged_sites_timer);
      var info = new Deferred();
      this.cmd("mergerSiteList", true, (sites) => {
        info.then(() => {
          if (generation !== this.site_info_generation) return;
          var permitted = this.sitePermissions().includes("Merger:EpixPost");
          // Until permission is granted the node always rejects mergerSiteList.
          // The grant itself triggers a new refresh, so don't poll on denial.
          if (!this.site_info || (permitted && (!sites || typeof sites !== "object" || Array.isArray(sites) || sites.error))) {
            this.merged_sites_retry = Math.min((this.merged_sites_retry || 1000) * 2, 15000);
            this.merged_sites_timer = setTimeout(() => this.updateSiteInfo(), this.merged_sites_retry);
            return;
          }
          this.merged_sites_retry = null;
          this.merged_sites = permitted ? sites : {};
          this.merged_sites_loaded = permitted;
          this.maybeDownloadFirstHub();
          if (this.shell && typeof this.shell.refreshRemovalFeeds === "function") this.shell.refreshRemovalFeeds();
          // The feed may have queried before this list arrived, with an empty
          // SQL scope. Refresh it even on the initial, callback-free request.
          var callbacks = this.site_info_callbacks.splice(0);
          if (!callbacks.length && this.content) {
            this.content.update("noanim");
          }
          if (this.local_storage && this.site_info.cert_user_id && !this.user?.hub &&
              Object.keys(this.merged_sites).some((hub) => this.canJoinHub(hub))) this.checkUser();
          callbacks.forEach((callback) => callback(permitted));
        });
      });
      this.cmd("siteInfo", {}, (site_info) => {
        // Do not restore a previous account after a pushed certificate change.
        if (generation === this.site_info_generation && identity_generation === this.user_identity_generation
            && site_info && site_info.address && !site_info.error) {
          this.address = site_info.address;
          this.setSiteInfo(site_info);
        }
        info.resolve();
      });
    }

    firstHubAddress() {
      var defaults = this.site_info?.content?.settings?.default_hubs;
      return defaults && Object.keys(defaults)[0];
    }

    // Site info, permission, storage, the local hub list and policy verification
    // can finish in any order. Recheck the current choices after each async
    // step, and make just one decision per visit, even if the add fails.
    maybeDownloadFirstHub() {
      if (this.first_hub_checked || !this.merged_sites_loaded || !this.local_storage || this.local_storage.error ||
          !this.sitePermissions().includes("Merger:EpixPost")) return;
      var settings = this.local_storage.settings;
      var address = this.firstHubAddress();
      if (!settings || !address) return;
      if (Object.keys(this.merged_sites).length || this.hub_downloads.size || settings.hub ||
          settings.removed_hubs?.[address] || settings.hidden_hubs?.[address]) {
        this.first_hub_checked = true;
        return;
      }
      if (address === this.address || !PostRemoval.allowed(address)) return;
      var community = this.content_hubs.community;
      if (!community.loaded) {
        if (!community.loading && !community.error) community.load();
        return;
      }
      this.first_hub_checked = true;
      if (this.content_hubs.canDownload(address)) this.needSite(address);
    }

    // Stable callback for RateLimit (it dedupes on function identity):
    // refresh the current content without enter/exit animations.
    updateContentNoanim() {
      if (this.content) {
        this.content.update("noanim");
      }
    }

    // Ask the wrapper for the Merger permission and pick the feed back up
    // once it is granted. Shared by the boot prompt and the onboarding card's
    // button so the two paths cannot drift apart.
    requestMergerPermission(cb) {
      this.cmd("wrapperPermissionAdd", ["Merger:EpixPost"], () => {
        // Always re-query: older nodes do not push siteInfo on grant.
        this.updateSiteInfo(() => {
          if (this.content) this.content.update();
          if (typeof cb === "function") {
            cb();
          }
        });
      });
    }

    // Every hub entry point uses cmd, including links and profile creation.
    // Keep command acknowledgements separate from verified download success.
    cmd(command, params, cb) {
      if (typeof params === "function") {
        cb = params;
        params = undefined;
      }
      // Check every local write/publish boundary again: the policy can change
      // while a profile, review, or hub setup waits for an earlier response.
      var protected_commands = ["fileWrite", "siteSign", "sitePublish", "fileNeed", "optionalFilePin", "optionalFileDownload", "bigfileUploadInit"];
      var target = protected_commands.indexOf(command) >= 0 ? PostRemoval.mergedTarget(params) : null;
      if (command === "OptionalHelp") target = Array.isArray(params) ? params[2] : params && params.address;
      if (command === "siteClone") target = typeof params === "string" ? params : Array.isArray(params) ? params[0] : params && params.address;
      if (target && !PostRemoval.allowed(target)) {
        var blocked = {error: PostRemoval.message(PostRemoval.check(target)), removal_status: PostRemoval.check(target).status};
        if (typeof cb === "function") { cb(blocked); return; }
        return Promise.reject(blocked);
      }
      if (command === "feedFollow") {
        var feeds = Array.isArray(params) ? params[0] : params;
        var allowed_hubs = Object.keys(this.merged_sites || {}).filter((hub) => /^epix1[a-z0-9]+$/.test(hub) && PostRemoval.allowed(hub));
        var visible_urls = allowed_hubs.map((hub) => "url LIKE '?Post/" + hub + "/%' OR url LIKE '?Profile/" + hub + "/%'").join(" OR ") || "0";
        var safe_feeds = {};
        Object.keys(feeds || {}).forEach((name) => {
          var feed = feeds[name];
          if (Array.isArray(feed) && typeof feed[0] === "string") {
            var query = feed[0];
            var prefix = "/* epix-removal-feed-v1 */ SELECT * FROM (";
            var suffix = ") AS epix_removal_feed WHERE ";
            if (query.startsWith(prefix) && query.lastIndexOf(suffix) >= prefix.length) {
              query = query.slice(prefix.length, query.lastIndexOf(suffix));
            }
            safe_feeds[name] = [prefix + query + suffix + visible_urls, feed[1]];
          }
        });
        return super.cmd(command, [safe_feeds], cb);
      }
      if (command === "dbQuery") {
        var filter = (rows) => Array.isArray(rows) ? rows.filter((row) => PostRemoval.allowedRow(row)) : rows;
        if (typeof cb === "function") return super.cmd(command, params, (rows) => cb(filter(rows)));
        return new Promise((resolve, reject) => super.cmd(command, params, (rows) => {
          if (rows && rows.error) reject(rows);
          else resolve(filter(rows));
        }));
      }
      if (command === "mergerSiteDelete") {
        var removed = typeof params === "string" ? params : Array.isArray(params) ? params[0] : params && params.address;
        var removed_entry = this.hub_adds.get(removed);
        if (removed_entry) {
          this.finishHubDownload(removed_entry, "idle", _("Hub removed"), false);
          this.hub_adds.delete(removed);
        }
        this.hub_downloads.delete(removed);
      }
      if (command !== "mergerSiteAdd") {
        return super.cmd(command, params, cb);
      }
      if (typeof cb !== "function") {
        return new Promise((resolve, reject) => {
          this.cmd(command, params, (result) => {
            if (result && result.error) reject(result);
            else resolve(result);
          });
        });
      }
      var addresses;
      if (typeof params === "string") {
        addresses = [params];
      } else if (Array.isArray(params)) {
        addresses = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      } else {
        addresses = params && (params.addresses || (params.address ? [params.address] : null));
      }
      if (!Array.isArray(addresses) || !addresses.length || addresses.some((address) => typeof address !== "string" || !/^epix1[a-z0-9]+$/.test(address))) {
        cb({ error: _("Invalid hub address") });
        return;
      }
      addresses = Array.from(new Set(addresses));
      var denied = addresses.map((address) => PostRemoval.check(address)).find((decision) => decision.status !== "allowed");
      if (denied) {
        cb({error: PostRemoval.message(denied), removal_status: denied.status});
        return;
      }
      if (this.content_hubs && typeof this.content_hubs.canDownload === "function"
          && addresses.some((address) => this.content_hubs.canDownload(address) === false)) {
        cb({ error: _("Review this hub and your filters on the Hubs page before downloading.") });
        return;
      }
      this.hub_adds.forEach((entry, address) => {
        if (Date.now() >= entry.until) {
          if (this.isHubDownloadActive(entry)) this.finishHubDownload(entry, "unavailable", _("The download timed out. You can retry or report this hub as unavailable."), false);
          this.clearHubDownloadTimers(entry);
          this.hub_adds.delete(address);
        }
      });
      var fresh = [];
      var entries = addresses.map((address) => {
        if (this.hubAddInFlight(address)) return this.hub_adds.get(address);
        this.setHubRemoved(address, false);
        var entry = { address: address, until: Date.now() + this.HUB_SYNC_MAX, callbacks: [], answered: false, state: "requesting", verify_id: 0 };
        this.hub_adds.set(address, entry);
        this.hub_downloads.set(address, { state: "requesting" });
        fresh.push(entry);
        return entry;
      });
      var remaining = entries.length;
      var results = [];
      entries.forEach((entry, index) => {
        var done = (result) => {
          results[index] = result;
          remaining -= 1;
          if (!remaining) cb(results.find((value) => value && value.error) || results[0]);
        };
        if (entry.answered) done(entry.result);
        else entry.callbacks.push(done);
      });
      if (!fresh.length) return;
      fresh.forEach((entry) => {
        this.beginHubSync(entry.address);
        entry.request_timer = setTimeout(() => {
          if (this.hub_adds.get(entry.address) === entry && !entry.answered) {
            this.finishHubDownload(entry, "error", _("The node did not answer the download request. Retry when it is connected."));
          }
        }, this.HUB_REQUEST_TIMEOUT);
        entry.timer = setTimeout(() => {
          this.finishHubDownload(entry, "unavailable", _("The download timed out. You can retry or report this hub as unavailable."));
        }, this.HUB_SYNC_MAX);
      });
      var targets = fresh.map((entry) => entry.address);
      return super.cmd(command, targets.length === 1 ? targets[0] : [targets], (result) => {
        fresh.forEach((entry) => {
          if (this.hub_adds.get(entry.address) !== entry || !this.isHubDownloadActive(entry)) return;
          if (result && result.error) {
            this.finishHubDownload(entry, "error", String(result.error), false, result);
          } else if (result !== "ok" && result !== true) {
            this.finishHubDownload(entry, "error", _("The node did not accept the download request."));
          } else {
            clearTimeout(entry.request_timer);
            entry.state = "downloading";
            this.hub_downloads.set(entry.address, { state: "downloading" });
            this.answerHubDownload(entry, result);
            this.projector.scheduleRender();
            if (entry.completion_seen) this.verifyHubDownload(entry);
          }
        });
      });
    }

    answerHubDownload(entry, result) {
      if (entry.answered) return;
      entry.answered = true;
      entry.result = result;
      entry.callbacks.splice(0).forEach((done) => {
        try { done(result); }
        catch (error) { console.error("Hub add callback failed", error); }
      });
    }

    isHubDownloadActive(entry) {
      return entry && (entry.state === "requesting" || entry.state === "downloading");
    }

    clearHubDownloadTimers(entry) {
      clearTimeout(entry.timer);
      clearTimeout(entry.request_timer);
      clearTimeout(entry.verify_timer);
      entry.verify_id += 1;
    }

    isHubReady(site) {
      return !!(site && site.content && site.content.merged_type === "EpixPost"
        && Number(site.bad_files || 0) === 0 && Number(site.tasks || 0) === 0);
    }

    // A newly listed manifest alone is not enough to start writing a profile.
    canJoinHub(address, site = this.merged_sites[address]) {
      var download = this.hub_downloads && this.hub_downloads.get(address);
      return PostRemoval.allowed(address) && this.isHubReady(site) && (!download || download.state === "ready");
    }

    getHubDownload(address) {
      var state = this.hub_downloads.get(address);
      return state || { state: this.isHubReady(this.merged_sites[address]) ? "ready" : "idle" };
    }

    retryHubDownload(address, cb) {
      var entry = this.hub_adds.get(address);
      if (entry && !this.isHubDownloadActive(entry)) {
        this.clearHubDownloadTimers(entry);
        this.hub_adds.delete(address);
      }
      return this.cmd("mergerSiteAdd", address, cb);
    }

    // site_done means the node stopped trying, including failure. Inspect its
    // current content and outstanding file work before declaring a hub ready.
    verifyHubDownload(entry) {
      if (this.hub_adds.get(entry.address) !== entry || !this.isHubDownloadActive(entry)) return;
      var verification = ++entry.verify_id;
      this.cmd("mergerSiteList", true, (sites) => {
        if (this.hub_adds.get(entry.address) !== entry || !this.isHubDownloadActive(entry) || entry.verify_id !== verification) return;
        if (!sites || typeof sites !== "object" || Array.isArray(sites) || sites.error) {
          this.finishHubDownload(entry, "error", _("Could not check the hub download. Retry when the node is connected."));
          return;
        }
        this.merged_sites = sites;
        var site = sites[entry.address];
        if (this.isHubReady(site)) {
          this.finishHubDownload(entry, "ready");
        } else if (site && Number(site.tasks || 0) > 0) {
          clearTimeout(entry.verify_timer);
          entry.verify_timer = setTimeout(() => this.verifyHubDownload(entry), 1000);
        } else {
          this.finishHubDownload(entry, "unavailable", _("A complete copy of this hub was not available. You can retry or report it as unavailable."));
        }
      });
    }

    finishHubDownload(entry, state, message, refresh = true, response = null) {
      if (this.hub_adds.get(entry.address) !== entry || !this.isHubDownloadActive(entry)) return;
      this.clearHubDownloadTimers(entry);
      entry.state = state;
      entry.until = Date.now() + 30000;
      this.hub_downloads.set(entry.address, message ? { state: state, message: message } : { state: state });
      this.endHubSync(entry.address, refresh);
      this.projector.scheduleRender();
      this.answerHubDownload(entry, response || (state === "ready" ? "ok" : { error: message || _("Download ended") }));
    }

    needSite(address, cb) {
      if (this.isHubReady(this.merged_sites[address])) {
        if (typeof cb === "function") cb(true);
      } else {
        this.cmd("mergerSiteAdd", address, typeof cb === "function" ? cb : () => {});
      }
    }

    // Include the short terminal cooldown for command deduplication. The
    // public lifecycle state tells views whether an attempt is still active.
    hubAddInFlight(address) {
      var entry = this.hub_adds.get(address);
      return !!(entry && Date.now() < entry.until);
    }

    // A deliberate stop/leave must survive both startup and profile creation.
    setHubRemoved(address, removed) {
      if (!this.local_storage) return;
      var settings = this.local_storage.settings || (this.local_storage.settings = {});
      var removed_hubs = settings.removed_hubs;
      if (removed) {
        if (!removed_hubs) removed_hubs = settings.removed_hubs = {};
        if (removed_hubs[address]) return;
        removed_hubs[address] = true;
        this.saveLocalStorage();
      } else {
        if (!removed_hubs || !removed_hubs[address]) return;
        delete removed_hubs[address];
        this.saveLocalStorage();
      }
    }

    resolveXidProfiles(addresses, cb) {
      var missing = [];
      for (var i = 0; i < addresses.length; i++) {
        var addr = addresses[i];
        if (addr && !this.xid_profiles[addr]) {
          missing.push(addr);
        }
      }
      if (missing.length === 0) {
        if (typeof cb === "function") cb();
        return;
      }
      var unique = [];
      var seen = {};
      for (var j = 0; j < missing.length; j++) {
        addr = missing[j];
        if (!seen[addr]) {
          seen[addr] = true;
          unique.push(addr);
        }
      }
      Page.cmd("xidResolveBatch", [unique], (results) => {
        if (results) {
          for (addr in results) {
            var profile = results[addr];
            if (profile) {
              this.xid_profiles[addr] = profile;
            } else {
              this.xid_profiles[addr] = {};
            }
          }
        }
        if (typeof cb === "function") cb();
      });
    }

    // Canonical hub title: the seeded hub's own signed title, else the
    // featured-hub entry in our content.json, else a truncated address.
    getHubTitle(address) {
      if (!PostRemoval.allowed(address)) return _("Hub unavailable under removal policy");
      var ref, ref1, ref2, ref3;
      var site = this.merged_sites != null ? this.merged_sites[address] : void 0;
      if (site && site.content && site.content.title) {
        return site.content.title;
      }
      var title = (ref = this.site_info) != null ? (ref1 = ref.content) != null ? (ref2 = ref1.settings) != null ? (ref3 = ref2.default_hubs) != null ? (ref3[address] != null ? ref3[address].title : void 0) : void 0 : void 0 : void 0 : void 0;
      return title || address.slice(0, 16) + "...";
    }

    getXidDisplayName(auth_address, fallback) {
      if (fallback == null) fallback = "";
      var profile = this.xid_profiles[auth_address];
      if (profile != null ? profile.name : void 0) {
        return profile.name + "." + profile.tld;
      }
      if (auth_address && auth_address.indexOf(".") > 0) {
        return auth_address;
      }
      return fallback;
    }

    getXidDisplayAvatar(auth_address) {
      var profile = this.xid_profiles[auth_address];
      return (profile != null ? profile.avatar : void 0) || "";
    }

    getXidDisplayBio(auth_address, fallback) {
      if (fallback == null) fallback = "";
      var profile = this.xid_profiles[auth_address];
      return (profile != null ? profile.bio : void 0) || fallback;
    }

    getUserIdentity(site_info) {
      if (site_info == null) site_info = this.site_info || {};
      return JSON.stringify([site_info.cert_user_id, site_info.auth_address, site_info.xid_directory]);
    }

    enableOwnImageHelp(user_hubs, user_dir, isCurrent) {
      var settings = this.local_storage && this.local_storage.settings;
      if (!settings || !isCurrent()) return;
      var preferences = settings.own_image_help || (settings.own_image_help = {});
      var directory = "data/users/" + user_dir;
      var title = this.user.getDisplayName() + "'s new images";
      Object.keys(user_hubs).forEach((hub) => {
        var key = hub + "/" + user_dir;
        var hasPreference = () => Object.prototype.hasOwnProperty.call(preferences, key)
          || (this.own_image_help_pending && this.own_image_help_pending[key]);
        // Apply the default once per profile and hub. A later opt-out, including
        // one made through the node's sidebar, must not be undone on refresh.
        if (hasPreference()) return;
        this.cmd("OptionalHelpList", [hub], (helps) => {
          if (!isCurrent() || hasPreference() || !helps || typeof helps !== "object" || Array.isArray(helps) || helps.error) return;
          var remember = (res) => {
            if (!isCurrent() || hasPreference() || !res || res.error) return;
            preferences[key] = true;
            this.saveLocalStorage();
          };
          if (Object.prototype.hasOwnProperty.call(helps, directory)) {
            remember(true);
          } else {
            this.cmd("OptionalHelp", [directory, title, hub], remember);
          }
        });
      });
    }

    checkUser(cb) {
      if (!this.user_check_callbacks) this.user_check_callbacks = [];
      if (typeof cb === "function") this.user_check_callbacks.push(cb);
      var generation = this.user_check_generation = (this.user_check_generation || 0) + 1;
      var site_info = this.site_info || {};
      var identity = this.getUserIdentity(site_info);
      var auth_address = site_info.auth_address;
      var user_dir = site_info.xid_directory || auth_address;
      var isCurrent = () => generation === this.user_check_generation && identity === this.getUserIdentity();
      var finish = (found) => {
        if (!isCurrent()) return;
        // A newer lookup takes over earlier boot callbacks. Dropping those
        // callbacks on an account switch would leave the loading screen up.
        var callbacks = this.user_check_callbacks.splice(0);
        callbacks.forEach((callback) => callback(found));
        this.projector.scheduleRender();
      };
      var useAnonymous = (done) => {
        this.user_hubs = {};
        this.user = new AnonUser();
        this.user.updateInfo(done);
      };
      if (this.user_identity !== identity) {
        this.user_identity_generation = (this.user_identity_generation || 0) + 1;
        this.user_identity = identity;
        this.saved_post_edits = null;
        this.own_image_help_pending = {};
        useAnonymous();
        this.projector.scheduleRender();
      }
      var identity_generation = this.user_identity_generation;
      var isIdentityCurrent = () => identity_generation === this.user_identity_generation && identity === this.getUserIdentity();
      this.log("Find hub for user", site_info.cert_user_id);
      if (!site_info.cert_user_id) {
        useAnonymous(() => finish(false));
        return false;
      }
      Page.cmd("dbQuery", [
        "SELECT * FROM json WHERE directory = :directory AND file_name = 'data.json'", {
          directory: "data/users/" + user_dir
        }
      ], (res) => {
        if (!isCurrent()) return;
        // Only an actual empty result means that a profile may need seeding.
        if (!Array.isArray(res)) {
          this.log("User lookup failed, not deciding anything about the profile:", res);
          useAnonymous(() => finish(false));
          return;
        }
        if (res.length > 0) {
          const user_hubs = Object.fromEntries(res.map(row => [row.site, row]));
          // Joining a hub must not move the next post to it just because
          // the merger index returned that profile last.
          const featured = Object.keys(site_info.content?.settings?.default_hubs || {});
          const choices = [this.local_storage?.settings?.hub, this.user?.hub, ...featured];
          const preferred = choices.find(address => address && Object.hasOwn(user_hubs, address));
          const matches = res.filter(row => row.site === row.hub);
          const fallback = (matches.length ? matches : res).map(row => row.site).sort()[0];
          const user_row = user_hubs[preferred || fallback];
          user_row.hub = user_row.site;
          this.log("Chosen site for user", user_row.site);
          var user = new User({ hub: user_row.hub, auth_address: user_dir });
          user.row = user_row;
          this.resolveXidProfiles([auth_address], () => {
            if (!isCurrent()) return;
            user.xid_profile = this.xid_profiles[auth_address];
            user.updateInfo(() => {
              if (!isCurrent()) return;
              this.user = user;
              this.user_hubs = user_hubs;
              this.enableOwnImageHelp(user_hubs, user_dir, isCurrent);
              // Migration signs records with the selected account, so it
              // must also stop if the user switches while files are loading.
              user.migratePosts(null, isIdentityCurrent);
              user.migrateComments(null, isIdentityCurrent);
              finish(true);
            });
          });
        } else {
          useAnonymous();
          if (site_info.cert_user_id.match(/@xid(\.epix)?$/)) {
            this.autoCreateXidProfile((created) => {
              if (!isCurrent()) return;
              if (created) this.checkUser();
              else finish(false);
            }, isCurrent, user_dir, isIdentityCurrent);
          } else {
            finish(false);
          }
          this.projector.scheduleRender();
        }
      });
    }

    autoCreateXidProfile(cb, isCurrent, user_dir, isIdentityCurrent) {
      if (cb == null) cb = null;
      if (isCurrent == null) {
        var identity = this.getUserIdentity();
        isCurrent = () => identity === this.getUserIdentity();
      }
      if (!isCurrent()) return;
      if (isIdentityCurrent == null) isIdentityCurrent = isCurrent;
      if (user_dir == null) user_dir = this.site_info.xid_directory || this.site_info.auth_address;
      this.log("Auto-creating hub data for xID user...");
      var default_hub = null;
      // Guarded like every other read of this path (see updateSiteInfo): the
      // node pushes MINIMAL setSiteInfo shapes before a xite's content.json is
      // loaded, and `content.settings` is absent on those. Reading through it
      // raw threw here and killed the boot chain, so the page sat on
      // "Checking your account..." forever - and stayed stuck even once the
      // real content arrived, because nothing retried. Falling through to the
      // existing "no default hub" path lets boot finish; the next full
      // setSiteInfo re-runs this with real settings.
      var content = this.site_info != null ? this.site_info.content : null;
      var ref = (content != null && content.settings != null)
        ? content.settings.default_hubs
        : null;
      var settings = (this.local_storage && this.local_storage.settings) || {};
      var removed = settings.removed_hubs || {};
      var chosen = settings.hub;
      if (chosen && this.canJoinHub(chosen) && !removed[chosen]) default_hub = chosen;
      for (var address in ref) {
        if (!default_hub && this.canJoinHub(address) && !removed[address]) default_hub = address;
      }
      if (!default_hub) {
        this.log("Choose and download a hub before creating a profile");
        if (typeof cb === "function") cb(false);
        return;
      }
      var createProfile = () => {
        if (!isCurrent()) return;
        var user = new User({
          hub: default_hub,
          auth_address: user_dir
        });
        // NEVER seed over a profile that already exists. The blank default
        // below is written AND published, so it replaces the live data.json
        // (comments, likes, follows) for every peer - and because a plain
        // declared file is last-writer-wins, the network keeps the blank.
        // Only a genuinely absent file is a new profile; anything else means
        // the caller reached here for some other reason (a database that was
        // not ready, a lookup that raced the merger rebuild) and seeding would
        // destroy data. Checked against the file, never against the database,
        // because the database is exactly what is unreliable here.
        Page.cmd("fileGet", {
          "inner_path": user.getPath(default_hub) + "/data.json",
          "required": false
        }, (existing) => {
          if (!isCurrent()) return;
          if (!this.canJoinHub(default_hub) || this.local_storage?.settings?.removed_hubs?.[default_hub] || existing !== null) {
            // No checkUser retry from here: the lookup that sent us here would
            // fail again and loop. Boot finishes unauthenticated and the next
            // one picks the profile up once the database is back.
            this.log("Profile already exists or hub is no longer ready");
            if (typeof cb === "function") cb(false);
            return;
          }
          var data = user.getDefaultData();
          data.hub = default_hub;
          this.log("Creating hub data for xID user");
          user.save(data, default_hub, null, (res) => {
            if (!isCurrent()) return;
            if (typeof cb === "function") cb(res === "ok");
          }, isIdentityCurrent);
        });
      };
      createProfile();
    }

    signSiteContent(cb) {
      if (cb == null) cb = null;
      this.log("Signing site root content.json with stored key...");
      this.cmd("siteSign", {
        privatekey: "stored",
        inner_path: "content.json",
        update_changed_files: true
      }, (res) => {
        this.log("Site sign result:", res);
        if (res === "ok") {
          this.cmd("sitePublish", {
            inner_path: "content.json"
          }, (pub_res) => {
            this.log("Site publish result:", pub_res);
            if (typeof cb === "function") cb(pub_res);
          });
        } else {
          this.cmd("wrapperNotification", ["error", _("Site signing failed:") + " " + ((res != null ? res.error : void 0) || res)]);
          if (typeof cb === "function") cb(false);
        }
      });
    }

    onRequest(cmd, message) {
      var params = message.params;
      if (cmd === "setSiteInfo") {
        this.setSiteInfo(params);
      } else if (cmd === "wrapperPopState") {
        // The initial browser entry can have no state. The wrapper supplies
        // its current URL alongside e.state, including on Back and Forward.
        var state = params.state || {};
        var href = params.href || "";
        var query_start = href.indexOf("?");
        var query = query_start === -1 ? "" : href.slice(query_start + 1).split("#")[0];
        this.history_state = Object.assign({}, state, {
          url: typeof state.url === "string" ? state.url : query
        });
        this.beginNavigation();
        const destination = this.history_state;
        const restore = Number.isFinite(destination.scrollTop);
        if (restore) {
          this.on_loaded.then(() => window.requestAnimationFrame(() => {
            if (this.history_state === destination) window.scroll(window.pageXOffset, destination.scrollTop);
          }));
        } else {
          // A new entry has no saved scroll position. Start at the top,
          // allowing the reply anchor to take precedence when it renders.
          window.scroll(window.pageXOffset, 0);
        }
        this.route(destination.url, null, restore);
      } else {
        this.log("Unknown command", cmd, params);
      }
    }

    // A hub the node is downloading for us. The node pushes a merged site's
    // events to its merger's page, so these arrive here for an address that is
    // not ours - the only signal a merger gets that a hub it just added is
    // still coming down. Without it the feed is simply empty for the whole
    // download and reads as broken.
    //
    // `tasks`/`started_task_num` are only meaningful while the hub's own file
    // set is downloading; the per-user content and the post records that
    // follow have no denominator, so the bar falls back to indeterminate and
    // the honest numbers (files landed, peers serving) carry the message.
    noteHubProgress(site_info) {
      if (site_info.address === this.address || !site_info.event) {
        return;
      }
      var kind = site_info.event[0];
      var is_file = kind === "file_done" || kind === "file_added" || kind === "file_failed";
      var sync = this.hub_sync;
      // The node finished adding this hub (success or failure). That is the
      // only trustworthy "done" - take the bar down now and pick up whatever
      // landed, instead of waiting out an idle timer.
      var entry = this.hub_adds.get(site_info.address);
      if (kind === "site_done") {
        if (entry && this.isHubDownloadActive(entry)) {
          entry.completion_seen = true;
          if (entry.answered) this.verifyHubDownload(entry);
        } else if (!entry) {
          this.endHubSync(site_info.address);
        }
        return;
      }
      // Late traffic from a finished or timed-out attempt must not restart
      // its loading indicator. An explicit retry creates a fresh attempt.
      if (entry && !this.isHubDownloadActive(entry)) return;
      // Only file traffic is download activity. The announce loop pushes
      // peers_added for a merged site every few seconds indefinitely; letting
      // those re-arm the idle timer kept the bar up forever, frozen on the
      // last file name. They may refresh the peer count of a LIVE download,
      // nothing more.
      if (!is_file) {
        if (sync && sync.address === site_info.address && this.hubSyncActive()) {
          sync.peers = site_info.peers_serving || site_info.peers || sync.peers;
        }
        return;
      }
      if (!sync || sync.address !== site_info.address) {
        sync = this.hub_sync = { address: site_info.address, files: 0 };
      }
      sync.at = Date.now();
      sync.peers = site_info.peers_serving || site_info.peers || 0;
      if (site_info.started_task_num > 0) {
        sync.tasks = site_info.tasks;
        sync.total = site_info.started_task_num;
      } else {
        sync.total = 0;
      }
      if (kind === "file_done") {
        sync.files += 1;
        sync.last = site_info.event[1];
        sync.dialing = false;
        sync.dialing_since = null;
      } else if (kind === "file_added") {
        // A fetch pass just started: more files are coming, but dialing the
        // peers first can be a long silence. Hold the bar through it, and say
        // "connecting" rather than leaving the previous file's name up - a
        // stale name sitting there is what reads as a stuck download.
        //
        // But only for one wait window in total. Peers hint a hub about once
        // a minute and each hint starts a pass; passes that land nothing
        // (files no peer can serve) each re-armed the long window, so the bar
        // sat on "Connecting to peers" indefinitely. Measure the silence from
        // the first pass that landed nothing, not from the latest one.
        sync.dialing = true;
        if (!sync.dialing_since) {
          sync.dialing_since = Date.now();
        }
      } else if (kind === "file_failed") {
        // The node gave up on a file: the pass is not dialing any more.
        sync.dialing = false;
      }
      this.armHubSyncTimer();
      RateLimit(500, this.updateContentNoanim);
    }

    // The bar has to take itself down when the events stop; one pending
    // timer, re-armed on every event, does it.
    armHubSyncTimer() {
      if (this.hub_sync_timer) {
        clearTimeout(this.hub_sync_timer);
      }
      var sync = this.hub_sync;
      var delay = this.hubSyncWindow();
      // An add we started ends on the node's signal, so the only timer worth
      // holding is the one that clears the bar if that signal never comes.
      if (sync && sync.adding) {
        delay = Math.max(0, sync.started + this.HUB_SYNC_MAX - Date.now());
      }
      this.hub_sync_timer = setTimeout(() => {
        this.hub_sync_timer = null;
        this.projector.scheduleRender();
      }, delay + 500);
    }

    // How long after the last event the download still counts as live: the
    // short idle normally, the long wait while we know more is coming
    // (connecting after mergerSiteAdd, or a just-announced fetch pass).
    hubSyncWindow() {
      var sync = this.hub_sync;
      if (sync && sync.dialing) {
        if (sync.dialing_since && Date.now() - sync.dialing_since >= this.HUB_SYNC_WAIT) {
          // Passes keep starting and nothing lands: stop holding the bar.
          return 0;
        }
        return this.HUB_SYNC_WAIT;
      }
      return this.HUB_SYNC_IDLE;
    }

    // A hub download starts with mergerSiteAdd, not with its first file
    // event: the node dials the hub's peers first, which over Tor is tens of
    // seconds with no events at all. Showing nothing for that stretch made
    // the app read as broken (and the empty feed as "no posts").
    beginHubSync(address) {
      if (address === this.address) {
        return;
      }
      // `adding` marks a download WE asked for: it stays live until the node
      // closes it, so a gap mid-download cannot make it look finished.
      this.hub_sync = {
        address: address,
        files: 0,
        dialing: true,
        adding: true,
        started: Date.now(),
        at: Date.now()
      };
      this.armHubSyncTimer();
      this.projector.scheduleRender();
    }

    // The node reported the add for `address` finished: drop the bar and
    // re-read the feed, since the records only reach the merger's db when the
    // node rebuilds it at the end of the add.
    endHubSync(address, refresh = true) {
      var entry = this.hub_adds.get(address);
      if (entry) entry.until = Date.now() + 30000;
      var sync = this.hub_sync;
      var visible = sync && sync.address === address;
      if (!entry && !visible) return;
      if (visible) {
        this.hub_sync = null;
        if (this.hub_sync_timer) {
          clearTimeout(this.hub_sync_timer);
          this.hub_sync_timer = null;
        }
        this.projector.scheduleRender();
      }
      // A different hub may own the banner, but this hub's newly indexed
      // records still need to reach the feed.
      if (refresh) {
        this.updateSiteInfo(() => {
          if (this.content) {
            this.content.update();
          }
        });
      }
    }

    // Whether a hub download is still live. While the node is adding the hub
    // it is live by definition - the node closes it with `site_done`. Only a
    // sync we did not start (or one whose signal never arrived, past the cap)
    // falls back to inferring it from event silence.
    hubSyncActive() {
      var sync = this.hub_sync;
      if (!sync) {
        return false;
      }
      if (sync.adding && Date.now() - sync.started < this.HUB_SYNC_MAX) {
        return true;
      }
      return Date.now() - sync.at < this.hubSyncWindow();
    }

    setSiteInfo(site_info) {
      this.noteHubProgress(site_info);
      if (site_info.address === this.address) {
        // Minimal progress events (settings without a permissions list) must
        // not become this.site_info: they would erase the granted permissions
        // for every later read. Only a full payload is stored or resolves the
        // boot deferred; the events on it below still process either way.
        var full = site_info.settings != null && site_info.settings.permissions != null;
        var previous_identity = this.site_info ? this.getUserIdentity() : null;
        var had_permission = this.site_info == null || this.sitePermissions().indexOf("Merger:EpixPost") >= 0;
        if (!this.site_info && full) {
          this.site_info = site_info;
          this.on_site_info.resolve();
        }
        if (full) {
          this.site_info = site_info;
          this.configureRemovalPolicy(site_info);
          // Featured hubs can arrive after the permission list and policy.
          this.maybeDownloadFirstHub();
        }
        var has_permission = full ? site_info.settings.permissions.indexOf("Merger:EpixPost") >= 0 : false;
        if (!had_permission && has_permission) {
          // Merger permission just got granted (patched nodes push siteInfo on
          // grant): reload merged sites so the feed populates without a reload.
          this.log("Merger permission granted, reloading merged sites");
          this.updateSiteInfo(() => {
            if (this.content) {
              this.content.update();
            }
          });
        }
        var identity_changed = full && previous_identity != null && previous_identity !== this.getUserIdentity();
        if (identity_changed || (site_info.event != null ? site_info.event[0] === "cert_changed" : void 0)) {
          this.checkUser((found) => {
            if (Page.site_info.cert_user_id && !found && !Page.site_info.cert_user_id.match(/@xid(\.epix)?$/)) {
              this.setUrl("?Create+profile");
            }
            if (Page.site_info.cert_user_id) {
              Page.shell.follows["Mentions"] = true;
              Page.shell.follows["Comments on your posts"] = true;
              Page.shell.saveFollows();
            }
            this.content.update();
          });
        }
      }
      if (site_info.event != null ? site_info.event[0] === "file_done" : void 0) {
        var file_name = site_info.event[1];
        ImageDownload.fileDone("merged-EpixPost/" + site_info.address + "/" + file_name);
        if (site_info.auth_address && file_name.indexOf(site_info.auth_address) !== -1 && (Page.user != null ? Page.user.auth_address : void 0) !== site_info.auth_address) {
          this.checkUser(() => {
            this.content.update();
          });
        } else if (!this.merged_sites[site_info.address] && site_info.address !== this.address) {
          // Thousands of files may arrive before the first list comes back.
          if (!this.merged_sites_loaded) return;
          this.log("New site added:", site_info.address);
          this.updateSiteInfo(() => {
            this.content.update();
          });
        } else if (site_info.auth_address && file_name.indexOf(site_info.auth_address) !== -1) {
          this.content.update();
        } else if (!file_name.endsWith("content.json")) {
          // Background sync refresh: no per-row animations (each slide-down
          // reads as flicker when many files arrive) and a slower cadence
          // while the initial download is still fetching files.
          RateLimit(site_info.bad_files > 0 ? 2000 : 500, this.updateContentNoanim);
        }
      }
    }

    configureRemovalPolicy(site_info) {
      if (!window.RemovalPolicy) return;
      // The policy reuses its promise until the checkpoint changes.
      var pending = window.RemovalPolicy.configure(site_info);
      if (this.removal_pending === pending) return;
      this.removal_pending = pending;
      pending.then(() => {
        if (this.removal_pending !== pending) return;
        this.hub_adds.forEach((entry) => {
          if (!PostRemoval.allowed(entry.address) && this.isHubDownloadActive(entry)) {
            this.finishHubDownload(entry, "error", PostRemoval.message(PostRemoval.check(entry.address)));
          }
        });
        this.maybeDownloadFirstHub();
        if (this.shell && typeof this.shell.refreshRemovalFeeds === "function") this.shell.refreshRemovalFeeds();
        if (this.local_storage && this.site_info) this.checkUser();
        if (this.content) this.content.update();
        if (this.projector) this.projector.scheduleRender();
      }).catch(() => {
        if (this.projector) this.projector.scheduleRender();
      });
    }

    setServerInfo(server_info) {
      this.server_info = server_info;
      this.projector.scheduleRender();
    }

    returnFalse() {
      return false;
    }
  }

  window.Page = new EpixPost();

  window.Page.createProjector();

})();
