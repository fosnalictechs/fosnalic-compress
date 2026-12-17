const PASSWORD = "Possible"; // CHANGE THIS

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/copy" && request.method === "POST") {
      try {
        const { link, password } = await request.json();
        if (password !== PASSWORD) return Response.json({ error: "Wrong password" }, { status: 401 });
        if (!link) return Response.json({ error: "No link" }, { status: 400 });

        const res = await fetch(link);
        if (!res.ok || !res.body) return Response.json({ error: "Cannot download: " + res.status }, { status: 400 });

        let name = decodeURIComponent(new URL(link).pathname.split("/").pop() || "video.mp4");
        if (!name.includes(".")) name += ".mp4";
        const key = Date.now() + "-" + name.replace(/[^\w.\-]/g, "_");

        await env.BUCKET.put(key, res.body, {
          httpMetadata: { contentType: res.headers.get("content-type") || "video/mp4" }
        });
        return Response.json({ ok: true, newLink: url.origin + "/file/" + encodeURIComponent(key) });
      } catch (e) { return Response.json({ error: e.message }, { status: 500 }); }
    }

    if (url.pathname === "/list") {
      if (url.searchParams.get("password") !== PASSWORD) return Response.json({ error: "Wrong password" }, { status: 401 });
      const listed = await env.BUCKET.list();
      return Response.json({
        files: listed.objects.map(o => ({
          key: o.key, size: o.size,
          link: url.origin + "/file/" + encodeURIComponent(o.key)
        }))
      });
    }

    if (url.pathname === "/delete" && request.method === "POST") {
      const { key, password } = await request.json();
      if (password !== PASSWORD) return Response.json({ error: "Wrong password" }, { status: 401 });
      await env.BUCKET.delete(key);
      return Response.json({ ok: true });
    }

    if (url.pathname.startsWith("/file/")) {
      const key = decodeURIComponent(url.pathname.slice(6));
      const object = await env.BUCKET.get(key);
      if (!object) return new Response("Not found", { status: 404 });
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set("accept-ranges", "bytes");
      headers.set("content-disposition", `attachment; filename="${key}"`);
      return new Response(object.body, { headers });
    }

    return new Response(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fosnalic Save Link</title>
<style>
body{font-family:sans-serif;margin:0;background:linear-gradient(135deg,#0f172a,#7c3aed);color:#fff;min-height:100vh;padding:20px}
.card{max-width:650px;margin:30px auto;background:rgba(255,255,255,.12);backdrop-filter:blur(10px);padding:24px;border-radius:20px}
input{width:100%;padding:14px;margin:8px 0;border:0;border-radius:12px;box-sizing:border-box}
button{padding:14px 20px;border:0;border-radius:12px;background:#f59e0b;color:#000;font-weight:bold;width:100%;margin-top:10px}
.file{background:rgba(0,0,0,.35);padding:14px;border-radius:14px;margin:12px 0;word-break:break-all}
.file button{background:#ef4444;color:#fff}
a{color:#fde68a}
</style></head><body>
<div class="card">
<h1>🎬 Fosnalic Save Link</h1>
<p>Copy your link before it expires. Get a new permanent link.</p>
<input id="pass" type="password" placeholder="Your password">
<input id="link" placeholder="Paste your direct link here">
<button id="btn">🚀 Copy Now</button>
<button id="load" style="background:#22c55e">📂 Show My Saved Files</button>
<p id="status"></p>
<p><a id="out"></a></p>
<div id="files"></div>
</div>
<script>
const mb = n => (n/1024/1024).toFixed(1) + " MB";
btn.onclick = async () => {
  status.textContent = "Copying... keep page open ⏳";
  const r = await fetch("/copy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({link:link.value.trim(),password:pass.value})});
  const d = await r.json();
  if(!r.ok){status.textContent="Error: "+d.error;return;}
  status.textContent="Done! ✅ Your new link:";
  out.href=d.newLink; out.textContent=d.newLink;
};
load.onclick = async () => {
  const r = await fetch("/list?password="+encodeURIComponent(pass.value));
  const d = await r.json();
  if(!r.ok){status.textContent="Error: "+d.error;return;}
  files.innerHTML = d.files.map(f =>
    '<div class="file"><b>'+f.key+'</b><br>'+mb(f.size)+'<br><a href="'+f.link+'">Download</a>'+
    '<button onclick="del(\\''+f.key+'\\')">🗑 Delete</button></div>'
  ).join("") || "No files yet";
};
async function del(key){
  if(!confirm("Delete this file?")) return;
  await fetch("/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key,password:pass.value})});
  load.onclick();
}
</script></body></html>`, { headers: { "content-type": "text/html" } });
  }
};
