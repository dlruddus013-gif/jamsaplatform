// 이기성 작가 화풍 변환 — 사진 → 작가 인어 그림 (Vercel AI Gateway · Nano Banana 2)
const IMG = "https://cdn.jsdelivr.net/gh/dlruddus013-gif/jamsaplatform@artist-leekisung-assets/leekisung/w/";
const FISH = {
  w30: "Red Honey Damsel (red-orange swirls, a school of small red fish, blue-green wave pattern background)",
  w14: "Gorgonian Pygmy Seahorse (pink-red lacy coral pattern, seahorse-like curled tail, seashells)",
  w10: "Blue Tang (vivid royal blue body, yellow tail fin, black markings)",
  w34: "Splendid Garden Eel (orange and white stripes, sandy sea floor)",
  w24: "Emperor Angelfish (blue and yellow concentric stripes, crown, dense reef full of fish)",
  w09: "Blue Ribbon Eel (long flowing blue and yellow ribbon curves)",
  w07: "Arothron Puffer (yellow body with black polka dots, coral branches)",
  w01: "Pink Mermaid colour series (monochrome pink background, flowing line-art hair, orange fish swimming through the hair)"
};
const ALLOW = [/^https:\/\/cdn\.jsdelivr\.net\/gh\/dlruddus013-gif\//, /^https:\/\/d8j0ntlcm91z4\.cloudfront\.net\//];
const hits = new Map(); // 인스턴스별 간단 제한

async function toDataUrl(url) {
  const r = await fetch(url); if (!r.ok) throw new Error("image fetch " + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  const ct = r.headers.get("content-type") || "image/jpeg";
  return `data:${ct};base64,${b.toString("base64")}`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0] || "x";
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= 6) return res.status(429).json({ error: "잠시 후 다시 시도해 주세요 (시간당 6회)" });
  list.push(now); hits.set(ip, list);

  try {
    const { image, imageUrl, motif = "w30" } = req.body || {};
    let photo = image;
    if (!photo && imageUrl) {
      if (!ALLOW.some(rx => rx.test(imageUrl))) return res.status(400).json({ error: "허용되지 않은 이미지 주소" });
      photo = await toDataUrl(imageUrl);
    }
    if (!photo || !/^data:image\/(jpeg|png|webp);base64,/.test(photo) || photo.length > 3_500_000)
      return res.status(400).json({ error: "사진을 다시 올려 주세요 (jpg/png, 3MB 이하)" });
    const key = FISH[motif] ? motif : "w30";
    const refs = await Promise.all([toDataUrl(IMG + key + ".jpg"), toDataUrl(IMG + (key === "w21" ? "w30" : "w21") + ".jpg")]);

    const prompt =
`Repaint the person from IMAGE 1 as a mermaid in a brand-new square acrylic painting, in exactly the same artistic style as IMAGE 2 and IMAGE 3 (paintings by Korean artist Lee Kisung).
Style rules taken from the reference paintings: flat opaque acrylic colour areas, clean confident dark outlines, simplified stylised eyes exactly like the references (the artist's signature simplified eye shape), graphic decorative patterns, stylised curling waves, many small reef fish drawn in the same flat illustrated way, a square composition with a white canvas margin around the painted area, hand-painted canvas texture.
The mermaid's tail, colours and surrounding pattern are inspired by this real reef fish: ${FISH[key]}.
Keep the person recognisable: same face shape, hairstyle, hair colour, skin tone and expression, translated into the artist's simplified illustrated face. Tasteful, family-friendly, fully clothed upper body (seashell or fabric top). No text, no letters, no signature, no watermark. Output one 1:1 image.`;

    const token = req.headers["x-vercel-oidc-token"] || process.env.VERCEL_OIDC_TOKEN || process.env.AI_GATEWAY_API_KEY;
    if (!token) return res.status(500).json({ error: "AI 게이트웨이 인증 없음" });
    const r = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-3.1-flash-image",
        modalities: ["text", "image"],
        messages: [{ role: "user", content: [
          { type: "text", text: "IMAGE 1 (the person's photo):" }, { type: "image_url", image_url: { url: photo } },
          { type: "text", text: "IMAGE 2 (style reference painting):" }, { type: "image_url", image_url: { url: refs[0] } },
          { type: "text", text: "IMAGE 3 (style reference painting):" }, { type: "image_url", image_url: { url: refs[1] } },
          { type: "text", text: prompt }
        ]}]
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("gateway", r.status, JSON.stringify(j).slice(0,500)); return res.status(502).json({ error: "AI 변환 실패", detail: String(j?.error?.message || j?.error?.type || r.status).slice(0,200) }); }
    const m = j?.choices?.[0]?.message || {};
    let out = m.images?.[0]?.image_url?.url || m.images?.[0]?.url;
    if (!out && Array.isArray(m.content)) { const p = m.content.find(c => c.type === "image_url" || c.image_url); out = p?.image_url?.url; }
    if (!out) return res.status(502).json({ error: "이미지가 생성되지 않았어요. 다른 사진으로 시도해 주세요.", detail: (typeof m.content === "string" ? m.content : "").slice(0, 200) });
    return res.status(200).json({ image: out, motif: key });
  } catch (e) {
    return res.status(500).json({ error: "변환 중 오류", detail: String(e.message || e) });
  }
}
export const config = { api: { bodyParser: { sizeLimit: "4mb" } }, maxDuration: 60 };
