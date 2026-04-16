// Hardware order flow — branded checkout page for the Leave-Behind System
// GET  /hardware/order?trial_id=XXX&qty=N  → branded payment page
// POST /api/hardware/intent                 → creates Stripe PaymentIntent, returns client_secret

import { Hono } from "hono";
import type { Env } from "../lib/db";
import { getDb } from "../lib/db";

const hw = new Hono<{ Bindings: Env }>();

// ── GET /hardware/order — branded order page ──
hw.get("/hardware/order", async (c) => {
  const trialId = c.req.query("trial_id") || "";
  const qty = Math.max(1, Math.min(10, parseInt(c.req.query("qty") || "1", 10)));

  if (!trialId || !/^[0-9a-f-]{36}$/i.test(trialId)) {
    return c.redirect("/trial");
  }

  // Look up trial so we can pre-fill email
  const sql = getDb(c.env);
  const rows = await sql`SELECT email, name, company FROM trial_signups WHERE id = ${trialId}` as Array<{
    email: string; name: string; company: string;
  }>;
  const trial = rows[0] ?? null;

  const unitPrice = 99;
  const total = unitPrice * qty;
  const pubKey = c.env.STRIPE_PUBLISHABLE_KEY || "";
  const siteUrl = c.env.SITE_URL || "https://videodoorknock.com";

  return c.html(orderPage({
    trialId,
    qty,
    unitPrice,
    total,
    prefillEmail: trial?.email ?? "",
    prefillName: trial?.name ?? "",
    pubKey,
    siteUrl,
  }));
});

// ── POST /api/hardware/intent — create Stripe PaymentIntent ──
hw.post("/api/hardware/intent", async (c) => {
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid request" }, 400); }

  const trialId = (body.trial_id || "").toString().trim();
  const qty = Math.max(1, Math.min(10, parseInt(body.qty || "1", 10)));
  const shippingName = (body.shipping_name || "").toString().trim();
  const shippingEmail = (body.shipping_email || "").toString().trim().toLowerCase();
  const shippingAddress = body.shipping_address || {};

  if (!trialId || !/^[0-9a-f-]{36}$/i.test(trialId)) {
    return c.json({ error: "Invalid trial ID" }, 400);
  }
  if (!shippingName || !shippingEmail) {
    return c.json({ error: "Name and email are required" }, 400);
  }
  if (!c.env.STRIPE_SECRET_KEY) {
    return c.json({ error: "Stripe not configured" }, 500);
  }

  const unitCents = 9900;
  const totalCents = unitCents * qty;

  const params = new URLSearchParams();
  params.set("amount", String(totalCents));
  params.set("currency", "usd");
  params.set("description", `Leave-Behind System × ${qty}`);
  params.set("receipt_email", shippingEmail);
  params.set("metadata[type]", "hardware");
  params.set("metadata[trial_id]", trialId);
  params.set("metadata[qty]", String(qty));
  params.set("metadata[sku]", "printer-bundle-v1");
  params.set("metadata[shipping_name]", shippingName);
  params.set("metadata[shipping_email]", shippingEmail);
  params.set("metadata[shipping_address]", JSON.stringify(shippingAddress));
  params.set("shipping[name]", shippingName);
  if (shippingAddress.line1)       params.set("shipping[address][line1]", shippingAddress.line1);
  if (shippingAddress.line2)       params.set("shipping[address][line2]", shippingAddress.line2 || "");
  if (shippingAddress.city)        params.set("shipping[address][city]", shippingAddress.city);
  if (shippingAddress.state)       params.set("shipping[address][state]", shippingAddress.state);
  if (shippingAddress.postal_code) params.set("shipping[address][postal_code]", shippingAddress.postal_code);
  params.set("shipping[address][country]", "US");
  params.set("automatic_payment_methods[enabled]", "true");

  const res = await fetch("https://api.stripe.com/v1/payment_intents", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params,
  });

  const pi = await res.json() as { id?: string; client_secret?: string; error?: { message: string } };
  if (!res.ok || !pi.client_secret) {
    return c.json({ error: pi.error?.message || "Could not initialize payment" }, 500);
  }

  return c.json({ ok: true, client_secret: pi.client_secret });
});

