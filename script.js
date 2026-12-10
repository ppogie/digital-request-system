
/*
  DIGITAL PRODUCTION REQUEST SYSTEM
  DASHBOARD V8

  Production:
  - Create Request
  - Request History
  - Production Receiving
  - Employee Directory
  - Material Return

  Logistic:
  - Request History
  - Approval
  - Issuing
  - Email Receipt
  - Employee Management
  - Receiving History
  - Return Verification

  Staff:
  - Basic Dashboard

  DATA: TESTING
*/

document.addEventListener("DOMContentLoaded", async () => {
  "use strict";

  // ==========================================
  // CONFIGURATION
  // ==========================================

  const SUPABASE_URL =
    window.DPR_CONFIG.supabaseUrl;

  const SUPABASE_KEY =
    window.DPR_CONFIG.supabaseKey;

  const $ = id => document.getElementById(id);

  let db;
  let user;
  let role;
  let requests = [];
  const requestItems = new Map();   // request uuid -> [items]
  const requestAudit = new Map();   // request uuid -> { received, log, shorts } (sql/013)
  const auditNames = new Map();     // user id -> "Name (ID)"
  const openHistory = new Set();    // request uuids with items shown
  let loadingRequest = false;

  // Material catalogue and the items chosen in the request form.
  let materials = [];
  const materialByLabel = new Map();

  const nav = $("mainNav");
  const main = $("appMain");
  const notice = $("authNotice");
  const requestForm = $("requestForm");
  const submitButton = $("submitRequest");

  // ==========================================
  // HELPERS
  // ==========================================

  function setVisible(element, allowed) {
    if (!element) return;
    element.hidden = !allowed;
  }

  function setText(id, text) {
    const element = $(id);
    if (element) {
      element.textContent = String(text);
    }
  }

  function showError(message) {
    console.error(message);

    if (notice) {
      notice.replaceChildren();

      const paragraph = document.createElement("p");
      paragraph.textContent = message;

      const link = document.createElement("a");
      link.href = "login.html";
      link.textContent = "Go to Login";

      notice.append(paragraph, link);
      notice.hidden = false;
    }

    setVisible(nav, false);
    setVisible(main, false);
  }

  function showDashboardError(message) {
    const element = $("dashboardError");
    if (!element) return;

    element.hidden = false;
    element.className = "dpr-alert error";

    const paragraph = document.createElement("p");
    paragraph.textContent = message;

    element.appendChild(paragraph);
  }

  function setFeedback(message, isError = false) {
    const element = $("requestFeedback");

    if (!element) return;

    element.textContent = message;
    element.style.color =
      isError ? "#fda4af" : "#2dd4bf";
  }

  function today() {
    const date = new Date();

    const year = date.getFullYear();

    const month = String(
      date.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
      date.getDate()
    ).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  function allowedForRole(value) {
    if (!value) return true;

    if (value === "all") return true;

    return value.split(",")
      .map(item => item.trim())
      .includes(role);
  }

  // ==========================================
  // SVG SIDEBAR ICONS
  // ==========================================

  const iconPaths = {
    dashboard: `
      <rect x="3" y="3" width="7" height="7" rx="1"/>
      <rect x="14" y="3" width="7" height="7" rx="1"/>
      <rect x="3" y="14" width="7" height="7" rx="1"/>
      <rect x="14" y="14" width="7" height="7" rx="1"/>
    `,

    request: `
      <path d="M8 3h8l5 5v13H3V3z"/>
      <path d="M16 3v5h5"/>
      <path d="M12 12v6M9 15h6"/>
    `,

    history: `
      <path d="M3 12a9 9 0 1 0 3-6.7"/>
      <path d="M3 3v5h5"/>
      <path d="M12 7v5l4 2"/>
    `,

    receiving: `
      <path d="m3 7 9-4 9 4-9 4-9-4z"/>
      <path d="M3 7v10l9 4 9-4V7"/>
      <path d="M12 11v10"/>
      <path d="m8 16 3 3 5-6"/>
    `,

    approval: `
      <rect x="5" y="4" width="14" height="17" rx="2"/>
      <path d="M9 4h6"/>
      <path d="m9 13 2 2 4-4"/>
    `,

    issuing: `
      <path d="m3 7 9-4 9 4-9 4-9-4z"/>
      <path d="M3 7v10l9 4 9-4V7"/>
      <path d="M12 11v10"/>
    `,

    receipt: `
      <rect x="3" y="5" width="18" height="14" rx="2"/>
      <path d="m3 7 9 6 9-6"/>
    `,

    employees: `
      <circle cx="9" cy="8" r="3"/>
      <path d="M3 20v-2a6 6 0 0 1 12 0v2"/>
      <path d="M17 5a3 3 0 0 1 0 6"/>
      <path d="M18 14a5 5 0 0 1 3 5"/>
    `,

    return: `
      <path d="M3 7v6h6"/>
      <path d="M3 13a9 9 0 1 0 3-7"/>
      <path d="m3 7 3-3"/>
    `,
    report: `
      <path d="M3 3v18h18"/>
      <path d="M7 16v-5"/>
      <path d="M12 16V8"/>
      <path d="M17 16v-8"/>
    `,

    logout: `
      <path d="m10 17 5-5-5-5"/>
      <path d="M15 12H3"/>
      <path d="M12 3h6a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-6"/>
    `
  };

  function createIcon(type) {
    if (!iconPaths[type]) return null;

    const svg = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg"
    );

    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "19");
    svg.setAttribute("height", "19");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    svg.classList.add("dpr-icon");
    svg.innerHTML = iconPaths[type];

    return svg;
  }

  function prepareIcons() {
    document.querySelectorAll("[data-icon]")
      .forEach(link => {
        const iconType = link.dataset.icon;

        link.querySelectorAll("svg, i")
          .forEach(element => element.remove());

        const svg = createIcon(iconType);
        if (svg) link.prepend(svg);
      });

    const logout = $("logoutButton");

    if (logout) {
      logout.replaceChildren();

      const icon = createIcon("logout");
      const label = document.createElement("span");

      label.textContent = "Logout";

      if (icon) logout.appendChild(icon);
      logout.appendChild(label);
    }
  }

  // ==========================================
  // ROLE NAVIGATION
  // ==========================================

  function configureNavigation() {
    document.querySelectorAll("[data-role]")
      .forEach(element => {
        setVisible(
          element,
          allowedForRole(element.dataset.role)
        );
      });

    setText(
      "welcomeMessage",
      `Signed in as ${user.email} (${role})`
    );

    setText(
      "dashboardScope",
      role === "Production"
        ? "Request KPIs show your own requests. " +
          "Receiving and Return KPIs show your own records. " +
          "Older requests made by another account are not included."
        : role === "Logistic"
          ? "Showing records accessible to the Logistic account."
          : "Staff access is limited to the basic dashboard."
    );

    updateActiveMenu();
  }

  function updateActiveMenu() {
    const hash = window.location.hash || "#dashboard";

    document.querySelectorAll(
      "#sidebarMenu a[href^='#']"
    ).forEach(link => {
      const active =
        link.getAttribute("href") === hash;

      link.classList.toggle("active", active);

      if (active) {
        link.setAttribute(
          "aria-current",
          "page"
        );
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  window.addEventListener(
    "hashchange",
    updateActiveMenu
  );

  // ==========================================
  // REQUEST HISTORY
  // ==========================================

  function addCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = String(value ?? "-");

    row.appendChild(cell);
    return cell;
  }

  function buildItemsRow(request, lines) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;

    const box = document.createElement("div");
    box.className = "dpr-history-items";

    if (request.short_closed_at) {
      const note = document.createElement("p");
      note.className = "dpr-history-note";
      note.textContent = "Closed – Short Issue. Reason: " + (request.short_reason || "-");
      box.appendChild(note);
    }

    const audit = requestAudit.get(request.id) || { received: new Map(), log: [], shorts: [] };
    const codeOf = id => {
      const line = lines.find(l => String(l.material_id) === String(id));
      return line?.materials?.material_code || "-";
    };
    const who = id => !id ? "Supabase dashboard" : (auditNames.get(id) || "User " + String(id).slice(0, 8));
    const when = v => v ? new Date(v).toLocaleString("en-MY") : "-";

    audit.shorts.forEach(sh => {
      const note = document.createElement("p");
      note.className = "dpr-history-note";
      note.textContent = sh.resolved_at
        ? `✓ Missing ${formatQty(sh.missing_qty)} ${codeOf(sh.material_id)} reported on ${when(sh.reported_at)} — closed: ${sh.resolution || "quantities match"}`
        : `⚠ You reported ${formatQty(sh.missing_qty)} ${codeOf(sh.material_id)} missing on ${when(sh.reported_at)} (${sh.reason}). ` +
          (sh.logistic_note ? `Logistic replied: ${sh.logistic_note}` : "Waiting for Logistic.");
      if (sh.resolved_at) note.style.color = "#6ee7b7";
      box.appendChild(note);
    });

    if (!lines.length) {
      const p = document.createElement("p");
      p.textContent = "No material items recorded for this request.";
      box.appendChild(p);
    } else {
      const table = document.createElement("table");
      table.className = "dpr-items-table";
      const head = document.createElement("tr");
      ["Material", "Requested", "Issued", "Received", "Balance", "Unit"].forEach(h => {
        const th = document.createElement("th");
        th.textContent = h;
        head.appendChild(th);
      });
      const thead = document.createElement("thead");
      thead.appendChild(head);
      table.appendChild(thead);
      const body = document.createElement("tbody");
      lines.forEach(line => {
        const r = document.createElement("tr");
        const m = line.materials || {};
        const requested = Number(line.requested_quantity) || 0;
        const issued = Number(line.issued_quantity) || 0;
        const balance = Math.max(0, requested - issued);
        addCell(r, [m.material_code, m.material_name].filter(Boolean).join(" — ") || "-");
        addCell(r, formatQty(requested));
        addCell(r, formatQty(issued));
        const got = audit.received.get(String(line.material_id)) || 0;
        const gotCell = addCell(r, formatQty(got));
        if (got < issued) gotCell.style.color = "#fbbf24";
        const bal = addCell(r, balance ? formatQty(balance) : "-");
        if (balance) bal.style.color = request.short_closed_at ? "#fda4af" : "#fbbf24";
        addCell(r, m.unit || "");
        body.appendChild(r);
      });
      table.appendChild(body);
      box.appendChild(table);
    }

    if (audit.log.length) {
      const heading = document.createElement("p");
      heading.className = "dpr-history-sub";
      heading.textContent = "Issue history (saved automatically, cannot be edited)";
      box.appendChild(heading);
      const list = document.createElement("ul");
      list.className = "dpr-history-log";
      audit.log.forEach(entry => {
        const li = document.createElement("li");
        li.textContent = `${when(entry.changed_at)} · ${codeOf(entry.material_id)}: ` +
          `Issued ${formatQty(entry.old_qty)} → ${formatQty(entry.new_qty)} by ${who(entry.changed_by)}`;
        list.appendChild(li);
      });
      box.appendChild(list);
    }

    td.appendChild(box);
    tr.appendChild(td);
    return tr;
  }

  async function loadRequestItems(ids) {
    requestItems.clear();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db
        .from("request_details")
        .select("request_uuid,material_id,requested_quantity,issued_quantity,materials(material_code,material_name,unit)")
        .in("request_uuid", ids.slice(i, i + 100));
      if (error) throw error;
      (data || []).forEach(line => {
        if (!requestItems.has(line.request_uuid)) requestItems.set(line.request_uuid, []);
        requestItems.get(line.request_uuid).push(line);
      });
    }
    await loadRequestAudit(ids).catch(err => console.warn("Audit not loaded:", err));
  }

  // Received quantities, Issued Qty changes and shortage reports (sql/013).
  // Missing tables (013 not run yet) are simply skipped.
  async function loadRequestAudit(ids) {
    requestAudit.clear();
    const entry = id => {
      if (!requestAudit.has(id)) requestAudit.set(id, { received: new Map(), log: [], shorts: [] });
      return requestAudit.get(id);
    };
    const users = [];
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const [rec, log, shorts] = await Promise.all([
        db.from("production_receipts").select("request_uuid,material_id,received_qty").in("request_uuid", chunk),
        db.from("issue_log").select("request_uuid,material_id,old_qty,new_qty,changed_by,changed_at")
          .in("request_uuid", chunk).order("changed_at", { ascending: false }),
        db.from("material_shortages").select("request_uuid,material_id,missing_qty,reason,reported_at,logistic_note,resolved_at,resolution")
          .in("request_uuid", chunk).order("reported_at", { ascending: false })
      ]);
      (rec.data || []).forEach(r => {
        const map = entry(r.request_uuid).received;
        map.set(String(r.material_id), (map.get(String(r.material_id)) || 0) + Number(r.received_qty || 0));
      });
      (log.data || []).forEach(l => { entry(l.request_uuid).log.push(l); users.push(l.changed_by); });
      (shorts.data || []).forEach(sh => entry(sh.request_uuid).shorts.push(sh));
    }
    const missing = [...new Set(users.filter(u => u && !auditNames.has(u)))];
    if (missing.length) {
      const { data } = await db.rpc("user_display_names", { p_ids: missing });
      (data || []).forEach(r => auditNames.set(r.user_id, r.display_name));
    }
  }

  function renderRequests() {
    const list = $("requestList");
    if (!list) return;

    list.replaceChildren();

    const keyword =
      ($("requestSearch")?.value || "")
        .trim()
        .toLowerCase();

    const filter =
      $("requestStatusFilter")?.value || "All";

    const filtered = requests.filter(item => {
      const matchesSearch = [
        item.request_id,
        item.staff_id,
        item.product_model
      ].some(value =>
        String(value ?? "")
          .toLowerCase()
          .includes(keyword)
      );

      const matchesStatus =
        filter === "All" ||
        item.status === filter;

      return matchesSearch && matchesStatus;
    });

    if (!filtered.length) {
      const message = document.createElement("p");

      message.textContent = requests.length
        ? "No requests match your search or status filter."
        : "No requests found for this account.";

      list.appendChild(message);
      return;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "dpr-history-wrap";

    const table = document.createElement("table");
    table.className = "dpr-history-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");

    [
      "Request ID",
      "Date",
      "Staff ID",
      "Items",
      "Issued",
      "Status",
      ""
    ].forEach(title => {
      const th = document.createElement("th");
      th.textContent = title;
      headerRow.appendChild(th);
    });

    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    filtered.forEach(item => {
      const tr = document.createElement("tr");

      [
        item.request_id,
        item.request_date,
        item.staff_id
      ].forEach(value => addCell(tr, value));

      const lines = requestItems.get(item.id) || [];
      const fully = lines.filter(l =>
        Number(l.issued_quantity) >= Number(l.requested_quantity)).length;
      addCell(tr, lines.length);
      addCell(tr, lines.length ? `${fully} / ${lines.length} fully issued` : "-");

      const statusCell = document.createElement("td");

      const badge = document.createElement("span");

      const status = String(item.status || "Unknown");

      badge.className =
        "dpr-pill " + status.toLowerCase();

      badge.textContent = status;

      statusCell.appendChild(badge);

      if (item.short_closed_at) {
        const shortBadge = document.createElement("span");
        shortBadge.className = "dpr-pill rejected";
        shortBadge.style.marginLeft = "6px";
        shortBadge.textContent = "Closed – Short";
        shortBadge.title = "Reason: " + (item.short_reason || "-");
        statusCell.appendChild(shortBadge);
      }
      tr.appendChild(statusCell);

      const viewCell = document.createElement("td");
      const view = document.createElement("button");
      view.type = "button";
      view.className = "dpr-add-btn";
      view.style.padding = "6px 12px";
      view.textContent = openHistory.has(item.id) ? "Hide" : "View Items";
      view.addEventListener("click", () => {
        if (openHistory.has(item.id)) openHistory.delete(item.id);
        else openHistory.add(item.id);
        renderRequests();
      });
      viewCell.appendChild(view);
      tr.appendChild(viewCell);

      tbody.appendChild(tr);

      if (openHistory.has(item.id)) {
        tbody.appendChild(buildItemsRow(item, lines));
      }
    });

    table.appendChild(tbody);
    wrapper.appendChild(table);
    list.appendChild(wrapper);
  }

  $("requestSearch")?.addEventListener(
    "input",
    renderRequests
  );

  $("requestStatusFilter")?.addEventListener(
    "change",
    renderRequests
  );

  // ==========================================
  // REQUEST KPI
  // ==========================================

  function updateRequestCounters() {
    for (const status of [
      "Pending",
      "Approved",
      "Rejected"
    ]) {
      const count = requests.filter(
        item => item.status === status
      ).length;

      setText(
        status.toLowerCase() + "Count",
        count
      );
    }
  }

  async function loadRequests() {
    if (role === "Staff") {
      [
        "pendingCount",
        "approvedCount",
        "rejectedCount"
      ].forEach(id => setText(id, "—"));

      return;
    }

    setText("requestList", "Loading requests...");

    try {
      const baseColumns =
        "id,request_id,request_date,requested_by," +
        "staff_id,product_model,production_quantity," +
        "status,created_at";

      const buildQuery = columns => {
        let query = db
          .from("requests")
          .select(columns)
          .order("created_at", { ascending: false })
          .limit(1000);

        // Production can see own requests.
        // Logistic reads requests allowed by RLS.
        if (role === "Production") {
          query = query.eq("requested_by", user.id);
        }
        return query;
      };

      // short_* columns come from sql/008; fall back if not added yet.
      let { data, error } = await buildQuery(baseColumns + ",short_closed_at,short_reason");
      if (error) ({ data, error } = await buildQuery(baseColumns));

      if (error) throw error;

      requests = data || [];

      try {
        await loadRequestItems(requests.map(r => r.id).filter(Boolean));
      } catch (itemError) {
        console.warn("Request items unavailable:", itemError.message);
      }

      updateRequestCounters();
      renderRequests();

    } catch (error) {
      [
        "pendingCount",
        "approvedCount",
        "rejectedCount"
      ].forEach(id => setText(id, "—"));

      setText(
        "requestList",
        "Unable to load Request History: " +
        error.message
      );

      showDashboardError(
        "Request records could not be loaded: " +
        error.message
      );
    }
  }

  // ==========================================
  // RECEIVING KPI
  // ==========================================

  async function loadReceivingCount() {
    if (role === "Staff") {
      setText("receivedCount", "—");
      return;
    }

    try {
      // Count receipt records visible to this role.
      let query = db
        .from("production_receipts")
        .select("id", {
          count: "exact",
          head: true
        });

      if (role === "Production") {
        query = query.eq(
          "received_by",
          user.id
        );
      }

      const { count, error } = await query;

      if (error) throw error;

      setText("receivedCount", count ?? 0);

    } catch (error) {
      setText("receivedCount", "—");

      showDashboardError(
        "Receiving KPI unavailable: " + error.message
      );
    }
  }

  // ==========================================
  // MATERIAL RETURN KPIs
  // ==========================================

  async function countReturns(status) {
    let query = db
      .from("material_returns")
      .select("id", {
        count: "exact",
        head: true
      })
      .eq("status", status);

    if (role === "Production") {
      query = query.eq(
        "submitted_by",
        user.id
      );
    }

    const { count, error } = await query;

    if (error) throw error;

    return count ?? 0;
  }

  async function loadReturnCounts() {
    if (role === "Staff") {
      setText("returnPendingCount", "—");
      setText("returnAcceptedCount", "—");
      return;
    }

    const results = await Promise.allSettled([
      countReturns("Pending"),
      countReturns("Accepted")
    ]);

    const ids = [
      "returnPendingCount",
      "returnAcceptedCount"
    ];

    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        setText(ids[index], result.value);
      } else {
        setText(ids[index], "—");

        showDashboardError(
          "Material Return KPI unavailable: " +
          result.reason.message
        );
      }
    });
  }

  // ==========================================
  // MATERIAL ITEMS (table rows with a "+" button)
  // ==========================================

  const MAX_ITEMS = 100;

  function setItemFeedback(message, kind = "") {
    const element = $("itemFeedback");
    if (!element) return;
    element.textContent = message;
    element.className = "dpr-items-feedback" + (kind ? " " + kind : "");
  }

  function materialLabel(material) {
    const unit = material.unit ? ` (${material.unit})` : "";
    const supplier = material.supplier ? ` · ${material.supplier}` : "";
    return `${material.material_code} — ${material.material_name}${unit}${supplier}`;
  }

  function formatQty(value) {
    return Number(value).toLocaleString(undefined, {
      maximumFractionDigits: 4
    });
  }

  // Accepts positive numbers with up to 4 decimal places.
  function parseQty(raw) {
    const text = String(raw ?? "").trim();
    if (!/^\d+(?:\.\d{1,4})?$/.test(text)) return null;
    const value = Number(text);
    return value > 0 && Number.isFinite(value) ? value : null;
  }

  // Accepts the full list label, or just the material code.
  function findMaterial(text) {
    const typed = String(text || "").trim();
    if (!typed) return null;
    if (materialByLabel.has(typed)) return materialByLabel.get(typed);
    const lower = typed.toLowerCase();
    return materials.find(m =>
      String(m.material_code).toLowerCase() === lower
    ) || null;
  }

  async function loadMaterials() {
    const list = $("materialOptions");
    if (!list) return;

    try {
      const query = columns => db
        .from("materials")
        .select(columns)
        .order("material_code", { ascending: true })
        .limit(5000);

      // Supplier column comes from sql/005; fall back if not added yet.
      let { data, error } = await query("material_id,material_code,material_name,unit,supplier");
      if (error) ({ data, error } = await query("material_id,material_code,material_name,unit"));

      if (error) throw error;

      materials = data || [];
      materialByLabel.clear();
      list.replaceChildren();

      materials.forEach(material => {
        const label = materialLabel(material);
        materialByLabel.set(label, material);

        const option = document.createElement("option");
        option.value = label;
        list.appendChild(option);
      });

      document.querySelectorAll(".item-material").forEach(input => {
        input.disabled = materials.length === 0;
        input.placeholder = materials.length
          ? "Tap ▾ or type to search"
          : "No materials available";
        input.dispatchEvent(new Event("input"));
      });
      $("addRow").disabled = materials.length === 0;

      if (!materials.length) {
        setItemFeedback(
          "No materials found. Ask Logistic to add materials first.",
          "error"
        );
      }

    } catch (error) {
      setItemFeedback(
        "Could not load materials: " + error.message,
        "error"
      );
    }
  }

  function itemRows() {
    return [...document.querySelectorAll("#itemRows tr")];
  }

  function renumberRows() {
    const rows = itemRows();
    rows.forEach((tr, index) => {
      tr.querySelector(".item-no").textContent = String(index + 1);
      tr.querySelector(".item-remove").disabled = rows.length === 1;
    });
    $("addRow").disabled = rows.length >= MAX_ITEMS || !materials.length;
    const filled = rows.filter(tr => findMaterial(tr.querySelector(".item-material").value)).length;
    setText("itemCount", `${filled} item(s) selected`);
  }


  // ------------------------------------------------------------
  // Material picker: a dropdown that works the same on phones and
  // computers (the browser's own <datalist> has no list button on
  // iPhone). Tap ▾ to scroll the full list, or type to filter.
  // ------------------------------------------------------------
  let openPicker = null;

  function closeOpenPicker() {
    if (openPicker) openPicker.close();
  }

  document.addEventListener("pointerdown", event => {
    if (openPicker && !openPicker.contains(event.target)) closeOpenPicker();
  });
  window.addEventListener("resize", () => openPicker?.position());
  window.addEventListener("scroll", event => {
    // scrolling inside the list itself must not move it
    if (openPicker && !openPicker.contains(event.target)) openPicker.position();
  }, true);

  function createMaterialPicker(input, onPick) {
    const wrap = document.createElement("div");
    wrap.className = "mp-wrap";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "mp-toggle";
    toggle.textContent = "▾";
    toggle.setAttribute("aria-label", "Show material list");
    toggle.tabIndex = -1;

    const panel = document.createElement("div");
    panel.className = "mp-panel";
    panel.setAttribute("role", "listbox");
    panel.hidden = true;
    document.body.appendChild(panel);

    // Mouse: keep focus in the text box while clicking the list.
    // Touch: remember the finger is on the list so it is not closed
    // while scrolling.
    let touchingPanel = false;
    panel.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse") event.preventDefault();
      else touchingPanel = true;
    });
    const endTouch = () => setTimeout(() => { touchingPanel = false; }, 400);
    panel.addEventListener("pointerup", endTouch);
    panel.addEventListener("pointercancel", endTouch);
    panel.addEventListener("touchend", endTouch, { passive: true });

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-autocomplete", "list");
    wrap.append(input, toggle);

    let shown = [];
    let active = -1;

    function matches(filter) {
      const text = String(filter || "").trim().toLowerCase();
      if (!text || materialByLabel.has(input.value.trim())) return materials;
      const words = text.split(/\s+/);
      return materials.filter(m => {
        const hay = [m.material_code, m.material_name, m.supplier, m.unit]
          .join(" ").toLowerCase();
        return words.every(w => hay.includes(w));
      });
    }

    function setActive(index) {
      const options = panel.querySelectorAll(".mp-option");
      options.forEach((o, i) => o.classList.toggle("active", i === index));
      active = index;
      options[index]?.scrollIntoView({ block: "nearest" });
    }

    function pick(material) {
      input.value = materialLabel(material);
      input.title = input.value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("change"));
      api.close();
      onPick?.(material);
    }

    function render(filter) {
      shown = matches(filter).slice(0, 300);
      panel.replaceChildren();
      if (!shown.length) {
        const empty = document.createElement("div");
        empty.className = "mp-empty";
        empty.textContent = materials.length ? "No material matches your search." : "No materials available.";
        panel.appendChild(empty);
      }
      shown.forEach((m, i) => {
        const option = document.createElement("div");
        option.className = "mp-option";
        option.setAttribute("role", "option");
        const code = document.createElement("strong");
        code.textContent = m.material_code;
        const name = document.createElement("span");
        name.textContent = m.material_name;
        const meta = document.createElement("small");
        meta.textContent = [m.supplier, m.unit].filter(Boolean).join(" · ");
        option.append(code, name, meta);
        // Choose on click (a finished tap), never on touch-down, so a
        // finger can scroll the list without picking an item.
        option.addEventListener("click", () => pick(m));
        option.addEventListener("pointerenter", event => {
          if (event.pointerType === "mouse") setActive(i);
        });
        panel.appendChild(option);
      });
      active = -1;
    }

    const api = {
      contains: node => wrap.contains(node) || panel.contains(node),
      position() {
        if (panel.hidden) return;
        const r = input.getBoundingClientRect();
        const width = Math.max(r.width + toggle.offsetWidth, Math.min(360, window.innerWidth - 16));
        const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
        const below = window.innerHeight - r.bottom - 12;
        const above = r.top - 12;
        const openUp = below < 200 && above > below;
        const maxH = Math.max(160, Math.min(320, openUp ? above : below));
        panel.style.left = left + "px";
        panel.style.width = width + "px";
        panel.style.maxHeight = maxH + "px";
        panel.style.top = openUp ? Math.max(8, r.top - maxH - 4) + "px" : r.bottom + 4 + "px";
      },
      open(filter) {
        if (input.disabled) return;
        if (openPicker && openPicker !== api) openPicker.close();
        render(filter);
        panel.hidden = false;
        input.setAttribute("aria-expanded", "true");
        wrap.classList.add("open");
        openPicker = api;
        api.position();
      },
      close() {
        panel.hidden = true;
        input.setAttribute("aria-expanded", "false");
        wrap.classList.remove("open");
        if (openPicker === api) openPicker = null;
      },
      isOpen: () => !panel.hidden,
      destroy() { api.close(); panel.remove(); }
    };

    toggle.addEventListener("pointerdown", event => event.preventDefault());
    toggle.addEventListener("click", () => {
      if (api.isOpen()) api.close();
      else api.open(""); // full list, without opening the phone keyboard
    });
    input.addEventListener("focus", () => api.open(input.value));
    input.addEventListener("input", event => {
      if (event.isTrusted) api.open(input.value);
    });
    input.addEventListener("keydown", event => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (!api.isOpen()) api.open(input.value);
        setActive(Math.min(active + 1, shown.length - 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive(Math.max(active - 1, 0));
      } else if (event.key === "Enter" && api.isOpen() && active >= 0 && shown[active]) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(shown[active]);
      } else if (event.key === "Escape") {
        api.close();
      }
    });
    input.addEventListener("blur", () => setTimeout(() => {
      if (document.activeElement !== input && !touchingPanel) api.close();
    }, 150));

    return { element: wrap, api };
  }

  function addItemRow(focus = true) {
    const body = $("itemRows");
    if (!body) return;
    if (itemRows().length >= MAX_ITEMS) {
      setItemFeedback(`Maximum ${MAX_ITEMS} items per request.`, "error");
      return;
    }

    const tr = document.createElement("tr");

    const noCell = document.createElement("td");
    noCell.className = "item-no";

    const matCell = document.createElement("td");
    const matInput = document.createElement("input");
    matInput.type = "text";
    matInput.className = "item-material";
    matInput.autocomplete = "off";
    matInput.placeholder = materials.length ? "Tap ▾ or type to search" : "Loading materials...";
    matInput.disabled = !materials.length;
    matInput.setAttribute("aria-label", "Material");
    const picker = createMaterialPicker(matInput, () => qtyInput.focus());
    matCell.appendChild(picker.element);

    const supplierCell = document.createElement("td");
    supplierCell.className = "item-supplier";
    supplierCell.textContent = "-";

    const qtyCell = document.createElement("td");
    const qtyInput = document.createElement("input");
    qtyInput.type = "number";
    qtyInput.className = "item-qty";
    qtyInput.min = "0.0001";
    qtyInput.step = "any";
    qtyInput.inputMode = "decimal";
    qtyInput.placeholder = "0";
    qtyInput.setAttribute("aria-label", "Quantity");
    qtyCell.appendChild(qtyInput);

    const unitCell = document.createElement("td");
    unitCell.className = "item-unit";
    unitCell.textContent = "-";

    const removeCell = document.createElement("td");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "item-remove";
    remove.textContent = "✕";
    remove.title = "Remove this row";
    remove.setAttribute("aria-label", "Remove row");
    remove.addEventListener("click", () => {
      picker.api.destroy();
      tr.remove();
      renumberRows();
    });
    removeCell.appendChild(remove);

    matInput.addEventListener("input", () => {
      const material = findMaterial(matInput.value);
      supplierCell.textContent = material?.supplier || "-";
      unitCell.textContent = material?.unit || "-";
      matInput.classList.toggle("invalid", !!matInput.value.trim() && !material);
      renumberRows();
    });

    // Typing just the code: show the full name once the box is left.
    matInput.addEventListener("change", () => {
      const material = findMaterial(matInput.value);
      if (material) {
        matInput.value = materialLabel(material);
        matInput.title = matInput.value;
      }
    });

    // Enter in the quantity box adds a new row.
    qtyInput.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        addItemRow();
      }
    });
    matInput.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        matInput.dispatchEvent(new Event("change"));
        qtyInput.focus();
      }
    });

    tr.append(noCell, matCell, supplierCell, qtyCell, unitCell, removeCell);
    body.appendChild(tr);
    renumberRows();
    if (focus && !matInput.disabled) matInput.focus();
  }

  function resetItemRows() {
    const body = $("itemRows");
    if (!body) return;
    closeOpenPicker();
    document.querySelectorAll(".mp-panel").forEach(panel => panel.remove());
    body.replaceChildren();
    addItemRow(false);
    setItemFeedback("");
  }

  // Reads the rows. Returns { items } or { error, focus }.
  function collectItems() {
    const merged = new Map(); // material id -> { material_id, quantity }

    for (const [index, tr] of itemRows().entries()) {
      const matInput = tr.querySelector(".item-material");
      const qtyInput = tr.querySelector(".item-qty");
      const typed = matInput.value.trim();
      const qtyText = qtyInput.value.trim();
      const rowNo = index + 1;

      if (!typed && !qtyText) continue; // empty row: ignore

      const material = findMaterial(typed);
      if (!material) {
        return { error: `Row ${rowNo}: choose a material from the list.`, focus: matInput };
      }

      const qty = parseQty(qtyText);
      if (qty === null) {
        return { error: `Row ${rowNo}: quantity must be more than 0 (max 4 decimal places).`, focus: qtyInput };
      }

      const existing = merged.get(material.material_id);
      if (existing) {
        existing.quantity = Math.round((existing.quantity + qty) * 10000) / 10000;
      } else {
        merged.set(material.material_id, { material_id: material.material_id, quantity: qty });
      }
    }

    if (!merged.size) {
      return { error: "Please add at least one material item.", focus: itemRows()[0]?.querySelector(".item-material") };
    }

    return { items: [...merged.values()] };
  }

  function setupItemPicker() {
    $("addRow")?.addEventListener("click", () => addItemRow());
    resetItemRows();
  }

  // ==========================================
  // STAFF (REQUESTED BY)
  // ==========================================

  const LAST_STAFF_KEY = "dpr:lastStaffId";

  function rememberStaff(value) {
    try { localStorage.setItem(LAST_STAFF_KEY, value); } catch (_) {}
  }

  function lastStaff() {
    try { return localStorage.getItem(LAST_STAFF_KEY) || ""; } catch (_) { return ""; }
  }

  async function loadStaff() {
    const select = $("staffId");
    if (!select) return;

    select.addEventListener("change", () => rememberStaff(select.value));

    try {
      const query = columns => db
        .from("employees")
        .select(columns)
        .order("full_name", { ascending: true })
        .limit(2000);

      // email column comes from sql/006; fall back if not added yet.
      let { data, error } = await query("employee_id,full_name,department,position,is_active,email");
      if (error) ({ data, error } = await query("employee_id,full_name,department,position,is_active"));

      if (error) throw error;

      // Only active Production staff can be the requester.
      const staff = (data || []).filter(e =>
        e.is_active !== false &&
        String(e.department || "").toLowerCase() === "production");

      select.replaceChildren();

      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = staff.length
        ? "-- Choose Production staff --"
        : "No active Production staff found";
      select.appendChild(placeholder);

      staff.forEach(employee => {
        const option = document.createElement("option");
        option.value = employee.employee_id;
        option.textContent =
          `${employee.employee_id} — ${employee.full_name}` +
          (employee.position ? ` (${employee.position})` : "");
        select.appendChild(option);
      });

      // If the logged-in account is linked to a Production employee
      // (same email), fill it in automatically and lock it.
      const myEmail = String(user?.email || "").toLowerCase();
      const me = staff.find(e => e.email && String(e.email).toLowerCase() === myEmail);

      if (me) {
        select.value = me.employee_id;
        select.disabled = true;
        setText("staffAutoNote", "Filled in automatically from your login account.");
        return;
      }

      setText("staffAutoNote", "");

      const previous = lastStaff();
      if (previous && staff.some(e => e.employee_id === previous)) {
        select.value = previous;
      }

      select.disabled = staff.length === 0;

      if (!staff.length) {
        setFeedback(
          "No active Production staff found. Add Production staff in Employee Management first.",
          true
        );
      }

    } catch (error) {
      select.replaceChildren();
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Staff list unavailable";
      select.appendChild(option);

      setFeedback(
        "Could not load staff list: " + error.message,
        true
      );
    }
  }

  // ==========================================
  // CREATE REQUEST
  // ==========================================

  async function submitRequest(event) {
    event.preventDefault();

    if (role !== "Production") {
      setFeedback(
        "Only Production can create requests.",
        true
      );
      return;
    }

    if (loadingRequest) return;
    if (!requestForm.reportValidity()) return;

    const requestDate = $("requestDate").value;
    const staffId = $("staffId").value.trim();
    const remarks = $("remarks").value.trim();

    if (!requestDate || !staffId) {
      setFeedback(
        "Please choose the staff and request date.",
        true
      );
      return;
    }

    const collected = collectItems();

    if (collected.error) {
      setFeedback(collected.error, true);
      collected.focus?.focus();
      return;
    }

    const items = collected.items;

    const confirmed = window.confirm(
      `Submit request for ${staffId} ` +
      `with ${items.length} item(s)?`
    );

    if (!confirmed) return;

    loadingRequest = true;
    submitButton.disabled = true;

    setFeedback("Submitting request...");

    try {
      // Saves the request and its items together in one
      // database transaction and returns the new
      // auto-generated Request ID (see sql/ folder).
      const { data: newRequestId, error } = await db.rpc(
        "create_request",
        {
          p_request_date: requestDate,
          p_staff_id: staffId,
          p_remarks: remarks || null,
          p_items: items
        }
      );

      if (error) throw error;

      $("remarks").value = "";
      $("requestDate").value = today();
      resetItemRows();

      setFeedback(
        `Request ${newRequestId} submitted successfully ` +
        `with ${items.length} item(s)!`
      );

      await loadRequests();

    } catch (error) {
      let message = "Submission failed: " + error.message;

      if (
        error.code === "PGRST202" ||
        error.code === "42883"
      ) {
        message =
          "Database is not updated yet. Run " +
          "sql/002_simplify_request.sql in Supabase SQL Editor.";
      }

      setFeedback(message, true);

    } finally {
      loadingRequest = false;
      submitButton.disabled = false;
    }
  }

  // ==========================================
  // LOGOUT
  // ==========================================

  $("logoutButton")?.addEventListener(
    "click",
    async () => {
      const button = $("logoutButton");
      button.disabled = true;

      try {
        const { error } =
          await db.auth.signOut();

        if (error) throw error;

        window.location.replace("login.html");

      } catch (error) {
        button.disabled = false;

        alert(
          "Logout failed: " + error.message
        );
      }
    }
  );

  // ==========================================
  // AUTHENTICATION & STARTUP
  // ==========================================

  async function initialize() {
    if (!window.supabase?.createClient) {
      showError(
        "Supabase library failed to load."
      );
      return;
    }

    try {
      db = window.supabase.createClient(
        SUPABASE_URL,
        SUPABASE_KEY
      );

      const { data: auth, error: authError } =
        await db.auth.getUser();

      if (authError) throw authError;

      if (!auth?.user) {
        window.location.replace("login.html");
        return;
      }

      user = auth.user;

      const { data: profile, error: profileError } =
        await db
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .single();

      if (profileError) throw profileError;

      role = profile?.role;

      if (!["Staff", "Production", "Logistic"]
        .includes(role)) {
        throw new Error(
          "Your account does not have a valid role."
        );
      }

      prepareIcons();
      configureNavigation();

      $("requestDate").value = today();

      if (role === "Production") {
        submitButton.disabled = false;

        setupItemPicker();

        requestForm.addEventListener(
          "submit",
          submitRequest
        );
      }

      notice.hidden = true;
      nav.hidden = false;
      main.hidden = false;

      await Promise.allSettled([
        loadRequests(),
        loadReceivingCount(),
        loadReturnCounts(),
        role === "Production" ? loadMaterials() : null,
        role === "Production" ? loadStaff() : null
      ]);

      console.log(
        "DPR Dashboard V8 loaded:",
        role
      );

    } catch (error) {
      showError(
        "Unable to open Dashboard: " +
        error.message
      );
    }
  }

  initialize();

});
