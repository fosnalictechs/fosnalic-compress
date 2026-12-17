export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST") return new Response("Use POST", { status: 405, headers: cors });

    const { url } = await request.json();
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.ACCOUNT_ID}/stream/copy`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.API_TOKEN}`, "Content-Type": "application/json" },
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
