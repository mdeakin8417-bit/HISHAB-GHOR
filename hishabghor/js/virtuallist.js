/* ============================================================
   হিসাবঘর — VirtualList
   Simple windowed renderer: only paints rows near the viewport
   plus a buffer, and repaints on scroll. Keeps 10,000+ row lists
   smooth without a virtual-DOM diffing library.
   ============================================================ */
const VirtualList = {
  ROW_H: 66,      // approx row height in px (matches .ledger-row padding)
  BUFFER: 8,      // extra rows painted above/below viewport

  mount(host, items, rowHTML) {
    host.innerHTML = "";
    host._items = items;
    host._rowHTML = rowHTML;
    host.style.position = "relative";
    host.style.height = (items.length * this.ROW_H) + "px";
    host.classList.add("ledger");
    host.style.overflow = "visible";

    const paint = () => this._paint(host);
    // Use the page scroll (host is inside the normal document flow), so
    // listen on window scroll and repaint only the rows currently visible.
    host._onScroll = () => paint();
    window.addEventListener("scroll", host._onScroll, { passive: true });
    host._cleanup = () => window.removeEventListener("scroll", host._onScroll);
    paint();
  },

  _paint(host) {
    const items = host._items;
    if (!items.length) return;
    const rect = host.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const firstVisible = Math.max(0, Math.floor(-rect.top / this.ROW_H) - this.BUFFER);
    const lastVisible = Math.min(items.length, Math.ceil((viewportH - rect.top) / this.ROW_H) + this.BUFFER);

    let html = "";
    for (let i = firstVisible; i < lastVisible; i++) {
      html += `<div style="position:absolute;top:${i * this.ROW_H}px;left:0;right:0;">${host._rowHTML(items[i])}</div>`;
    }
    host.innerHTML = html;
  },

  unmount(host) {
    if (host && host._cleanup) host._cleanup();
  },
};

window.VirtualList = VirtualList;
