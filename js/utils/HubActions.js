(function() {

  // Shared hub membership actions, used by the Hubs page and the Create
  // profile page. All functions are stateless and act on the account
  // currently selected in Page.site_info.
  var HubActions = {

    // Write the user's default profile data.json to the chosen hub.
    // on_status(text) reports progress (optional), cb(ok) fires when done.
    joinHub: function(hub, on_status, cb) {
      if (!PostRemoval.notify(hub)) { if (cb) cb(false); return; }
      const identity = Page.getUserIdentity();
      const generation = Page.user_identity_generation;
      let finished = false;
      const finish = (ok, error) => {
        if (finished) return;
        finished = true;
        if (error) Page.cmd("wrapperNotification", ["error", error]);
        if (cb) cb(ok);
      };
      // User.save checks this before writing, publishing and handling the
      // result. Also release the Join button if the account changes mid-save.
      const isCurrent = () => {
        if (finished) return false;
        if (identity !== Page.getUserIdentity() || generation !== Page.user_identity_generation ||
            !Page.site_info.cert_user_id || Page.local_storage?.settings?.removed_hubs?.[hub]) {
          finish(false, _("The account or hub changed. Check your selection and try again."));
          return false;
        }
        return true;
      };
      const user = new User({hub: hub, auth_address: Page.site_info.auth_address});
      Page.setHubRemoved(hub, false);
      if (on_status) on_status(_("Checking user on selected hub..."));
      // A missing manifest can also mean a previous publication failed.
      // Never replace that profile's data with a new empty record.
      const check = (file) => {
        if (!isCurrent()) return;
        Page.cmd("fileGet", {inner_path: user.getPath(hub) + "/" + file, required: false}, (found) => {
          if (!isCurrent()) return;
          if (found !== null) {
            finish(false, typeof found === "string" ? _("A profile already exists on this hub.") :
              _("Could not check your profile. Try again."));
            return;
          }
          if (file === "content.json") return check("data.json");
          if (on_status) on_status(_("Creating new profile..."));
          user.save(user.getDefaultData(), hub, null, (result) => {
            if (result !== "ok") return finish(false, _("Could not publish your profile. Try again."));
            Page.checkUser();
            finish(true);
          }, isCurrent);
        });
      };
      check("content.json");
    },

    // Leave a hub: stop merging/seeding it so it disappears from the app.
    // Non-destructive: the profile and posts stay on the hub (other peers
    // keep serving them) and are still there on a rejoin.
    leaveHub: function(hub, cb) {
      if (cb == null) {
        cb = null;
      }
      Page.cmd("wrapperConfirm", [
        _("Leave this hub? Your posts stay on the hub and will still be there if you rejoin."),
        _("Leave hub")
      ], function() {
        Page.setHubRemoved(hub, true);
        if (Page.local_storage && Page.local_storage.settings.hub === hub) {
          delete Page.local_storage.settings.hub;
          Page.saveLocalStorage();
        }
        Page.cmd("mergerSiteDelete", hub, function() {
          Page.updateSiteInfo(function() {
            Page.checkUser(function() {
              if (typeof cb === "function") {
                cb(true);
              }
            });
          });
        });
      });
      return false;
    },

    // Stop seeding a hub the user has no profile on.
    stopSeeding: function(hub, cb) {
      if (cb == null) {
        cb = null;
      }
      Page.cmd("wrapperConfirm", [
        _("Your node will stop hosting this hub's data. Posts from its users will disappear from your feeds."),
        _("Stop seeding")
      ], function() {
        Page.setHubRemoved(hub, true);
        Page.cmd("mergerSiteDelete", hub, function() {
          Page.updateSiteInfo(function() {
            if (typeof cb === "function") {
              cb(true);
            }
          });
        });
      });
      return false;
    }
  };

  window.HubActions = HubActions;

  // The featured hub still ships older -default files. Upgrade only the
  // newly owned clone, before it accepts single-record writes. The templates
  // under hub-xite/ are excluded from the app package, so tests compare these
  // small descriptors with both source manifests to keep them in sync.
  window.HubTemplate = {
    prepare({address, source, site, content, users, admin, title, description}) {
      const defaults = Page.site_info?.content?.settings?.default_hubs || {};
      if (!address || !source || HubCommunity.normalizeAddress(address) !== address ||
          HubCommunity.normalizeAddress(source) !== source || !defaults[source] || defaults[address] ||
          address === Page.address || !PostRemoval.allowed(source) || !PostRemoval.allowed(address) ||
          site?.address !== address || site.settings?.own !== true || site.privatekey !== true ||
          site.content?.merged_type !== "EpixPost" || site.content.cloned_from !== source ||
          (site.content.address && site.content.address !== address)) {
        throw new Error(_("Could not verify the new hub and its owner."));
      }
      const include = "data/users/content.json";
      if (content?.address !== address || content.inner_path !== "content.json" ||
          content.merged_type !== "EpixPost" || content.cloned_from !== source ||
          (content.clone_root && content.clone_root !== ".") || content.signers?.length ||
          !content.files?.["index.html"] || !content.files["data-default/users/content-default.json"] ||
          users?.address !== address || users.inner_path !== include || !users.user_contents ||
          typeof admin !== "string" || !/^[a-z0-9][a-z0-9.-]*$/i.test(admin) ||
          (content.admin_xid !== "" && content.admin_xid !== admin) ||
          (site.content.admin_xid && site.content.admin_xid !== admin)) {
        throw new Error(_("The cloned hub does not match the Epix Post template."));
      }

      const feed = (name, kind, id, target) => ({
        clock_unit: "s", files: "data/users/*/" + name + ".json", kind,
        map: {author: "author", clock: "date_added", id, target},
        record_format: "epix-orset-1", record_key: "post"
      });
      const feeds = {
        posts: feed("posts", {default: "post"}, "post_id", null),
        comments: feed("comments", {default: "comment"}, "comment_id", "post_uri"),
        comment_likes: feed("comment_likes", {default: "reaction", reaction_kind_field: "reaction"}, "key", "comment_uri")
      };
      const rules = (withMerge) => {
        const rule = {files_allowed: ".*", max_size: 300000, max_size_optional: 500000000};
        if (withMerge) {
          rule.merge_files = Object.fromEntries(Object.keys(feeds).map(name =>
            [name + ".json", {class: "epix-orset-1", max_size: 3000000}]));
        }
        return {".*": rule};
      };
      const access = (withMerge) => ({
        cert_signers: {"xid.epix": ["chain"]}, permission_rules: rules(withMerge), permissions: rules(withMerge)
      });
      // A retry can encounter either version. Never replace an owner's
      // customized permissions, signers or feeds while resuming setup.
      const matches = (value, expected) => value === expected ||
        (value && expected && typeof value === "object" && typeof expected === "object" &&
          Array.isArray(value) === Array.isArray(expected) && Object.keys(value).length === Object.keys(expected).length &&
          Object.keys(expected).every(key => matches(value[key], expected[key])));
      const user_contents = access(true);
      if (!matches(content.includes, {[include]: {signers_required: 1}}) ||
          (content.feeds !== undefined && !matches(content.feeds, feeds)) ||
          (!matches(users.user_contents, user_contents) && !matches(users.user_contents, access(false)))) {
        throw new Error(_("The hub settings have changed. Check the hub before resuming setup."));
      }
      // Keep the node's address_index, clone provenance, file hashes and
      // version clocks. The node re-signs each modified manifest separately.
      const root = {...content, admin_xid: admin, title: title || content.title,
        description: description ?? content.description, feeds,
        cloneable: true, postmessage_nonce_security: true};
      return {root, users: {...users, user_contents}};
    }
  };

})();
