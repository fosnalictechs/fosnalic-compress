const PASSWORD = "Possible";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/copy" && request.method === "POST") {
      try {
        const { link, password } = await request.json();
        if (password !== PASSWORD) return Response.json({ error: "Wrong password" }, { status: 401 });
        if (!link) return Response.json({ error: "Paste a link first" }, { status: 400 });

        let name = decodeURIComponent(new URL(link).pathname.split("/").pop() || "video.mp4");
        if (!name.includes(".")) name += ".mp4";
        const clean = name.replace(/[^\w.\-]/g, "_");

        const listed = await env.BUCKET.list();
        const existing = listed.objects.find(o => o.key.endsWith("-" + clean));
        if (existing) {
          return Response.json({
            ok: true, already: true,
            newLink: url.origin + "/file/" + encodeURIComponent(existing.key)
          });
        }

        const res = await fetch(link);
        if (!res.ok || !res.body) return Response.json({ error: "Cannot download: " + res.status }, { status: 400 });

        const key = Date.now() + "-" + clean;
        await env.BUCKET.put(key, res.body, {
          httpMetadata: { contentType: res.headers.get("content-type") || "video/mp4" }
        });
        return Response.json({ ok: true, already: false, newLink: url.origin + "/file/" + encodeURIComponent(key) });
      } catch (e) { return Response.json({ error: e.message }, { status: 500 }); }
    }

    if (url.pathname === "/list") {
      if (url.searchParams.get("password") !== PASSWORD) return Response.json({ error: "Wrong password" }, { status: 401 });
      const listed = await env.BUCKET.list();
      const files = listed.objects
        .sort((a,b) => new Date(b.uploaded) - new Date(a.uploaded))
        .map(o => ({
          key: o.key,
          name: o.key.replace(/^\d+-/, ""),
          size: o.size,
          uploaded: o.uploaded,
          link: url.origin + "/file/" + encodeURIComponent(o.key)
        }));
      return Response.json({ files });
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
      headers.set("content-disposition", `attachment; filename="${key.replace(/^\d+-/,"")}"`);
      return new Response(object.body, { headers });
    }

    return new Response(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fosnalic Save Link</title>
<style>
body{font-family:sans-serif;margin:0;background:linear-gradient(135deg,#0f172a,#7c3aed);color:#fff;min-height:100vh;padding:16px}
.card{max-width:650px;margin:20px auto;background:rgba(255,255,255,.12);padding:22px;border-radius:20px}
input{width:100%;padding:14px;margin:8px 0;border:0;border-radius:12px;box-sizing:border-box}
button{padding:14px;border:0;border-radius:12px;background:#f59e0b;font-weight:bold;width:100%;margin-top:10px}
.green{background:#22c55e}.red{background:#ef4444;color:#fff}.copy{background:#38bdf8}
.file{background:rgba(0,0,0,.35);padding:14px;border-radius:14px;margin:12px 0;word-break:break-all}
a{color:#fde68a}
.barbox{display:none;background:rgba(255,255,255,.2);border-radius:99px;overflow:hidden;margin:14px 0}
.bar{height:16px;width:40%;background:#22c55e;border-radius:99px;animation:move 1.2s infinite alternate}
@keyframes move{from{margin-left:0}to{margin-left:60%}}
.badge{background:#22c55e;padding:3px 8px;border-radius:99px;font-size:12px}
</style></head><body>
<div class="card">
<h1>🎬 Fosnalic Save Link</h1>
<p>Copy before it expires, get a new permanent link.</p>
<input id="pass" type="password" placeholder="Password">
<input id="link" placeholder="Paste your direct link here">
<div class="barbox" id="barbox"><div class="bar"></div></div>
<button id="btn">🚀 Copy Now</button>
<button id="load" class="green">📂 Show My Saved Files</button>
<p id="status"></p>
<p><a id="out"></a></p>
<div id="files"></div>
</div>
<script>
pass.value = localStorage.getItem("fosnalic_pass") || "";
pass.oninput = () => localStorage.setItem("fosnalic_pass", pass.value);
const mb = n => (n/1024/1024).toFixed(1) + " MB";
let timer;

btn.onclick = async () => {
  if(!link.value.trim()){status.textContent="Paste a link first";return;}
  localStorage.setItem("fosnalic_pass", pass.value);
  barbox.style.display="block"; btn.disabled=true;
  let sec=0; status.textContent="Copying... 0s, keep page open ⏳";
  timer=setInterval(()=>{sec++;status.textContent="Copying... "+sec+"s, keep page open ⏳";},1000);
  try{
    const r=await fetch("/copy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({link:link.value.trim(),password:pass.value})});
    const d=await r.json();
    if(!r.ok) throw new Error(d.error);
    status.innerHTML = d.already ? "✅ Already available! No need copy again:" : "✅ Done! Your new link:";
    out.href=d.newLink; out.textContent=d.newLink;
    load.onclick();
  }catch(e){status.textContent="Error: "+e.message;}
  clearInterval(timer); barbox.style.display="none"; btn.disabled=false;
};

load.onclick = async () => {
  const r=await fetch("/list?password="+encodeURIComponent(pass.value));
  const d=await r.json();
  if(!r.ok){status.textContent="Error: "+d.error;return;}
  files.innerHTML = "<h3>My Files ("+d.files.length+") - Newest First</h3>" + (d.files.map(f =>
    '<div class="file"><span class="badge">Available</span><br><br><b>'+f.name+'</b><br>'+
    mb(f.size)+' • '+new Date(f.uploaded).toLocaleString()+'<br><br>'+
    '<a href="'+f.link+'">⬇ Download</a>'+
    '<button class="copy" onclick="navigator.clipboard.writeText(\\''+f.link+'\\');alert(\\'Link copied\\')">📋 Copy Link</button>'+
    '<button class="red" onclick="del(\\''+f.key+'\\')">🗑 Delete</button></div>'
  ).join("") || "No files yet");
};
async function del(key){
  if(!confirm("Delete this file?"))return;
  await fetch("/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key,password:pass.value})});
  load.onclick();
}
if(pass.value) load.onclick();
</script></body></html>`, { headers: { "content-type": "text/html" } });
  }
};
