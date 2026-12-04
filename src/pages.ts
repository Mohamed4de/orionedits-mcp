// The OAuth sign-in pages: the consent page ("Allow") and error pages.
// Plain HTML and CSS in the setup page's look, no script.

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  // No form-action on purpose: Chrome checks it on every redirect after the form posts, and
  // Gemini's callback redirects on to another Google host, which would cancel the sign-in.
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; frame-ancestors 'none'; base-uri 'none'",
};

const STYLE = `
:root { --bg:#0b0b0c; --surface:#131315; --surface-2:#1a1a1d; --line:rgba(255,255,255,.08); --line-strong:rgba(255,255,255,.16);
  --ink:#edebe6; --muted:#9c9890; --faint:#6b6862; --accent:#f5d90a; --free:#34d399;
  --sans:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --mono:ui-monospace,"JetBrains Mono","SFMono-Regular",Menlo,Consolas,monospace; color-scheme:dark; }
* { box-sizing:border-box; }
html, body { margin:0; }
body { min-height:100vh; display:grid; place-items:center; padding:24px 16px; color:var(--ink); font:15px/1.55 var(--sans);
  background:radial-gradient(60% 45% at 50% 0%, rgba(245,217,10,.09), transparent 70%), var(--bg); -webkit-font-smoothing:antialiased; }
.card { width:100%; max-width:440px; background:var(--surface); border:1px solid var(--line); border-radius:24px;
  padding:30px 28px 24px; box-shadow:0 30px 80px -30px rgba(0,0,0,.7); }
.brand { display:flex; align-items:center; gap:10px; font-weight:600; letter-spacing:-.01em; margin-bottom:24px; }
.mark { width:24px; height:24px; border-radius:7px; background:#0b0b0c; border:1px solid var(--line-strong); display:grid; place-items:center; }
.mark::after { content:""; width:10px; height:10px; border-radius:50%; background:var(--accent); }
h1 { margin:0 0 10px; font-size:28px; line-height:1.15; font-weight:600; letter-spacing:-.03em; }
h1 em { font-family:"Instrument Serif",Georgia,serif; font-weight:400; font-style:italic; color:var(--accent); padding:0 .06em; }
p { margin:0 0 14px; color:var(--muted); }
strong { color:var(--ink); font-weight:600; overflow-wrap:anywhere; }
a { color:var(--ink); text-underline-offset:3px; }
a:hover { color:var(--accent); }
.facts { list-style:none; margin:18px 0 20px; padding:14px 16px; border:1px solid var(--line); border-radius:16px;
  background:var(--surface-2); display:grid; gap:8px; font-size:14px; color:var(--muted); }
.facts li { display:flex; gap:10px; }
.facts li::before { content:""; flex:none; width:6px; height:6px; margin-top:8px; border-radius:50%; background:var(--free); }
.host { font-family:var(--mono); font-size:13px; color:var(--ink); background:rgba(255,255,255,.06); padding:1px 6px; border-radius:6px; overflow-wrap:anywhere; }
details { margin:0 0 20px; font-size:14px; color:var(--muted); }
summary { cursor:pointer; color:var(--ink); opacity:.75; width:max-content; max-width:100%; }
summary:hover { opacity:1; }
label { display:block; margin:12px 0 6px; font-size:12.5px; color:var(--faint); }
input { width:100%; padding:11px 13px; border-radius:12px; border:1px solid var(--line-strong); background:#0e0e10; color:var(--ink); font:14px var(--mono); outline:none; }
input:focus { border-color:rgba(245,217,10,.6); box-shadow:0 0 0 3px rgba(245,217,10,.12); }
.hint { margin:8px 0 0; font-size:12.5px; color:var(--faint); }
.actions { display:flex; flex-direction:row-reverse; gap:10px; }
button { cursor:pointer; padding:12px 18px; border-radius:999px; font:600 15px var(--sans); border:1px solid transparent; transition:background .15s, border-color .15s, color .15s; }
button:focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
.allow { flex:1; background:var(--accent); color:#0b0b0c; }
.allow:hover { background:#ffe433; }
.cancel { background:transparent; color:var(--muted); border-color:var(--line-strong); }
.cancel:hover { color:var(--ink); border-color:rgba(255,255,255,.32); }
.foot { margin:18px 0 0; font-size:12.5px; color:var(--faint); text-align:center; }
`;

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b0b0c'/%3E%3Ccircle cx='16' cy='16' r='7' fill='%23f5d90a'/%3E%3C/svg%3E";

function page(status: number, title: string, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Instrument+Serif:ital@1&display=swap" rel="stylesheet">
<link rel="icon" href="${FAVICON}">
<style>${STYLE}</style>
</head>
<body>
<main class="card">
<div class="brand"><span class="mark" aria-hidden="true"></span>OrionEdits</div>
${body}
</main>
</body>
</html>`;
  return new Response(html, { status, headers: HEADERS });
}

export interface ConsentInput {
  /** The name the app registered with (may be empty). */
  appName: string;
  /** Where the browser goes after the decision, in words. */
  destination: string;
  /** The sealed sign-in request, posted back with the decision. */
  request: string;
}

export function consentPage({ appName, destination, request }: ConsentInput): Response {
  const app = appName ? `<strong>${esc(appName)}</strong>` : 'An app';
  return page(
    200,
    'Connect OrionEdits',
    `<h1>Connect <em>OrionEdits</em></h1>
<p>${app} wants to use OrionEdits: browse the video editing skills and caption styles, and get the commands that render on your computer.</p>
<ul class="facts">
<li><span>No account, and the free skills cost nothing.</span></li>
<li><span>Your videos stay on your computer. OrionEdits never receives them.</span></li>
<li><span>Next you go back to <span class="host">${esc(destination)}</span>.</span></li>
</ul>
<form method="post" action="/authorize">
<input type="hidden" name="request" value="${esc(request)}">
<details>
<summary>Have a Premium licence key?</summary>
<label for="license">Licence key (optional)</label>
<input id="license" name="license" type="text" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX">
<p class="hint">Premium opens soon. Leave this empty to use the free skills.</p>
</details>
<div class="actions">
<button class="allow" type="submit" name="decision" value="allow" autofocus>Allow</button>
<button class="cancel" type="submit" name="decision" value="deny">Cancel</button>
</div>
</form>
<p class="foot">You can disconnect OrionEdits at any time in the app's settings.</p>`
  );
}

export function errorPage(status: number, title: string, message: string): Response {
  return page(
    status,
    title,
    `<h1>${esc(title)}</h1>
<p>${esc(message)}</p>
<p class="foot"><a href="/">How to add OrionEdits</a></p>`
  );
}
