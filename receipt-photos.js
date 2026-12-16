// Photo proof for material receiving (sql/014_receipt_photos.sql).
// Used by receiving.html (take / add photos) and issuing.html, receipt.html (view).
(function () {
  const BUCKET = "receipt-photos";
  const MAX_PHOTOS = 3;

  // ---------- styles (shared by every page that loads this file) ----------
  const css = `
  .rp-previews{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px}
  .rp-thumb{position:relative;width:88px;height:88px;border-radius:10px;overflow:hidden;border:1px solid rgba(148,163,184,.35);background:#0b1220}
  .rp-thumb img{width:100%;height:100%;object-fit:cover;display:block}
  .rp-thumb button{position:absolute;top:4px;right:4px;width:28px;height:28px;border-radius:50%;border:0;background:rgba(15,23,42,.8);color:#fff;font-size:16px;line-height:28px;cursor:pointer;padding:0}
  .rp-buttons{display:flex;flex-wrap:wrap;gap:8px}
  .rp-btn{min-height:40px;padding:0 14px;border-radius:10px;border:1px solid rgba(148,163,184,.45);background:transparent;color:inherit;font:inherit;font-size:14px;cursor:pointer}
  .rp-btn:hover{border-color:#60a5fa}
  .rp-btn:disabled{opacity:.5;cursor:not-allowed}
  .rp-link{background:none;border:0;padding:0;color:#60a5fa;font:inherit;text-decoration:underline;cursor:pointer}
  .rp-overlay{position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,.92);display:flex;flex-direction:column;padding:16px;gap:12px}
  .rp-overlay header{display:flex;justify-content:space-between;align-items:center;gap:12px;color:#e2e8f0}
  .rp-overlay header strong{font-size:16px}
  .rp-overlay header button{min-height:44px;padding:0 18px;border-radius:10px;border:1px solid #94a3b8;background:transparent;color:#fff;font:inherit;cursor:pointer}
  .rp-strip{flex:1;display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;align-items:center}
  .rp-strip figure{margin:0;flex:0 0 100%;scroll-snap-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;min-width:0}
  .rp-strip img{max-width:100%;max-height:calc(100vh - 140px);object-fit:contain;border-radius:8px}
  .rp-strip figcaption{color:#94a3b8;font-size:13px}`;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // ---------- image compression ----------
  // Phone photos are 3–8 MB; shrink to max 1600 px JPEG (~200–400 KB).
  async function compress(file, max = 1600, quality = 0.75) {
    let source;
    try {
      source = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("This file is not an image the browser can read."));
        img.src = URL.createObjectURL(file);
      });
    }
    const w = source.width, h = source.height;
    const scale = Math.min(1, max / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob) throw new Error("Could not process the photo.");
    return blob;
  }

  // ---------- upload one photo and link it to a receipt ----------
  async function upload(db, userId, receiptId, file) {
    const blob = await compress(file);
    const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 8);
    const path = `${userId}/${receiptId}-${stamp}-${rand}.jpg`;
    const { error: upErr } = await db.storage.from(BUCKET).upload(path, blob, {
      contentType: "image/jpeg",
      upsert: false
    });
    if (upErr) throw upErr;
    const { error: linkErr } = await db.rpc("add_receipt_photo", { p_receipt_id: receiptId, p_path: path });
    if (linkErr) throw linkErr;
    return path;
  }

  // ---------- photos for many receipts ----------
  // Returns Map(receiptId -> [{path, at}]) or null when sql/014 is not installed.
  async function list(db, receiptIds) {
    const ids = [...new Set((receiptIds || []).filter(Boolean).map(String))];
    const map = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from("receipt_photos")
        .select("receipt_id,photo_path,uploaded_at")
        .in("receipt_id", ids.slice(i, i + 100))
        .order("uploaded_at", { ascending: true });
      if (error) return null;
      (data || []).forEach(p => {
        const k = String(p.receipt_id);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push({ path: p.photo_path, at: p.uploaded_at });
      });
    }
    return map;
  }

  async function signedUrls(db, paths) {
    if (!paths.length) return [];
    const { data, error } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600);
    if (error) throw error;
    return (data || []).map(d => d.signedUrl);
  }

  // ---------- full-screen viewer ----------
  async function view(db, photos, title) {
    const overlay = document.createElement("div");
    overlay.className = "rp-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    const head = document.createElement("header");
    const t = document.createElement("strong");
    t.textContent = title || "Receiving photos";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    head.append(t, close);
    const strip = document.createElement("div");
    strip.className = "rp-strip";
    strip.textContent = "Loading photos...";
    overlay.append(head, strip);
    document.body.appendChild(overlay);
    const done = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = e => { if (e.key === "Escape") done(); };
    close.addEventListener("click", done);
    document.addEventListener("keydown", onKey);
    close.focus();
    try {
      const urls = await signedUrls(db, photos.map(p => p.path));
      strip.textContent = "";
      urls.forEach((u, i) => {
        const fig = document.createElement("figure");
        const img = document.createElement("img");
        img.src = u;
        img.alt = `Receiving photo ${i + 1}`;
        const cap = document.createElement("figcaption");
        cap.textContent = `Photo ${i + 1} of ${urls.length}` +
          (photos[i].at ? " · " + new Date(photos[i].at).toLocaleString("en-MY") : "");
        fig.append(img, cap);
        strip.appendChild(fig);
      });
    } catch (e) {
      strip.textContent = "Could not load photos: " + e.message;
    }
  }

  // ---------- "View (n)" button ----------
  function viewButton(db, photos, title) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rp-link";
    b.textContent = `View (${photos.length})`;
    b.addEventListener("click", () => view(db, photos, title));
    return b;
  }

  // ---------- pick a photo from camera or gallery ----------
  function pick(useCamera) {
    return new Promise(resolve => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      if (useCamera) input.setAttribute("capture", "environment");
      input.style.display = "none";
      input.addEventListener("change", () => { resolve(input.files?.[0] || null); input.remove(); });
      input.addEventListener("cancel", () => { resolve(null); input.remove(); });
      document.body.appendChild(input);
      input.click();
    });
  }

  window.ReceiptPhotos = { BUCKET, MAX_PHOTOS, compress, upload, list, signedUrls, view, viewButton, pick };
})();
