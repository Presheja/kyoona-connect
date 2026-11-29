// Public-facing content, read from the records the admin portal manages.
const records = require("./records");
const L = require("./location");
const NF = require("./notice-fields");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function decorate(ev) {
  ev = { ...ev, state: ev.state || (ev.city === "boston" ? "MA" : "") };
  ev.location = L.shortLocation(ev);
  ev.fullAddress = L.fullAddress({ ...ev, placeName: ev.venue });
  ev.mapLink = L.mapUrl({ ...ev, placeName: ev.venue }, ev.title);
  const d = new Date((ev.date || "2099-01-01") + "T12:00:00");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return {
    ...ev,
    past: d < today,
    month: MONTHS[d.getMonth()],
    day: ev.dateConfirmed ? String(d.getDate()) : "TBC",
    year: d.getFullYear(),
    weekday: DAYS[d.getDay()],
    dateLabel: ev.dateConfirmed
      ? `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
      : `${MONTHS[d.getMonth()]} ${d.getFullYear()} (date TBC)`,
    daysAway: Math.round((d - today) / 86400000)
  };
}
const sortEvents = list => list.sort((a, b) => (a.past - b.past) || (a.past ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));

// All events, including drafts (admin).
async function allEvents() { return sortEvents((await records.list("event")).map(decorate)); }
// Public: published only.
async function events() { return (await allEvents()).filter(e => e.status === "published"); }
async function upcoming() { return (await events()).filter(e => !e.past); }
async function event(slug) { const e = await records.get("event", slug); return e && e.status === "published" ? decorate(e) : null; }

// Location is open: any town and state. Older records that only had the Boston area get "MA".
const HOME_STATE = "MA";
function withLocation(o) {
  const state = o.state || (o.city === "boston" ? HOME_STATE : "");
  const r = { ...o, state };
  const base = { ...r, location: L.shortLocation(r), streetLine: [r.address, L.cityLine(r)].filter(Boolean).join(", "), fullAddress: L.fullAddress(r), mapLink: L.mapUrl(r, r.name) };
  // Every place this organization can be found: the main location first, then its other locations (branches).
  const one = (x, label) => ({ label, placeName: x.placeName || "", address: x.address || "", town: x.town || "", state: x.state || "", zip: x.zip || "", meets: x.meets || "",
    location: L.shortLocation(x), fullAddress: L.fullAddress(x), mapLink: L.mapUrl(x, r.name) });
  const branches = (r.branches || []).filter(x => x && (x.town || x.address));
  base.locations = [one(r, r.mainLabel || (branches.length ? "Main location" : "")), ...branches.map((x, i) => one(x, x.label || x.town || "Location " + (i + 2)))];
  base.states = [...new Set(base.locations.map(x => x.state).filter(Boolean))];
  return base;
}
async function allOrgs() {
  return (await records.list("org")).map(withLocation)
    .sort((a, b) => (a.state === HOME_STATE ? 0 : 1) - (b.state === HOME_STATE ? 0 : 1) || (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
}
// Everything shown on Find your people, home state first.
// Upcoming published events grouped by the organization hosting them (event.orgId)
async function eventsByOrg() {
  const map = {};
  (await upcoming()).forEach(e => { if (e.orgId) (map[e.orgId] = map[e.orgId] || []).push(e); });
  return map;
}
async function directory() {
  const byOrg = await eventsByOrg();
  const listings = (await allOrgs()).filter(o => o.status !== "hidden").map(o => ({ ...o, events: byOrg[o.id] || [] }));
  const states = [...new Set(listings.flatMap(o => o.states))].sort((a, b) => (a === HOME_STATE ? -1 : b === HOME_STATE ? 1 : a.localeCompare(b)));
  return { listings, states };
}


// ---------- Notice board ----------
// A notice is live while status is "published" and expiresAt is in the future. Nothing deletes it; it just stops showing.
const DAY = 86400000;
function phoneDigits(p) {
  let d = String(p || "").replace(/\D/g, "");
  if (d.length === 10) d = "1" + d; // US number without country code
  return d;
}
function ago(iso) {
  const days = Math.floor((Date.now() - new Date(iso)) / DAY);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? days + " days ago" : days < 14 ? "1 week ago" : Math.floor(days / 7) + " weeks ago";
}
function decorateNotice(n) {
  const now = Date.now(), exp = n.expiresAt ? new Date(n.expiresAt).getTime() : 0;
  const d = n.eventDate ? new Date(n.eventDate + "T12:00:00") : null;
  const digits = phoneDigits(n.phone);
  return {
    ...n,
    live: n.status === "published" && exp > now,
    expired: n.status === "published" && exp <= now,
    daysLeft: Math.max(0, Math.ceil((exp - now) / DAY)),
    postedAgo: ago(n.publishedAt || n.createdAt),
    location: n.online ? "Online" : n.country === "UG" ? [n.town, "Uganda"].filter(Boolean).join(", ") : L.shortLocation(n),
    fullAddress: n.online ? "" : n.country === "UG" ? [n.placeName, n.address, n.town, "Uganda"].filter(Boolean).join(", ") : L.fullAddress(n),
    mapLink: !n.online && (n.placeName || n.address) ? (n.country === "UG" ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([n.placeName, n.address, n.town, "Uganda"].filter(Boolean).join(", ")) : L.mapUrl(n, n.title)) : "",
    links: [[n.link, n.linkLabel], [n.link2, n.link2Label]].filter(([u]) => u).map(([url, label]) => ({ url, label: NF.linkLabel(url, label, n.category) })),
    eventLabel: d ? `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}` : "",
    tel: digits ? "tel:+" + digits : "",
    sms: digits ? "sms:+" + digits : "",
    wa: digits && n.whatsapp ? "https://wa.me/" + digits : ""
  };
}
const byNewest = (a, b) => String(b.publishedAt || b.createdAt).localeCompare(String(a.publishedAt || a.createdAt));
async function allNotices() { return (await records.list("notice")).map(decorateNotice).sort(byNewest); }
async function notices() { return (await allNotices()).filter(n => n.live); }
async function notice(id) { const n = await records.get("notice", id); return n ? decorateNotice({ ...n, id }) : null; }
module.exports = { decorate, allEvents, events, upcoming, event, allOrgs, directory, eventsByOrg, decorateNotice, allNotices, notices, notice };
