export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    if (request.method === "GET") {
      return new Response(`<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<h2>Fosnalic Compress</h2>
<p>Paste YOUR OWN direct video link</p>
<input id="link" placeholder="https://fosnalictechs.dpdns.org/my-video.mp4" style="width:95%;padding:12px">
<br><br>
<button onclick="go()" style="padding:12px 20px">Compress While Downloading</button>
<p id="out"></p>
<script>
async function go(){
  const url=document.getElementById('link').value;
  document.getElementById('out').innerText='Starting... wait 10 sec...';
  const r=await fetch(location.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url})});
  const d=await r.json();
  if(d.stream_link){
    document.getElementById('out').innerHTML='<a href="'+d.stream_link+'">▶ Start - Compressed Stream</a><br><br>Status: '+d.status+'<br>ID: '+d.id+'<br><br>It starts now and keeps compressing while you watch/download.';
  } else {
    document.getElementById('out').innerText=JSON.stringify(d);
  }
}
</script>`, { headers: { "Content-Type": "text/html" } });
    }

    const { url } = await request.json();
    const res = await fetch("https://api.cloudflare.com/client/v4/accounts/" + env.ACCOUNT_ID + "/stream/copy", {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.API_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ url: url })
    });
    const data = await res.json();
    if (!data.success) return Response.json(data, { headers: cors });
    return Response.json({
      id: data.result.uid,
      stream_link: data.result.playback.hls,
      status: data.result.status.state
    }, { headers: cors });
  }
}
