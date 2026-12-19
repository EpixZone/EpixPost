(function() {
  class Overlay {
    constructor() {
      this.close = this.close.bind(this);
      this.handleKey = this.handleKey.bind(this);
      this.render = this.render.bind(this);
      this.source = null;
    }

    showImage(source) {
      this.source = source;
      document.body.classList.add("image-open");
      document.addEventListener("keydown", this.handleKey);
    }

    handleKey(event) {
      if (event.key === "Escape") this.close();
    }

    close() {
      this.source = null;
      document.body.classList.remove("image-open");
      document.removeEventListener("keydown", this.handleKey);
      Page.projector.scheduleRender();
      return false;
    }

    render() {
      return h("div#Overlay", {
        classes: { visible: !!this.source },
        onclick: this.close
      }, this.source ? h("img", { src: this.source, alt: "" }) : undefined);
    }
  }

  window.Overlay = Overlay;
})();
