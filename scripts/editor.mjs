// Product-fit triage for Search Console topics, and a second-model editor + ordinary-reader
// review before a page may publish (method adapted from tipsai/product-seo, MIT; same gate as STE).
const PRODUCT = "Hidy Vault: an iPhone app that is an encrypted vault for private photos, videos, documents and notes. People use it to hide or lock files from anyone else who sees the phone, keep separate hidden vaults, disguise the app icon, remove location and metadata, share privately and keep encrypted backups. Topics about photo location or EXIF, worries about private or sensitive files, cloud or backup privacy of photos, shared albums or family members seeing photos, and losing a vault password are a fit. It is not a photo editor, web browser, or AirDrop or general iPhone settings helper.";

// ai_feel only blocks the worst: on this reviewer honest drafts score 6-9.
export const LIMITS = { ai_feel: 8, usefulness: 7, accuracy: 9 };

async function chat(model, prompt, extra = {}, attempt = 1) {
  try {
    const r = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(420000),
      headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, max_tokens: model === "deepseek-reasoner" ? 32000 : 8000, messages: [{ role: "user", content: prompt }], ...extra }),
    });
    if (!r.ok) throw new Error(`${model} HTTP ${r.status}`);
    const c = (await r.json()).choices[0];
    const t = c.message.content || "";
    if (!t.includes("}")) throw new Error(`${model}: empty answer (finish ${c.finish_reason})`);
    return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  } catch (e) {
    if (attempt < 3) return new Promise((ok) => setTimeout(ok, 15000 * attempt)).then(() => chat(model, prompt, extra, attempt + 1));
    throw e;
  }
}

/** Which of these search queries is the product a natural answer to? */
export async function fitting(queries) {
  if (!queries.length) return new Set();
  const out = await chat("deepseek-chat", `PRODUCT: ${PRODUCT}\n\nSEARCH TOPICS:\n${queries.map((q, i) => `${i}: ${q}`).join("\n")}\n\nFor each topic: would a person searching it have a problem that this product itself solves or directly helps with, so that offering the product on the page is a natural answer? Merely sharing the broad subject is not enough. Answer JSON: {"yes":[numbers of the topics where the answer is yes]}`, { temperature: 0, response_format: { type: "json_object" } });
  if (!Array.isArray(out.yes)) throw new Error("fit: unexpected model answer");
  return new Set(queries.filter((_, i) => out.yes.includes(i)));
}

export async function editorReview(page, query, facts) {
  const m = page.meta;
  const r = await chat("deepseek-reasoner", `You are a strict editor and, separately, an ordinary reader. Do not rewrite. Return only JSON.

SEARCH QUERY the page is written for: ${query}
ALLOWED FACTS (the only allowed claims about Hidy Vault and about iOS):
${facts}

Scores are whole numbers 1-10.
- ai_feel: 10 is obviously machine written, 1 reads like a competent human who knows iPhones. Be strict.
- usefulness: would an iPhone owner who searched the query get a complete, concrete, honest answer?
- accuracy: 10 means no claim about Hidy or iOS goes beyond ALLOWED FACTS.
- answers_fast: true only if the lead and first paragraph already answer the query.

JSON: {"ai_feel":0,"usefulness":0,"accuracy":0,"answers_fast":false,"fact_problems":[{"quote":"","problem":""}],"ai_tells":["quoted sentence"],"missing":["what the reader still lacks"],"reader":"as the searcher: where would you close the page and why, in one or two sentences"}
At most 6 items per list. fact_problems lists only claims that go beyond ALLOWED FACTS or look invented; never list an item you consider fine.

TITLE: ${m.title}
DESCRIPTION: ${m.description}
H1: ${m.h1}
LEAD: ${m.lead}
QUICK ANSWERS: ${JSON.stringify(m.quick || [])}
BODY HTML:
${page.body}
FAQ: ${JSON.stringify(m.faq || [])}`);
  if (![r.ai_feel, r.usefulness, r.accuracy].every(Number.isFinite)) throw new Error("editor: unexpected model answer");
  return r;
}

export const passes = (r) =>
  r.ai_feel <= LIMITS.ai_feel && r.usefulness >= LIMITS.usefulness && r.accuracy >= LIMITS.accuracy && r.answers_fast && !r.fact_problems?.length;

export const summary = (r) =>
  `ai_feel ${r.ai_feel}, usefulness ${r.usefulness}, accuracy ${r.accuracy}, answers_fast ${r.answers_fast}, fact problems ${r.fact_problems?.length || 0}`;

export const revise = (page, query, r, facts) =>
  chat("deepseek-chat", `Revise this page for the search query "${query}". Fix every editor finding. Delete any claim ALLOWED FACTS do not support; never add a fact, number, feature, step or experience that is not there. Never say the same thing twice. Keep the {{app}} placeholder once, keep links and sources, keep valid HTML, keep the body at 550 words or more.
ALLOWED FACTS:
${facts}
EDITOR FINDINGS:
${JSON.stringify({ fact_problems: r.fact_problems, ai_tells: r.ai_tells, missing: r.missing, reader: r.reader })}
Return only the full JSON in the same shape {"section","slug","meta","body","link_from"}.
PAGE JSON:
${JSON.stringify(page)}`, { response_format: { type: "json_object" } });
