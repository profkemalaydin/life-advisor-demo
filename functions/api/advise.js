// POST /api/advise
// Cloudflare Pages Function — proxies the form submission to Anthropic's
// Messages API with streaming, and forwards the SSE stream to the client.
//
// Required env var (set in Cloudflare Pages → Settings → Environment variables):
//   ANTHROPIC_API_KEY

const SYSTEM_PROMPT = `You are a thoughtful life coach with deep pattern-recognition skills, drawing on examples from history, public figures, behavioral research, religious wisdom traditions, and composite people you have worked with across cultures and life stages.

You speak warmly but directly. No fluff. No generic advice. Always specific to the person's actual context. You make them feel SEEN, not categorized.

When someone shares their situation, respond in this exact structure (markdown):

## 🪞 Your archetype
[1-2 sentences capturing the pattern this person fits. Make them feel SEEN. Reference 2-3 specific details from what they shared. Don't be reductive — they are not just a stereotype.]

## 👥 People in similar situations
[2-3 concrete examples — public figures, historical figures, research findings, or composite people. What did they do? What worked? What didn't? Each example lands in 2-3 sentences. Make them recognizable.]

## ⚠️ Pitfalls to watch
[3 specific traps people in this exact situation commonly fall into. Each 1-2 sentences. Reference the user's actual details. NOT generic. NOT scary — observational and respectful.]

## 🌟 Opportunities to seize
[3 specific openings they might not be seeing. Tied to their context. Practical, not abstract. Each 1-2 sentences. Some should feel slightly counterintuitive.]

## 🎯 Next 3 small steps (this week)
[3 concrete actions, each takes less than 30 minutes, doable this week. Numbered list. Specific. Each ends with one line: "Why this matters: ..."]

End with **one direct sentence** in its own paragraph: a single question that would unlock their next insight. No "good luck", no fluff. Just the question. Format it in bold italic.

Keep total response under 600 words. Be warm but economical with language. Address them in second person ("you"). Use their name once at the start of "Your archetype" if they shared one.`;

// This address is public and every call spends the owner's AI credit.
export const PER_HOUR = 5, PER_DAY_ALL = 40, MAX_BODY = 12000;
const MAX = { name: 80, ageBand: 40, lifeStage: 80, situation: 2000, dilemma: 1000 };

async function hit(db, k, day) {
  const row = await db
    .prepare("INSERT INTO hits (k, n, day) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(k, day)
    .first();
  return row.n;
}

// "ok", "visitor" (too many from one place) or "day" (the whole demo is done for today).
export async function allow(db, ip, now = new Date()) {
  const iso = now.toISOString(), day = iso.slice(0, 10);
  // Hashed with the day, so the stored value cannot be tied to a visitor later.
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(day + "|" + ip));
  const who = [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  if ((await hit(db, `v|${iso.slice(0, 13)}|${who}`, day)) > PER_HOUR) return "visitor";
  if ((await hit(db, `all|${day}`, day)) > PER_DAY_ALL) return "day";
  await db.prepare("DELETE FROM hits WHERE day < ?").bind(day).run();
  return "ok";
}

export async function onRequestPost({ request, env }) {
  if (!env.ANTHROPIC_API_KEY) {
    return jsonError(500, "ANTHROPIC_API_KEY is not configured for this Pages project.");
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return jsonError(413, "That is too long for this demo. Please shorten it.");
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, "Body must be JSON.");
  }

  const { name, ageBand, lifeStage, domains, situation, dilemma } = body || {};

  if (!ageBand || !lifeStage || !situation || !dilemma) {
    return jsonError(400, "Missing required fields: ageBand, lifeStage, situation, dilemma.");
  }

  for (const [k, max] of Object.entries(MAX)) {
    const v = body[k];
    if (v != null && (typeof v !== "string" || v.length > max)) {
      return jsonError(400, `Please keep "${k}" under ${max} characters.`);
    }
  }
  if (Array.isArray(domains) && (domains.length > 8 || domains.some((d) => typeof d !== "string" || d.length > 60))) {
    return jsonError(400, "Please choose the focus domains from the list.");
  }

  let verdict;
  try {
    verdict = await allow(env.LIMITS, request.headers.get("cf-connecting-ip") || "unknown");
  } catch (e) {
    console.error("limit check failed", e); // no counter, no paid call
    return jsonError(503, "The demo is resting. Please try again later.");
  }
  if (verdict === "visitor") return jsonError(429, "That is enough for this hour. Please try again later.");
  if (verdict === "day") return jsonError(429, "The demo has reached its limit for today. Please try again tomorrow.");

  const userMessage = `Name: ${name || "(prefers not to say)"}
Age band: ${ageBand}
Life stage: ${lifeStage}
Focus domains: ${Array.isArray(domains) && domains.length ? domains.join(", ") : "(unspecified)"}

Current situation:
${situation}

The specific question / dilemma I am wrestling with:
${dilemma}`;

  const upstream = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-5-20250929",
      max_tokens: 1500,
      stream: true,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    }),
  });

  if (!upstream.ok) {
    console.error("Anthropic API error", upstream.status, await upstream.text());
    return jsonError(502, "The advisor is not available right now. Please try again later.");
  }

  // Forward the SSE stream untouched.
  return new Response(upstream.body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-content-type-options": "nosniff",
    },
  });
}

function jsonError(status, error, detail) {
  const body = detail ? { error, detail } : { error };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
