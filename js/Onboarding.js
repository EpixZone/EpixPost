(function() {

  // Setup card rendered by ContentFeed above the timeline until the visitor
  // has everything needed to post: the Merger permission, an account
  // certificate and a profile on a hub. State is derived fresh on every
  // render, so the card reacts to siteInfo pushes without any reload.
  class Onboarding {
    constructor() {
      this.getState = this.getState.bind(this);
      this.isHubConnected = this.isHubConnected.bind(this);
      this.handleCtaClick = this.handleCtaClick.bind(this);
      this.handleXidInfoClick = this.handleXidInfoClick.bind(this);
      this.renderStep = this.renderStep.bind(this);
      this.render = this.render.bind(this);
    }

    getState() {
      if (!Page.site_info || !Page.site_info.settings) return null;
      var perm = Page.site_info.settings.permissions.includes("Merger:EpixPost");
      var connected = this.isHubConnected();
      var address = Page.firstHubAddress();
      var download = address && PostRemoval.allowed(address) && Page.getHubDownload(address);
      return {
        perm: perm,
        cert: Page.site_info.cert_user_id,
        profile: !!Page.user?.hub,
        hub_connected: connected,
        downloading: perm && !connected && Page.hubSyncActive(),
        failure: !connected && download && (download.state === "error" || download.state === "unavailable") ? download.message : null,
        reports_error: perm && !connected && Page.content_hubs.community.error
      };
    }

    isHubConnected() {
      return Object.keys(Page.merged_sites || {}).some((address) => Page.canJoinHub(address));
    }

    // One stable handler for the primary CTA (maquette requires the handler
    // identity to stay the same between renders), branching at click time.
    handleCtaClick() {
      var state = this.getState();
      if (!state) {
        return false;
      }
      if (!state.perm) {
        // Same request the boot prompt makes - this is the way back for a
        // visitor who dismissed that dialog.
        Page.requestMergerPermission();
      } else if (!state.hub_connected) {
        Page.navigate("?Hubs");
      } else if (!state.cert) {
        Page.cmd("certXid", {});
      } else if (!state.profile) {
        Page.navigate("?Create+profile");
      }
      return false;
    }

    handleXidInfoClick() {
      Page.cmd("wrapperOpenWindow", ["/" + Page.xid_site + "/"]);
      return false;
    }

    renderStep(num, title, done, active) {
      return h("div.onboarding-step", {
        key: "step-" + num,
        classes: {
          done: done,
          active: active,
          pending: !done && !active
        }
      }, [
        h("span.onboarding-step-marker", done ? "✓" : String(num)),
        h("span.onboarding-step-title", title)
      ]);
    }

    render() {
      var state = this.getState();
      if (!state || (state.perm && state.profile)) return null;
      var action = !state.perm ? _("Enable data merging")
        : !state.hub_connected ? _("View hubs")
        : !state.cert ? _("Choose your xID") : _("Create profile");
      return h("div.onboarding", [
        h("div.onboarding-head", [
          h("img.onboarding-logo", {src: "img/logo.svg", alt: ""}),
          h("h2.onboarding-title", _("Welcome to Epix Post"))
        ]),
        h("p.onboarding-intro", [
          _("Epix Post is a decentralized social network with no central server."), " ",
          _("Your posts live on hubs: shared sites that you and other users seed together.")
        ]),
        h("div.onboarding-steps", [
          this.renderStep(1, _("Enable data merging"), state.perm, !state.perm),
          this.renderStep(2, _("Connect to a hub"), state.hub_connected, state.perm && !state.hub_connected),
          this.renderStep(3, state.cert ? _("Create profile") : _("Choose your xID"), state.profile, state.perm && state.hub_connected)
        ]),
        state.downloading ? h("div.onboarding-status", {key: "sync", role: "status"}, [
          h("span.spinner"),
          h("span.onboarding-status-text", _("Downloading") + " " + Page.getHubTitle(Page.hub_sync.address) + "…")
        ]) : state.failure ? h("p.hub-community-error", {key: "failure", role: "status"}, state.failure)
          : state.reports_error ? h("p.hub-community-error", {key: "reports-error", role: "alert"}, [
            state.reports_error, " ",
            h("button.button.button-small", {type: "button", onclick: Page.content_hubs.community.handleReload}, _("Retry reports"))
          ]) : void 0,
        h("div.onboarding-actions", [
          h("a.button.button-submit.onboarding-cta", {
            key: "cta",
            href: state.perm && !state.hub_connected ? "?Hubs" : "#Get+started",
            onclick: this.handleCtaClick
          }, action),
          h("a.link.onboarding-link", {
            key: "xid-info",
            href: "#What+is+an+xID",
            onclick: this.handleXidInfoClick
          }, _("What is an xID?"))
        ])
      ]);
    }
  }

  Object.assign(Onboarding.prototype, LogMixin);
  window.Onboarding = Onboarding;

})();
