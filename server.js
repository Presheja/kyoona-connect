// Kyoona Connect, Node.js site
// Start: npm start   (reads settings from .env if present)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Tiny .env loader (no extra dependency). Hostinger can also set these in hPanel.
const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const express = require("express");
const content = require("./src/content");
const store = require("./src/store");
const mailer = require("./src/mailer");
const icon = require("./src/icons");
const L = require("./src/location");
const records = require("./src/records");
const cats = require("./src/categories");
const seo = require("./src/seo");
const adminRouter = require("./src/admin/routes");
const submissionsRouter = require("./src/submissions");

const app = express();
const PORT = process.env.PORT || 3000;
const SITE = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const CONTACT = process.env.CONTACT_EMAIL || "hello@kyoonaconnect.com";

const CITIES = ["Greater Boston", "Elsewhere in New England", "DC & Maryland", "Dallas–Fort Worth", "Los Angeles", "Somewhere else"];

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use("/admin", express.urlencoded({ extended: true, limit: "25mb" }));
const smallForms = express.urlencoded({ extended: false, limit: "20kb" });
// /submit forms carry photos, so their body is parsed (with a bigger limit) inside the submissions router
app.use((req, res, next) => req.path.startsWith("/submit") ? next() : smallForms(req, res, next));
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "7d" }));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.locals.site = SITE;
  res.locals.path = req.path;
  const st = req.app.locals.settings || {};
  res.locals.settings = st;
  res.locals.contact = st.supportEmail || CONTACT;
  res.locals.interests = cats.list("event");
  res.locals.joinInterests = cats.list("event").filter(c => c.join);
  res.locals.orgCats = cats.list("org");
  res.locals.noticeCats = cats.list("notice");
  res.locals.catStyle = cats.style;
  res.locals.catLabel = cats.label;
  res.locals.icon = icon;
  res.locals.STATES = L.STATES; res.locals.CANADA = L.CANADA; res.locals.mapUrl = L.mapUrl; res.locals.stateName = L.stateName;
  res.locals.cities = CITIES;
  res.locals.meta = { title: "Kyoona Connect", description: "Where Ugandans in the diaspora find each other. Events, community, and a reason to leave the house.", image: "/media/og-image.jpg" };
  next();
});

// ---------- pages ----------
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get("/m/:file", wrap(async (req, res, next) => {
  const m = await records.readMedia(req.params.file);
  if (!m) return next();
  res.setHeader("Content-Type", m.mime);
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.send(m.data);
}));

app.get("/", wrap(async (req, res) => {
  const up = await content.upcoming();
  const next = up.find(e => e.featured) || up[0] || null;
  // The row under the hero: events switched "Home page" in admin first (soonest first), then the soonest others fill any empty spot
  const rest = up.filter(e => e !== next);
  const homeEvents = [...rest.filter(e => e.homePin), ...rest.filter(e => !e.homePin)].slice(0, 3).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  // Notices only appear when switched "Home page" in admin (up to 4, newest first)
  const homeNotices = (await content.notices()).filter(n => n.homePin).slice(0, 4);
  res.render("home", {
    next, homeEvents, homeNotices, dir: await content.directory(),
    meta: { ...res.locals.meta, title: "Kyoona Connect — Ugandan events, communities and businesses in Massachusetts", description: "Where Ugandans in Massachusetts and the diaspora find each other: events, churches, associations, Ugandan businesses, jobs, rooms and community notices.", jsonld: seo.site(SITE, res.locals.settings) }
  });
}));

app.get("/events", wrap(async (req, res) => {
  const all = await content.events();
  res.render("events", {
    upcoming: all.filter(e => !e.past),
    past: all.filter(e => e.past),
    meta: { ...res.locals.meta, title: "Ugandan events in Massachusetts and beyond — Kyoona Connect", description: "Ugandan diaspora events: nights out, church gatherings, family days, conventions and singles mixers, in Massachusetts and across North America." }
  });
}));

app.get("/events/:slug", wrap(async (req, res, next) => {
  const ev = await content.event(req.params.slug);
  if (!ev) return next();
  const hostOrg = ev.orgId ? await records.get("org", ev.orgId) : null;
  res.render("event", {
    ev, hostOrg: hostOrg && hostOrg.status !== "hidden" ? hostOrg : null,
    more: (await content.upcoming()).filter(e => e.slug !== ev.slug).slice(0, 3),
    meta: { title: `${ev.title} — Kyoona Connect`, description: ev.description, image: ev.image || "/media/og-image.jpg" , jsonld: seo.event(ev, SITE, hostOrg && hostOrg.status !== "hidden" ? { ...hostOrg, id: ev.orgId } : null)}
  });
}));

// Find your people: one directory, open to any location
app.get(["/boston", "/cities/:slug"], (req, res) => res.redirect(301, "/find-your-people/organizations"));
// The notice board used to live at /find-your-people/notices; keep old shared links working
app.get("/find-your-people/notices", (req, res) => res.redirect(301, "/find-your-people" + (req.query.cat ? "?cat=" + encodeURIComponent(req.query.cat) : "")));
app.get("/find-your-people/organizations", wrap(async (req, res) => {
  const dir = await content.directory();
  res.render("city", {
    dir, tab: "orgs",
    meta: { title: "Ugandan churches, associations and businesses in Massachusetts — Kyoona Connect", description: "Find Ugandan churches, associations, restaurants and community groups in Massachusetts, and the organizations that connect Ugandans across North America.", image: "/media/og-image.jpg" }
  });
}));

