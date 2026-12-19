(function() {

  class Post {
    constructor(row, item_list) {
      this.item_list = item_list;
      this.render = this.render.bind(this);
      this.renderHeader = this.renderHeader.bind(this);
      this.handleHubPillClick = this.handleHubPillClick.bind(this);
      this.renderActions = this.renderActions.bind(this);
      this.renderComment = this.renderComment.bind(this);
      this.renderComments = this.renderComments.bind(this);
      this.renderThreadComments = this.renderThreadComments.bind(this);
      this.follow = this.follow.bind(this);
      this.unfollow = this.unfollow.bind(this);
      this.handleSettingsClick = this.handleSettingsClick.bind(this);
      this.getPostUri = this.getPostUri.bind(this);
      this.getCommentUri = this.getCommentUri.bind(this);
      this.handleMoreCommentsClick = this.handleMoreCommentsClick.bind(this);
      this.handleMoreReplies = this.handleMoreReplies.bind(this);
      this.handleCommentDelete = this.handleCommentDelete.bind(this);
      this.handleCommentSave = this.handleCommentSave.bind(this);
      this.handleCommentSubmit = this.handleCommentSubmit.bind(this);
      this.submitComment = this.submitComment.bind(this);
      this.pollPendingComments = this.pollPendingComments.bind(this);
      this.renderPendingComment = this.renderPendingComment.bind(this);
      this.handleCommentClick = this.handleCommentClick.bind(this);
      this.handleLikeClick = this.handleLikeClick.bind(this);
      this.handleShareClick = this.handleShareClick.bind(this);
      this.handlePostDelete = this.handlePostDelete.bind(this);
      this.handlePostSave = this.handlePostSave.bind(this);
      this.liked = false;
      this.commenting = false;
      this.submitting_like = false;
      this.owned = false;
      this.editable_comments = {};
      this.comment_states = {};
      // Comments of ours the node has not indexed yet (uri -> row); they
      // render in place until the db row shows up. See submitComment.
      this.pending_comments = {};
      // Publish outcome per comment uri: "publishing" | "published" | "failed"
      this.publish_states = {};
      this.pending_poll = null;
      this.field_comment = new Autosize({
        placeholder: _("Post your reply"),
        onsubmit: this.handleCommentSubmit,
        title_submit: _("Reply")
      });
      this.comment_limit = 3;
      this.thread_limit = 50;
      this.menu = null;
      this.meta = null;
      this.setRow(row);
    }

    setRow(row) {
      var ref;
      this.row = row;
      // PostMeta resolves its path through the post author during construction.
      this.user = new User({
        hub: row.site,
        auth_address: row.directory.replace("data/users/", "")
      });
      this.user.row = row;
      // Media metadata comes from peers. A malformed attachment must not
      // interrupt ItemList.sync or hide the text and discussion.
      this.meta = null;
      if (row.meta) {
        let meta;
        try {
          meta = JSON.parse(row.meta);
        } catch {
          this.log("Ignoring invalid media metadata", row.key);
        }
        if (meta && typeof meta === "object" && !Array.isArray(meta)) {
          // The first two preview fields are used directly in CSS aspect-ratio.
          if (typeof meta.img !== "string" || !/^[1-9]\d*,[1-9]\d*,/.test(meta.img)) delete meta.img;
          if (typeof meta.magnet !== "string") delete meta.magnet;
          if (meta.img || meta.magnet) this.meta = new PostMeta(this, meta);
        }
      }
      if (Page.user) {
        this.liked = Page.user.likes[this.getPostUri()];
      }
      this.owned = this.user.auth_address === ((ref = Page.user) != null ? ref.auth_address : void 0);
      if (this.owned) {
        this.editable_body = new Editable("div.body", this.handlePostSave, this.handlePostDelete);
        this.editable_body.render_function = Text.renderMarked;
        return this.editable_body.empty_text = " ";
      }
    }

    isThreadMode() {
      return !!(this.item_list && this.item_list.thread_mode);
    }

    isNoanim() {
      return !!(this.item_list && this.item_list.noanim);
    }

    getLink() {
      return "?Post/" + this.user.hub + "/" + this.user.auth_address + "/" + this.row.post_id;
    }

    getCommentLink(comment_uri) {
      return this.getLink() + "/" + comment_uri;
    }

    getAbsoluteLink() {
      return "/" + Page.address + "/" + this.getLink();
    }

    // Copy text to the clipboard; falls back to a hidden textarea +
    // execCommand for browsers/iframes where the clipboard API is blocked.
    copyLink() {
      var link = this.getAbsoluteLink();
      var notify = function() {
        Page.cmd("wrapperNotification", ["done", _("Link copied"), 3000]);
      };
      var fallback = function() {
        var field = document.createElement("textarea");
        field.value = link;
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
        navigator.clipboard.writeText(link).then(notify, fallback);
      } else {
        fallback();
      }
    }

    handleShareClick() {
      this.copyLink();
      return false;
    }

    handlePostSave(body, cb) {
      // Keep the same map through refreshes of this identity. An account
      // switch replaces it, including for writes still in flight.
      if (!Page.saved_post_edits) Page.saved_post_edits = new Map();
      const edits = Page.saved_post_edits;
      return Page.user.editPost(this.row.post_id, { body: body }, (result, record) => {
        if (result === "ok") {
          const saved = edits.get(this.row.key);
          if (!saved || record.clock > saved.clock) edits.set(this.row.key, record);
        } else {
          const detail = result && result.error ? " " + result.error : "";
          Page.cmd("wrapperNotification", ["error", _("Could not save your edit.") + detail]);
        }
        cb(result === "ok");
        Page.projector.scheduleRender();
      }, this.row.site);
    }

    getEditedBody() {
      // An unrelated refresh can still return the pre-edit row. Once the
      // index reaches this write, its CRDT winner is authoritative again.
      const edits = Page.saved_post_edits;
      const saved = edits && edits.get(this.row.key);
      if (saved) {
        if ((this.row.clock || 0) < saved.clock) return saved.body;
        edits.delete(this.row.key);
      }
      return this.row.body;
    }

    handlePostDelete(cb) {
      // A delete is a signed tombstone, NOT a splice: absence is not deletion
      // on the network, so only a signed tombstone hides the post. Blast radius
      // is this one post.
      return Page.user.editPost(this.row.post_id, { deleted: true }, cb, this.row.site);
    }

    handleLikeClick(e) {
      var site = this.row.site, post_uri = this.getPostUri();
      this.submitting_like = true;
      if (Page.user.likes[post_uri]) {
        Page.user.dislike(site, post_uri, () => {
          this.submitting_like = false;
          return this.unfollow();
        });
      } else {
        Page.user.like(site, post_uri, () => {
          this.submitting_like = false;
          return this.follow();
        });
      }
      return false;
    }

    handleCommentClick() {
      if (this.field_comment.node && this.field_comment.node.isConnected) {
        this.field_comment.node.focus();
      } else {
        this.commenting = true;
        Page.projector.scheduleRender();
        window.requestAnimationFrame(() => {
          if (this.field_comment.node) this.field_comment.node.focus();
        });
      }
      return false;
    }

    handleCommentSubmit() {
      this.submitComment(this.field_comment, null);
    }

    // Write a comment and keep it on screen the whole way. The fileWrite
    // itself returns fast, but the node only indexes a user file once it is
    // signed (inside sitePublish) and the merger db is rebuilt - 5-20s on a
    // busy node - and it does not tell the writing page when that happens.
    // Before this the text vanished from the composer and reappeared much
    // later, with nothing on screen in between. Now the comment shows as a
    // pending row (renderPendingComment) until its db row arrives, and the
    // publish outcome lands on the row instead of only as a late toast.
    submitComment(field, reply_to, cb) {
      var body = field.attrs.value;
      if (field.loading || !body || !body.trim()) {
        return;
      }
      // Lock immediately so a second tap or Ctrl+Enter cannot send twice.
      field.loading = true;
      var site = this.row.site, post_uri = this.getPostUri();
      var pending = null;
      const user = Page.user;
      user.comment(site, post_uri, body, (res, row) => {
        field.loading = false;
        // A failed write comes back as {error}; only "ok" is a success.
        // (AnonUser answers false after its own "you need a profile" note.)
        var ok = res === "ok";
        if (ok) {
          field.setValue("");
          // A profile switch can complete while the write is in flight.
          if (Page.user && Page.user.auth_address === user.auth_address) {
            pending = this.addPendingComment(row, reply_to);
          }
        } else if (res && res.error) {
          Page.cmd("wrapperNotification", ["error", _("Could not save your reply:") + " " + res.error]);
        }
        if (typeof cb === "function") {
          cb(ok);
        }
        Page.projector.scheduleRender();
        if (pending) this.follow();
      }, reply_to, (res_publish) => {
        if (pending) {
          this.setPublishState(pending.uri, res_publish === "ok" ? "published" : "failed");
        }
      });
    }

    addPendingComment(row, reply_to) {
      var uri = Page.user.getDirectory() + "_" + row.comment_id;
      var pending = {
        uri: uri,
        author: Page.user.getDisplayName(),
        body: row.body,
        reply_to: reply_to || null,
        date_added: row.date_added,
        added_at: Time.timestamp(),
        // Set once the db row exists but is not rendered by the current
        // view (a reply on a feed card): the row stays to show the outcome.
        indexed: false
      };
      this.pending_comments[uri] = pending;
      this.publish_states[uri] = "publishing";
      this.schedulePendingPoll(1500);
      return pending;
    }

    setPublishState(uri, state) {
      this.publish_states[uri] = state;
      if (state === "published") {
        // Leave the check mark up briefly; after that it is just a comment.
        setTimeout(() => {
          if (this.publish_states[uri] === "published") {
            delete this.publish_states[uri];
            Page.projector.scheduleRender();
          }
        }, 5000);
      }
      Page.projector.scheduleRender();
    }

    // The node leaves the writing page out of the file_done it sends when
    // the signed content gets indexed, so nothing pushes the new row here:
    // re-query while a comment is still pending. Quick at first (it usually
    // lands within seconds), then slower, and give up after a few minutes
    // rather than poll a stuck node forever.
    schedulePendingPoll(delay) {
      if (this.pending_poll) {
        clearTimeout(this.pending_poll);
      }
      this.pending_poll = setTimeout(this.pollPendingComments, delay);
    }

    pollPendingComments() {
      this.pending_poll = null;
      var now = Time.timestamp();
      var oldest = now;
      var waiting = 0;
      for (var uri in this.pending_comments) {
        var pending = this.pending_comments[uri];
        if (pending.indexed) {
          continue;
        }
        waiting += 1;
        oldest = Math.min(oldest, pending.added_at);
      }
      if (!waiting) {
        return;
      }
      var waited = now - oldest;
      if (waited > 300) {
        this.log("Pending comments never got indexed, dropping them");
        for (uri in this.pending_comments) {
          if (!this.pending_comments[uri].indexed) {
            delete this.pending_comments[uri];
          }
        }
        Page.projector.scheduleRender();
        return;
      }
      Page.updateContentNoanim();
      this.schedulePendingPoll(waited < 30 ? 3000 : 10000);
    }

    // Reconcile the pending rows with the fetched comments. `visible` is the
    // set of comment uris this render pass shows: a pending row whose db
    // row is among them goes away (the real row takes over, badge and all);
    // one whose db row exists but is NOT shown by this view (a reply on a
    // feed card, which lists top level only) stays until its publish
    // outcome has been shown, so it does not just blink out of existence.
    settlePendingComments(tree, visible) {
      var changed = false;
      for (var uri in this.pending_comments) {
        if (!tree.by_uri[uri]) {
          continue;
        }
        if (!visible[uri] && this.publish_states[uri]) {
          this.pending_comments[uri].indexed = true;
          continue;
        }
        delete this.pending_comments[uri];
        changed = true;
      }
      if (changed && this.pending_poll) {
        var waiting = false;
        for (uri in this.pending_comments) {
          if (!this.pending_comments[uri].indexed) {
            waiting = true;
          }
        }
        if (!waiting) {
          clearTimeout(this.pending_poll);
          this.pending_poll = null;
        }
      }
    }

    getPendingReplies(parent_uri) {
      var out = [];
      for (var uri in this.pending_comments) {
        var pending = this.pending_comments[uri];
        if ((pending.reply_to || null) === (parent_uri || null)) {
          out.push(pending);
        }
      }
      out.sort(function(a, b) {
        return a.date_added - b.date_added;
      });
      return out;
    }

    // An edit is a new signed version of the same comment (the merge picks the
    // causally-latest); it can never touch any other comment.
    handleCommentSave(comment_id, body, cb) {
      return Page.user.editComment(comment_id, { body: body }, cb, this.row.site);
    }

    // A delete is a signed tombstone, NOT a splice: absence is not deletion on
    // the network, so only a signed tombstone hides the comment.
    handleCommentDelete(comment_id, cb) {
      return Page.user.editComment(comment_id, { deleted: true }, (res) => {
        cb(res);
        return this.unfollow();
      }, this.row.site);
    }

    handleMoreCommentsClick() {
      this.comment_limit += 10;
      return false;
    }

    getEditableComment(comment_uri) {
      var comment_id, handleCommentDelete, handleCommentSave, ref, user_address;
      if (!this.editable_comments[comment_uri]) {
        ref = comment_uri.lastIndexOf("_"), user_address = comment_uri.substring(0, ref), comment_id = comment_uri.substring(ref + 1);
        handleCommentSave = (body, cb) => {
          return this.handleCommentSave(parseInt(comment_id), body, cb);
        };
        handleCommentDelete = (cb) => {
          return this.handleCommentDelete(parseInt(comment_id), cb);
        };
        this.editable_comments[comment_uri] = new Editable("div.body", handleCommentSave, handleCommentDelete);
        this.editable_comments[comment_uri].render_function = Text.renderMarked;
      }
      return this.editable_comments[comment_uri];
    }

    getPostUri() {
      return this.user.auth_address + "_" + this.row.post_id;
    }

    getCommentUri(comment) {
      return comment.directory.replace("data/users/", "") + "_" + comment.comment_id;
    }

    // Store each branch as a contiguous span in reading order. Its size
    // gives us both the reply count and a way to skip a collapsed branch.
    // No recursion or unbounded DOM nesting, even for a very deep thread.
    buildCommentTree() {
      const sorted = (this.row.comments || []).filter((comment) =>
        comment && typeof comment.directory === "string" && comment.comment_id != null && PostRemoval.allowedRow(comment)
      ).sort((a, b) => a.date_added - b.date_added);
      const rows = new Map();
      for (const comment of sorted) rows.set(this.getCommentUri(comment), comment);

      const children = new Map();
      const top = [];
      for (const [uri, comment] of rows) {
        const parent = comment.reply_to;
        if (parent === uri || !rows.has(parent)) {
          top.push(comment);
        } else {
          if (!children.has(parent)) children.set(parent, []);
          children.get(parent).push(comment);
        }
      }

      const by_uri = Object.create(null), order = [];
      const visit = (root) => {
        const stack = [{ comment: root, parent: null, depth: 0 }];
        while (stack.length) {
          const entry = stack.pop();
          const uri = this.getCommentUri(entry.comment);
          if (by_uri[uri]) continue;
          entry.uri = uri;
          entry.start = order.length;
          entry.size = 1;
          by_uri[uri] = entry;
          order.push(entry);
          const replies = children.get(uri) || [];
          for (let i = replies.length - 1; i >= 0; i--) {
            stack.push({ comment: replies[i], parent: entry, depth: entry.depth + 1 });
          }
        }
      };
      top.forEach(visit);
      // reply_to comes from peers. Break a cycle by promoting an otherwise
      // unreachable row and visit each URI once, even with duplicate records.
      for (const [uri, comment] of rows) {
        if (by_uri[uri]) continue;
        top.push(comment);
        visit(comment);
      }
      for (let i = order.length - 1; i >= 0; i--) {
        const entry = order[i];
        if (entry.parent) entry.parent.size += entry.size;
      }
      return { by_uri, top, order };
    }

    handleMoreReplies() {
      this.thread_limit += 50;
      Page.projector.scheduleRender();
    }

    handleParentClick(e) {
      if (e.which === 2 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return true;
      const target = document.getElementById(e.currentTarget.getAttribute("data-parent"));
      if (!target) return Page.handleLinkClick(e);
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
      return false;
    }

    // Per-comment UI state (inline reply composer + stable event handlers;
    // maquette requires handler identity to stay stable between renders).
    getCommentState(uri) {
      if (!this.comment_states[uri]) {
        var state = {open: false, collapsed: false, context_limit: 1};
        state.toggleReplies = () => {
          state.collapsed = !state.collapsed;
          Page.projector.scheduleRender();
        };
        state.toggleContext = () => {
          state.context_limit = state.context_limit >= state.context_depth ? 1 : state.context_limit + 20;
          Page.projector.scheduleRender();
        };
        state.field = new Autosize({
          placeholder: _("Post your reply"),
          onsubmit: () => {
            return this.handleReplySubmit(uri);
          },
          title_submit: _("Reply")
        });
        state.handleReplyClick = () => {
          state.open = !state.open;
          Page.projector.scheduleRender();
          if (state.open) {
            window.requestAnimationFrame(() => {
              if (state.open && state.field.node) state.field.node.focus();
            });
          }
          return false;
        };
        state.handleBodyClick = (e) => {
          return this.handleCommentBodyClick(e, uri);
        };
        state.submitting_like = false;
        state.handleLikeClick = () => {
          if (state.submitting_like) {
            return false;
          }
          var liked = !(Page.user && Page.user.comment_likes[uri]);
          state.submitting_like = true;
          Page.projector.scheduleRender();
          Page.user.toggleCommentLike(uri, liked, () => {
            state.submitting_like = false;
            Page.projector.scheduleRender();
          });
          return false;
        };
        this.comment_states[uri] = state;
      }
      return this.comment_states[uri];
    }

    handleReplySubmit(uri) {
      var state = this.getCommentState(uri);
      this.submitComment(state.field, uri, function(ok) {
        if (ok) {
          state.open = false;
          state.collapsed = false;
        }
      });
    }

    // Tapping a comment body opens its focus view; links inside the body and
    // text selection keep working.
    handleCommentBodyClick(e, uri) {
      var node = e.target;
      while (node && node !== e.currentTarget) {
        if (node.tagName === "A" || node.tagName === "TEXTAREA" || node.tagName === "BUTTON") {
          return true;
        }
        node = node.parentNode;
      }
      if (window.getSelection && String(window.getSelection())) {
        return true;
      }
      if (this.isThreadMode() && this.item_list.focus_uri === uri) return true;
      Page.navigate(this.getCommentLink(uri), e.currentTarget.closest(".comment"));
      return false;
    }

    handleSettingsClick() {
      Page.cmd("feedListFollow", [], (follows) => {
        var followed, ref;
        if (!this.menu) {
          this.menu = new Menu();
        }
        followed = follows["Post follow"] && (ref = this.getPostUri(), follows["Post follow"][1].indexOf(ref) >= 0);
        this.menu.items = [];
        this.menu.items.push([
          _("Follow in newsfeed"), (() => {
            if (followed) {
              return this.unfollow();
            } else {
              return this.follow();
            }
          }), followed
        ]);
        this.menu.items.push([
          _("Copy link"), (() => {
            this.copyLink();
            return false;
          })
        ]);
        this.menu.items.push([_("Mute user"), this.user.handleMuteClick]);
        this.menu.items.push([_("Permalink"), this.getLink()]);
        if (this.owned) {
          this.menu.items.push([
            _("Edit"), ((e) => {
              return this.editable_body.handleEditClick(e);
            })
          ]);
        }
        return this.menu.toggle();
      });
      return false;
    }

    unfollow() {
      return Page.cmd("feedListFollow", [], (follows) => {
        var followed_uris, index;
        if (!follows["Post follow"]) {
          return;
        }
        followed_uris = follows["Post follow"][1];
        index = followed_uris.indexOf(this.getPostUri());
        if (index === -1) {
          return;
        }
        followed_uris.splice(index, 1);
        if (followed_uris.length === 0) {
          delete follows["Post follow"];
        }
        this.log("Unfollow", follows);
        return Page.cmd("feedFollow", [follows]);
      });
    }

    follow() {
      return Page.cmd("feedListFollow", [], (follows) => {
        var followed_uris;
        if (!follows["Post follow"]) {
          follows["Post follow"] = ["SELECT\n \"comment\" AS type,\n comment.date_added AS date_added,\n \"a followed post\" AS title,\n '@' || user_name || ': ' || comment.body AS body,\n '?Post/' || json.site || '/' || REPLACE(post_uri, '_', '/') AS url\nFROM comment\nLEFT JOIN json USING (json_id)\nWHERE post_uri IN (:params)", []];
        }
        followed_uris = follows["Post follow"][1];
        if (followed_uris.includes(this.getPostUri())) return;
        followed_uris.push(this.getPostUri());
        return Page.cmd("feedFollow", [follows]);
      });
    }

    // Feed cards link to the branch. In the thread its replies can be
    // collapsed in place, keeping the reader's position and any drafts.
    renderComment(comment, tree, opts) {
      if (!PostRemoval.allowedRow(comment)) return null;
      if (opts == null) {
        opts = {};
      }
      var ref1, ref2, ref3;
      var uri = this.getCommentUri(comment);
      var state = this.getCommentState(uri);
      // May be created before the language file loads: re-resolve on render
      state.field.attrs.placeholder = _("Post your reply");
      state.field.attrs.title_submit = _("Reply");
      var noanim = this.isNoanim() || this.isThreadMode();
      var user_address = comment.directory.replace("data/users/", "");
      var owned = Page.user && (user_address === Page.user.auth_address ||
        (Page.user.getDirectory && user_address === Page.user.getDirectory()));
      var user_link = "?Profile/" + (comment.hub || comment.site || this.row.site) + "/" + user_address + "/" + (comment.cert_user_id || "");
      var display_name = Page.getXidDisplayName(user_address, comment.user_name);
      var focus_href = this.getCommentLink(uri);
      const entry = tree.by_uri && tree.by_uri[uri];
      const reply_count = entry ? entry.size - 1 : 0;
      const toggle_label = (state.collapsed ? _("Show replies") : _("Hide replies")) + " (" + reply_count + ")";
      const parent = opts.parent && opts.parent.comment;
      const parent_name = parent && Page.getXidDisplayName(parent.directory.replace("data/users/", ""), parent.user_name);
      var body_tag;
      if (owned) {
        body_tag = this.getEditableComment(uri).render(comment.body);
      } else if (!opts.focused && ((ref1 = comment.body) != null ? ref1.length : void 0) > 5000) {
        body_tag = h("div.body.maxheight", {
          innerHTML: Text.renderMarked(comment.body),
          afterCreate: Maxheight.apply
        });
      } else {
        body_tag = h("div.body", {
          innerHTML: Text.renderMarked(comment.body)
        });
      }
      return h("div.comment", {
        id: uri,
        key: uri,
        tabindex: "-1",
        "data-depth": String(Math.min(3, opts.depth || 0)),
        animate_scrollfix: true,
        animate_noanim: noanim,
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp,
        classes: {
          focused: !!opts.focused,
          nested: !!opts.depth,
          "in-chain": !!opts.connector
        }
      }, [
        h("div.user", [
          h("a.name.link", {
            href: user_link,
            onclick: Page.handleLinkClick
          }, display_name), comment.cert_user_id && !comment.cert_user_id.match(/@xid(\.epix)?$/) ? [
            h("span.sep", " · "), h("span.address", {
              title: user_address
            }, comment.cert_user_id)
          ] : void 0, h("span.sep", " · "), h("a.added.link", {
            href: focus_href,
            title: Time.date(comment.date_added, "long"),
            onclick: Page.handleLinkClick
          }, Time.since(comment.date_added)), h("div.comment-actions", [
            opts.branch && reply_count ? h("button.replies-toggle", {
              type: "button", title: toggle_label, "aria-label": toggle_label,
              "aria-expanded": String(!state.collapsed), onclick: state.toggleReplies
            }, String(reply_count)) : void 0,
            h("a.like.link", {
              classes: {
                active: !!((ref2 = Page.user) != null ? ref2.comment_likes[uri] : void 0),
                loading: state.submitting_like
              },
              href: "#Like",
              title: _("Like"),
              onclick: state.handleLikeClick
            }, [
              h("span.icon.icon-heart", {
                classes: {
                  active: !!((ref3 = Page.user) != null ? ref3.comment_likes[uri] : void 0)
                }
              }),
              comment.likes ? "" + comment.likes : void 0
            ]),
            h("a.icon.icon-reply", {
              href: "#Reply",
              "aria-expanded": String(state.open),
              onclick: state.handleReplyClick
            }, state.open ? _("Cancel") : _("Reply"))
          ])
        ]),
        parent ? h("a.reply-parent", {
          href: this.getCommentLink(opts.parent.uri),
          "data-parent": opts.parent.uri, title: _("Go to parent reply"),
          onclick: this.handleParentClick
        }, _("Replying to") + " @" + parent_name) : void 0,
        h("div.comment-body-wrap", {
          onclick: state.handleBodyClick,
          classes: {
            clickable: !opts.focused
          }
        }, body_tag),
        opts.show_chip && reply_count > 0 ? h("a.replies-chip.link", {
          href: focus_href,
          onclick: Page.handleLinkClick
        }, reply_count === 1 ? _("1 reply") : reply_count + " " + _("replies")) : void 0,
        state.open ? h("div.comment-create.reply-create", {
          animate_noanim: noanim,
          enterAnimation: Animation.slideDown
        }, [
          h("div.replying-to", [_("Replying to"), " ", h("span.reply-name", "@" + display_name)]),
          state.field.render()
        ]) : void 0,
        this.publish_states[uri] ? this.renderCommentStatus(this.publish_states[uri]) : void 0,
        this.renderPendingReplies(uri)
      ]);
    }

    // The row of a comment we just wrote, in the spot its db row will take
    // (top level, or nested under the parent it replies to). Looks like a
    // comment minus the reply/edit affordances, plus a status line.
    renderPendingComment(pending, opts) {
      if (opts == null) {
        opts = {};
      }
      var noanim = this.isNoanim();
      var display_name = pending.author || "";
      var status;
      if (pending.indexed) {
        status = this.publish_states[pending.uri] || "published";
      } else {
        status = this.publish_states[pending.uri] === "failed" ? "failed" : "sending";
      }
      return h("div.comment.pending", {
        key: "pending_" + pending.uri,
        animate_scrollfix: true,
        animate_noanim: noanim,
        enterAnimation: Animation.slideDown,
        classes: {
          nested: !!opts.nested
        }
      }, [
        h("div.user", [
          h("span.name", display_name),
          h("span.sep", " \u00b7 "),
          h("span.added", Time.since(pending.date_added))
        ]),
        h("div.comment-body-wrap", [
          h("div.body", {
            innerHTML: Text.renderMarked(pending.body)
          })
        ]),
        this.renderCommentStatus(status)
      ]);
    }

    // Pending replies to `parent_uri`, nested under it like real replies.
    renderPendingReplies(parent_uri) {
      var pending = this.getPendingReplies(parent_uri);
      if (!pending.length) {
        return void 0;
      }
      return h("div.comment-children.pending-replies", pending.map((row) => {
        return this.renderPendingComment(row, {nested: true});
      }));
    }

    renderCommentStatus(status) {
      var text = {
        sending: _("Sending..."),
        publishing: _("Publishing..."),
        published: _("Published"),
        failed: _("Saved on this node, but no peers accepted it yet. It will retry on the next sync.")
      }[status];
      var icon;
      if (status === "published") {
        icon = h("span.status-icon.ok", "\u2713");
      } else if (status === "failed") {
        icon = h("span.status-icon.warn", "!");
      } else {
        icon = h("span.spinner");
      }
      return h("div.comment-status", {
        classes: {
          published: status === "published",
          failed: status === "failed"
        }
      }, [icon, h("span.status-text", text)]);
    }

    // Feed card: top level comments only (newest first, capped), each with a
    // reply count chip that jumps into the thread view.
    renderComments(tree = this.buildCommentTree()) {
      var noanim = this.isNoanim();
      var top_desc = tree.top.slice().reverse();
      var visible = {};
      var shown = top_desc.slice(0, this.comment_limit);
      for (var i = 0; i < shown.length; i++) {
        visible[this.getCommentUri(shown[i])] = true;
      }
      this.settlePendingComments(tree, visible);
      var pending_top = this.getPendingReplies(null);
      if (!tree.top.length && !pending_top.length && !this.commenting) {
        return [];
      }
      return h("div.comment-list", {
        animate_noanim: noanim,
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp,
        animate_scrollfix: true,
        animate_noscale: true
      }, [
        this.commenting ? h("div.comment-create", {
          animate_noanim: noanim,
          enterAnimation: Animation.slideDown
        }, this.field_comment.render()) : void 0,
        // Newest first here, so ours sits on top while it is pending
        pending_top.slice().reverse().map((pending) => {
          return this.renderPendingComment(pending);
        }),
        shown.map((comment) => {
          return this.renderComment(comment, tree, {show_chip: true});
        }),
        top_desc.length > this.comment_limit ? h("a.more", {
          href: "#More",
          onclick: this.handleMoreCommentsClick,
          animate_noanim: noanim,
          enterAnimation: Animation.slideDown,
          exitAnimation: Animation.slideUp
        }, _("Show more comments...")) : void 0
      ]);
    }

    renderThreadComments(tree = this.buildCommentTree()) {
      const focus_uri = this.item_list.focus_uri;
      const focus = focus_uri && tree.by_uri[focus_uri];
      const parts = [], context = [], branches = [];
      const visible = Object.create(null);

      // Deep links keep the immediate parent in view. Earlier replies can
      // be read inline without travelling back through a stack of pages.
      if (focus && focus.parent) {
        const state = this.getCommentState(focus.uri);
        state.context_depth = focus.depth;
        if (focus.depth > 1) {
          const remaining = focus.depth - state.context_limit;
          parts.push(h("button.thread-context-toggle", {
            key: "context_" + focus.uri, type: "button",
            "aria-expanded": String(state.context_limit > 1), onclick: state.toggleContext
          }, remaining > 0 ? _("Show earlier replies") + " (" + remaining + ")" : _("Hide earlier replies")));
        }
        for (let entry = focus.parent; entry && context.length < state.context_limit; entry = entry.parent) {
          context.push(entry);
          visible[entry.uri] = true;
        }
        context.reverse();
      } else if (focus_uri && !focus) {
        parts.push(h("p.thread-unavailable", { role: "status" }, _("This reply is unavailable. Showing all replies.")));
      }

      let index = focus ? focus.start : 0;
      const end = focus ? index + focus.size : tree.order.length;
      for (let shown = 0; index < end && shown < this.thread_limit; shown++) {
        const entry = tree.order[index];
        if (!entry.parent || entry === focus) branches.push([]);
        branches[branches.length - 1].push(entry);
        visible[entry.uri] = true;
        index += this.getCommentState(entry.uri).collapsed ? entry.size : 1;
      }
      this.settlePendingComments(tree, visible);

      for (const entry of context) {
        parts.push(this.renderComment(entry.comment, tree, {
          connector: true, parent: entry.parent && visible[entry.parent.uri] ? entry.parent : null
        }));
      }
      for (const branch of branches) {
        parts.push(h("div.thread-branch", { key: "branch_" + branch[0].uri }, branch.map((entry) =>
          this.renderComment(entry.comment, tree, {
            branch: true, focused: entry === focus, parent: entry.parent,
            depth: entry.depth - (focus ? focus.depth : 0)
          })
        )));
      }
      if (index < end) {
        parts.push(h("button.thread-more", {
          type: "button", onclick: this.handleMoreReplies
        }, _("Show more replies")));
      }
      const pending = this.getPendingReplies(null).map((row) => this.renderPendingComment(row));
      return focus ? pending.concat(parts) : parts.concat(pending);
    }

    handleHubPillClick(e) {
      if (e.which === 2) {
        return true;
      }
      if (Page.local_storage) {
        Page.local_storage.settings.feed_hub = this.row.site;
        Page.saveLocalStorage();
      }
      Page.content_feed.update();
      Page.navigate("?Home");
      return false;
    }

    renderHeader() {
      // ItemList reuses the card when fresh post and author metadata arrives.
      this.user.row = this.row;
      var handle = null;
      if (this.row.cert_user_id && !this.row.cert_user_id.match(/@xid(\.epix)?$/)) {
        handle = this.row.cert_user_id;
      }
      return h("div.user", [
        this.user.renderAvatar({
          href: this.user.getLink(),
          onclick: Page.handleLinkClick
        }, 48),
        h("div.names", [
          h("div.nameline", [
            h("a.name.link", {
              href: this.user.getLink(),
              onclick: Page.handleLinkClick
            }, this.user.getDisplayName()),
            handle ? h("span.address", {
              title: this.user.auth_address
            }, handle) : void 0
          ]),
          h("div.metaline", [
            h("a.added.link", {
              href: this.getLink(),
              title: Time.date(this.row.date_added, "long"),
              onclick: Page.handleLinkClick
            }, Time.since(this.row.date_added)),
            // Which hub the post lives on; tapping filters the feed to it.
            // Hidden while only one hub is seeded (it would say the obvious).
            Object.keys(Page.merged_sites || {}).length > 1 && this.row.site ? h("a.hub-pill", {
              href: "?Home",
              title: _("Show only posts from this hub"),
              onclick: this.handleHubPillClick
            }, Page.getHubTitle(this.row.site)) : void 0
          ])
        ]),
        this.menu ? this.menu.render(".menu-right") : void 0,
        h("a.settings.icon.icon-kebab", {
          href: "#Settings",
          title: _("More"),
          onclick: Page.returnFalse,
          onmousedown: this.handleSettingsClick
        })
      ]);
    }

    renderActions(tree = this.buildCommentTree()) {
      var ref1, ref2;
      var post_uri = this.getPostUri();
      var reply_count = tree.order.length;
      return h("div.actions", [
        h("span.action-reply", [
          h("a.icon.icon-comment.link", {
            href: "#Reply",
            title: _("Reply"),
            onclick: this.handleCommentClick
          }),
          reply_count ? h("a.count.link", {
            href: this.getLink(),
            title: _("View replies"),
            onclick: Page.handleLinkClick
          }, "" + reply_count) : void 0
        ]),
        h("a.like.link", {
          classes: {
            active: (ref1 = Page.user) != null ? ref1.likes[post_uri] : void 0,
            loading: this.submitting_like
          },
          href: "#Like",
          title: _("Like"),
          onclick: this.handleLikeClick
        }, [
          h("span.icon.icon-heart", {
            classes: {
              active: (ref2 = Page.user) != null ? ref2.likes[post_uri] : void 0
            }
          }),
          this.row.likes ? "" + this.row.likes : void 0
        ]),
        h("a.icon.icon-share.link", {
          href: "#Share",
          title: _("Copy link"),
          onclick: this.handleShareClick
        })
      ]);
    }

    render() {
      if (!PostRemoval.allowedRow(this.row)) return null;
      var ref;
      var thread_mode = this.isThreadMode();
      var noanim = this.isNoanim() || thread_mode;
      const tree = this.buildCommentTree();
      // May be constructed before the language file loads: re-resolve on render
      this.field_comment.attrs.placeholder = thread_mode && this.item_list.focus_uri ? _("Reply to the post") : _("Post your reply");
      this.field_comment.attrs.title_submit = _("Reply");
      return h("div.post", {
        key: this.row.key,
        animate_noanim: noanim,
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp,
        animate_scrollfix: true,
        classes: {
          selected: this.row.selected,
          thread: thread_mode
        },
        // Keep an open menu above adjacent cards, but below modal overlays.
        // Closing the menu restores the card's normal stacking order.
        style: this.menu && this.menu.visible ? "z-index: 1; position: relative" : ""
      }, [
        this.renderHeader(),
        this.owned ? this.editable_body.render(this.getEditedBody()) : h("div.body", {
          classes: {
            maxheight: !thread_mode && !this.row.selected && ((ref = this.row.body) != null ? ref.length : void 0) > 3000
          },
          innerHTML: Text.renderMarked(this.row.body),
          afterCreate: Maxheight.apply,
          afterUpdate: Maxheight.apply
        }),
        this.meta ? this.meta.render() : void 0,
        this.renderActions(tree),
        thread_mode ? h("div.comment-list.thread", [
          !this.item_list.focus_uri || this.commenting ? h("div.comment-create", this.field_comment.render()) : void 0,
          this.renderThreadComments(tree)
        ]) : this.renderComments(tree)
      ]);
    }
  }

  Object.assign(Post.prototype, LogMixin);
  window.Post = Post;

})();
