// Where a notice happens and its links. Shared by the public "Post a notice" form and the admin editor.
//   Online only      -> no address needed (Zoom, Google Meet...)
//   Land in Uganda   -> area / district in Uganda, no US state
//   Everything else  -> city + state required; place name, street and ZIP optional
const L = require("./location");

const clean = (v, n) => String(v || "").trim().slice(0, n);
const toUrl = v => { v = clean(v, 300); return !v ? "" : /^https?:\/\//i.test(v) ? v : "https://" + v; };

function parse(b) {
  const errors = [];
  const online = b.online === "yes";
  const ug = b.category === "uganda-land";
  const out = { online, placeName: clean(b.placeName, 120), address: "", town: "", state: "", zip: "", country: "" };
  if (ug) {
    out.country = "UG";
    out.town = clean(b.town, 80);
    out.address = clean(b.address, 160);
    if (!out.town) errors.push("Which area or district in Uganda is it in?");
  } else if (online) {
    // Online events still keep a city/state if given, so people can see roughly where the community is
    if (b.town || b.state) { const r = L.fromForm({ town: b.town, state: b.state }); out.town = r.loc.town; out.state = r.loc.state; }
    out.placeName = ""; // no venue for an online meeting
  } else {
    const r = L.fromForm({ address: b.address, town: b.town, state: b.state, zip: b.zip }, { requireTownState: true });
    Object.assign(out, { address: r.loc.address, town: r.loc.town, state: r.loc.state, zip: r.loc.zip });
    errors.push(...r.errors);
  }
  // Up to two links, each with an optional label
  out.link = toUrl(b.link); out.linkLabel = out.link ? clean(b.linkLabel, 30) : "";
  out.link2 = toUrl(b.link2); out.link2Label = out.link2 ? clean(b.link2Label, 30) : "";
  if (!out.link && out.link2) { out.link = out.link2; out.linkLabel = out.link2Label; out.link2 = ""; out.link2Label = ""; }
  return { fields: out, errors };
}

// The button text for a link when no label was given
function linkLabel(url, label, category) {
  if (label) return label;
  if (/zoom\.us/i.test(url)) return "Join on Zoom";
  if (/meet\.google/i.test(url)) return "Join on Google Meet";
  if (/teams\.microsoft|teams\.live/i.test(url)) return "Join on Teams";
  if (/gofundme|givebutter|paypal|cash\.app|venmo/i.test(url) || category === "fundraisers") return "Give / learn more";
  return "More details";
}

module.exports = { parse, linkLabel };
