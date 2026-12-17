export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/copy" && request.method === "POST") {
      try {
        const { link } = await request.json();
        if (!link) return Response.json({ error: "No link" }, { status: 400 });

        const res = await fetch(link);
        if (!res.ok || !res.body) {
          return Response.json({ error: "Cannot download link: " + res.status }, { status: 400 });
        }

        let name = decodeURIComponent(new URL(link).pathname.split("/").pop() || "video.mp4");
        if (!name.includes(".")) name += ".mp4";
        const key = Date.now() + "-" + name.replace(/[^\w.\-]/g, "_");

        await env.BUCKET.put(key, res.body, {
          httpMetadata: { contentType: res.headers.get("content-type") || "video/mp4" }
        });

        const newLink = url.origin + "/file/" + encodeURIComponent(key);
        return Response.json({ ok: true, newLink, key });
      } catch (e) {
        return Response.json({ error: e.message }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/file/")) {
      const key = decodeURIComponent(url.pathname.slice(6));
      const range = request.headers.get("range");
      let object;

      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        const offset = Number(m[1]);
        const end = m[2] ? Number(m[2]) : undefined;
        object = await env.BUCKET.get(key, {
          range: end !== undefined ? { offset, length: end - offset + 1 } : { offset }
        });
        if (!object) return new Response("Not found", { status: 404 });
        const headers = new Headers();
        object.writeHttpMetadata(headers);
        headers.set("accept-ranges", "bytes");
        headers.set("content-disposition", `attachment; filename="${key}"`);
        headers.set("content-range", `bytes ${offset}-${offset + object.size - 1}/${object.size}`);
        return new Response(object.body, { status: 206, headers });
      }

      object = await env.BUCKET.get(key);
      if (!object) return new Response("Not found", { status: 404 });
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set("accept-ranges", "bytes");
      headers.set("content-disposition", `attachment; filename="${key}"`);
      return new Response(object.body, { headers });
    }

    return new Response(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Save Link</title></head>
<body style="font-family:sans-serif;padding:20px;max-width:600px;margin:auto">
<h2>Save My Link Before It Expires</h2>
<p>Paste your direct link below 1GB. It will copy to your R2 and make a new link.</p>
<input id="link" placeholder="Paste your link here" style="width:100%;padding:12px">
<br><br>
<button id="btn" style="padding:12px 20px">Copy Now</button>
<p id="status"></p>
<p><a id="out" href="#"></a></p>
<script>
btn.onclick = async () => {
  status.textContent = "Copying... keep this page open. Big file can take minutes.";
  out.textContent = "";
  try {
    const r = await fetch("/copy", {
      method: "POST",
      headers: {"content-type":"application/json"},
      body: JSON.stringify({link: link.value.trim()})
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Failed");
    status.textContent = "Done! Your new link:";
    out.href = d.newLink;
    out.textContent = d.newLink;
  } catch(e) {
    status.textContent = "Error: " + e.message;
  }
};
</script></body></html>`, { headers: { "content-type": "text/html" } });
  }
};