// One page per organization, so search engines can find each church, association and business
app.get("/organizations/:id", wrap(async (req, res, next) => {
  const o = (await content.directory()).listings.find(x => x.id === req.params.id);
  if (!o) return next();
  const typeLabel = (cats.find("org", o.category) || {}).label || "Ugandan community";
  const where = o.locations.map(x => x.location).filter(Boolean)[0] || "";
  res.render("org", {
    o, events: o.events || [],
    meta: {
      title: `${o.name} — Ugandan ${typeLabel.toLowerCase()}${where ? " in " + where : ""} | Kyoona Connect`,
      description: (o.description ? String(o.description).slice(0, 150) : `${o.name}, a Ugandan ${typeLabel.toLowerCase()} in ${where}.`) + (o.locations[0] && o.locations[0].meets ? " " + o.locations[0].meets + "." : ""),
      image: (o.images || [])[0] || "/media/og-image.jpg",
      jsonld: seo.org(o, SITE)
    }
  });
}));

// Notice board: the default tab of Find your people. ?cat=<key> filters (shareable links).
app.get("/find-your-people", wrap(async (req, res) => {
  const all = await content.notices();
  const cat = cats.find("notice", req.query.cat) ? req.query.cat : "";
  const counts = {};
  all.forEach(n => { counts[n.category] = (counts[n.category] || 0) + 1; });
  const current = cat ? cats.find("notice", cat) : null;
  res.render("notices", {
    tab: "notices", list: cat ? all.filter(n => n.category === cat) : all, cat, current, counts, total: all.length,
    meta: { title: (current ? current.label + " — " : "") + "Ugandan community notice board: jobs, housing, celebrations — Kyoona Connect", canonical: SITE + "/find-your-people" + (cat ? "?cat=" + cat : ""), description: "Jobs, rooms, celebrations, fundraisers and announcements from Ugandans in the diaspora.", image: "/media/og-image.jpg" }
  });
}));
app.get("/notices/:id", wrap(async (req, res, next) => {
  const n = await content.notice(req.params.id);
  if (!n || !(n.live || n.expired)) return next();
  const cat = cats.find("notice", n.category) || {};
  res.render("notice", {
    n, cat,
    meta: { title: `${n.title} — Kyoona Connect`, description: (n.location ? n.location + ". " : "") + String(n.body || "").slice(0, 150), image: (n.images || [])[0] || "/media/og-image.jpg", noindex: n.expired }
  });
}));

app.get("/about", (req, res) => res.render("about", { meta: { ...res.locals.meta, title: "About — Kyoona Connect" } }));
app.get("/privacy", (req, res) => res.render("privacy", { meta: { ...res.locals.meta, title: "Privacy — Kyoona Connect" } }));
app.get("/join", (req, res) => res.render("join", { form: {}, errors: [], meta: { ...res.locals.meta, title: "Join the community — Kyoona Connect" } }));

// ---------- community signup ----------
const hits = new Map(); // simple per-IP rate limit: 6 signups / 10 min
function limited(ip) {
  const t = Date.now(), win = 10 * 60 * 1000;
  const arr = (hits.get(ip) || []).filter(x => t - x < win);
  arr.push(t); hits.set(ip, arr);
  return arr.length > 6;
}

app.post("/join", async (req, res) => {
  const wantsJson = req.is("application/json") || (req.get("accept") || "").includes("application/json");
  const b = req.body || {};
  const form = {
    firstName: String(b.firstName || "").trim().slice(0, 80),
    email: String(b.email || "").trim().slice(0, 190),
    city: CITIES.includes(b.city) ? b.city : "",
    interests: [].concat(b.interests || []).filter(k => cats.list("event").some(i => i.key === k && i.join)),
    consent: b.consent === "yes" || b.consent === true || b.consent === "on"
  };
  const errors = [];
  if (b.website) return wantsJson ? res.json({ ok: true }) : res.redirect("/join/check-email"); // honeypot
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email)) errors.push("Please enter a real email address.");
  if (!form.consent) errors.push("Tick the box so we're allowed to email you.");
  if (limited(req.ip)) errors.push("Too many tries from here. Give it a few minutes.");
  if (errors.length) {
    if (wantsJson) return res.status(400).json({ ok: false, errors });
    return res.status(400).render("join", { form, errors, meta: { ...res.locals.meta, title: "Join the community — Kyoona Connect" } });
  }
  try {
    const r = await store.upsert({ email: form.email, firstName: form.firstName, city: form.city, interests: form.interests.join(",") });
    if (!r.alreadyConfirmed) await mailer.sendConfirm(r.member);
    const result = { ok: true, alreadyConfirmed: r.alreadyConfirmed };
    if (wantsJson) return res.json(result);
    return res.redirect(r.alreadyConfirmed ? "/join/updated" : "/join/check-email");
  } catch (e) {
    console.error("join failed:", e);
    const msg = "Something went wrong on our side. Please try again in a minute.";
    if (wantsJson) return res.status(500).json({ ok: false, errors: [msg] });
    return res.status(500).render("join", { form, errors: [msg], meta: res.locals.meta });
  }
});

