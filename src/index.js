const PASSWORD = "Possible";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const json = (d,s=200)=>Response.json(d,{status:s});

    if (url.pathname === "/copy" && request.method === "POST") {
      try {
        let { link, password, customName } = await request.json();
        if (password !== PASSWORD) return json({error:"Wrong password"},401);
        if (!link) return json({error:"Paste a link first"},400);
        link = link.trim().split("#")[0];

        const listed = await env.BUCKET.list({include:["customMetadata"]});
        const byOriginal = listed.objects.find(o=>o.customMetadata?.original===link);
        if (byOriginal) return json({ok:true,already:true,newLink:url.origin+"/file/"+encodeURIComponent(byOriginal.key),watchLink:url.origin+"/watch/"+encodeURIComponent(byOriginal.key)});

        // FIX: wrap protected links through Fosnalic proxy
        let fetchLink = link;
        if ((fetchLink.includes("movviez.com") || fetchLink.includes("hidester.one")) && !fetchLink.includes("fosnalic.pages.dev")) {
          fetchLink = "https://fosnalic.pages.dev/api/proxy?url=" + encodeURIComponent(fetchLink);
        }

        const res = await fetch(fetchLink);
        if (!res.ok || !res.body) return json({error:"Cannot download: "+res.status},400);
        const type = res.headers.get("content-type") || "";
        if (type.includes("text/html")) return json({error:"Blocked/expired link, got webpage not video"},400);
        const size = Number(res.headers.get("content-length")||0);

        let autoName = "video.mp4";
        try {
          const u = new URL(link);
          const wrapped = u.searchParams.get("url");
          const inner = wrapped && wrapped.startsWith("http") ? new URL(wrapped) : u;
          autoName = inner.searchParams.get("n") || inner.searchParams.get("title") || inner.searchParams.get("file")?.split("/").pop() || decodeURIComponent(inner.pathname.split("/").pop()||"video.mp4");
        } catch {}

        let name = customName?.trim() || autoName;
        if (!name.toLowerCase().endsWith(".mp4")) name += ".mp4";
        const clean = name.replace(/[^\w.\- ]/g,"_").replace(/\s+/g,"_");

        const existing = listed.objects.find(o=>o.key.endsWith("-"+clean) && size>0 && o.size===size);
        if (existing) return json({ok:true,already:true,newLink:url.origin+"/file/"+encodeURIComponent(existing.key),watchLink:url.origin+"/watch/"+encodeURIComponent(existing.key)});

        const key = Date.now()+"-"+clean;
        await env.BUCKET.put(key,res.body,{httpMetadata:{contentType:"video/mp4"},customMetadata:{original:link.slice(0,2000)}});
        return json({ok:true,already:false,newLink:url.origin+"/file/"+encodeURIComponent(key),watchLink:url.origin+"/watch/"+encodeURIComponent(key)});
      } catch(e){ return json({error:e.message},500); }
    }

    if (url.pathname === "/list") {
      if (url.searchParams.get("password")!==PASSWORD) return json({error:"Wrong password"},401);
      const listed = await env.BUCKET.list({include:["customMetadata"]});
      const files = listed.objects.map(o=>({
        key:o.key,name:o.key.replace(/^\d+-/,""),size:o.size,uploaded:o.uploaded,
        original:o.customMetadata?.original||"",
        link:url.origin+"/file/"+encodeURIComponent(o.key),
        watch:url.origin+"/watch/"+encodeURIComponent(o.key)
      }));
      return json({files,total:files.reduce((a,f)=>a+f.size,0)});
    }

    if (url.pathname === "/delete" && request.method==="POST") {
      const {key,password}=await request.json();
      if(password!==PASSWORD) return json({error:"Wrong password"},401);
      await env.BUCKET.delete(key); return json({ok:true});
    }

    if (url.pathname === "/rename" && request.method==="POST") {
      try{
        const {key,password,newName}=await request.json();
        if(password!==PASSWORD) return json({error:"Wrong password"},401);
        if(!newName?.trim()) return json({error:"Enter new name"},400);
        let name=newName.trim(); if(!name.toLowerCase().endsWith(".mp4")) name+=".mp4";
        const clean=name.replace(/[^\w.\- ]/g,"_").replace(/\s+/g,"_");
        const old=await env.BUCKET.get(key);
        if(!old) return json({error:"File not found"},404);
        const newKey=key.split("-")[0]+"-"+clean;
        if(newKey===key) return json({ok:true});
        await env.BUCKET.put(newKey,old.body,{httpMetadata:{contentType:"video/mp4"},customMetadata:old.customMetadata||{}});
        await env.BUCKET.delete(key);
        return json({ok:true,newKey});
      }catch(e){return json({error:e.message},500);}
    }

    if (url.pathname.startsWith("/watch/")) {
      const key=url.pathname.slice(7);
      const name=decodeURIComponent(key).replace(/^\d+-/,"");
      return new Response(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title>
      <style>body{font-family:sans-serif;background:#000;color:#fff;margin:0;padding:16px}video{width:100%;max-height:80vh;background:#000}a{color:#fde68a}</style></head>
      <body><h3>${name}</h3><video controls playsinline preload="metadata" src="/file/${key}?stream=1"></video>
      <p><a href="/file/${key}">⬇ Download instead</a> &nbsp; <a href="/">🏠 Home</a></p></body></html>`,{headers:{"content-type":"text/html"}});
    }

    if (url.pathname.startsWith("/file/")) {
      const key=decodeURIComponent(url.pathname.slice(6));
      const head=await env.BUCKET.head(key);
      if(!head) return new Response("Not found",{status:404});
      const stream=url.searchParams.get("stream")==="1";
      const headers=new Headers();
      headers.set("content-type","video/mp4");
      headers.set("accept-ranges","bytes");
      headers.set("cache-control","public, max-age=86400");
      headers.set("content-disposition",(stream?"inline":"attachment")+`; filename="${key.replace(/^\d+-/,"")}"`);
      const range=request.headers.get("range");
      if(range){
        const m=range.match(/bytes=(\d+)-(\d*)/);
        const offset=Number(m[1]);
        const end=m[2]?Math.min(Number(m[2]),head.size-1):head.size-1;
        const object=await env.BUCKET.get(key,{range:{offset,length:end-offset+1}});
        headers.set("content-range",`bytes ${offset}-${end}/${head.size}`);
        headers.set("content-length",String(end-offset+1));
        return new Response(object.body,{status:206,headers});
      }
      const object=await env.BUCKET.get(key);
      headers.set("content-length",String(head.size));
      return new Response(object.body,{headers});
    }

    return new Response(`<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fosnalic Save Link</title>
<style>
body{font-family:sans-serif;margin:0;background:linear-gradient(135deg,#0f172a,#7c3aed);color:#fff;min-height:100vh;padding:16px}
.card{max-width:680px;margin:20px auto;background:rgba(255,255,255,.12);padding:22px;border-radius:20px}
input,select{width:100%;padding:14px;margin:8px 0;border:0;border-radius:12px;box-sizing:border-box}
button{padding:13px;border:0;border-radius:12px;background:#f59e0b;font-weight:bold;width:100%;margin-top:8px}
.green{background:#22c55e}.red{background:#ef4444;color:#fff}.copy{background:#38bdf8}.watch{background:#a855f7;color:#fff}.gray{background:#e5e7eb}
.file{background:rgba(0,0,0,.35);padding:14px;border-radius:14px;margin:12px 0;word-break:break-all}
.original{background:rgba(255,255,255,.12);padding:10px;border-radius:10px;font-size:12px;margin-bottom:12px}
a{color:#fde68a}.barbox{display:none;background:rgba(255,255,255,.2);border-radius:99px;overflow:hidden;margin:14px 0}
.bar{height:16px;width:40%;background:#22c55e;border-radius:99px;animation:move 1.2s infinite alternate}
@keyframes move{from{margin-left:0}to{margin-left:60%}}
.badge{background:#22c55e;padding:3px 8px;border-radius:99px;font-size:12px}
.storage{background:rgba(255,255,255,.2);border-radius:99px;overflow:hidden;height:14px}
.storage div{height:100%;background:#f59e0b;width:0}
</style></head><body><div class="card">
<h1>🎬 Fosnalic Save Link</h1><p>Copy before it expires. Watch online or download.</p>
<input id="pass" type="password" placeholder="Password">
<input id="link" placeholder="Paste your direct link here">
<button class="gray" id="pasteBtn">📋 Paste Link</button>
<input id="custom" placeholder="Rename file (optional) e.g. Movie Part 2">
<div class="barbox" id="barbox"><div class="bar"></div></div>
<button id="btn">🚀 Copy Now</button>
<button id="load" class="green">📂 Show / Refresh My Files</button>
<p id="status"></p><p><a id="out"></a></p><p><a id="watchout"></a></p>
<div id="storageBox"></div>
<input id="search" placeholder="🔍 Search files...">
<select id="sort">
<option value="new">Sort: Newest first</option>
<option value="old">Sort: Oldest first</option>
<option value="name">Sort: Name A-Z</option>
<option value="size">Sort: Biggest first</option>
</select>
<div id="files"></div></div>
<script>
let allFiles=[];
pass.value=localStorage.getItem("fosnalic_pass")||"";
pass.oninput=()=>localStorage.setItem("fosnalic_pass",pass.value);
const mb=n=>(n/1024/1024).toFixed(1)+" MB";
const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
let timer;
pasteBtn.onclick=async()=>{try{link.value=await navigator.clipboard.readText();}catch(e){alert("Tap link box and paste manually");}};
btn.onclick=async()=>{
 if(!link.value.trim()){status.textContent="Paste a link first";return;}
 barbox.style.display="block";btn.disabled=true;let sec=0;status.textContent="Copying... 0s ⏳";
 timer=setInterval(()=>{sec++;status.textContent="Copying... "+sec+"s, keep page open ⏳";},1000);
 try{
  const r=await fetch("/copy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({link:link.value.trim(),password:pass.value,customName:custom.value})});
  const d=await r.json();if(!r.ok)throw new Error(d.error);
  status.textContent=d.already?"✅ Already available!":"✅ Done! New file saved";
  out.href=d.newLink;out.textContent="⬇ Download link";
  watchout.href=d.watchLink;watchout.textContent="▶ Watch link";
  link.value="";custom.value="";
  await loadFiles();
 }catch(e){status.textContent="Error: "+e.message;}
 clearInterval(timer);barbox.style.display="none";btn.disabled=false;
};
async function loadFiles(){
 const r=await fetch("/list?password="+encodeURIComponent(pass.value));
 const d=await r.json();if(!r.ok){status.textContent="Error: "+d.error;return;}
 allFiles=d.files;
 const pct=Math.min(100,d.total/1024/1024/1024/10*100);
 storageBox.innerHTML="<p>💾 Storage: "+mb(d.total)+" / 10 GB ("+pct.toFixed(1)+"%)</p><div class='storage'><div style='width:"+pct+"%'></div></div>";
 render();
}
load.onclick=loadFiles;
search.oninput=render;sort.onchange=render;
function render(){
 let list=[...allFiles];
 const q=search.value.toLowerCase();
 if(q) list=list.filter(f=>(f.name+" "+f.original).toLowerCase().includes(q));
 if(sort.value==="new") list.sort((a,b)=>new Date(b.uploaded)-new Date(a.uploaded));
 if(sort.value==="old") list.sort((a,b)=>new Date(a.uploaded)-new Date(b.uploaded));
 if(sort.value==="name") list.sort((a,b)=>a.name.localeCompare(b.name));
 if(sort.value==="size") list.sort((a,b)=>b.size-a.size);
 files.innerHTML="<h3>My Files ("+list.length+")</h3>"+(list.map((f,i)=>
 '<div class="file">'+
 '<div class="original">🔗 <b>Original link:</b><br>'+(f.original?esc(f.original):'not saved (old file)')+'</div>'+
 '<span class="badge">Available</span><br><br><b>'+esc(f.name)+'</b><br>'+mb(f.size)+' • '+new Date(f.uploaded).toLocaleString()+
 '<button class="watch" data-act="watch" data-i="'+allFiles.indexOf(f)+'">▶ Watch Online</button>'+
 '<button data-act="download" data-i="'+allFiles.indexOf(f)+'">⬇ Download</button>'+
 '<button class="copy" data-act="copyWatch" data-i="'+allFiles.indexOf(f)+'">📋 Copy Watch Link</button>'+
 '<button class="copy" data-act="copyDownload" data-i="'+allFiles.indexOf(f)+'">📋 Copy Download Link</button>'+
 (f.original?'<button class="gray" data-act="copyOriginal" data-i="'+allFiles.indexOf(f)+'">📋 Copy Original Link</button>':'')+
 '<button class="gray" data-act="rename" data-i="'+allFiles.indexOf(f)+'">✏️ Rename File</button>'+
 '<button class="red" data-act="delete" data-i="'+allFiles.indexOf(f)+'">🗑 Delete</button></div>'
 ).join("")||"No files found");
}
files.onclick=async(e)=>{
 const b=e.target.closest("button");if(!b)return;
 const f=allFiles[Number(b.dataset.i)];if(!f)return;
 if(b.dataset.act==="watch") location.href=f.watch;
 if(b.dataset.act==="download") location.href=f.link;
 if(b.dataset.act==="copyWatch"){await navigator.clipboard.writeText(f.watch);alert("Watch link copied");}
 if(b.dataset.act==="copyDownload"){await navigator.clipboard.writeText(f.link);alert("Download link copied");}
 if(b.dataset.act==="copyOriginal"){await navigator.clipboard.writeText(f.original);alert("Original link copied");}
 if(b.dataset.act==="delete"){if(!confirm("Delete "+f.name+"?"))return;
  await fetch("/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:f.key,password:pass.value})});loadFiles();}
 if(b.dataset.act==="rename"){
  const newName=prompt("New name:",f.name.replace(/\\.mp4$/i,""));if(!newName)return;
  status.textContent="Renaming... ⏳";
  const r=await fetch("/rename",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:f.key,password:pass.value,newName})});
  const d=await r.json();status.textContent=r.ok?"✅ Renamed":"Error: "+d.error;loadFiles();}
};
if(pass.value)loadFiles();
</script></body></html>`,{headers:{"content-type":"text/html"}});
  }
};+f.original).toLowerCase().includes(q));
 if(sort.value==="new") list.sort((a,b)=>new Date(b.uploaded)-new Date(a.uploaded));
 if(sort.value==="old") list.sort((a,b)=>new Date(a.uploaded)-new Date(b.uploaded));
 if(sort.value==="name") list.sort((a,b)=>a.name.localeCompare(b.name));
 if(sort.value==="size") list.sort((a,b)=>b.size-a.size);
 files.innerHTML="<h3>My Files ("+list.length+")</h3>"+(list.map((f,i)=>
 '<div class="file">'+
 '<div class="original">🔗 <b>Original link:</b><br>'+(f.original?esc(f.original):'not saved (old file)')+'</div>'+
 '<span class="badge">Available</span><br><br><b>'+esc(f.name)+'</b><br>'+mb(f.size)+' • '+new Date(f.uploaded).toLocaleString()+
 '<button class="watch" data-act="watch" data-i="'+allFiles.indexOf(f)+'">▶ Watch Online</button>'+
 '<button data-act="download" data-i="'+allFiles.indexOf(f)+'">⬇ Download</button>'+
 '<button class="copy" data-act="copyWatch" data-i="'+allFiles.indexOf(f)+'">📋 Copy Watch Link</button>'+
 '<button class="copy" data-act="copyDownload" data-i="'+allFiles.indexOf(f)+'">📋 Copy Download Link</button>'+
 (f.original?'<button class="gray" data-act="copyOriginal" data-i="'+allFiles.indexOf(f)+'">📋 Copy Original Link</button>':'')+
 '<button class="gray" data-act="rename" data-i="'+allFiles.indexOf(f)+'">✏️ Rename File</button>'+
 '<button class="red" data-act="delete" data-i="'+allFiles.indexOf(f)+'">🗑 Delete</button></div>'
 ).join("")||"No files found");
}
files.onclick=async(e)=>{
 const b=e.target.closest("button");if(!b)return;
 const f=allFiles[Number(b.dataset.i)];if(!f)return;
 if(b.dataset.act==="watch") location.href=f.watch;
 if(b.dataset.act==="download") location.href=f.link;
 if(b.dataset.act==="copyWatch"){await navigator.clipboard.writeText(f.watch);alert("Watch link copied");}
 if(b.dataset.act==="copyDownload"){await navigator.clipboard.writeText(f.link);alert("Download link copied");}
 if(b.dataset.act==="copyOriginal"){await navigator.clipboard.writeText(f.original);alert("Original link copied");}
 if(b.dataset.act==="delete"){if(!confirm("Delete "+f.name+"?"))return;
  await fetch("/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:f.key,password:pass.value})});loadFiles();}
 if(b.dataset.act==="rename"){
  const newName=prompt("New name:",f.name.replace(/\\.mp4$/i,""));if(!newName)return;
  status.textContent="Renaming... ⏳";
  const r=await fetch("/rename",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:f.key,password:pass.value,newName})});
  const d=await r.json();status.textContent=r.ok?"✅ Renamed":"Error: "+d.error;loadFiles();}
};
if(pass.value)loadFiles();
</script></body></html>`,{headers:{"content-type":"text/html"}});
  }
};
