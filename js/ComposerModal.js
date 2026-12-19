(function() {
  function focusInput(element) { element.focus(); }

  // Shared post composer (rail Post button, mobile FAB and the fake input on
  // the feed all open it via Page.composer.open()). Desktop: centered modal;
  // mobile: full screen sheet (CSS).
  class ComposerModal {
    constructor() {
      this.open = this.open.bind(this);
      this.close = this.close.bind(this);
      this.handleScrimClick = this.handleScrimClick.bind(this);
      this.handleCloseClick = this.handleCloseClick.bind(this);
      this.handleInput = this.handleInput.bind(this);
      this.handleUpload = this.handleUpload.bind(this);
      this.handleUploadClick = this.handleUploadClick.bind(this);
      this.handleImageClose = this.handleImageClose.bind(this);
      this.handleMagnetClick = this.handleMagnetClick.bind(this);
      this.handleMagnetInput = this.handleMagnetInput.bind(this);
      this.handleMagnetClose = this.handleMagnetClose.bind(this);
      this.handleHubChange = this.handleHubChange.bind(this);
      this.handlePostSubmit = this.handlePostSubmit.bind(this);
      this.render = this.render.bind(this);
      this.visible = false;
      this.char_limit = 5000;
      this.drafts = new Map();
      this.startNewPost = this.startNewPost.bind(this);
    }

    identity() {
      return Page.getUserIdentity ? Page.getUserIdentity() : Page.user?.auth_address;
    }

    newDraft(identity) {
      const draft = {
        identity, hub: null, image: new ImagePreview(), magnet: "", show_magnet: false,
        field: new Autosize({
          placeholder: _("What's happening?"),
          "class": "postfield",
          oninput: this.handleInput
        })
      };
      this.drafts.set(identity, draft);
      return draft;
    }

    get field_post() { return this.draft.field; }

    startNewPost() {
      if (!this.field_post.loading) {
        this.drafts.delete(this.draft.identity);
        this.open();
      }
      return false;
    }

    open() {
      var ref;
      if (!((ref = Page.user) != null ? ref.hub : void 0)) {
        // No profile yet: send the user to the relevant setup step instead
        if (Page.site_info != null ? Page.site_info.cert_user_id : void 0) {
          Page.setUrl("?Create+profile");
        } else {
          Page.shell.handleSelectUserClick();
        }
        return;
      }
      this.visible = true;
      // Returning to a draft must never move it to a different account or
      // destination just because the reader changed the feed filter.
      const identity = this.identity();
      this.draft = this.drafts.get(identity) || this.newDraft(identity);
      const draft = this.draft;
      if (!draft.field.attrs.value && !draft.image.base64uri && !draft.magnet) {
        const feedHub = Page.local_storage?.settings?.feed_hub;
        draft.hub = feedHub && Page.user_hubs[feedHub] ? feedHub : Page.user.hub;
      }
      Page.projector.scheduleRender();
      setTimeout((() => {
        if (this.field_post.node) {
          return this.field_post.node.focus();
        }
      }), 100);
    }

    close() {
      this.visible = false;
      Page.projector.scheduleRender();
    }

    handleCloseClick() {
      this.close();
      return false;
    }

    handleScrimClick(e) {
      if (e.target === e.currentTarget) {
        this.close();
        return false;
      }
      return true;
    }

    handleInput(e) {
      this.field_post.attrs.value = e.target.value;
      RateLimit(300, this.field_post.autoHeight);
      Page.projector.scheduleRender();
    }

    handleUpload(base64uri, width, height) {
      const draft = this.draft;
      if (draft.field.loading || draft.saved) return;
      const image = draft.image = new ImagePreview();
      Object.assign(image, {base64uri, width, height});
      this.upload.getPreviewData(base64uri, 10, 10, (preview_data) => {
        image.preview_data = preview_data;
        Page.projector.scheduleRender();
      });
      Page.projector.scheduleRender();
    }

    handleUploadClick() {
      const draft = this.draft;
      if (draft.field.loading || draft.saved) return false;
      // The native picker and image resize can finish after an account switch.
      const upload = this.upload = new Uploadable((...args) => {
        if (this.draft === draft && this.upload === upload) this.handleUpload(...args);
      });
      upload.resize_width = 900;
      upload.resize_height = 700;
      upload.handleUploadClick();
      return false;
    }

    handleImageClose() {
      if (this.field_post.loading || this.draft.saved) return false;
      this.draft.image = new ImagePreview();
      Page.projector.scheduleRender();
      return false;
    }

    handleMagnetClick() {
      if (this.field_post.loading || this.draft.saved) return false;
      this.draft.show_magnet = !this.draft.show_magnet;
      Page.projector.scheduleRender();
      return false;
    }

    handleMagnetInput(e) {
      this.draft.magnet = e.target.value.trim();
      Page.projector.scheduleRender();
    }

    handleMagnetClose() {
      if (this.field_post.loading || this.draft.saved) return false;
      this.draft.magnet = "";
      this.draft.show_magnet = false;
      Page.projector.scheduleRender();
      return false;
    }

    handleHubChange(e) {
      if (this.field_post.loading || this.draft.saved || !PostRemoval.notify(e.target.value)) return;
      this.draft.hub = e.target.value;
      this.draft.error = null;
      Page.projector.scheduleRender();
    }

    getHubTitle(address) {
      return Page.getHubTitle(address);
    }

    // Posting to a hub other than the default one uses a temporary User
    // bound to that hub's row, so user.post writes into the right merged site.
    getPostUser() {
      const {identity, hub} = this.draft;
      if (identity !== this.identity() || !this.canPostTo(hub)) return null;
      if (hub === Page.user.hub) return Page.user;
      const user = new User({hub, auth_address: Page.user.auth_address});
      user.row = Page.user_hubs[hub];
      return user;
    }

    canPostTo(hub) {
      return Page.user?.hub && Page.user_hubs[hub] && Page.canJoinHub(hub) &&
        !Page.local_storage?.settings?.removed_hubs?.[hub];
    }

    handlePostSubmit() {
      const draft = this.draft;
      if (!this.visible || draft.field.loading || !PostRemoval.notify(draft.hub)) return false;
      const user = this.getPostUser();
      if (!user) {
        draft.error = _("The account or hub changed. Check your selection and try again.");
        Page.projector.scheduleRender();
        return false;
      }
      const value = draft.field.attrs.value || "";
      const {image, magnet, hub, identity} = draft;
      const hasMagnet = magnet && /^(magnet:\?|https?:\/\/)/i.test(magnet);
      if (!value.trim() && !image.base64uri && !hasMagnet) return false;
      if (image.base64uri && !image.preview_data) return false;
      const generation = Page.user_identity_generation;
      const isCurrent = () => identity === this.identity() && generation === Page.user_identity_generation &&
        this.canPostTo(hub);
      draft.field.loading = true;
      draft.error = null;
      const done = (result, saved) => {
        draft.field.loading = false;
        if (result === "ok") {
          this.drafts.delete(identity);
          if (draft === this.draft) this.close();
          Page.content.update();
        } else {
          draft.saved = saved;
          draft.error = saved ? _("Saved locally. Retry publishing this post without creating another copy.") :
            _("Could not save your post. Your draft is still here.");
        }
        Page.projector.scheduleRender();
      };
      if (draft.saved) {
        user.publishPost(hub, done);
      } else {
        const meta = {};
        if (image.base64uri) meta.img = image.preview_data;
        if (hasMagnet) meta.magnet = magnet;
        const data = image.base64uri ? image.base64uri.replace(/.*base64,/, "") : null;
        user.post(value, Object.keys(meta).length ? meta : null, data, done, isCurrent);
      }
      return false;
    }

    renderHubSelect() {
      const draft = this.draft;
      const hubs = Object.keys(Page.user_hubs || {}).filter((address) => PostRemoval.allowed(address));
      const selected = hubs.includes(draft.hub);
      // A feed may show a seeded hub where the reader has no posting profile.
      // Make the actual destination visible even when it is the only choice.
      const feedHub = Page.local_storage?.settings?.feed_hub;
      if (selected && hubs.length === 1 && (!feedHub || feedHub === draft.hub)) return void 0;
      return h("select.hub-select", {
        title: _("Post to hub"),
        value: selected ? draft.hub : "",
        disabled: draft.field.loading || !!draft.saved,
        onchange: this.handleHubChange
      }, [
        !selected ? h("option", {key: "missing", value: "", disabled: true, selected: true}, _("Choose a hub")) : void 0,
        hubs.map((address) => h("option", {
          key: address, value: address, selected: address === draft.hub
        }, this.getHubTitle(address)))
      ]);
    }

    render() {
      const draft = this.draft;
      if (!this.visible || draft.identity !== this.identity()) return void 0;
      draft.field.attrs.disabled = !!draft.saved;
      // Constructed before the language file loads: re-resolve on render
      this.field_post.attrs.placeholder = _("What's happening?");
      var value = this.field_post.attrs.value || "";
      return h("div.composer-scrim", {
        key: draft,
        onclick: this.handleScrimClick
      }, [
        h("div.composer-modal", [
          h("div.composer-head", [
            h("a.icon.icon-close.composer-close", {
              href: "#Close",
              title: _("Close"),
              onclick: this.handleCloseClick
            }),
            this.renderHubSelect(),
            h("a.button.button-submit.composer-submit", {
              href: "#Post",
              onclick: this.handlePostSubmit,
              classes: {
                loading: draft.field.loading || !!(draft.image.base64uri && !draft.image.preview_data)
              }
            }, draft.saved ? _("Retry") : _("Post"))
          ]),
          draft.error ? h("p.hub-community-error", {role: "alert"}, [
            draft.error, draft.saved ? h("button.button.button-small", {type: "button", onclick: this.startNewPost}, _("New post")) : void 0
          ]) : void 0,
          h("div.composer-body", [
            Page.user && Page.user.hub ? Page.user.renderAvatar(undefined, 44) : void 0,
            h("div.composer-field", this.field_post.render())
          ]),
          draft.image.base64uri ? h("div.image", {
            style: "aspect-ratio: " + draft.image.width + " / " + draft.image.height + "; background-image: url(" + draft.image.base64uri + ")"
          }, [
            h("a.close.icon.icon-close", {
              href: "#Remove",
              title: _("Remove image"),
              onclick: this.handleImageClose
            })
          ]) : void 0,
          draft.show_magnet ? h("div.magnet-row", [
            h("input.magnet-input", {
              type: "text",
              placeholder: "magnet:?xt=…  or  https://…/video.torrent",
              value: draft.magnet,
              disabled: draft.field.loading || !!draft.saved,
              oninput: this.handleMagnetInput,
              afterCreate: focusInput
            }),
            draft.magnet ? h("a.icon.icon-close.magnet-clear", {
              href: "#Clear",
              title: _("Remove magnet"),
              onclick: this.handleMagnetClose
            }) : void 0
          ]) : void 0,
          h("div.composer-foot", [
            h("a.icon.icon-image.link", {
              href: "#Image",
              title: _("Add image"),
              onclick: this.handleUploadClick
            }),
            h("a.icon.icon-magnet.link", {
              href: "#Magnet",
              title: _("Attach a video by magnet link"),
              classes: {
                active: draft.show_magnet || !!draft.magnet
              },
              onclick: this.handleMagnetClick
            }),
            h("span.char-count", {
              classes: {
                warn: value.length > this.char_limit
              }
            }, value.length ? value.length + " / " + this.char_limit : "")
          ])
        ])
      ]);
    }
  }

  Object.assign(ComposerModal.prototype, LogMixin);
  window.ComposerModal = ComposerModal;

})();
