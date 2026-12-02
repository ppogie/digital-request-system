/*
  DIGITAL PRODUCTION REQUEST — phone helpers (used on every page)

  1. Adds a "☰ Menu" button to the sidebar. On phones the menu is folded
     away so the page content is visible straight away.
  2. Copies each table's column names onto its cells (data-label), so on
     phones every row can be shown as a card: "Status ...... Approved".
     Tables built later by the page are handled too.
  The look itself is in dpr-theme.css ("Phone layout"). On a computer
  nothing changes.
*/
(function () {
  "use strict";

  // ---------- 1. Menu button ----------
  function addMenuButton() {
    const sidebar = document.querySelector(".sidebar, .em-sidebar");
    if (!sidebar || sidebar.querySelector(".m-menu-btn")) return;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "m-menu-btn";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Open menu");
    button.textContent = "☰ Menu";

    button.addEventListener("click", () => {
      const open = document.body.classList.toggle("m-nav-open");
      button.setAttribute("aria-expanded", String(open));
      button.textContent = open ? "✕ Close" : "☰ Menu";
    });

    // Close the menu after choosing a page section on the same page.
    sidebar.addEventListener("click", event => {
      if (event.target.closest("a") && document.body.classList.contains("m-nav-open")) {
        document.body.classList.remove("m-nav-open");
        button.setAttribute("aria-expanded", "false");
        button.textContent = "☰ Menu";
      }
    });

    sidebar.prepend(button);
  }

  // ---------- 2. Table labels for card view ----------
  // Tables that already have their own phone layout are skipped.
  const SKIP = ".dpr-entry-table, .items-card table, .m-no-cards";

  function labelTable(table) {
    if (table.matches(SKIP)) return;

    const headers = [...table.querySelectorAll("thead th")].map(th => th.textContent.trim());
    if (!headers.length) return;

    table.classList.add("m-cards");

    table.querySelectorAll(":scope > tbody > tr").forEach(tr => {
      let col = 0;
      [...tr.children].forEach(cell => {
        const span = Number(cell.colSpan) || 1;
        if (span > 1) {
          cell.classList.add("m-full");
        } else if (!cell.hasAttribute("data-label")) {
          cell.setAttribute("data-label", headers[col] || "");
        }
        col += span;
      });
    });
  }

  function labelAll() {
    document.querySelectorAll("table").forEach(labelTable);
  }

  let pending = false;
  function scheduleLabel() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; labelAll(); });
  }

  function start() {
    addMenuButton();
    labelAll();
    new MutationObserver(scheduleLabel).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
