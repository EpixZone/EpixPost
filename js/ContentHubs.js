(function() {

  class ContentHubs {
    constructor() {
      this.update = this.update.bind(this);
      this.render = this.render.bind(this);
      this.renderHub = this.renderHub.bind(this);
      this.renderAddHub = this.renderAddHub.bind(this);
      this.updateHubs = this.updateHubs.bind(this);
      this.handleDownloadClick = this.handleDownloadClick.bind(this);
      this.handlePreviewClick = this.handlePreviewClick.bind(this);
      this.handleJoinClick = this.handleJoinClick.bind(this);
      this.handleMenuClick = this.handleMenuClick.bind(this);
      this.handleCopyClick = this.handleCopyClick.bind(this);
      this.handleAddInput = this.handleAddInput.bind(this);
      this.handleAddKeydown = this.handleAddKeydown.bind(this);
      this.handleAddClick = this.handleAddClick.bind(this);
      this.renderCreateModal = this.renderCreateModal.bind(this);
      this.renderDiscoverHub = this.renderDiscoverHub.bind(this);
      this.handleCreateHubClick = this.handleCreateHubClick.bind(this);
      this.handleCreateCloseClick = this.handleCreateCloseClick.bind(this);
      this.handleCreateScrimClick = this.handleCreateScrimClick.bind(this);
      this.handleCreateTitleInput = this.handleCreateTitleInput.bind(this);
      this.handleCreateTitleKeydown = this.handleCreateTitleKeydown.bind(this);
      this.handleCreateDescriptionInput = this.handleCreateDescriptionInput.bind(this);
      this.handleCreateSubmit = this.handleCreateSubmit.bind(this);
      this.handleFinishSetupClick = this.handleFinishSetupClick.bind(this);
      this.checkPendingHub = this.checkPendingHub.bind(this);
      this.hubs = [];
      this.default_hubs = [];
      this.discover = [];
      this.need_update = true;
      this.loaded = false;
      this.community = new HubCommunityView(this);
      this.manual_hubs = {};
      this.refresh_generation = 0;
      this.joining = {};
      this.menus = {};
      this.add_value = "";
      this.create_visible = false;
      this.create_title = "";
      this.create_description = "";
      this.creating = false;
      this.create_status = null;
      // admin_xids: hub address -> admin_xid from the hub's content.json
      // ("" = declared empty). Cached on the component; filled from the
      // mergerSiteList content summary or a lazy fileGet.
      this.admin_xids = {};
      this.admin_fetching = {};
      // Addresses this session already tried to auto-resume, so a failing
      // finishHubSetup does not loop.
      this.resume_attempted = {};
      // A reload can interrupt setup after the clone has been created.
      Page.on_user_info.then(() => {
        this.checkPendingHub();
      });
    }

    isJoined(address) {
      return !!(Page.user_hubs && Page.user_hubs[address]);
    }

    isActive(address) {
      var ref;
      return ((ref = Page.user) != null ? ref.hub : void 0) === address;
    }

    isDefault(address) {
      var ref, ref1;
      var default_hubs = ((ref = Page.site_info.content) != null ? (ref1 = ref.settings) != null ? ref1.default_hubs : void 0 : void 0) || {};
      return !!default_hubs[address];
    }

    getHubTitle(address) {
      if (!PostRemoval.allowed(address)) return _("Hub unavailable under removal policy");
      for (var i = 0; i < this.hubs.length; i++) {
        var hub = this.hubs[i];
        if (hub.address === address && hub.content && hub.content.title) {
          return hub.content.title;
        }
      }
      return Page.getHubTitle(address);
    }

    handleDownloadClick(e) {
      var hub = e.currentTarget.attributes.address.value;
      this.downloadHub(hub);
      return false;
    }

    canDownload(address) {
      return PostRemoval.allowed(address) && this.community.canDownload(address);
    }

    downloadHub(address) {
      if (!PostRemoval.notify(address)) return;
      if (!this.canDownload(address)) {
        Page.cmd("wrapperNotification", ["info", _("Review this hub and your filters before downloading.")]);
        return;
      }
      if (!(Page.user && Page.user.hub) && Page.local_storage) {
        Page.local_storage.settings.hub = address;
        Page.saveLocalStorage();
      }
      Page.retryHubDownload(address, (result) => {
        if (result && result.error) Page.cmd("wrapperNotification", ["error", result.error]);
        this.update();
      });
      Page.projector.scheduleRender();
    }

    // A direct post/profile link can be opened before the Hubs view ever
    // loads. Use the same report checks, progress and retry as a hub card.
    renderLinkedDownload(address) {
      if (HubCommunity.normalizeAddress(address) !== address || address === Page.address) {
        return h("p", _("Invalid hub address"));
      }
      if (!Page.sitePermissions().includes("Merger:EpixPost")) {
        return h("button.button.button-submit", {type: "button", onclick: Page.shell.handleSelectUserClick}, _("Enable data merging"));
      }
      const community = this.community;
      if (Page.merged_sites_loaded && !community.loaded && !community.loading && !community.error) community.load();
      const review = community.error || (community.loaded && community.reasons(address).length);
      return h("div.linked-download", [
        this.renderDownloadStatus(address),
        review ? h("p", community.error || _("This hub matches your filters.")) : void 0,
        review ? h("button.button", {key: "review", type: "button", address: address, onclick: this.handlePreviewClick}, _("Review hub"))
          : !community.loaded ? h("p", {role: "status"}, _("Checking community reports…")) : this.renderDownload(address)
      ]);
    }

    handlePreviewClick(e) {
      const address = e.currentTarget.attributes.address.value;
      if (!PostRemoval.notify(address)) return false;
      this.previewHub(address);
      if (this.community.reasons(address).length) this.community.show_filtered = true;
      return Page.navigate("?Hubs");
    }

    previewHub(address) {
      this.manual_hubs[address] = {address: address, title: _("Hub preview"), description: _("Review the available community reports before downloading.")};
    }

    renderDownload(address) {
      var download = Page.getHubDownload(address);
      var busy = download.state === "requesting" || download.state === "downloading";
      var blocked = !this.canDownload(address);
      return h("button.button.button-small.button-submit", {
        type: "button", address: address, onclick: this.handleDownloadClick,
        disabled: busy || blocked, classes: {loading: busy},
        title: blocked ? _("Review this hub and your filters before downloading.") : _("Download this hub")
      }, busy ? _("Downloading...") : (download.state === "unavailable" || download.state === "error" ? _("Retry download") : _("Download")));
    }

    renderDownloadStatus(address) {
      var download = Page.getHubDownload(address);
      if (download.state !== "unavailable" && download.state !== "error") return void 0;
      return h("p.hub-community-error", {key: "download-status", role: "status"}, [
        download.message || _("This download did not complete. You can retry or report your observation."),
        " ", _("This does not prove that the hub has no seeders.")
      ]);
    }

    handleJoinClick(e) {
      var hub = e.currentTarget.attributes.address.value;
      if (!PostRemoval.notify(hub)) return false;
      if (!(Page.site_info != null ? Page.site_info.cert_user_id : void 0)) {
        return Page.shell.handleSelectUserClick();
      }
      if (Page.user != null ? Page.user.hub : void 0) {
        var identity = Page.getUserIdentity();
        Page.cmd("wrapperConfirm", [
          _("You already have a profile on hub") + " <b>" + this.getHubTitle(Page.user.hub) + "</b>.<br>" + _("Are you sure you want to create a new one?"),
          _("Create new profile")
        ], () => {
          if (identity === Page.getUserIdentity()) this.joinHub(hub);
        });
      } else {
        this.joinHub(hub);
      }
      return false;
    }

    joinHub(hub) {
      if (!PostRemoval.notify(hub) || this.joining[hub]) return;
      if (!Page.canJoinHub(hub, this.hubs.find((site) => site.address === hub))) {
        this.update();
        return;
      }
      this.joining[hub] = true;
      Page.projector.scheduleRender();
      HubActions.joinHub(hub, null, (ok) => {
        delete this.joining[hub];
        this.update();
      });
    }

    // One stable handler for every hub kebab (maquette handler identity rule);
    // the menu items are decided at click time from the hub's state.
    handleMenuClick(e) {
      var hub = e.currentTarget.attributes.address.value;
      var menu = this.menus[hub];
      if (!menu) {
        menu = this.menus[hub] = new Menu();
      }
      menu.items = [];
      if (this.isJoined(hub)) {
        menu.items.push([
          _("Leave hub"), (() => {
            HubActions.leaveHub(hub, () => {
              this.update();
            });
            return false;
          })
        ]);
      } else {
        menu.items.push([
          _("Stop seeding"), (() => {
            HubActions.stopSeeding(hub, () => {
              this.update();
            });
            return false;
          })
        ]);
      }
      menu.toggle();
      return false;
    }

    handleCopyClick(e) {
      var address = e.currentTarget.attributes.address.value;
      if (!PostRemoval.notify(address)) return false;
      var notify = function() {
        Page.cmd("wrapperNotification", ["done", _("Address copied"), 3000]);
      };
      var fallback = function() {
        var field = document.createElement("textarea");
        field.value = address;
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.appendChild(field);
        field.focus();
        field.select();
        try {
          document.execCommand("copy");
          notify();
        } catch (err) {
          Page.cmd("wrapperNotification", ["error", _("Copy failed")]);
        }
        field.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(address).then(notify, fallback);
      } else {
        fallback();
      }
      return false;
    }

    handleAddInput(e) {
      this.add_value = e.target.value;
    }

    handleAddKeydown(e) {
      if (e.keyCode === 13) {
        return this.handleAddClick();
      }
      return true;
    }

    handleAddClick() {
      var address = HubCommunity.normalizeAddress(this.add_value);
      if (!address) {
        Page.cmd("wrapperNotification", ["error", _("Invalid hub address (should start with epix1)")]);
        return false;
      }
      if (!PostRemoval.notify(address)) {
        this.add_value = "";
        Page.projector.scheduleRender();
        return false;
      }
      if (Page.merged_sites[address]) {
        Page.cmd("wrapperNotification", ["info", _("You already seed this hub")]);
        return false;
      }
      // An address is a metadata preview, not consent to fetch its content.
      this.previewHub(address);
      this.add_value = "";
      this.update();
      return false;
    }

    canCreateHub() {
      var ref;
      return !!((Page.site_info != null ? Page.site_info.cert_user_id : void 0) && ((ref = Page.user) != null ? ref.hub : void 0));
    }

    getDefaultHubAddress() {
      var ref, ref1;
      var default_hubs = ((ref = Page.site_info.content) != null ? (ref1 = ref.settings) != null ? ref1.default_hubs : void 0 : void 0) || {};
      for (var address in default_hubs) {
        if (Page.canJoinHub(address)) return address;
      }
      return null;
    }

    handleCreateHubClick() {
      if (!this.canCreateHub()) {
        Page.cmd("wrapperNotification", ["info", _("You need a profile for this feature")]);
        return false;
      }
      this.create_visible = true;
      Page.projector.scheduleRender();
      return false;
    }

    handleCreateCloseClick() {
      if (!this.creating) {
        this.create_visible = false;
        Page.projector.scheduleRender();
      }
      return false;
    }

    handleCreateScrimClick(e) {
      if (e.target === e.currentTarget) {
        return this.handleCreateCloseClick();
      }
      return true;
    }

    handleCreateTitleInput(e) {
      this.create_title = e.target.value;
    }

    handleCreateTitleKeydown(e) {
      if (e.keyCode === 13) {
        return this.handleCreateSubmit();
      }
      return true;
    }

    handleCreateDescriptionInput(e) {
      this.create_description = e.target.value;
    }

    setCreateStatus(text) {
      this.create_status = text;
      Page.projector.scheduleRender();
    }

    handleCreateSubmit() {
      if (this.creating || !this.canCreateHub()) return false;
      const title = this.create_title.trim();
      if (!title) {
        Page.cmd("wrapperNotification", ["error", _("Hub name is required")]);
        return false;
      }
      const source = this.getDefaultHubAddress();
      if (!source) {
        Page.cmd("wrapperNotification", ["error", _("Download a featured hub before creating your own.")]);
        return false;
      }
      this.finishHubSetup(null, {source, title, description: this.create_description.trim()});
      return false;
    }

    pendingHub(address) {
      const pending = Page.local_storage?.pending_hub;
      return pending && pending.address === address && pending.identity === Page.getUserIdentity() ? pending : null;
    }

    // A clone is owned, served and visible via mergerSiteList as soon as
    // siteClone returns. Never re-download it or redirect away from setup.
    async finishHubSetup(address, options) {
      if (this.creating || !this.canCreateHub()) return;
      if (address && Page.local_storage?.pending_hub?.address === address && !this.pendingHub(address)) return;
      const creator = Page.user;
      const identity = Page.getUserIdentity();
      const generation = Page.user_identity_generation;
      const current = () => identity === Page.getUserIdentity() && generation === Page.user_identity_generation;
      const ensureCurrent = () => {
        if (!current()) throw new Error(_("The account changed. Resume setup with the original account."));
        if (address && !PostRemoval.allowed(address)) throw new Error(PostRemoval.message(PostRemoval.check(address)));
      };
      this.creating = true;
      try {
        let pending = options || this.pendingHub(address);
        if (!address) {
          this.setCreateStatus(_("Creating your hub..."));
          const result = await Page.cmd("siteClone", {address: pending.source, redirect: false});
          address = HubCommunity.normalizeAddress(result?.address);
          if (!address || address === pending.source || address === Page.address) throw new Error(_("Invalid clone address"));
        }
        ensureCurrent();
        this.resume_attempted[address] = true;
        this.setCreateStatus(_("Configuring your new hub..."));
        // Bind recovery to this exact clone and account, never to the first
        // owned hub with an empty admin field.
        if (pending) {
          Page.local_storage.pending_hub = {...pending, address, identity, ts: Time.timestamp()};
          Page.saveLocalStorage();
        }
        const sites = await Page.cmd("mergerSiteList", true);
        const site = sites?.[address];
        if (!site?.settings?.own || !site.privatekey || this.isDefault(address)) throw new Error(_("Owned hub not found"));
        const prefix = "merged-EpixPost/" + address + "/";
        const read = async (file) => {
          const text = await Page.cmd("fileGet", {inner_path: prefix + file, required: false});
          if (typeof text !== "string") throw new Error(_("Could not read the hub configuration."));
          return JSON.parse(text);
        };
        const content = await read("content.json");
        const users = await read("data/users/content.json");
        ensureCurrent();
        const source = pending?.source || content.cloned_from;
        if (!this.isDefault(source) || !PostRemoval.allowed(source) || (!pending && content.admin_xid)) {
          throw new Error(_("This hub cannot be configured from the selected template."));
        }
        const admin = creator.getDirectory();
        const prepared = HubTemplate.prepare({address, source, site, content, users, admin,
          title: pending?.title || content.title, description: pending?.description ?? content.description});
        if (!pending) {
          Page.local_storage.pending_hub = {address, identity, source, title: prepared.root.title,
            description: prepared.root.description, ts: Time.timestamp()};
          Page.saveLocalStorage();
        }
        // sitePublish signs each manifest with the stored owner key. The
        // user rules must be signed before the first profile is published.
        for (const [file, manifest] of [["content.json", prepared.root], ["data/users/content.json", prepared.users]]) {
          ensureCurrent();
          const inner_path = prefix + file;
          const written = await Page.cmd("fileWrite", [inner_path, Text.fileEncode(manifest)]);
          if (written !== "ok") throw new Error(_("Could not save the hub configuration."));
          ensureCurrent();
          const published = await Page.cmd("sitePublish", {inner_path, privatekey: "stored"});
          if (published !== "ok") throw new Error(_("Could not publish the hub configuration."));
        }
        ensureCurrent();
        this.admin_xids[address] = admin;
        this.setCreateStatus(_("Creating your profile on the new hub..."));
        const profilePath = prefix + "data/users/" + admin + "/data.json";
        const profile = await Page.cmd("fileGet", {inner_path: profilePath, required: false});
        ensureCurrent();
        if (profile === null) {
          const joined = await new Promise(resolve => HubActions.joinHub(address, null, resolve));
          if (!joined) throw new Error(_("Profile creation was not published."));
        } else if (!Page.user_hubs[address]) {
          // Retry a previous write whose publish was interrupted, without
          // replacing any existing profile data.
          if (typeof profile !== "string" || JSON.parse(profile)?.hub !== address ||
              await Page.cmd("sitePublish", {inner_path: profilePath}) !== "ok") {
            throw new Error(_("Could not publish the existing profile."));
          }
          Page.checkUser();
        }
        ensureCurrent();
        this.setCreateStatus(_("Announcing your hub..."));
        const announced = await new Promise(resolve => creator.announceHub(address, prepared.root.title,
          prepared.root.description || "", resolve, current));
        if (announced !== "ok") throw new Error(announced?.error || _("Could not announce your hub."));
        ensureCurrent();
        if (this.pendingHub(address)) delete Page.local_storage.pending_hub;
        Page.saveLocalStorage();
        this.create_title = "";
        this.create_description = "";
        this.create_visible = false;
        Page.cmd("wrapperNotification", ["done", _("Your hub is ready!"), 8000]);
        Page.updateSiteInfo(() => this.update());
      } catch (error) {
        if (address) {
          this.create_visible = false;
          this.update();
        }
        Page.cmd("wrapperNotification", ["error", _("Hub creation failed") + " — " +
          (error?.error || error?.message || _("Please try again."))]);
      } finally {
        this.creating = false;
        this.setCreateStatus(null);
      }
    }

    // Reloads may interrupt setup even after the root or profile is signed.
    checkPendingHub() {
      const address = Page.local_storage?.pending_hub?.address;
      if (!address || this.creating || this.resume_attempted[address] || !this.canCreateHub()) return;
      const pending = this.pendingHub(address);
      if (!pending || !Number.isFinite(pending.ts) || Time.timestamp() - pending.ts > 30 * 60) return;
      if (!PostRemoval.allowed(address) || !PostRemoval.allowed(pending.source)) return;
      this.finishHubSetup(address);
    }

    // Cached admin_xid for a hub card: the mergerSiteList content summary
    // usually carries it; fall back to a lazy fileGet of the hub's merged
    // content.json (seeded hubs only). Returns null while unknown.
    getAdminXid(hub) {
      var address = hub.address;
      if (this.admin_xids[address] != null) {
        return this.admin_xids[address];
      }
      if (hub.content && typeof hub.content.admin_xid === "string") {
        this.admin_xids[address] = hub.content.admin_xid;
        return this.admin_xids[address];
      }
      if (hub.type !== "seeded") {
        return null;
      }
      if (!this.admin_fetching[address]) {
        this.admin_fetching[address] = true;
        Page.cmd("fileGet", {
          "inner_path": "merged-EpixPost/" + address + "/content.json",
          "required": false
        }, (res) => {
          var admin = "";
          if (res) {
            try {
              var content = JSON.parse(res);
              admin = typeof content.admin_xid === "string" ? content.admin_xid : "";
            } catch (err) {
              admin = "";
            }
          }
          this.admin_xids[address] = admin;
          Page.projector.scheduleRender();
        });
      }
      return null;
    }

    handleFinishSetupClick(e) {
      var hub = e.currentTarget.attributes.address.value;
      if (!this.canCreateHub()) {
        Page.cmd("wrapperNotification", ["info", _("You need a profile for this feature")]);
        return false;
      }
      if (!this.creating) {
        this.finishHubSetup(hub);
      }
      return false;
    }

    updateHubs() {
      var generation = ++this.refresh_generation;
      this.community.load();
      Page.cmd("mergerSiteList", true, (sites) => {
        if (generation !== this.refresh_generation) return;
        if (!sites || typeof sites !== "object" || Array.isArray(sites) || sites.error) {
          this.hub_error = _("Hub list could not be loaded. Try again.");
          this.loaded = true;
          Page.projector.scheduleRender();
          return;
        }
        this.hub_error = null;
        Page.cmd("dbQuery", "SELECT * FROM json WHERE directory LIKE 'data/users/%' AND file_name = 'data.json'", (users) => {
          if (generation !== this.refresh_generation) return;
          var site_users = {};
          (Array.isArray(users) ? users : []).forEach((user) => {
            if (!site_users[user.site]) site_users[user.site] = [];
            site_users[user.site].push(user);
          });
          this.hubs = Object.keys(sites).map((address) => Object.assign({}, sites[address], {
            address: address, users: site_users[address] || [], type: "seeded"
          }));
          this.loaded = true;
          Page.projector.scheduleRender();
        });
        this.default_hubs = [];
        var defaults = ((Page.site_info.content && Page.site_info.content.settings) || {}).default_hubs || {};
        Object.keys(defaults).forEach((address) => {
          if (!sites[address]) this.default_hubs.push({users: [], address: address, content: defaults[address], type: "available"});
        });
        this.updateDiscover(sites, generation);
        this.checkPendingHub();
      });
    }

    // Discovery reads only metadata already in the local merger database.
    updateDiscover(sites, generation) {
      Page.cmd("dbQuery", "SELECT hub_announce.*, json.directory, json.cert_user_id, json.site FROM hub_announce LEFT JOIN json USING (json_id) ORDER BY date_added DESC", (rows) => {
        if (generation !== this.refresh_generation) return;
        var discover = [];
        var seen = new Set(this.default_hubs.map((hub) => hub.address));
        (Array.isArray(rows) ? rows : []).concat(Object.values(this.manual_hubs)).forEach((row) => {
          var address = HubCommunity.normalizeAddress(row.address);
          if (!address || !PostRemoval.allowedRow(row) || seen.has(address) || sites[address] || address === Page.address) return;
          seen.add(address);
          discover.push(Object.assign({}, row, {address: address}));
        });
        this.discover = discover;
        Page.projector.scheduleRender();
      });
    }

    renderHub(hub) {
      if (!PostRemoval.allowed(hub.address)) return PostRemoval.render(hub.address);
      var rendered = 0;
      var address = hub.address;
      var seeded = hub.type === "seeded";
      var ready = seeded && Page.canJoinHub(address, hub);
      var joined = this.isJoined(address);
      var active = this.isActive(address);
      var menu = this.menus[address];
      var title = (hub.content != null ? hub.content.title : void 0) || address.slice(0, 16) + "...";
      var admin = this.getAdminXid(hub);
      // A failure after signing the root still needs a way to retry.
      var setup_unfinished = seeded && hub.settings?.own && !this.isDefault(address) &&
        (this.pendingHub(address) || (admin === "" && Page.local_storage?.pending_hub?.address !== address));
      return h("div.hub.card.hub-detail", {
        key: address + hub.type
      }, [
        h("div.hub-head", [
          h("div.hub-headmain", [
            h("div.name", title),
            // Badge labels: "Featured" = listed in the app's
            // settings.default_hubs, "Default" = where new posts go
            // (the user's posting hub, Page.user.hub)
            h("div.hub-badges", [
              this.isDefault(address) ? h("span.hub-badge.badge-default", _("Featured")) : void 0,
              seeded ? h("span.hub-badge.badge-seeding", _("Seeding")) : void 0,
              joined && !active ? h("span.hub-badge.badge-joined", _("Joined")) : void 0,
              active ? h("span.hub-badge.badge-active", _("Default")) : void 0
            ])
          ]),
          h("div.hub-actions", [
            !ready ? this.renderDownload(address) : void 0,
            setup_unfinished ? h("a.button.button-small.button-submit", {
              href: "#Finish:" + address,
              address: address,
              onclick: this.handleFinishSetupClick,
              classes: {loading: this.creating}
            }, _("Finish hub setup")) : void 0,
            ready && !joined && !setup_unfinished ? h("a.button.button-small", {
              href: "#Join:" + address,
              address: address,
              onclick: this.handleJoinClick,
              classes: {loading: this.joining[address]}
            }, _("Join")) : void 0,
            seeded ? h("a.icon.icon-kebab.hub-kebab", {
              href: "#Menu:" + address,
              title: _("More"),
              address: address,
              onclick: Page.returnFalse,
              onmousedown: this.handleMenuClick
            }) : void 0,
            menu ? menu.render(".menu-right" + (joined ? ".menu-danger" : "")) : void 0
          ])
        ]),
        this.renderDownloadStatus(address),
        this.community.renderSummary(address),
        hub.content && hub.content.description ? h("div.intro", hub.content.description) : void 0,
        h("a.hub-address", {
          href: "#Copy:" + address,
          title: _("Copy address"),
          address: address,
          onclick: this.handleCopyClick
        }, address.slice(0, 14) + "..." + address.slice(-6)),
        hub.users.length ? h("div.avatars", [
          hub.users.map((user) => {
            if ((user.avatar !== "jpg" && user.avatar !== "png") || rendered >= 4) {
              return "";
            }
            var avatar = "merged-EpixPost/" + hub.address + "/" + user.directory + "/avatar." + user.avatar;
            rendered += 1;
            return h("a.avatar", {
              key: user.directory,
              title: user.user_name,
              style: "background-image: url('" + avatar + "')"
            });
          }),
          hub.users.length - rendered > 0 ? h("a.avatar.empty", "+" + (hub.users.length - rendered)) : void 0
        ]) : void 0,
        h("div.hub-stats", [
          h("span.hub-stat", hub.users.length + " " + _("users")),
          seeded && hub.peers != null ? h("span.hub-stat", hub.peers + " " + _("peers")) : void 0,
          admin ? h("span.hub-stat.hub-admin", _("Admin:") + " " + Text.formatUsername(admin)) : void 0
        ])
      ]);
    }

    // A hub announced by another user: not seeded yet, so its content.json
    // (and admin_xid) is unknown until the visitor downloads it. Verified =
    // the announcer's directory matches the hub's declared admin_xid.
    renderDiscoverHub(row) {
      var address = row.address;
      if (!PostRemoval.allowed(address)) return PostRemoval.render(address);
      var announcer = (row.directory || "").replace(/^data\/users\//, "");
      var admin = this.admin_xids[address];
      var verified = admin != null && admin !== "" && admin === announcer;
      return h("div.hub.card.hub-detail.hub-discover", {
        key: "discover-" + address
      }, [
        h("div.hub-head", [
          h("div.hub-headmain", [
            h("div.name", row.title || address.slice(0, 16) + "..."),
            verified ? h("div.hub-badges", [
              h("span.hub-badge.badge-verified", _("Verified"))
            ]) : void 0
          ]),
          h("div.hub-actions", [
            this.renderDownload(address)
          ])
        ]),
        this.renderDownloadStatus(address),
        this.community.renderSummary(address),
        row.description ? h("div.intro", row.description) : void 0,
        h("a.hub-address", {
          href: "#Copy:" + address,
          title: _("Copy address"),
          address: address,
          onclick: this.handleCopyClick
        }, address.slice(0, 14) + "..." + address.slice(-6)),
        h("div.hub-stats", [
          announcer ? h("span.hub-stat", _("Announced by") + " " + Text.formatUsername(announcer) + (verified ? "" : " " + _("(unverified)"))) : h("span.hub-stat", _("Address preview; publisher not verified")),
          row.date_added ? h("span.hub-stat", Time.since(row.date_added)) : void 0
        ])
      ]);
    }

    renderCreateHubButton() {
      var enabled = this.canCreateHub();
      return h("div.hub-create-row", [
        h("a.button.button-submit.button-create-hub", {
          href: "#Create+hub",
          title: enabled ? _("Create Hub") : _("You need a profile for this feature"),
          onclick: this.handleCreateHubClick,
          classes: {disabled: !enabled, loading: this.creating && !this.create_visible}
        }, _("Create Hub"))
      ]);
    }

    renderCreateModal() {
      if (!this.create_visible) {
        return void 0;
      }
      return h("div.composer-scrim", {
        key: "hub-create",
        onclick: this.handleCreateScrimClick
      }, [
        h("div.composer-modal.hub-create-modal", [
          h("div.composer-head", [
            h("a.icon.icon-close.composer-close", {
              href: "#Close",
              title: _("Close"),
              onclick: this.handleCreateCloseClick
            }),
            h("h2.hub-create-title", _("Create your own hub"))
          ]),
          h("p.hub-create-note", _("A hub stores profiles and posts. Your account becomes its admin.")),
          h("input.text.hub-create-name", {
            placeholder: _("Hub name"),
            value: this.create_title,
            oninput: this.handleCreateTitleInput,
            onkeydown: this.handleCreateTitleKeydown
          }),
          h("textarea.hub-create-description", {
            placeholder: _("Description"),
            value: this.create_description,
            oninput: this.handleCreateDescriptionInput
          }),
          h("div.hub-create-actions", [
            this.create_status ? h("span.hub-create-status", [
              h("span.spinner"),
              h("span.hub-create-status-text", this.create_status)
            ]) : void 0,
            h("a.button.button-submit", {
              href: "#Create",
              onclick: this.handleCreateSubmit,
              classes: {loading: this.creating}
            }, _("Create"))
          ])
        ])
      ]);
    }

    renderAddHub() {
      return h("div.hub-add", [
        h("h2.sep", {key: "preview-title"}, _("Preview hub by address")),
        h("div.hub-add-row", [
          h("input.text", {
            placeholder: _("Hub address (epix1...)"),
            value: this.add_value,
            oninput: this.handleAddInput,
            onkeydown: this.handleAddKeydown
          }),
          h("a.button.button-submit", {
            href: "#Add+hub",
            onclick: this.handleAddClick
          }, _("Preview"))
        ])
      ]);
    }

    render() {
      if (!Page.sitePermissions().includes("Merger:EpixPost")) {
        if (!Page.on_loaded.resolved) Page.on_loaded.resolve();
        return h("div#Content.center.content-hubs", [
          h("h1", _("Hubs")),
          h("div.hubs-note", _("Enable data merging to connect to hubs and read their posts.")),
          this.community.renderFilters(),
          h("button.button.button-submit", {type: "button", onclick: Page.shell.handleSelectUserClick}, _("Enable data merging"))
        ]);
      }
      if (this.loaded && !Page.on_loaded.resolved) {
        Page.on_loaded.resolve();
      }
      if (this.need_update) {
        this.log("Updating");
        this.need_update = false;
        this.updateHubs();
      }
      // Announcements can arrive before their signed reports. Reuse a
      // previous result during refresh only for the same set of sources.
      const reportsReady = this.community.loaded || this.community.verified_sources === this.community.reportSources();
      let filtered = 0;
      const visible = (hub) => {
        if (!this.community.reasons(hub.address).length) return true;
        filtered++;
        return this.community.show_filtered;
      };
      const available = reportsReady ? this.default_hubs.filter(visible) : [];
      const discover = reportsReady ? this.discover.filter(visible) : [];
      return h("div#Content.center.content-hubs", [
        h("h1", _("Hubs")),
        h("div.hubs-note", _("Hubs store profiles and posts. Epix Post downloads the first featured hub on setup. You choose any additional hubs.")),
        PostRemoval.renderStatus(),
        this.community.renderFilters(),
        this.renderCreateHubButton(),
        this.hub_error ? h("p.hub-community-error", {key: "hub-error", role: "alert"}, [this.hub_error, " ", h("button.button.button-small", {type: "button", onclick: this.update}, _("Retry"))]) : void 0,
        this.hubs.length ? h("h2.sep", {key: "seeded-title"}, _("Hubs you seed")) : void 0,
        h("div.hubs.hubs-seeded", this.hubs.map(this.renderHub)),
        this.community.renderFiltered(filtered),
        available.length ? h("h2.sep", {key: "available-title"}, _("Available hubs")) : void 0,
        h("div.hubs.hubs-default", available.map(this.renderHub)),
        discover.length ? h("h2.sep", {key: "discover-title"}, _("Discover hubs")) : void 0,
        h("div.hubs.hubs-discover", discover.map(this.renderDiscoverHub)),
        this.renderAddHub(),
        this.renderCreateModal(),
        this.community.renderDialog()
      ]);
    }

    update() {
      this.need_update = true;
      Page.projector.scheduleRender();
    }
  }

  Object.assign(ContentHubs.prototype, LogMixin);
  window.ContentHubs = ContentHubs;

})();
