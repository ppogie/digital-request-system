// =====================================================================
// DIGITAL PRODUCTION REQUEST — Edge Function: send-receipt
//
// Sends the Material Issuing receipt by email to BOTH:
//   - Production: the account that created the request
//                 (or PRODUCTION_EMAIL if set)
//   - Logistic:   the Logistic account that pressed "Send"
//                 (or LOGISTIC_EMAIL if set)
//
// Called from receipt.html with body: { request_id: "REQ-..." }
// Returns: { ok: true|false, message: "..." }
//
// SECRETS (Supabase -> Edge Functions -> Secrets)
//   RESEND_API_KEY      required  API key from resend.com
//   RECEIPT_FROM_EMAIL  required  sender, e.g. "DPR System <dpr@yourcompany.com>"
//                                 (domain must be verified in Resend;
//                                  for testing use "onboarding@resend.dev")
//   PRODUCTION_EMAIL    optional  department mailbox(es), comma separated
//   LOGISTIC_EMAIL      optional  department mailbox(es), comma separated
//   RECEIPT_TEST_EMAIL  optional  TESTING ONLY: if set, every receipt goes
//                                 to this address instead. Delete it to go live.
//
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are
// provided automatically by Supabase.
// =====================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status, ok, message, extra = {}) {
  return new Response(JSON.stringify({ ok, message, ...extra }), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function env(name) {
  return (Deno.env.get(name) || "").trim();
}

function emailList(value) {
  return value.split(",").map((e) => e.trim()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function qty(value) {
  return Number(value || 0).toLocaleString("en-MY", { maximumFractionDigits: 4 });
}

function buildHtml(request, items, logisticEmail) {
  const rows = items.map((d, i) => {
    const m = d.materials || {};
    const short = Math.max(0, Number(d.requested_quantity) - Number(d.issued_quantity || 0));
    return `<tr>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb">${i + 1}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb"><b>${esc(m.material_code)}</b><br><span style="color:#64748b">${esc(m.material_name)}</span></td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${qty(d.requested_quantity)} ${esc(m.unit)}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${qty(d.issued_quantity)} ${esc(m.unit)}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;color:${short ? "#be123c" : "#94a3b8"}">${short ? qty(short) + " " + esc(m.unit) : "-"}</td>
    </tr>`;
  }).join("");

  const generated = new Date().toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" });

  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:640px;margin:24px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
    <div style="background:#0f766e;color:#fff;padding:18px 24px">
      <div style="font-size:12px;opacity:.85">Digital Production Request</div>
      <div style="font-size:20px;font-weight:700">Material Issuing Receipt</div>
    </div>
    <div style="padding:20px 24px">
      <table style="width:100%;font-size:14px;margin-bottom:16px">
        <tr><td style="color:#64748b;width:40%">Request ID</td><td><b>${esc(request.request_id)}</b></td></tr>
        <tr><td style="color:#64748b">Request Date</td><td>${esc(request.request_date)}</td></tr>
        <tr><td style="color:#64748b">Requested By (Staff)</td><td>${esc(request.staff_id)}</td></tr>
        ${request.remarks ? `<tr><td style="color:#64748b">Remarks</td><td>${esc(request.remarks)}</td></tr>` : ""}
        <tr><td style="color:#64748b">Issued By (Logistic)</td><td>${esc(logisticEmail)}</td></tr>
        ${request.short_closed_at ? `<tr><td style="color:#be123c">Status</td><td style="color:#be123c"><b>Closed – Short Issue</b> (${esc(request.short_reason || "-")})</td></tr>` : ""}
        <tr><td style="color:#64748b">Generated At</td><td>${esc(generated)}</td></tr>
      </table>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <thead><tr style="background:#f8fafc;color:#475569;text-align:left">
          <th style="padding:8px">#</th><th style="padding:8px">Material</th>
          <th style="padding:8px;text-align:right">Requested</th><th style="padding:8px;text-align:right">Issued</th><th style="padding:8px;text-align:right">Short</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top:18px;font-size:12px;color:#64748b">This is a digital receipt. No printing is required.
      Production: please confirm the quantities received in the Production Receiving page.</p>
    </div>
  </div></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, false, "Use POST.");

  const SUPABASE_URL = env("SUPABASE_URL");
  const admin = createClient(SUPABASE_URL, env("SUPABASE_SERVICE_ROLE_KEY"));

  // ---- 1. Who is calling? Must be a signed-in Logistic user. ----
  const authHeader = req.headers.get("Authorization") || "";
  const userClient = createClient(SUPABASE_URL, env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  const caller = authData?.user;
  if (authError || !caller) return reply(401, false, "Please sign in again.");

  const { data: profile } = await admin.from("profiles").select("role").eq("id", caller.id).maybeSingle();
  if (profile?.role !== "Logistic") return reply(403, false, "Only Logistic users can send receipts.");

  // ---- 2. Which request? ----
  let body = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const requestId = String(body.request_id || "").trim();
  if (!requestId) return reply(400, false, "request_id is required.");

  const { data: request, error: requestError } = await admin.from("requests")
    .select("*")
    .eq("request_id", requestId).maybeSingle();
  if (requestError) return reply(500, false, "Could not read request: " + requestError.message);
  if (!request) return reply(404, false, `Request ${requestId} not found.`);
  if (request.status !== "Approved") return reply(409, false, "Only Approved requests can have a receipt.");

  const { data: items, error: itemsError } = await admin.from("request_details")
    .select("requested_quantity,issued_quantity,materials(material_code,material_name,unit)")
    .eq("request_uuid", request.id);
  if (itemsError) return reply(500, false, "Could not read items: " + itemsError.message);
  if (!items?.length) return reply(409, false, "This request has no material items.");
  const fullyIssued = items.every((d) => Number(d.issued_quantity) >= Number(d.requested_quantity));
  const closedShort = !!request.short_closed_at;   // column from sql/008
  if (!fullyIssued && !closedShort) {
    return reply(409, false, "Issuing is incomplete. Complete every material, or close the request as short, before sending the receipt.");
  }
  items.sort((a, b) => String(a.materials?.material_code || "").localeCompare(String(b.materials?.material_code || "")));

  // ---- 3. Block duplicates ----
  const { data: existing } = await admin.from("email_receipts")
    .select("email_status").eq("request_uuid", request.id).maybeSingle();
  if (existing?.email_status === "Sent") return reply(409, false, "Receipt already sent for this request.");
  if (existing?.email_status === "Pending") return reply(409, false, "Receipt is already being sent. Please wait.");

  // ---- 4. Recipients: Production + Logistic ----
  let production = emailList(env("PRODUCTION_EMAIL"));
  if (!production.length && request.requested_by) {
    const { data: requester } = await admin.auth.admin.getUserById(request.requested_by);
    production = emailList(requester?.user?.email || "");
  }
  let logistic = emailList(env("LOGISTIC_EMAIL"));
  if (!logistic.length) logistic = emailList(caller.email || "");

  const testEmail = emailList(env("RECEIPT_TEST_EMAIL"));
  const to = testEmail.length ? testEmail : [...new Set(production)];
  const cc = testEmail.length ? [] : [...new Set(logistic)].filter((e) => !to.includes(e));
  if (!to.length && !cc.length) return reply(500, false, "No recipient email found for Production or Logistic.");
  const finalTo = to.length ? to : cc.splice(0);

  const recipientText = [...finalTo, ...cc].join(", ");

  // ---- 5. Record "Pending", send, then record the result ----
  const pendingRow = { request_uuid: request.id, email_status: "Pending", recipient_email: recipientText, error_message: null };
  const save = existing
    ? await admin.from("email_receipts").update(pendingRow).eq("request_uuid", request.id)
    : await admin.from("email_receipts").insert(pendingRow);
  if (save.error) return reply(500, false, "Could not record email status: " + save.error.message);

  const apiKey = env("RESEND_API_KEY");
  const from = env("RECEIPT_FROM_EMAIL") || "DPR System <onboarding@resend.dev>";
  let sendError = "";
  if (!apiKey) {
    sendError = "RESEND_API_KEY secret is not set.";
  } else {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: finalTo,
          cc: cc.length ? cc : undefined,
          subject: `Material Issuing Receipt — ${request.request_id}${closedShort ? " (SHORT)" : ""}`,
          html: buildHtml(request, items, caller.email || ""),
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        sendError = `Resend error ${res.status}: ${detail.slice(0, 300)}`;
      }
    } catch (error) {
      sendError = "Could not reach Resend: " + (error?.message || String(error));
    }
  }

  if (sendError) {
    await admin.from("email_receipts")
      .update({ email_status: "Failed", error_message: sendError })
      .eq("request_uuid", request.id);
    return reply(502, false, sendError);
  }

  await admin.from("email_receipts")
    .update({ email_status: "Sent", sent_at: new Date().toISOString(), error_message: null })
    .eq("request_uuid", request.id);

  const note = testEmail.length ? " (TEST MODE: sent only to RECEIPT_TEST_EMAIL)" : "";
  return reply(200, true, `Receipt sent to ${recipientText}${note}.`);
});
