(function() {

  class ContentCreateProfile {
    constructor() {
      this.update = this.update.bind(this);
      this.render = this.render.bind(this);
      this.renderDefaultHubs = this.renderDefaultHubs.bind(this);
      this.renderSeededHubs = this.renderSeededHubs.bind(this);
      this.renderHub = this.renderHub.bind(this);
      this.updateHubs = this.updateHubs.bind(this);
      this.joinHub = this.joinHub.bind(this);
      this.handleJoinClick = this.handleJoinClick.bind(this);
      this.loaded = true;
      this.hubs = [];
      this.refresh_generation = 0;
      this.need_update = true;
      this.creation_status = [];
    }

    handleJoinClick(e) {
      var hub_address = e.currentTarget.attributes.address.value;
      if (!PostRemoval.notify(hub_address)) return false;
      if (!Page.user || !Page.user.hub) return this.joinHub(hub_address);
      var identity = Page.getUserIdentity();
      var hub_name = Page.getHubTitle(Page.user.hub);
      Page.cmd("wrapperConfirm", [
        _("You already have a profile on hub") + " <b>" + hub_name + "</b>.<br>" + _("Are you sure you want to create a new one?"),
        _("Create new profile")
      ], () => {
        if (identity === Page.getUserIdentity()) this.joinHub(hub_address);
      });
      return false;
    }

    joinHub(hub) {
      if (this.creation_status.length) return false;
      if (!this.hubs.some((site) => site.address === hub && Page.canJoinHub(hub, site))) {
        Page.setUrl("?Hubs");
        return false;
      }
      HubActions.joinHub(hub, ((status) => {
        this.creation_status.push(status);
        Page.projector.scheduleRender();
      }), ((ok) => {
        this.creation_status = [];
        if (ok) {
          Page.setUrl("?Home");
        }
        Page.projector.scheduleRender();
      }));
      return false;
    }

    updateHubs() {
      // The picker only lists local, complete hubs. Discovery and report
      // verification are handled by the Hubs page and first-run setup.
      var generation = ++this.refresh_generation;
      return Page.cmd("mergerSiteList", true, (sites) => {
        if (generation !== this.refresh_generation) return;
        if (!sites || typeof sites !== "object" || Array.isArray(sites) || sites.error) {
          this.hubs = [];
          this.hub_error = _("Hub list could not be loaded. Try again.");
          Page.projector.scheduleRender();
          return;
        }
        this.hub_error = null;
        this.hubs = Object.keys(sites).filter((address) => Page.canJoinHub(address, sites[address]))
          .map((address) => Object.assign({}, sites[address], {address: address, users: []}));
        Page.projector.scheduleRender();
        if (!this.hubs.length) return;
        // Avatars are optional. A slow index rebuild must not delay joining.
        Page.cmd("dbQuery", "SELECT site, directory, user_name, avatar FROM json WHERE directory LIKE 'data/users/%' AND file_name = 'data.json'", (users) => {
          if (generation !== this.refresh_generation || !Array.isArray(users)) return;
          var bySite = new Map(this.hubs.map((hub) => [hub.address, hub.users]));
          users.forEach((user) => {
            if (bySite.has(user.site)) bySite.get(user.site).push(user);
          });
          Page.projector.scheduleRender();
        });
      });
    }

    renderHub(hub) {
      if (!PostRemoval.allowed(hub.address)) return PostRemoval.render(hub.address);
      var rendered = 0;
      return h("div.hub.card", {
        key: hub.address,
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp
      }, [
        h("a.button.button-join.button-submit", {
          href: "#Join:" + hub.address,
          address: hub.address,
          onclick: this.handleJoinClick
        }, _("Join")), h("div.avatars", [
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
          }), hub.users.length - rendered > 0 ? h("a.avatar.empty", "+" + (hub.users.length - rendered)) : void 0
        ]), h("div.name", hub.content.title), h("div.intro", hub.content.description)
      ]);
    }

    renderSeededHubs() {
      return h("div.hubs.hubs-seeded", this.hubs.map(this.renderHub));
    }

    renderDefaultHubs() {
      return h("div.hubs.hubs-default", [
        h("p", _("Review community reports and choose which hubs to download on the Hubs page.")),
        h("a.button", {href: "?Hubs", onclick: Page.handleLinkClick}, _("Choose a hub"))
      ]);
    }

    handleSelectUserClick() {
      Page.cmd("certXid", {});
      return false;
    }

    render() {
      if (this.loaded && !Page.on_loaded.resolved) {
        Page.on_loaded.resolve();
      }
      if (this.need_update) {
        this.updateHubs();
        this.need_update = false;
      }
      return h("div#Content.center.content-signup", [
        h("h1", _("Create new profile")), h("a.button.button-submit.button-certselect.certselect", {
          href: "#Select+user",
          onclick: this.handleSelectUserClick
        }, [h("div.icon.icon-profile"), (Page.site_info != null ? Page.site_info.cert_user_id : void 0) ? _("As:") + " " + Page.site_info.cert_user_id : _("Select ID...")]), this.creation_status.length > 0 ? h("div.creation-status", {
          enterAnimation: Animation.slideDown,
          exitAnimation: Animation.slideUp
        }, [
          this.creation_status.map((creation_status) => {
            return h("h3", {
              key: creation_status,
              enterAnimation: Animation.slideDown,
              exitAnimation: Animation.slideUp
            }, creation_status);
          })
        ]) : Page.site_info && Page.site_info.cert_user_id ? h("div.hubs", {
          enterAnimation: Animation.slideDown,
          exitAnimation: Animation.slideUp
        }, [
          this.hub_error ? h("p.hub-community-error", {role: "alert"}, [this.hub_error, " ", h("button.button.button-small", {type: "button", onclick: this.update}, _("Retry"))]) : void 0,
          this.hubs.length ? h("div.hubselect.seeded", {
            enterAnimation: Animation.slideDown,
            exitAnimation: Animation.slideUp
          }, [h("h2", _("Seeded hubs")), this.renderSeededHubs()]) : void 0, h("div.hubselect.default", {
            enterAnimation: Animation.slideDown,
            exitAnimation: Animation.slideUp
          }, [h("h2", _("Find a hub")), this.renderDefaultHubs()]), h("h5", _("The hub only decides where your profile is stored. You can reach every user from any hub."))
        ]) : void 0
      ]);
    }

    update() {
      this.need_update = true;
      return Page.projector.scheduleRender();
    }
  }

  Object.assign(ContentCreateProfile.prototype, LogMixin);
  window.ContentCreateProfile = ContentCreateProfile;

})();
