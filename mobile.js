/*
  DIGITAL PRODUCTION REQUEST — phone helpers (used on every page)

  1. Adds a "☰ Menu" button to the sidebar. On phones the menu is folded
     away so the page content is visible straight away.
  2. Copies each table's column names onto its cells (data-label), so on
     phones every row can be shown as a card: "Status ...... Approved".
     Tables built later by the page are handled too.
  3. Adds the same menu icons to every sidebar (pages whose menu was
     written without icons), so the menu looks the same on every page.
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

  // ---------- 3. Sidebar icons ----------
  const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    request: '<path d="M8 3h8l5 5v13H3V3z"/><path d="M16 3v5h5"/><path d="M12 12v6M9 15h6"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    receiving: '<path d="m3 7 9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/><path d="m8 16 3 3 5-6"/>',
    approval: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6"/><path d="m9 13 2 2 4-4"/>',
    issuing: '<path d="m3 7 9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
    receipt: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    employees: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2"/><path d="M17 5a3 3 0 0 1 0 6"/><path d="M18 14a5 5 0 0 1 3 5"/>',
    return: '<path d="M3 7v6h6"/><path d="M3 13a9 9 0 1 0 3-7"/><path d="m3 7 3-3"/>',
    report: '<path d="M3 3v18h18"/><path d="M7 16v-5"/><path d="M12 16V8"/><path d="M17 16v-8"/>',
    logout: '<path d="M15 12H3"/><path d="m7 8-4 4 4 4"/><path d="M12 3h6a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-6"/>'
  };

  function iconFor(href) {
    const h = (href || "").toLowerCase();
    if (h.includes("#request")) return "request";
    if (h.includes("#history")) return "history";
    if (h.includes("receiving")) return "receiving";
    if (h.includes("logistic")) return "approval";
    if (h.includes("issuing")) return "issuing";
    if (h.includes("receipt")) return "receipt";
    if (h.includes("employees")) return "employees";
    if (h.includes("material-return")) return "return";
    if (h.includes("reports")) return "report";
    if (h.includes("index") || h.startsWith("#dashboard")) return "dashboard";
    return null;
  }

  function makeIcon(type) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "m-nav-icon");
    svg.innerHTML = ICONS[type];
    return svg;
  }

  function addSidebarIcons() {
    const sidebars = document.querySelectorAll(".sidebar, .em-sidebar");
    if (!sidebars.length) return;

    if (!document.getElementById("m-nav-icon-style")) {
      const style = document.createElement("style");
      style.id = "m-nav-icon-style";
      style.textContent =
        "a.m-has-icon,button.m-has-icon{display:flex;align-items:center;gap:12px}" +
        ".m-nav-icon{width:18px;height:18px;flex:0 0 18px;fill:none;stroke:currentColor;" +
        "stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}";
      document.head.appendChild(style);
    }

    sidebars.forEach(sidebar => {
      // Pages that draw their own icons (data-icon) are left alone.
      sidebar.querySelectorAll("nav a[href]:not([data-icon])").forEach(link => {
        const type = iconFor(link.getAttribute("href"));
        if (!type) return;
        link.querySelectorAll(":scope > svg, :scope > i").forEach(el => el.remove());
        link.prepend(makeIcon(type));
        link.classList.add("m-has-icon");
      });

      sidebar.querySelectorAll("button:not([data-icon])").forEach(btn => {
        if (!/logout/i.test(btn.id + " " + btn.className + " " + btn.textContent)) return;
        if (btn.querySelector("svg")) return;
        btn.prepend(makeIcon("logout"));
        btn.classList.add("m-has-icon");
      });
    });
  }

  function start() {
    addSidebarIcons();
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
