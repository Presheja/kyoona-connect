// Admin portal routes. Each section below is one sidebar page.
const express = require("express");
const crypto = require("crypto");
const PAGES = require("./pages");
const L = require("../location");
const NF = require("../notice-fields");

module.exports = function adminRouter({ store, records, content, mailer, cats, CITIES, SITE, CONTACT, SECRET, ADMIN_PASSWORD }) {
  const r = express.Router();
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- auth ----------
  const sign = v => crypto.createHmac("sha256", SECRET).update(v).digest("hex");
  function isAdmin(req) {
    const c = (req.headers.cookie || "").split(/;\s*/).find(x => x.startsWith("kc_admin="));
    if (!c) return false;
    const [exp, sig] = decodeURIComponent(c.slice(9)).split(".");
    const good = sign("admin" + exp);
    return !!sig && sig.length === good.length && Number(exp) > Date.now() && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
  }

  r.use((req, res, next) => {
    res.locals.meta = { title: "Admin — Kyoona Connect", description: "", image: "" };
    res.locals.pages = PAGES;
    res.locals.flash = req.query.ok || "";
    res.locals.flashError = req.query.err || "";
    res.locals.mailOn = mailer.configured;
    res.locals.dbOn = store.useMysql;
    next();
  });

  r.get("/login", (req, res) => res.render("admin/login", { error: ADMIN_PASSWORD ? "" : "Add ADMIN_PASSWORD to your settings to switch the admin on." }));
  r.post("/login", (req, res) => {
    const pw = String(req.body.password || "");
    const ok = ADMIN_PASSWORD && pw.length === ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(pw), Buffer.from(ADMIN_PASSWORD));
    if (!ok) return res.status(401).render("admin/login", { error: "That's not it." });
    const exp = String(Date.now() + 12 * 3600 * 1000);
    res.setHeader("Set-Cookie", `kc_admin=${encodeURIComponent(exp + "." + sign("admin" + exp))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${SITE.startsWith("https") ? "; Secure" : ""}`);
    res.redirect("/admin");
  });
  r.post("/logout", (req, res) => { res.setHeader("Set-Cookie", "kc_admin=; Path=/; Max-Age=0"); res.redirect("/admin/login"); });
  r.use((req, res, next) => isAdmin(req) ? next() : res.redirect("/admin/login"));
  r.use(wrap(async (req, res, next) => {
    res.locals.badges = { newSubmissions: (await records.list("submission")).filter(x => x.status === "new").length };
    next();
  }));

  const page = (res, view, key, data) => res.render("admin/" + view, { active: key, ...data });
  const go = (res, url, msg) => res.redirect(url + (url.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent(msg));
  const fail = (res, url, msg) => res.redirect(url + (url.includes("?") ? "&" : "?") + "err=" + encodeURIComponent(msg));
  const toArr = v => v == null ? [] : [].concat(v);
  async function keepImages(values, max) {
    const out = [];
    for (const v of toArr(values).slice(0, max)) {
      if (!v) continue;
      if (v.startsWith("data:")) { const url = await records.saveMedia(v); if (url) out.push(url); }
      else if (/^(\/|https:\/\/)/.test(v)) out.push(v);
    }
    return out;
  }
  const weekAgo = () => Date.now() - 7 * 86400000;
  const ts = v => new Date(String(v).replace(" ", "T") + (String(v).includes("Z") || String(v).includes("+") ? "" : "Z")).getTime();

  // ---------- DASHBOARD ----------
  r.get("/", wrap(async (req, res) => {
    const members = await store.list();
    const events = await content.allEvents();
    const orgs = await content.allOrgs();
    const sent = await records.list("announcement");
    const confirmed = members.filter(m => m.status === "confirmed");
    // signups per week, last 8 weeks
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const end = Date.now() - i * 7 * 86400000, start = end - 7 * 86400000;
      const d = new Date(start);
      weeks.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, n: members.filter(m => { const t = ts(m.created_at); return t >= start && t < end; }).length });
    }
    page(res, "dashboard", "dashboard", {
      stats: [
        { label: "Confirmed members", value: confirmed.length, tone: "teal", href: "/admin/members?f=confirmed" },
        { label: "New this week", value: members.filter(m => ts(m.created_at) >= weekAgo()).length, tone: "coral", href: "/admin/members" },
        { label: "Waiting to confirm", value: members.filter(m => m.status === "pending").length, tone: "yellow", href: "/admin/members?f=pending" },
        { label: "Upcoming events", value: events.filter(e => !e.past && e.status === "published").length, tone: "indigo", href: "/admin/events" },
        { label: "Event drafts", value: events.filter(e => e.status === "draft").length, tone: "light", href: "/admin/events?f=draft" },
        { label: "Organizations listed", value: orgs.filter(o => o.status !== "hidden").length, tone: "light", href: "/admin/organizations" },
        { label: "Listings to confirm", value: orgs.filter(o => !o.verified).length, tone: "light", href: "/admin/organizations?f=unconfirmed" },
        { label: "Emails sent", value: sent.reduce((a, s) => a + (s.test ? 0 : s.sent || 0), 0), tone: "light", href: "/admin/announcements" }
      ],
      weeks,
      maxWeek: Math.max(1, ...weeks.map(w => w.n)),
      recent: members.slice(0, 6),
      nextEvents: events.filter(e => !e.past && e.status !== "cancelled").slice(0, 4),
      todo: [
        ...(res.locals.badges.newSubmissions ? [{ text: `${res.locals.badges.newSubmissions} new submission${res.locals.badges.newSubmissions === 1 ? "" : "s"} to review`, href: "/admin/submissions" }] : []),
        ...events.filter(e => !e.past && !e.dateConfirmed && e.status === "published").map(e => ({ text: `"${e.title}" still has no confirmed date`, href: `/admin/events/${e.id}/edit` })),
        ...orgs.filter(o => o.status !== "hidden" && (!o.town || !o.state)).map(o => ({ text: `${o.name} is missing its city or state`, href: `/admin/organizations/${o.id}/edit` })),
        ...orgs.filter(o => !o.verified).slice(0, 4).map(o => ({ text: `Confirm details for ${o.name}`, href: `/admin/organizations/${o.id}/edit` })),
        ...(!mailer.configured ? [{ text: "Connect email (SMTP) so sign-ups get their confirmation", href: "/admin/settings" }] : []),
        ...(!store.useMysql ? [{ text: "Connect the MySQL database so data survives redeploys", href: "/admin/settings" }] : [])
      ]
    });
  }));

  // ---------- SUBMISSIONS (public forms) ----------
  const TYPE_LABEL = { event: "Event", listing: "New listing", update: "Listing update", notice: "Notice" };
  r.get("/submissions", wrap(async (req, res) => {
    const f = req.query.f || "new", t = req.query.t || "all";
    const all = (await records.list("submission")).sort((a, b) => b.at.localeCompare(a.at));
    const counts = { new: 0, approved: 0, declined: 0, all: all.length };
    all.forEach(x => counts[x.status] = (counts[x.status] || 0) + 1);
    let list = f === "all" ? all : all.filter(x => x.status === f);
    if (t !== "all") list = list.filter(x => x.type === t);
    page(res, "submissions", "submissions", { list, f, t, counts, TYPE_LABEL });
  }));
  r.get("/submissions/:id", wrap(async (req, res, next) => {
    const s = await records.get("submission", req.params.id);
    if (!s) return next();
    const org = s.type === "update" ? await records.get("org", s.data.orgId) : null;
    page(res, "submission", "submissions", { s, org, TYPE_LABEL, interests: cats.list("event") });
  }));
  async function tell(s, heading, message, url, cta) {
    if (!s.submitter || !s.submitter.email) return;
    try { await mailer.sendSubmitterUpdate(s.submitter.email, s.submitter.name, heading, message, url, cta); } catch (e) { console.error("notify submitter", e.message); }
  }
  r.post("/submissions/:id/approve", wrap(async (req, res) => {
    const s = await records.get("submission", req.params.id);
    if (!s || s.status !== "new") return res.redirect("/admin/submissions");
    const d = s.data, notify = req.body.notify === "on";
    if (s.type === "event") {
      let id = records.slugify(`${d.title}-${d.date.slice(0, 4)}`);
      if (await records.get("event", id)) id += "-" + crypto.randomBytes(2).toString("hex");
      await records.put("event", id, {
        slug: id, title: d.title, subtitle: "", kicker: "", category: cats.has("event", d.category) ? d.category : cats.first("event"), status: "draft", featured: false,
        date: d.date, time: d.time, dateConfirmed: true, venue: d.venue, address: d.address, town: d.town || "", state: d.state || "", zip: d.zip || "", locVersion: 1,
        host: d.host || d.name, orgId: await matchOrg(d.host), contactEmail: d.email, contactPhone: d.phone, price: d.price || "See details", ticketUrl: d.ticketUrl,
        art: "purple", image: d.image || "", description: d.description, fromSubmission: s.id
      });
      await records.put("submission", s.id, { ...s, status: "approved", result: `/admin/events/${id}/edit`, decidedAt: new Date().toISOString() });
      if (notify) await tell(s, "Your event is on Kyoona Connect", `thank you for sharing ${d.title}. We've added it and it will be live shortly.`, `${SITE}/events`, "See the events");
      return go(res, `/admin/events/${id}/edit`, "Created as a draft from the submission. Check it, then set it to Published.");
    }
    if (s.type === "notice") {
      const id = await newNoticeId(d.title);
      const now = new Date();
      await records.put("notice", id, {
        category: d.category, title: d.title, body: d.body, eventDate: d.eventDate || "", eventTime: d.eventTime || "", price: d.price || "",
        online: !!d.online, placeName: d.placeName || "", address: d.address || "", town: d.town || "", state: d.state || "", zip: d.zip || "", country: d.country || "",
        contactName: d.contactName || "", phone: d.phone || "", whatsapp: !!d.whatsapp,
        link: d.link || "", linkLabel: d.linkLabel || "", link2: d.link2 || "", link2Label: d.link2Label || "",
        images: d.images || [], submitterEmail: d.email || s.submitter.email || "", status: "published",
        createdAt: s.at, publishedAt: now.toISOString(), expiresAt: new Date(now.getTime() + (d.days || 14) * 86400000).toISOString(), fromSubmission: s.id
      });
      await records.put("submission", s.id, { ...s, status: "approved", result: `/admin/notices/${id}/edit`, decidedAt: now.toISOString() });
      if (notify) await tell(s, "Your notice is live on Kyoona Connect", `"${d.title}" is now on the notice board for ${d.days || 14} days. Share the link in your WhatsApp groups so more people see it.`, `${SITE}/notices/${id}`, "See your notice");
      return go(res, `/admin/notices/${id}/edit`, "The notice is live.");
    }
    if (s.type === "listing") {
      let id = records.slugify(d.name);
      if (await records.get("org", id)) id += "-" + crypto.randomBytes(2).toString("hex");
      await records.put("org", id, {
        name: d.name, category: d.category, placeName: d.placeName || "", address: d.address, town: d.town, state: d.state || "", zip: d.zip || "", locVersion: 1, phone: d.phone, website: d.website,
        description: d.description, meets: d.meets, images: d.images || [], photosRepresentative: false, verified: true, status: "published", order: 999, fromSubmission: s.id
      });
      await records.put("submission", s.id, { ...s, status: "approved", result: `/admin/organizations/${id}/edit`, decidedAt: new Date().toISOString() });
      if (notify) await tell(s, "You're listed on Kyoona Connect", `${d.name} is now on Find your people. Newcomers can find you there.`, `${SITE}/find-your-people/organizations`, "See your listing");
      return go(res, `/admin/organizations/${id}/edit`, `${d.name} is now listed.`);
    }
    if (s.type === "update") {
      const o = await records.get("org", d.orgId);
      if (!o) return fail(res, `/admin/submissions/${s.id}`, "That listing no longer exists.");
      const next = { ...o, verified: true };
      ["placeName", "address", "town", "state", "zip", "phone", "website", "description", "meets"].forEach(k => { if (d[k]) next[k] = d[k]; });
      next.locVersion = 1;
      if ((d.images || []).length) { next.images = d.images; next.photosRepresentative = false; }
      if (d.closed) next.status = "hidden";
      await records.put("org", o.id, next);
      await records.put("submission", s.id, { ...s, status: "approved", result: `/admin/organizations/${o.id}/edit`, decidedAt: new Date().toISOString() });
      if (notify) await tell(s, "Your listing is updated", `the changes to ${o.name} are now live on Kyoona Connect.`, `${SITE}/find-your-people/organizations`, "See the listing");
      return go(res, `/admin/organizations/${o.id}/edit`, `Changes applied to ${o.name}.`);
    }
    res.redirect("/admin/submissions");
  }));
  r.post("/submissions/:id/decline", wrap(async (req, res) => {
    const s = await records.get("submission", req.params.id);
    if (s) await records.put("submission", s.id, { ...s, status: "declined", reason: String(req.body.reason || "").slice(0, 300), decidedAt: new Date().toISOString() });
    go(res, "/admin/submissions", "Declined.");
  }));
  r.post("/submissions/:id/delete", wrap(async (req, res) => {
    await records.del("submission", req.params.id);
    go(res, "/admin/submissions?f=" + (req.body.f || "new"), "Deleted.");
  }));

  // ---------- EVENTS ----------
  r.get("/events", wrap(async (req, res) => {
    const f = req.query.f || "upcoming", q = (req.query.q || "").toLowerCase();
    let list = await content.allEvents();
    const counts = {
      upcoming: list.filter(e => !e.past && e.status !== "draft").length,
      past: list.filter(e => e.past).length,
      draft: list.filter(e => e.status === "draft").length,
      featured: list.filter(e => e.featured).length,
      all: list.length
    };
    list = list.filter(e => f === "all" ? true : f === "past" ? e.past : f === "draft" ? e.status === "draft" : f === "featured" ? e.featured : !e.past && e.status !== "draft");
    if (q) list = list.filter(e => (e.title + " " + e.venue + " " + e.host).toLowerCase().includes(q));
    page(res, "events", "events", { list, f, q: req.query.q || "", counts, interests: cats.list("event") });
  }));
  const blankEvent = () => ({ title: "", subtitle: "", kicker: "", category: cats.first("event"), status: "draft", featured: false, date: "", time: "", dateConfirmed: true, town: "", state: "MA", zip: "", venue: "", address: "", host: "", contactEmail: "", contactPhone: "", price: "", ticketUrl: "", art: "purple", image: "", description: "" });
  const orgChoices = async () => (await records.list("org")).map(o => ({ id: o.id, name: o.name, hidden: o.status === "hidden" })).sort((a, b) => a.name.localeCompare(b.name));
  // Match a typed "Hosted by" name to a listed organization (used when approving a submitted event)
  const matchOrg = async name => { const n = String(name || "").trim().toLowerCase(); return n ? ((await records.list("org")).find(o => o.name.toLowerCase() === n || o.name.toLowerCase().startsWith(n + " (")) || {}).id || "" : ""; };
  r.get("/events/new", wrap(async (req, res) => {
    const orgs = await orgChoices();
    const pre = orgs.find(o => o.id === req.query.org);
    page(res, "event-form", "events", { ev: { ...blankEvent(), orgId: pre ? pre.id : "", host: pre ? pre.name : "" }, isNew: true, interests: cats.list("event"), orgs });
  }));
  r.get("/events/:id/edit", wrap(async (req, res, next) => {
    const ev = await records.get("event", req.params.id);
    if (!ev) return next();
    page(res, "event-form", "events", { ev: { ...blankEvent(), ...ev, state: ev.state || (ev.city === "boston" ? "MA" : "") }, isNew: false, interests: cats.list("event"), orgs: await orgChoices() });
  }));
  r.post("/events/save", wrap(async (req, res) => {
    const b = req.body;
    const title = String(b.title || "").trim();
    if (!title || !b.date) return fail(res, b.id ? `/admin/events/${b.id}/edit` : "/admin/events/new", "An event needs a title and a date.");
    let id = b.id;
    if (!id) {
      id = records.slugify(`${title}-${String(b.date).slice(0, 4)}`) || crypto.randomBytes(4).toString("hex");
      if (await records.get("event", id)) id += "-" + crypto.randomBytes(2).toString("hex");
    }
    const old = (await records.get("event", id)) || {};
    const { loc, errors: locErrors } = L.fromForm({ ...b, placeName: b.venue });
    if (locErrors.length) return fail(res, b.id ? `/admin/events/${b.id}/edit` : "/admin/events/new", locErrors.join(" "));
    const cover = await keepImages(b.image, 1);
    const ev = {
      ...old, slug: id,
      title, subtitle: (b.subtitle || "").trim(), kicker: (b.kicker || "").trim(),
      category: cats.has("event", b.category) ? b.category : cats.first("event"),
      status: ["draft", "published", "cancelled"].includes(b.status) ? b.status : "draft",
      featured: b.featured === "on", homePin: b.homePin === "on", date: b.date, time: (b.time || "").trim(), dateConfirmed: b.dateConfirmed === "on",
      venue: loc.placeName, address: loc.address, town: loc.town, state: loc.state, zip: loc.zip, locVersion: 1,
      orgId: b.orgId && (await records.get("org", b.orgId)) ? b.orgId : "",
      host: (b.host || "").trim() || (b.orgId ? ((await records.get("org", b.orgId)) || {}).name || "" : ""), contactEmail: (b.contactEmail || "").trim(), contactPhone: (b.contactPhone || "").trim(),
      price: (b.price || "").trim() || "See details", ticketUrl: /^https?:\/\//.test(b.ticketUrl || "") ? b.ticketUrl.trim() : "",
      art: ["purple", "gold", "magenta", "teal"].includes(b.art) ? b.art : "purple",
      image: cover[0] || "", description: (b.description || "").trim()
    };
    delete ev.city;
    if (ev.featured) for (const other of await records.list("event")) if (other.id !== id && other.featured) await records.put("event", other.id, { ...other, featured: false });
    await records.put("event", id, ev);
    go(res, "/admin/events" + (ev.status === "draft" ? "?f=draft" : ""), `Saved "${title}".`);
  }));
  // "Home page" switch: the row of three under the hero (separate from Featured, which is the hero card)
  r.post("/events/:id/home", wrap(async (req, res) => {
    const ev = await records.get("event", req.params.id);
    if (ev) await records.put("event", req.params.id, { ...ev, homePin: !ev.homePin });
    go(res, "/admin/events?f=" + (req.body.f || "upcoming"), ev && !ev.homePin ? "Added to the home page row." : "Removed from the home page row.");
  }));
  r.post("/events/:id/feature", wrap(async (req, res) => {
    const ev = await records.get("event", req.params.id);
    if (ev) {
      const on = !ev.featured;
      if (on) for (const other of await records.list("event")) if (other.featured) await records.put("event", other.id, { ...other, featured: false });
      await records.put("event", ev.id, { ...ev, featured: on });
    }
    go(res, "/admin/events?f=" + (req.body.f || "upcoming"), ev && !ev.featured ? "Featured on the home page." : "Removed from the home page.");
  }));
  r.post("/events/:id/status", wrap(async (req, res) => {
    const ev = await records.get("event", req.params.id);
    if (ev && ["draft", "published", "cancelled"].includes(req.body.status)) await records.put("event", ev.id, { ...ev, status: req.body.status });
    go(res, "/admin/events?f=" + (req.body.f || "upcoming"), "Status updated.");
  }));
  r.post("/events/:id/delete", wrap(async (req, res) => {
    await records.del("event", req.params.id);
    go(res, "/admin/events", "Event deleted.");
  }));

  // ---------- ORGANIZATIONS ----------
  const ORG_CATS = () => cats.list("org").map(c => [c.key, c.label]);
  r.get("/organizations", wrap(async (req, res) => {
    const f = req.query.f || "all", q = (req.query.q || "").toLowerCase();
    const all = await content.allOrgs();
    const counts = { all: all.length, unconfirmed: all.filter(o => !o.verified).length, hidden: all.filter(o => o.status === "hidden").length };
    ORG_CATS().forEach(([k]) => counts[k] = all.filter(o => o.category === k).length);
    let list = all.filter(o => f === "all" ? true : f === "unconfirmed" ? !o.verified : f === "hidden" ? o.status === "hidden" : o.category === f);
    if (q) list = list.filter(o => (o.name + " " + o.town + " " + o.description).toLowerCase().includes(q));
    page(res, "organizations", "organizations", { list, f, q: req.query.q || "", counts, cats: ORG_CATS() });
  }));
  const blankOrg = () => ({ name: "", category: cats.first("org"), placeName: "", zip: "", state: "MA", meets: "", town: "", address: "", phone: "", website: "", description: "", images: [], photosRepresentative: false, verified: false, status: "published" });
  r.get("/organizations/new", (req, res) => page(res, "org-form", "organizations", { org: blankOrg(), isNew: true, cats: ORG_CATS() }));
  r.get("/organizations/:id/edit", wrap(async (req, res, next) => {
    const org = await records.get("org", req.params.id);
    if (!org) return next();
    const linked = (await content.allEvents()).filter(e => e.orgId === org.id).sort((a, b) => (a.past - b.past) || String(a.date).localeCompare(String(b.date)));
    page(res, "org-form", "organizations", { org: { ...blankOrg(), ...org, state: org.state || (org.city === "boston" ? "MA" : "") }, isNew: false, cats: ORG_CATS(), linked });
  }));
  const toUrl = v => { v = String(v || "").trim(); return !v ? "" : /^https?:\/\//i.test(v) ? v : "https://" + v; };
  r.post("/organizations/save", wrap(async (req, res) => {
    const b = req.body;
    const name = String(b.name || "").trim();
    if (!name) return fail(res, b.id ? `/admin/organizations/${b.id}/edit` : "/admin/organizations/new", "An organization needs a name.");
    let id = b.id;
    if (!id) { id = records.slugify(name); if (await records.get("org", id)) id += "-" + crypto.randomBytes(2).toString("hex"); }
    const old = (await records.get("org", id)) || {};
    const { loc, errors: locErrors } = L.fromForm(b);
    if (locErrors.length) return fail(res, b.id ? `/admin/organizations/${b.id}/edit` : "/admin/organizations/new", locErrors.join(" "));
    // Other locations (branches): up to 3, each needs a city and state
    const branches = [];
    for (const br of Object.values(b.branches || {})) {
      if (!br || ![br.placeName, br.address, br.town, br.zip].some(v => String(v || "").trim())) continue;
      const { loc: bl, errors: be } = L.fromForm(br, { requireTownState: true });
      const label = String(br.label || "").trim().slice(0, 40);
      if (be.length) return fail(res, b.id ? `/admin/organizations/${b.id}/edit` : "/admin/organizations/new", `Other location "${label || bl.town || "unnamed"}": ${be.join(" ")}`);
      branches.push({ label, ...bl, meets: String(br.meets || "").trim().slice(0, 60) });
    }
    if (branches.length > 3) branches.length = 3;
    const images = await keepImages(b.images, 4);
    const org = {
      ...old, name,
      category: cats.has("org", b.category) ? b.category : cats.first("org"),
      placeName: loc.placeName, address: loc.address, town: loc.town, state: loc.state, zip: loc.zip, locVersion: 1,
      mainLabel: String(b.mainLabel || "").trim().slice(0, 40), branches,
      phone: (b.phone || "").trim(), website: toUrl(b.website), websiteLabel: String(b.websiteLabel || "").trim().slice(0, 30),
      altWebsite: toUrl(b.altWebsite), altWebsiteLabel: String(b.altWebsiteLabel || "").trim().slice(0, 30),
      description: (b.description || "").trim(), meets: (b.meets || "").trim().slice(0, 60), images,
      photosRepresentative: b.photosRepresentative === "on", verified: b.verified === "on",
      status: b.status === "hidden" ? "hidden" : "published", order: old.order ?? 999
    };
    delete org.city;
    await records.put("org", id, org);
    go(res, "/admin/organizations", `Saved ${name}.`);
  }));
  r.post("/organizations/:id/toggle", wrap(async (req, res) => {
    const o = await records.get("org", req.params.id);
    if (o && req.body.what === "verified") await records.put("org", o.id, { ...o, verified: !o.verified });
    if (o && req.body.what === "hidden") await records.put("org", o.id, { ...o, status: o.status === "hidden" ? "published" : "hidden" });
    go(res, "/admin/organizations?f=" + (req.body.f || "all"), "Updated.");
  }));
  r.post("/organizations/:id/delete", wrap(async (req, res) => {
    // Unlink its events (they stay, just without a host organization)
    for (const e of await records.list("event")) if (e.orgId === req.params.id) await records.put("event", e.id, { ...e, orgId: "" });
    await records.del("org", req.params.id);
    go(res, "/admin/organizations", "Organization deleted.");
  }));

  // Clean exports for analysis (one column per location part)
  const csvCell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  r.get("/organizations.csv", wrap(async (req, res) => {
    const rows = await content.allOrgs();
    // One row per location, so an organization with a headquarters and an office gives two rows with the same id
    const head = ["id", "name", "category", "location_no", "location_label", "place_name", "street", "city", "state", "zip", "meets", "phone", "website", "website_label", "website_2", "website_2_label", "verified", "status", "photos", "updated"];
    const csv = [head.join(",")].concat(rows.flatMap(o => o.locations.map((x, i) => [o.id, o.name, o.category, i + 1, x.label, x.placeName, x.address, x.town, x.state, x.zip, x.meets, o.phone, o.website, o.websiteLabel, o.altWebsite, o.altWebsiteLabel, o.verified ? "yes" : "no", o.status || "published", (o.images || []).length, o.updatedAt].map(csvCell).join(",")))).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=kyoona-organizations.csv");
    res.send(csv);
  }));
  r.get("/events.csv", wrap(async (req, res) => {
    const rows = await content.allEvents();
    const head = ["id", "title", "category", "status", "date", "time", "date_confirmed", "venue", "street", "city", "state", "zip", "host", "org_id", "price", "ticket_url", "featured", "home_page"];
    const csv = [head.join(",")].concat(rows.map(e => [e.id, e.title, e.category, e.status, e.date, e.time, e.dateConfirmed ? "yes" : "no", e.venue, e.address, e.town, e.state, e.zip, e.host, e.orgId || "", e.price, e.ticketUrl, e.featured ? "yes" : "no", e.homePin ? "yes" : "no"].map(csvCell).join(","))).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=kyoona-events.csv");
    res.send(csv);
  }));

  // ---------- COMMUNITY MEMBERS ----------
  r.get("/members", wrap(async (req, res) => {
    const f = req.query.f || "all", q = (req.query.q || "").toLowerCase();
    const all = await store.list();
    const counts = { all: all.length, confirmed: 0, pending: 0, unsubscribed: 0 };
    all.forEach(m => counts[m.status]++);
    let list = f === "all" ? all : all.filter(m => m.status === f);
    if (q) list = list.filter(m => (m.email + " " + m.first_name + " " + m.city).toLowerCase().includes(q));
    page(res, "members", "members", { list, f, q: req.query.q || "", counts, interests: cats.list("event") });
  }));
  r.post("/members/action", wrap(async (req, res) => {
    const { email, action } = req.body;
    const m = await store.byEmail(String(email || ""));
    if (!m) return fail(res, "/admin/members", "Member not found.");
    if (action === "resend") { await mailer.sendConfirm(m); return go(res, "/admin/members", `Confirmation re-sent to ${m.email}.`); }
    if (action === "confirm") { await store.setStatusByEmail(m.email, "confirmed"); return go(res, "/admin/members", `${m.email} marked confirmed.`); }
    if (action === "unsubscribe") { await store.setStatusByEmail(m.email, "unsubscribed"); return go(res, "/admin/members", `${m.email} unsubscribed.`); }
    if (action === "delete") { await store.remove(m.email); return go(res, "/admin/members", `${m.email} deleted.`); }
    res.redirect("/admin/members");
  }));
  r.get("/members.csv", wrap(async (req, res) => {
    const rows = await store.list();
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["email,first_name,city,interests,status,joined,confirmed"]
      .concat(rows.map(m => [m.email, m.first_name, m.city, m.interests, m.status, m.created_at, m.confirmed_at].map(q).join(","))).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=kyoona-members.csv");
    res.send(csv);
  }));

  // ---------- ANNOUNCEMENTS ----------
  r.get("/announcements", wrap(async (req, res) => {
    const history = (await records.list("announcement")).sort((a, b) => b.at.localeCompare(a.at));
    const members = (await store.list()).filter(m => m.status === "confirmed");
    page(res, "announcements", "announcements", { events: await content.upcoming(), history, confirmedCount: members.length, interests: cats.list("event"), preselect: req.query.event || "" });
  }));
  r.post("/announcements/send", wrap(async (req, res) => {
    const ev = await content.event(String(req.body.slug || ""));
    if (!ev) return fail(res, "/admin/announcements", "Pick a published event.");
    const audience = req.body.audience || "all";
    const test = req.body.test === "yes";
    let members = (await store.list()).filter(m => m.status === "confirmed");
    if (audience === "interest") members = members.filter(m => (m.interests || "").split(",").includes(ev.category));
    if (audience === "boston") members = members.filter(m => m.city === "Greater Boston");
    if (test) members = [{ email: CONTACT, first_name: "Test", token: "0".repeat(48) }];
    let sent = 0;
    for (const m of members) {
      try { await mailer.sendEventAnnouncement(m, ev, `${SITE}/events/${ev.slug}`); sent++; }
      catch (e) { console.error("announce to", m.email, e.message); }
      if (!test) await new Promise(r2 => setTimeout(r2, 400));
    }
    const at = new Date().toISOString();
    await records.put("announcement", at.replace(/[^0-9]/g, ""), { at, event: ev.slug, title: ev.title, audience, test, sent });
    go(res, "/admin/announcements", test ? `Test sent to ${CONTACT}.` : `Sent to ${sent} member${sent === 1 ? "" : "s"}.`);
  }));

  // ---------- NOTICE BOARD ----------
  const DAY = 86400000;
  async function newNoticeId(title) {
    let id = records.slugify(title).slice(0, 50) || "notice";
    id += "-" + crypto.randomBytes(2).toString("hex"); // short random tail so links can't be guessed in order
    return id;
  }
  const blankNotice = () => ({ category: cats.list("notice").find(c => !c.soon).key, title: "", body: "", eventDate: "", eventTime: "", price: "",
    online: false, placeName: "", address: "", town: "", state: "MA", zip: "", country: "",
    contactName: "", phone: "", whatsapp: false, link: "", linkLabel: "", link2: "", link2Label: "", images: [], submitterEmail: "", status: "published", expiresAt: new Date(Date.now() + 14 * DAY).toISOString() });
  r.get("/notices", wrap(async (req, res) => {
    const all = await content.allNotices();
    const f = ["live", "expired", "hidden", "all"].includes(req.query.f) ? req.query.f : "live";
    const q = String(req.query.q || "").trim().toLowerCase();
    const counts = { live: all.filter(n => n.live).length, expired: all.filter(n => n.expired).length, hidden: all.filter(n => n.status === "hidden").length, all: all.length };
    let list = f === "all" ? all : f === "hidden" ? all.filter(n => n.status === "hidden") : all.filter(n => n[f]);
    if (q) list = list.filter(n => (n.title + " " + n.body + " " + n.location + " " + n.phone).toLowerCase().includes(q));
    const waiting = (await records.list("submission")).filter(x => x.type === "notice" && x.status === "new").length;
    const homeCount = all.filter(n => n.live && n.homePin).length;
    page(res, "notices", "notices", { list, f, q, counts, waiting, homeCount, noticeCats: cats.list("notice") });
  }));
  r.get("/notices/new", (req, res) => page(res, "notice-form", "notices", { n: blankNotice(), isNew: true, noticeCats: cats.list("notice") }));
  r.get("/notices/:id/edit", wrap(async (req, res, next) => {
    const n = await content.notice(req.params.id);
    if (!n) return next();
    page(res, "notice-form", "notices", { n: { ...blankNotice(), ...n }, isNew: false, noticeCats: cats.list("notice") });
  }));
  r.post("/notices/save", wrap(async (req, res) => {
    const b = req.body;
    const back = b.id ? `/admin/notices/${b.id}/edit` : "/admin/notices/new";
    const c = cats.find("notice", b.category);
    if (!c) return fail(res, back, "Pick a category.");
    if (!String(b.title || "").trim()) return fail(res, back, "Add a headline.");
    const where = NF.parse({ ...b, category: c.key });
    if (where.errors.length) return fail(res, back, where.errors.join(" "));
    if (b.homePin === "yes" && (await content.notices()).filter(x => x.homePin && x.id !== b.id).length >= 4) return fail(res, back, "The home page already shows 4 notices. Take one off first, or untick Show on the home page.");
    const old = b.id ? await records.get("notice", b.id) : null;
    const id = old ? b.id : await newNoticeId(b.title);
    const exp = /^\d{4}-\d{2}-\d{2}$/.test(b.expiresOn || "") ? new Date(b.expiresOn + "T23:59:00").toISOString() : new Date(Date.now() + 14 * DAY).toISOString();
    const now = new Date().toISOString();
    const n = {
      ...(old || {}),
      category: c.key, title: String(b.title).trim().slice(0, 80), body: String(b.body || "").trim().slice(0, 1500),
      eventDate: /^\d{4}-\d{2}-\d{2}$/.test(b.eventDate || "") ? b.eventDate : "", eventTime: String(b.eventTime || "").trim().slice(0, 40), price: String(b.price || "").trim().slice(0, 40),
      ...where.fields,
      contactName: String(b.contactName || "").trim().slice(0, 60), phone: String(b.phone || "").trim().slice(0, 40), whatsapp: b.whatsapp === "yes",
      images: await keepImages(b.images, 4), submitterEmail: String(b.submitterEmail || "").trim(),
      status: b.status === "hidden" ? "hidden" : "published", expiresAt: exp, homePin: b.homePin === "yes",
      createdAt: (old && old.createdAt) || now, publishedAt: (old && old.publishedAt) || now, updatedAt: now
    };
    await records.put("notice", id, n);
    go(res, "/admin/notices", `Saved "${n.title}".`);
  }));
  r.post("/notices/:id/:action", wrap(async (req, res, next) => {
    const n = await records.get("notice", req.params.id);
    if (!n) return next();
    const back = "/admin/notices" + (req.body.f ? "?f=" + req.body.f : "");
    const a = req.params.action;
    if (a === "extend") {
      const from = Math.max(Date.now(), new Date(n.expiresAt || 0).getTime());
      await records.put("notice", req.params.id, { ...n, status: "published", expiresAt: new Date(from + 14 * DAY).toISOString() });
      return go(res, back, `"${n.title}" is up for 14 more days.`);
    }
    if (a === "hide" || a === "show") {
      await records.put("notice", req.params.id, { ...n, status: a === "hide" ? "hidden" : "published" });
      return go(res, back, a === "hide" ? `Hid "${n.title}".` : `"${n.title}" is back up.`);
    }
    if (a === "delete") { await records.del("notice", req.params.id); return go(res, back, `Deleted "${n.title}".`); }
    if (a === "home") {
      const on = !n.homePin;
      if (on && (await content.notices()).filter(x => x.homePin && x.id !== req.params.id).length >= 4) return fail(res, back, "The home page already shows 4 notices. Take one off first.");
      await records.put("notice", req.params.id, { ...n, homePin: on });
      return go(res, back, on ? `"${n.title}" is on the home page.` : `Took "${n.title}" off the home page.`);
    }
    next();
  }));
  r.get("/notices.csv", wrap(async (req, res) => {
    const rows = await content.allNotices();
    const head = ["id", "category", "title", "online", "place_name", "street", "city", "state", "zip", "country", "price", "event_date", "phone", "whatsapp", "link", "link_2", "status", "live", "published", "expires", "photos"];
    const csv = [head.join(",")].concat(rows.map(n => [n.id, n.category, n.title, n.online ? "yes" : "no", n.placeName, n.address, n.town, n.state, n.zip, n.country, n.price, n.eventDate, n.phone, n.whatsapp ? "yes" : "no", n.link, n.link2, n.status, n.live ? "yes" : "no", n.publishedAt, n.expiresAt, (n.images || []).length].map(csvCell).join(","))).join("\n");
    res.set("Content-Type", "text/csv; charset=utf-8").set("Content-Disposition", 'attachment; filename="kyoona-notices.csv"').send(csv);
  }));

  // ---------- CATEGORIES ----------
  // Event categories (also the interests people tick when they join) and organization types.
  const bad = (res, url, msg) => res.redirect(url + "?err=" + encodeURIComponent(msg));
  const TYPE_NAME = { event: "event category", org: "organization type", notice: "notice category" };
  const cleanCat = (t, b, old = {}) => {
    const c = { ...old, label: String(b.label || "").trim().slice(0, 40) };
    if (t === "event") {
      c.icon = cats.ICONS.includes(b.icon) ? b.icon : "calendar";
      c.join = b.join === "yes";
    } else if (t === "notice") {
      c.icon = cats.ICONS.includes(b.icon) ? b.icon : "chat";
      c.color = cats.COLORS[b.color] ? b.color : "purple";
      c.hint = String(b.hint || "").trim().slice(0, 80);
      c.warning = String(b.warning || "").trim().slice(0, 300);
      c.soon = b.soon === "yes";
      c.quiet = b.quiet === "yes";
    } else {
      c.plural = String(b.plural || "").trim().slice(0, 40) || c.label;
      c.hint = String(b.hint || "").trim().slice(0, 80);
      c.color = cats.COLORS[b.color] ? b.color : "purple";
    }
    return c;
  };
  async function usage() {
    const u = { event: {}, org: {}, notice: {}, members: {} };
    const bump = (o, k) => { if (k) o[k] = (o[k] || 0) + 1; };
    (await records.list("event")).forEach(e => bump(u.event, e.category));
    (await records.list("org")).forEach(o => bump(u.org, o.category));
    (await records.list("notice")).forEach(n => bump(u.notice, n.category));
    (await records.list("submission")).filter(x => x.status === "new").forEach(x => bump(u[x.type === "event" ? "event" : x.type === "notice" ? "notice" : "org"], (x.data || {}).category));
    (await store.list()).forEach(m => (m.interests || "").split(",").filter(Boolean).forEach(k => bump(u.members, k)));
    return u;
  }
  r.get("/categories", wrap(async (req, res) => {
    page(res, "categories", "categories", { evCats: cats.list("event"), orgCats: cats.list("org"), ntCats: cats.list("notice"), used: await usage(), COLORS: cats.COLORS, ICONS: cats.ICONS, catStyle: cats.style });
  }));
  r.post("/categories/:type/add", wrap(async (req, res) => {
    const t = req.params.type;
    if (!cats.TYPES.includes(t)) return bad(res, "/admin/categories", "Unknown list.");
    const c = cleanCat(t, req.body);
    if (!c.label) return bad(res, "/admin/categories", "Give the new " + TYPE_NAME[t] + " a name.");
    const items = cats.list(t);
    if (items.some(x => x.label.toLowerCase() === c.label.toLowerCase())) return bad(res, "/admin/categories", `"${c.label}" already exists.`);
    let key = records.slugify(c.label).slice(0, 30) || "cat", n = 2;
    while (key === "add" || items.some(x => x.key === key)) key = records.slugify(c.label).slice(0, 27) + "-" + n++;
    await cats.save(t, [...items, { key, ...c }]);
    go(res, "/admin/categories", `Added "${c.label}".`);
  }));
  r.post("/categories/:type/:key", wrap(async (req, res) => {
    const { type: t, key } = req.params;
    if (!cats.TYPES.includes(t) || !cats.has(t, key)) return bad(res, "/admin/categories", "That category no longer exists.");
    const items = cats.list(t).map(c => ({ ...c }));
    const i = items.findIndex(c => c.key === key);
    const action = req.body.action;
    if (action === "up" || action === "down") {
      const j = action === "up" ? i - 1 : i + 1;
      if (j >= 0 && j < items.length) [items[i], items[j]] = [items[j], items[i]];
      await cats.save(t, items);
      return go(res, "/admin/categories", "Order saved.");
    }
    if (action === "delete") {
      const u = await usage();
      const n = u[t][key] || 0;
      if (n) return bad(res, "/admin/categories", `"${items[i].label}" is still used by ${n} ${t === "event" ? "event" : t === "notice" ? "notice" : "listing"}${n === 1 ? "" : "s"} or pending submission${n === 1 ? "" : "s"}. Move them to another ${TYPE_NAME[t]} first.`);
      if (items.length === 1) return bad(res, "/admin/categories", "Keep at least one " + TYPE_NAME[t] + ".");
      const [gone] = items.splice(i, 1);
      await cats.save(t, items);
      return go(res, "/admin/categories", `Deleted "${gone.label}".`);
    }
    const c = cleanCat(t, req.body, items[i]);
    if (!c.label) return bad(res, "/admin/categories", "A category needs a name.");
    if (items.some((x, k) => k !== i && x.label.toLowerCase() === c.label.toLowerCase())) return bad(res, "/admin/categories", `"${c.label}" already exists.`);
    items[i] = c;
    await cats.save(t, items);
    go(res, "/admin/categories", `Saved "${c.label}".`);
  }));

  // ---------- SETTINGS ----------
  r.get("/settings", wrap(async (req, res) => {
    const s = (await records.get("setting", "site")) || {};
    page(res, "settings", "settings", { s, CONTACT, SITE });
  }));
  r.post("/settings", wrap(async (req, res) => {
    const b = req.body;
    const s = {
      supportEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.supportEmail || "") ? b.supportEmail.trim() : "",
      instagram: (b.instagram || "").trim(), facebook: (b.facebook || "").trim(), whatsapp: (b.whatsapp || "").trim(),
      announcement: (b.announcement || "").trim().slice(0, 160)
    };
    await records.put("setting", "site", s);
    req.app.locals.settings = s;
    go(res, "/admin/settings", "Settings saved.");
  }));

  return r;
};