// ── Page template ──
function orderPage(opts: {
  trialId: string;
  qty: number;
  unitPrice: number;
  total: number;
  prefillEmail: string;
  prefillName: string;
  pubKey: string;
  siteUrl: string;
}): string {
  const { trialId, qty, unitPrice, total, prefillEmail, prefillName, pubKey, siteUrl } = opts;
  const successUrl = `${siteUrl}/trial/setup?id=${encodeURIComponent(trialId)}&bundle=1`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Complete Your Order &mdash; Video Door Knock</title>
  <link rel="icon" type="image/png" sizes="32x32" href="/api/video/static/favicon-32.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <script src="https://js.stripe.com/v3/"></script>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Inter',sans-serif;background:#f5f7fa;color:#1a1a1a;min-height:100vh}
    a{color:#007bff;text-decoration:none}
    a:hover{text-decoration:underline}

    /* Header */
    .hw-header{background:#fff;border-bottom:1px solid #e5e7eb;padding:14px 20px;display:flex;align-items:center;justify-content:space-between}
    .hw-logo{height:32px;width:auto}
    .hw-secure{display:flex;align-items:center;gap:6px;font-size:13px;color:#888;font-weight:500}
    .hw-secure svg{color:#2e7d32}

    /* Layout */
    .hw-body{max-width:960px;margin:0 auto;padding:32px 20px 64px;display:grid;grid-template-columns:1fr 420px;gap:32px;align-items:start}
    @media(max-width:760px){.hw-body{grid-template-columns:1fr;gap:24px}}

    /* Order summary */
    .hw-summary{background:#fff;border-radius:16px;padding:28px 24px;box-shadow:0 2px 12px rgba(0,0,0,.06)}
    .hw-summary h2{font-size:18px;font-weight:800;color:#111;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid #f0f0f0}
    .hw-product{display:flex;gap:16px;align-items:flex-start;margin-bottom:20px}
    .hw-product-icon{width:64px;height:64px;background:linear-gradient(135deg,#e8f4ff,#dbeafe);border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:30px;flex-shrink:0}
    .hw-product-info h3{font-size:16px;font-weight:700;color:#111;margin-bottom:4px}
    .hw-product-info p{font-size:13px;color:#666;line-height:1.5}
    .hw-includes{background:#f8f9fa;border-radius:10px;padding:14px 16px;margin-bottom:20px}
    .hw-includes h4{font-size:12px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px}
    .hw-includes li{list-style:none;font-size:13px;color:#444;padding:4px 0;display:flex;gap:8px;align-items:flex-start}
    .hw-includes li::before{content:"✓";color:#2e7d32;font-weight:700;flex-shrink:0}
    .hw-line{display:flex;justify-content:space-between;padding:8px 0;font-size:14px;color:#555;border-top:1px solid #f0f0f0}
    .hw-line.total{font-size:17px;font-weight:800;color:#111;border-top:2px solid #111;margin-top:4px;padding-top:12px}
    .hw-guarantee{display:flex;gap:10px;align-items:flex-start;margin-top:16px;padding:14px;background:#f0fdf4;border-radius:10px;border:1px solid #bbf7d0}
    .hw-guarantee p{font-size:12px;color:#166534;line-height:1.5}

    /* Payment form */
    .hw-form-card{background:#fff;border-radius:16px;padding:28px 24px;box-shadow:0 2px 12px rgba(0,0,0,.06)}
    .hw-form-card h2{font-size:18px;font-weight:800;color:#111;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid #f0f0f0}
    .hw-section-label{font-size:11px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.08em;margin:18px 0 10px}
    .hw-field{margin-bottom:14px}
    .hw-field label{display:block;font-size:13px;font-weight:600;color:#333;margin-bottom:5px}
    .hw-field input,.hw-field select{width:100%;padding:11px 13px;font-size:15px;font-family:'Inter',sans-serif;border:1.5px solid #ddd;border-radius:8px;background:#fff;color:#111;transition:border-color .15s}
    .hw-field input:focus,.hw-field select:focus{outline:none;border-color:#007bff;box-shadow:0 0 0 3px rgba(0,123,255,.1)}
    .hw-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .hw-row-3{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px}
    #payment-element{border:1.5px solid #ddd;border-radius:8px;padding:12px;margin-top:4px;background:#fff}
    #payment-element.StripeElement--focus{border-color:#007bff;box-shadow:0 0 0 3px rgba(0,123,255,.1)}
    .hw-btn{display:block;width:100%;padding:16px;background:#007bff;color:#fff;font-size:16px;font-weight:700;font-family:'Inter',sans-serif;border:none;border-radius:10px;cursor:pointer;margin-top:20px;transition:background .15s;text-align:center}
    .hw-btn:hover{background:#0069d9}
    .hw-btn:disabled{background:#80bdff;cursor:not-allowed}
    .hw-error{margin-top:12px;padding:10px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;color:#b91c1c;font-size:13px;display:none}
    .hw-fine{text-align:center;font-size:12px;color:#aaa;margin-top:12px;line-height:1.6}
    .hw-loading{display:none;text-align:center;padding:20px;color:#888;font-size:14px}

    @media(max-width:760px){.hw-row,.hw-row-3{grid-template-columns:1fr}}
  </style>
</head>
<body>

<header class="hw-header">
  <a href="/sell"><img src="/api/video/static/logo.png" alt="Video Door Knock" class="hw-logo"></a>
  <div class="hw-secure">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
    Secure checkout
  </div>
</header>

<div class="hw-body">

  <!-- LEFT: order summary -->
  <div class="hw-summary">
    <h2>Order Summary</h2>

    <div class="hw-product">
      <div class="hw-product-icon">🖨️</div>
      <div class="hw-product-info">
        <h3>Leave-Behind System</h3>
        <p>Print QR stickers in seconds. Capture leads from every door — answered or not.</p>
      </div>
    </div>

    <ul class="hw-includes">
      <h4>What's included</h4>
      <li>Portable Bluetooth thermal printer (pairs in 30 sec)</li>
      <li>2× label rolls — 500 QR stickers, ready to deploy</li>
      <li>Works directly with Video Door Knock — zero setup</li>
      <li>No ink. No cords. Pocket-sized.</li>
      <li>Ships within 3–5 business days</li>
    </ul>

    <div class="hw-line"><span>Leave-Behind System × ${qty}</span><span>$${unitPrice} each</span></div>
    ${qty > 1 ? `<div class="hw-line"><span>Subtotal</span><span>$${total}</span></div>` : ""}
    <div class="hw-line"><span>Shipping</span><span>Free</span></div>
    <div class="hw-line total"><span>Total</span><span>$${total}</span></div>

    <div class="hw-guarantee">
      <span style="font-size:22px">🛡️</span>
      <p><strong>30-day satisfaction guarantee.</strong> If you're not capturing more leads within 30 days, contact us for a full refund. No questions asked.</p>
    </div>
  </div>

  <!-- RIGHT: payment form -->
  <div class="hw-form-card">
    <h2>Complete Your Order</h2>

    <form id="orderForm" novalidate>

      <p class="hw-section-label">Shipping information</p>

      <div class="hw-field">
        <label>Full name</label>
        <input id="shippingName" type="text" autocomplete="name" placeholder="Jane Smith" value="${prefillName.replace(/"/g, "&quot;")}" required>
      </div>
      <div class="hw-field">
        <label>Email</label>
        <input id="shippingEmail" type="email" autocomplete="email" placeholder="jane@yourcompany.com" value="${prefillEmail.replace(/"/g, "&quot;")}" required>
      </div>
      <div class="hw-field">
        <label>Street address</label>
        <input id="addrLine1" type="text" autocomplete="address-line1" placeholder="123 Main St" required>
      </div>
      <div class="hw-field">
        <label>Apt, suite, etc. <span style="color:#aaa;font-weight:400">(optional)</span></label>
        <input id="addrLine2" type="text" autocomplete="address-line2" placeholder="Apt 4B">
      </div>
      <div class="hw-row-3">
        <div class="hw-field">
          <label>City</label>
          <input id="addrCity" type="text" autocomplete="address-level2" placeholder="Boise" required>
        </div>
        <div class="hw-field">
          <label>State</label>
          <select id="addrState" autocomplete="address-level1" required>
            <option value="">—</option>
            ${US_STATES}
          </select>
        </div>
        <div class="hw-field">
          <label>ZIP</label>
          <input id="addrZip" type="text" autocomplete="postal-code" placeholder="83701" maxlength="10" required>
        </div>
      </div>

      <p class="hw-section-label">Payment</p>
      <div id="payment-element"></div>

      <div id="orderError" class="hw-error"></div>
      <button type="submit" id="submitBtn" class="hw-btn">
        Complete Order &mdash; $${total}
      </button>
      <p class="hw-fine">
        🔒 Card details handled by Stripe. We never see or store your card number.<br>
        By placing your order you agree to our <a href="/sell">terms</a>.
      </p>
    </form>

    <div id="loadingMsg" class="hw-loading">Processing your payment…</div>
  </div>

</div>

<script>
(function(){
  var TRIAL_ID = ${JSON.stringify(trialId)};
  var QTY      = ${qty};
  var SUCCESS_URL = ${JSON.stringify(successUrl)};
  var PUB_KEY  = ${JSON.stringify(pubKey)};

  if (!PUB_KEY) {
    document.getElementById('orderError').textContent = 'Checkout is not configured. Please contact support.';
    document.getElementById('orderError').style.display = 'block';
    return;
  }

  var stripe = Stripe(PUB_KEY);
  var elements;
  var clientSecret = null;

  // Create PaymentIntent as soon as shipping fields are filled (or on first blur)
  // We'll create it on form submit to include the address
  var form      = document.getElementById('orderForm');
  var submitBtn = document.getElementById('submitBtn');
  var errBox    = document.getElementById('orderError');
  var loading   = document.getElementById('loadingMsg');

  function showErr(msg) {
    errBox.textContent = msg;
    errBox.style.display = 'block';
    submitBtn.disabled = false;
    submitBtn.textContent = 'Complete Order — $' + (99 * QTY);
    loading.style.display = 'none';
    form.style.display = 'block';
  }
  function clearErr() { errBox.style.display = 'none'; errBox.textContent = ''; }

  // Initialize Stripe Elements on page load (no PaymentIntent needed yet for the element to render)
  elements = stripe.elements({ mode: 'payment', amount: ${total * 100}, currency: 'usd' });
  var paymentElement = elements.create('payment');
  paymentElement.mount('#payment-element');

  form.addEventListener('submit', async function(e) {
    e.preventDefault();
    clearErr();

    var name    = document.getElementById('shippingName').value.trim();
    var email   = document.getElementById('shippingEmail').value.trim();
    var line1   = document.getElementById('addrLine1').value.trim();
    var line2   = document.getElementById('addrLine2').value.trim();
    var city    = document.getElementById('addrCity').value.trim();
    var state   = document.getElementById('addrState').value;
    var zip     = document.getElementById('addrZip').value.trim();

    if (!name || !email || !line1 || !city || !state || !zip) {
      showErr('Please fill in all required shipping fields.');
      return;
    }
    if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) {
      showErr('Please enter a valid email address.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Processing…';

    // Step 1: submit Stripe Elements to validate + tokenize
    var submitResult = await elements.submit();
    if (submitResult.error) {
      showErr(submitResult.error.message || 'Card error. Please check your details.');
      return;
    }

    // Step 2: create PaymentIntent on our server
    var intentRes;
    try {
      var r = await fetch('/api/hardware/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trial_id: TRIAL_ID,
          qty: QTY,
          shipping_name: name,
          shipping_email: email,
          shipping_address: { line1, line2: line2 || null, city, state, postal_code: zip }
        })
      });
      intentRes = await r.json();
    } catch(err) {
      showErr('Network error. Please try again.');
      return;
    }

    if (!intentRes.ok || !intentRes.client_secret) {
      showErr(intentRes.error || 'Could not initialize payment. Please try again.');
      return;
    }

    form.style.display = 'none';
    loading.style.display = 'block';

    // Step 3: confirm payment with Stripe.js
    var confirmResult = await stripe.confirmPayment({
      elements,
      clientSecret: intentRes.client_secret,
      confirmParams: {
        return_url: SUCCESS_URL,
        payment_method_data: {
          billing_details: { name, email }
        }
      }
    });

    // If we get here, confirmPayment failed (success triggers a page redirect)
    if (confirmResult.error) {
      showErr(confirmResult.error.message || 'Payment failed. Please try again.');
    }
  });
})();
</script>

</body>
</html>`;
}

const US_STATES = `<option value="AL">AL</option><option value="AK">AK</option><option value="AZ">AZ</option><option value="AR">AR</option><option value="CA">CA</option><option value="CO">CO</option><option value="CT">CT</option><option value="DE">DE</option><option value="FL">FL</option><option value="GA">GA</option><option value="HI">HI</option><option value="ID">ID</option><option value="IL">IL</option><option value="IN">IN</option><option value="IA">IA</option><option value="KS">KS</option><option value="KY">KY</option><option value="LA">LA</option><option value="ME">ME</option><option value="MD">MD</option><option value="MA">MA</option><option value="MI">MI</option><option value="MN">MN</option><option value="MS">MS</option><option value="MO">MO</option><option value="MT">MT</option><option value="NE">NE</option><option value="NV">NV</option><option value="NH">NH</option><option value="NJ">NJ</option><option value="NM">NM</option><option value="NY">NY</option><option value="NC">NC</option><option value="ND">ND</option><option value="OH">OH</option><option value="OK">OK</option><option value="OR">OR</option><option value="PA">PA</option><option value="RI">RI</option><option value="SC">SC</option><option value="SD">SD</option><option value="TN">TN</option><option value="TX">TX</option><option value="UT">UT</option><option value="VT">VT</option><option value="VA">VA</option><option value="WA">WA</option><option value="WV">WV</option><option value="WI">WI</option><option value="WY">WY</option>`;

export default hw;
