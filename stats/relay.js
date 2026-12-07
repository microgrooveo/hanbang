// Deployed as the Cloudflare Pages project "hanbang-stats" (https://hanbang-stats.pages.dev/ping), with a
// service binding STATS → the hanbang-stats Worker (stats/worker.js). Installs ping this neutral address,
// so no personal account name appears in Hanbang's code. Adds the country when the install did not know it.
export default { async fetch(req, env) {
  const u = new URL(req.url);
  if (u.pathname === "/ping" && req.method === "POST") {
    const text = await req.text();
    if (text.length > 2000) return new Response("too big", { status: 413 });
    let b; try { b = JSON.parse(text); } catch { return new Response("bad", { status: 400 }); }
    if (!/^[A-Z]{2}$/.test(String(b.c || "")) && req.cf && /^[A-Z]{2}$/.test(req.cf.country || "")) b.c = req.cf.country;
    return env.STATS.fetch("https://stats/ping", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  }
  return new Response("Hanbang install stats endpoint. Anonymous: install id, country, version.", { headers: { "content-type": "text/plain" } });
} };