// After signing up: thank them, ask them to verify, and point them at the next event and the home page notices
async function afterJoin() {
  const up = await content.upcoming();
  return { nextEv: up.find(e => e.featured) || up[0] || null, picks: (await content.notices()).filter(n => n.homePin).slice(0, 4) };
}
app.get("/join/check-email", wrap(async (req, res) => res.render("message", { kind: "check", ...(await afterJoin()), meta: { ...res.locals.meta, title: "Check your email — Kyoona Connect", noindex: true } })));
app.get("/join/updated", wrap(async (req, res) => res.render("message", { kind: "updated", ...(await afterJoin()), meta: { ...res.locals.meta, title: "Updated — Kyoona Connect", noindex: true } })));

// Confirm / unsubscribe pages use a button (POST) so email link-scanners can't trigger them.
app.get("/confirm/:token", (req, res) => res.render("message", { kind: "confirm-ask", token: req.params.token, meta: res.locals.meta }));
app.post("/confirm/:token", async (req, res) => {
  const m = await store.setStatusByToken(req.params.token, "confirmed");
  res.render("message", { kind: m ? "confirmed" : "bad-link", member: m, ...(await afterJoin()), meta: { ...res.locals.meta, noindex: true } });
});
app.get("/unsubscribe/:token", (req, res) => res.render("message", { kind: "unsub-ask", token: req.params.token, meta: res.locals.meta }));
app.post("/unsubscribe/:token", async (req, res) => {
  const m = await store.setStatusByToken(req.params.token, "unsubscribed");
  res.render("message", { kind: m ? "unsubscribed" : "bad-link", meta: res.locals.meta });
});

// ---------- public forms ----------
app.use("/submit", submissionsRouter({ records, content, mailer, cats, CONTACT, SITE }));

// ---------- admin portal (see src/admin) ----------
app.use("/admin", adminRouter({ store, records, content, mailer, cats, CITIES, SITE, CONTACT, SECRET, ADMIN_PASSWORD }));

// ---------- 404 & errors ----------
// ---------- For search engines ----------
app.get("/robots.txt", (req, res) => res.type("text/plain").send(
  ["User-agent: *", "Disallow: /admin", "Disallow: /join/", "Disallow: /confirm/", "Disallow: /unsubscribe/", "Disallow: /submit/thanks", "", `Sitemap: ${SITE}/sitemap.xml`].join("\n")));
app.get("/sitemap.xml", wrap(async (req, res) => {
  const day = d => (d ? new Date(d) : new Date()).toISOString().slice(0, 10);
  const urls = [
    { loc: "/", freq: "daily", pri: "1.0" }, { loc: "/find-your-people", freq: "daily", pri: "0.9" }, { loc: "/events", freq: "daily", pri: "0.9" },
    { loc: "/find-your-people/organizations", freq: "weekly", pri: "0.8" }, { loc: "/about", freq: "monthly", pri: "0.4" }, { loc: "/join", freq: "monthly", pri: "0.5" },
    { loc: "/submit/notice", freq: "monthly", pri: "0.4" }, { loc: "/submit/event", freq: "monthly", pri: "0.4" }, { loc: "/submit/listing", freq: "monthly", pri: "0.4" }
  ];
  (await content.events()).forEach(e => urls.push({ loc: "/events/" + e.slug, freq: e.past ? "yearly" : "weekly", pri: e.past ? "0.3" : "0.7", mod: e.updatedAt }));
  (await content.directory()).listings.forEach(o => urls.push({ loc: "/organizations/" + o.id, freq: "monthly", pri: "0.8", mod: o.updatedAt }));
  (await content.notices()).forEach(n => urls.push({ loc: "/notices/" + n.id, freq: "weekly", pri: "0.5", mod: n.updatedAt || n.publishedAt }));
  const esc = v => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  res.type("application/xml").send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => `  <url><loc>${esc(SITE + u.loc)}</loc><lastmod>${day(u.mod)}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join("\n") + "\n</urlset>\n");
}));

app.use((req, res) => res.status(404).render("message", { kind: "404", meta: { ...res.locals.meta, title: "Not found — Kyoona Connect" } }));
app.use((err, req, res, next) => { console.error(err); res.status(500).render("message", { kind: "500", meta: res.locals.meta }); });

store.init()
  .then(() => records.init(store.getPool))
  .then(() => cats.load())
  .then(async () => { app.locals.settings = (await records.get("setting", "site")) || {}; })
  .then(() => app.listen(PORT, () => console.log(`Kyoona Connect running on ${SITE} (storage: ${store.useMysql ? "MySQL" : "local file"}, email: ${mailer.configured ? "SMTP" : "console"})`)))
  .catch(e => { console.error("Could not start:", e); process.exit(1); });
