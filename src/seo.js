// Search-engine helpers: structured data (JSON-LD) that Google reads to show events with dates,
// and to understand what kind of place each organization is. Rendered by views/partials/head.ejs.
const abs = (site, u) => !u ? undefined : /^https?:\/\//i.test(u) ? u : site + u;
const clean = o => JSON.parse(JSON.stringify(o)); // drops undefined fields

// "9:00 PM", "6pm", "18:30" -> "21:00"; anything unclear -> ""
function to24(t) {
  const m = String(t || "").trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?/i);
  if (!m) return "";
  let h = +m[1]; const min = m[2] || "00", ap = (m[3] || "").toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  if (h > 23 || +min > 59) return "";
  return String(h).padStart(2, "0") + ":" + min;
}

function place(name, x) {
  const addr = clean({ "@type": "PostalAddress", streetAddress: x.address || undefined, addressLocality: x.town || undefined, addressRegion: x.state || undefined, postalCode: x.zip || undefined, addressCountry: x.country === "UG" ? "UG" : (x.state ? "US" : undefined) });
  return clean({ "@type": "Place", name: name || x.town || undefined, address: Object.keys(addr).length > 1 ? addr : undefined });
}

function site(siteUrl, settings = {}) {
  return [
    { "@context": "https://schema.org", "@type": "WebSite", name: "Kyoona Connect", url: siteUrl + "/" },
    clean({ "@context": "https://schema.org", "@type": "Organization", name: "Kyoona Connect", url: siteUrl + "/", logo: siteUrl + "/icons/apple-touch-icon.png",
      description: "Where Ugandans in Massachusetts and the diaspora find each other: events, churches, associations and businesses.",
      sameAs: [settings.instagram, settings.facebook].filter(Boolean).length ? [settings.instagram, settings.facebook].filter(Boolean) : undefined })
  ];
}

// Only confirmed dates: Google rejects events without a real start date
function event(ev, siteUrl, hostOrg) {
  if (!ev.dateConfirmed || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date || "")) return null;
  const t = to24(ev.time);
  const free = /^free$/i.test(String(ev.price || "").trim());
  const amount = String(ev.price || "").match(/\$?\s*(\d+(?:\.\d{1,2})?)/);
  return clean({
    "@context": "https://schema.org", "@type": "Event",
    name: ev.title, description: ev.description || ev.subtitle || undefined,
    startDate: t ? `${ev.date}T${t}` : ev.date,
    eventStatus: ev.status === "cancelled" ? "https://schema.org/EventCancelled" : "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: place(ev.venue, ev),
    image: ev.image ? [abs(siteUrl, ev.image)] : [siteUrl + "/media/og-image.jpg"],
    url: `${siteUrl}/events/${ev.slug}`,
    organizer: hostOrg ? { "@type": "Organization", name: hostOrg.name, url: `${siteUrl}/organizations/${hostOrg.id}` } : (ev.host ? { "@type": "Organization", name: ev.host } : undefined),
    offers: free ? { "@type": "Offer", price: "0", priceCurrency: "USD", availability: "https://schema.org/InStock", url: ev.ticketUrl || `${siteUrl}/events/${ev.slug}` }
      : amount ? { "@type": "Offer", price: amount[1], priceCurrency: "USD", availability: "https://schema.org/InStock", url: ev.ticketUrl || `${siteUrl}/events/${ev.slug}` } : undefined
  });
}

// Organization type -> the closest schema.org type
const ORG_TYPE = { faith: "Church", food: "Restaurant", community: "Organization", groups: "Organization" };
function org(o, siteUrl) {
  const type = ORG_TYPE[o.category] || "Organization";
  const local = type !== "Organization";
  const locs = (o.locations || [o]).filter(x => x.town || x.address);
  return clean({
    "@context": "https://schema.org", "@type": type,
    name: o.name, description: o.description || undefined, url: `${siteUrl}/organizations/${o.id}`,
    sameAs: [o.website, o.altWebsite].filter(Boolean).length ? [o.website, o.altWebsite].filter(Boolean) : undefined,
    telephone: o.phone || undefined,
    image: (o.images || [])[0] ? abs(siteUrl, o.images[0]) : undefined,
    address: local && locs[0] ? place(null, locs[0]).address : undefined,
    location: !local && locs.length ? locs.map(x => place(x.placeName, x)) : undefined,
    department: local && locs.length > 1 ? locs.slice(1).map(x => clean({ "@type": type, name: `${o.name}${x.label ? " — " + x.label : ""}`, address: place(null, x).address })) : undefined
  });
}

module.exports = { site, event, org, to24, abs };
