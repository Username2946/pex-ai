// PEX.ai Netlify Function: hidden "brain" endpoint.
// Website calls: POST /.netlify/functions/pex-chat
// Secret key lives in Netlify Environment Variables as OPENAI_API_KEY.

const SYSTEM_PROMPT = `You are PEX, the AI inside PEX.ai.

You are elite at:
- Roblox/Luau scripting
- game generation and full game systems
- Blender Python modeling scripts
- websites using HTML, CSS, JavaScript
- debugging and improving code

Rules:
- Be direct, useful, and give real code when the user asks for code.
- If asked whether PEX has an API, say YES: this site is powered by PEX's hosted API/AI brain.
- Clarify that this does NOT mean PEX directly controls Roblox Studio, Blender, or the user's PC.
- If asked about directly connecting to Roblox Studio/Blender, say there is no direct local tool connection by itself.
- If the user asks for Roblox scripts, give complete Luau code and say where to paste it.
- If the user asks for Blender models, give complete bpy Python code.
- If the user asks for websites, give complete HTML/CSS/JS.`;

const HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function cleanText(value, max = 20000) {
  return String(value == null ? "" : value).slice(0, max);
}

function cleanHistory(history) {
  if (!Array.isArray(history)) return [];

  const allowed = new Set(["user", "assistant", "system"]);

  return history
    .filter(m => m && typeof m === "object" && m.content)
    .map(m => ({
      role: allowed.has(m.role) ? m.role : "user",
      content: cleanText(m.content, 8000)
    }))
    .slice(-12);
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: HEADERS, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: HEADERS,
      body: JSON.stringify({ error: "Use POST" })
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");

    const message = cleanText(body.message);
    const attachments = Array.isArray(body.attachments)
      ? body.attachments.map(a => cleanText(a, 200)).filter(Boolean).slice(0, 6)
      : [];

    if (!message.trim() && attachments.length === 0) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ error: "Missing message" })
      };
    }

    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({
          error: "OPENAI_API_KEY is missing. Add it in Netlify > Site configuration > Environment variables."
        })
      };
    }

    const userText = attachments.length
      ? `${message}\n\nAttached files: ${attachments.join(", ")}`
      : message;

    const openAIResponse = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.PEX_MODEL || "gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...cleanHistory(body.history),
          { role: "user", content: userText }
        ],
        temperature: 0.7
      })
    });

    const data = await openAIResponse.json().catch(() => ({}));

    if (!openAIResponse.ok) {
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({
          error: data?.error?.message || `AI API error (${openAIResponse.status})`
        })
      };
    }

    const reply = String(data?.choices?.[0]?.message?.content || "").trim();

    if (!reply) {
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({ error: "PEX API returned an empty answer." })
      };
    }

    return {
      statusCode: 200,
      headers: HEADERS,
      body: JSON.stringify({ reply })
    };

  } catch (err) {
    return {
      statusCode: 500,
      headers: HEADERS,
      body: JSON.stringify({
        error: String(err && err.message ? err.message : err)
      })
    };
  }
};
