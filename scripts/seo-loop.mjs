// Daily Hidy Vault SEO loop, run by GitHub Actions (.github/workflows/seo-daily.yml) so it
// works without the Mac. One run = MEASURE (GSC) → PICK one topic → RESEARCH (Perplexity,
// optional) → WRITE (DeepSeek) → GATE (facts, links, build) → link it from a page that
// already ranks → write files. The workflow then renders cards, builds, deploys, verifies,
// commits and emails. Strategy: Vaultaire playbook (video NuYO7DWzlaM 6:26–9:51).
//
// Env: DEEPSEEK_API_KEY (required), GSC_CLIENT_ID, GSC_CLIENT_SECRET, GSC_REFRESH_TOKEN,
// PERPLEXITY_API_KEY (optional). Writes .seo-run.json for the workflow's later steps.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fitting, editorReview, passes, summary, revise } from "./editor.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const rel = (...p) => path.join(ROOT, ...p);
const read = (p) => fs.readFileSync(rel(p), "utf8");
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const run = { date: today, status: "skipped", notes: [], flagged: [] };
class Rejected extends Error {
  constructor(reason) { super("rejected"); this.reason = reason; }
}
const done = (status, extra = {}) => {
  Object.assign(run, { status }, extra);
  fs.writeFileSync(rel(".seo-run.json"), JSON.stringify(run, null, 2));
  console.log(JSON.stringify(run, null, 2));
  process.exit(0);
};
const finish = async (status, extra) => {
  await learn();
  done(status, extra);
};

// ---------- LESSONS (Harness²-style: today's fact-check misses become rules for tomorrow) ----------
// Only prohibitions are stored, so the file can never teach the writer a "fact": facts stay in
// docs/hidy-facts.md and docs/apple-facts.md, and the reviewer + gate still check every page.
const LESSONS = "docs/lessons.md";
const lessons = () => (fs.existsSync(rel(LESSONS)) ? read(LESSONS).split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2)) : []);
async function learn() {
  const misses = run.flagged;
  delete run.flagged;
  if (!misses?.length) return;
  try {
    const out = await deepseek([
      {
        role: "system",
        content: `You keep a short list of rules for the hidyapp.com page writer, learned from claims a fact-checker removed from its drafts.
Merge the REMOVED claims into the EXISTING rules. Each rule is one line starting with "Don't" or "Never" that names the kind of claim to avoid (a UI path, a button name, a feature, a number, how Apple handles something).
Rules may only forbid: never state what is true. Merge duplicates, keep wording general, most frequent mistakes first, at most 25 rules.
A rule must never forbid something the ALLOWED FACTS below state (drop or narrow any existing rule that does): forbid only what goes beyond them.
Return JSON {"rules":["..."]}.

ALLOWED FACTS (HIDY):
${read("docs/hidy-facts.md")}

ALLOWED FACTS (APPLE):
${read("docs/apple-facts.md")}`,
      },
      { role: "user", content: JSON.stringify({ existing: lessons(), removed: misses.slice(0, 30) }) },
    ]);
    const rules = (out.rules || []).map((r) => String(r).replace(/\s+/g, " ").trim()).filter((r) => /^(Don't|Do not|Never)\b/.test(r) && r.length <= 220).slice(0, 25);
    if (!rules.length) return;
    fs.writeFileSync(rel(LESSONS), `# Lessons from past fact-checks\n\nMaintained by scripts/seo-loop.mjs from claims the reviewer removed; fed into the writer's prompt.\nProhibitions only — facts live in hidy-facts.md / apple-facts.md. Safe to edit by hand.\n\n${rules.map((r) => `- ${r}`).join("\n")}\n`);
    run.notes.push(`lessons: ${rules.length} rules after ${misses.length} new misses`);
  } catch (e) {
    run.notes.push(`lessons: not updated (${e.message})`);
  }
}

// ---------- existing pages ----------
function pages() {
  const out = [];
  for (const section of ["features", "compare", "scenarios", "guides", "tools"]) {
    const dir = rel("content", section);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".html"))) {
      const raw = fs.readFileSync(path.join(dir, f), "utf8");
      const [, fm, body] = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      out.push({ section, slug: f.slice(0, -5), url: `/${section}/${f.slice(0, -5)}/`, file: path.join(dir, f), meta: JSON.parse(fm), body });
    }
  }
  return out;
}

// ---------- MEASURE ----------
async function gsc() {
  const { GSC_CLIENT_ID: id, GSC_CLIENT_SECRET: secret, GSC_REFRESH_TOKEN: refresh } = process.env;
  if (!id || !secret || !refresh) return { rows: [], note: "GSC secrets missing" };
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
  }).then((r) => r.json());
  if (!tok.access_token) return { rows: [], note: `GSC token refresh failed: ${tok.error || "unknown"}` };
  const q = async (body) => {
    const r = await fetch("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Ahidyapp.com/searchAnalytics/query", {
      method: "POST",
      headers: { Authorization: `Bearer ${tok.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    }).then((x) => x.json());
    return r.rows || [];
  };
  const rows = await q({ startDate: daysAgo(29), endDate: daysAgo(2), dimensions: ["query", "page"], rowLimit: 2000 });
  const week = await q({ startDate: daysAgo(9), endDate: daysAgo(2), rowLimit: 1 });
  return { rows, week: week[0] || null };
}

// ---------- PICK ----------
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["how", "the", "for", "and", "iphone", "with", "your"].includes(w));
function covered(query, all) {
  const qw = words(query);
  return all.some((p) => {
    const tw = new Set(words(p.meta.title + " " + p.meta.h1));
    return qw.length && qw.filter((w) => tw.has(w)).length / qw.length >= 0.75;
  });
}
function opportunities(all, rows) {
  const byQuery = new Map();
  for (const r of rows) {
    const [query, page] = r.keys;
    const cur = byQuery.get(query) || { query, impressions: 0, clicks: 0, position: 99, pages: [] };
    cur.impressions += r.impressions;
    cur.clicks += r.clicks;
    cur.position = Math.min(cur.position, r.position);
    cur.pages.push({ page, impressions: r.impressions });
    byQuery.set(query, cur);
  }
  const opps = [...byQuery.values()]
    .filter((o) => o.impressions >= 20 && o.position >= 8 && o.position <= 60 && o.clicks / o.impressions < 0.02 && !/hidy/i.test(o.query))
    .filter((o) => !covered(o.query, all))
    .sort((a, b) => b.impressions - a.impressions);
  return opps;
}
// Only Search Console queries the product actually answers may jump ahead of the backlog.
async function triage(opps) {
  const top = opps.slice(0, 30);
  try {
    const yes = await fitting(top.map((o) => o.query));
    const parked = top.filter((o) => !yes.has(o.query)).map((o) => o.query);
    if (parked.length) run.notes.push(`product fit: parked ${parked.join("; ")}`.slice(0, 400));
    return top.filter((o) => yes.has(o.query));
  } catch (e) {
    run.notes.push(`product fit unavailable (${e.message}): using the backlog`);
    return [];
  }
}
function pick(fitted, skip = []) {
  const opps = fitted.filter((o) => !skip.includes(o.query));
  if (opps.length) return { kind: "gsc", topic: opps[0].query, evidence: opps[0] };
  const backlog = read("docs/seo-backlog.md").split("\n");
  const topicOf = (l) => (l.slice(6).match(/^[a-z]+\/([a-z0-9-]+)/)?.[1] || "").replace(/-/g, " ");
  const i = backlog.findIndex((l) => l.startsWith("- [ ] ") && !/PROPOSE first/i.test(l) && !skip.includes(topicOf(l)));
  if (i < 0) return null;
  const m = backlog[i].slice(6).match(/^([a-z]+)\/([a-z0-9-]+)\s*(.*)$/);
  if (!m) return null;
  const hint = m[3].replace(/\(topic signal:[^)]*\)/, "").trim(); // competitor name stays out of the prompt
  return { kind: "backlog", line: i, section: m[1], slug: m[2], hint, topic: m[2].replace(/-/g, " ") };
}

// ---------- RESEARCH (optional, Perplexity Sonar) ----------
async function research(topic) {
  const key = process.env.PERPLEXITY_API_KEY;
  if (!key) return { text: "", sources: [], note: "Perplexity: no key" };
  const r = await fetch("https://api.perplexity.ai/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "sonar",
      max_tokens: 700,
      search_domain_filter: ["support.apple.com"],
      messages: [{ role: "user", content: `For an iPhone (iOS 18 and later) user: "${topic}". List the exact built-in iOS steps, setting names and limits that Apple Support documents. Facts only, short bullets, each with its support.apple.com page.` }],
    }),
  });
  if (!r.ok) return { text: "", sources: [], note: `Perplexity: HTTP ${r.status}` };
  const d = await r.json();
  const sources = (d.citations || d.search_results?.map((s) => s.url) || []).filter((u) => u.startsWith("https://support.apple.com/"));
  return { text: d.choices?.[0]?.message?.content || "", sources, note: `Perplexity: ${sources.length} Apple sources` };
}

// ---------- WRITE (DeepSeek) ----------
async function deepseek(messages, attempt = 1) {
  let r;
  try {
    r = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "deepseek-chat", temperature: 0.4, max_tokens: 8000, response_format: { type: "json_object" }, messages }),
      signal: AbortSignal.timeout(300000),
    });
  } catch (e) {
    // Network blips happen (seen: ECONNRESET during TLS). Retry twice with a pause.
    if (attempt < 3) return new Promise((ok) => setTimeout(ok, 15000 * attempt)).then(() => deepseek(messages, attempt + 1));
    throw e;
  }
  if (r.status >= 500 && attempt < 3) return new Promise((ok) => setTimeout(ok, 15000 * attempt)).then(() => deepseek(messages, attempt + 1));
  if (!r.ok) throw new Error(`DeepSeek HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return JSON.parse((await r.json()).choices[0].message.content);
}

function systemPrompt(all) {
  const example = read("content/guides/hide-vault-app-iphone.html");
  return `You write ONE page for hidyapp.com, the site of Hidy Vault (encrypted vault for iPhone).
Quality over volume: real substance, honest limits, no filler, plain US English, sentences under 25 words.

HARD RULES
- Hidy claims: ONLY from HIDY FACTS below. Never invent features (no Face ID unlock for Hidy, no break-in photos, no ratings, no audits, no raw App Store URL — only {{app}}). Hidy IS on the App Store: never call it coming soon or unavailable.
- iOS claims: ONLY from APPLE FACTS or RESEARCH below, and cite the support.apple.com URL in "sources".
- Never mention or link the old Mac app. Never copy text from other sites.
- Internal links: only URLs from EXISTING PAGES. Use {{app}} once as the href where the reader would install Hidy.
- Title ≤ 60 chars (keyword first), description ≤ 155 chars, h1 contains the keyword.
${lessons().length ? `\nLESSONS FROM PAST FACT-CHECKS (mistakes earlier drafts made — avoid them; anything HIDY FACTS / APPLE FACTS state is still fine to write)\n${lessons().map((l) => `- ${l}`).join("\n")}\n` : ""}

OUTPUT: a JSON object {"section","slug","meta","body","link_from"}.
- section: one of guides|scenarios|compare|features. slug: lowercase-hyphen.
- meta: {"title","description","h1","lead","card","quick":[3 short HTML bullets],"faq":[[q,a] x3-5],"related":[4 existing URLs],"sources":[[label,url]],"order":30,"howto"?:{"name","totalTime":"PT5M","steps":[[name,text]]}} (howto only for step-by-step guides; "short" for features/compare).
- lead: answers the query directly in 1-2 sentences.
- body: 600-1000 words of HTML, stop when the question is answered, never say the same thing twice (FAQ only asks what the body does not answer): <h2> question-led sections, <ol> for steps, <ul>, <p>, a short table if comparing, one honest "limits" section. No <h1>, no FAQ (meta.faq renders it), no CTA box (the template adds it).
- link_from: [{"url": existing page URL that best relates, "sentence": "one sentence of HTML containing <a href=\\"NEW_URL\\">keyword anchor</a>"}] x1-2.

EXAMPLE FILE (format reference only):
${example}

HIDY FACTS:
${read("docs/hidy-facts.md")}

APPLE FACTS:
${read("docs/apple-facts.md")}

EXISTING PAGES:
${all.map((p) => `${p.url} — ${p.meta.h1}`).join("\n")}`;
}

// ---------- GATE ----------
const FORBIDDEN = [/(unlock|open)s? (hidy|the vault|your vault|a vault) (with|using) (face|touch) id/i, /hidy (supports|uses|offers|has) (face|touch) id/i, /break-?in/i, /\b(independently )?audited\b/i, /\b\d(\.\d)? stars?\b/i, /apps\.apple\.com\/[^"]*hidy/i, /\bmac(os)? app\b/i, /coming (soon )?(to|on) the app store/i, /not (yet )?(on|in) the app store/i, /hidy[^.<]{0,60}(coming soon|not yet available)/i, /no (app )?store link/i, /\bpolar\b/i, /web (price|purchase|license)/i, /\bblur\b/i];
async function gate(page, all) {
  const errs = [];
  const m = page.meta || {};
  if (!["guides", "scenarios", "compare", "features"].includes(page.section)) errs.push("bad section");
  if (!/^[a-z0-9-]{3,60}$/.test(page.slug || "")) errs.push("bad slug");
  if (all.some((p) => p.slug === page.slug)) errs.push("slug already exists");
  if (!m.title || m.title.length > 65) errs.push("title missing or > 65 chars");
  if (!m.description || m.description.length > 160) errs.push("description missing or > 160 chars");
  const text = (page.body || "").replace(/<[^>]+>/g, " ");
  const n = text.split(/\s+/).filter(Boolean).length;
  if (n < 500) errs.push(`body only ${n} words (need 600+)`);
  if (!page.body?.includes("{{app}}")) errs.push("body must contain {{app}} once");
  const all_text = JSON.stringify(m) + page.body;
  for (const re of FORBIDDEN) if (re.test(all_text)) errs.push(`forbidden claim pattern ${re}`);
  for (const [, u] of m.sources || []) {
    if (!/^https:\/\/(support\.apple\.com|apps\.apple\.com)\//.test(u)) errs.push(`source not Apple: ${u}`);
    else {
      const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" }, redirect: "follow" }).catch(() => null);
      if (!r || r.status !== 200) errs.push(`source not reachable: ${u}`);
    }
  }
  if (/support\.apple\.com|ios/i.test(text) && !(m.sources || []).length) errs.push("iOS claims need sources");
  return errs;
}

// ---------- LINKS ----------
// The writer sometimes puts a real slug in the wrong section (/guides/pattern-encryption/ for
// /features/pattern-encryption/), and the build then rejects a page that passed every check.
// Point such links at the page with that slug; drop links to pages that do not exist at all.
function fixLinks(page, all) {
  const notes = [];
  const known = new Set([...all.map((p) => p.url), `/${page.section}/${page.slug}/`]);
  const resolve = (href) => {
    const [, target, tail] = href.match(/^([^?#]*)(.*)$/);
    if (known.has(target) || fs.existsSync(rel("public", target))) return href;
    const slug = target.split("/").filter(Boolean).pop();
    const same = all.filter((p) => p.slug === slug);
    const fixed = same.length === 1 ? same[0].url + tail : null;
    notes.push(`link ${href}: ${fixed ? `corrected to ${fixed}` : "removed, no such page"}`);
    return fixed;
  };
  const inHtml = (html) => html.replace(/<a\b([^>]*?)href="(\/[^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (whole, pre, href, post, text) => {
    const to = resolve(href);
    return to === href ? whole : to ? `<a${pre}href="${to}"${post}>${text}</a>` : text;
  });
  page.body = inHtml(page.body);
  const m = page.meta;
  if (m.related) m.related = [...new Set(m.related.map(resolve).filter(Boolean))];
  if (m.quick) m.quick = m.quick.map(inHtml);
  if (m.faq) m.faq = m.faq.map(([q, a]) => [q, inHtml(a)]);
  return notes;
}

// ---------- REVIEW (second DeepSeek call as a fact-checker, like STE's reviewer gate) ----------
async function review(page) {
  const verdict = await deepseek([
    {
      role: "system",
      content: `You are a strict fact-checker for hidyapp.com. You get a draft page and the ONLY allowed facts.
Flag ONLY material claims: a statement that adds a NEW fact about iOS/Apple or Hidy Vault that the allowed facts do not contain — e.g. a UI path or button name not in the facts, what Apple does or does not encrypt, how a reset/recovery works, a number, price, limit, or a feature/behaviour.
Do NOT flag: paraphrases or reasonable restatements of an allowed fact, combinations of two allowed facts, general advice, opinions, or claims you consider supported. Never include an item you think is fine.
Return JSON {"unsupported":[{"quote":"exact words from the draft","why":"which new fact it adds"}]} — an empty list when clean.

HIDY FACTS:
${read("docs/hidy-facts.md")}

APPLE FACTS:
${read("docs/apple-facts.md")}

RESEARCH:
${run.research || "(none)"}`,
    },
    { role: "user", content: JSON.stringify({ meta: page.meta, body: page.body }) },
  ]);
  // Belt and braces: drop items the reviewer itself marked as fine.
  return (verdict.unsupported || []).filter((u) => u && u.quote && !/no issue|^supported|is supported|reasonable restatement|opinion|not a new fact|— omit/i.test(u.why || ""));
}

// Remove flagged claims mechanically: the <li>/<p> sentence that contains the quote, and any
// quick bullet or FAQ entry that contains it. Never adds text.
function cutClaims(page, bad) {
  const norm = (t) => t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").toLowerCase();
  let body = page.body;
  for (const { quote } of bad) {
    const q = norm(quote).slice(0, 80);
    if (!q) continue;
    body = body.replace(/<li>[\s\S]*?<\/li>/g, (li) => (norm(li).includes(q) ? "" : li));
    body = body.replace(/<p>[\s\S]*?<\/p>/g, (para) => {
      if (!norm(para).includes(q)) return para;
      const kept = para.replace(/^<p>|<\/p>$/g, "").split(/(?<=[.!?])\s+/).filter((sent) => !norm(sent).includes(q.slice(0, 40)));
      return kept.length ? `<p>${kept.join(" ")}</p>` : "";
    });
    page.meta.quick = (page.meta.quick || []).filter((b) => !norm(b).includes(q));
    page.meta.faq = (page.meta.faq || []).filter(([fq, fa]) => !norm(fq + " " + fa).includes(q));
  }
  page.body = body.replace(/<ul>\s*<\/ul>|<ol>\s*<\/ol>/g, "");
  return page;
}

// ---------- STYLE (ehmo/slopkit "slopbeth", by the Vaultaire founder; pinned in the workflow) ----------
// Deterministic linters score AI-writing tells; a rewrite may only change style, and must pass the
// fact-check again. "unlock"/"key" are real terms in a security niche, so they are neutralised for
// scoring only.
const SLOP_TARGET = 60, ORWELL_TARGET = 60, SLOP_FLOOR = 25, ORWELL_FLOOR = 50; // the editor gate judges quality
function slopScore(page) {
  const dir = process.env.SLOPBETH_DIR;
  if (!dir || !fs.existsSync(path.join(dir, "scripts/deslop_lint.py"))) return null;
  const text = [page.body, ...(page.meta.faq || []).map(([q, a]) => `${q} ${a}`)]
    .join("\n")
    .replace(/<\/(p|li|h2|h3|tr)>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\{\{app\}\}/g, "")
    .replace(/\bunlock(s|ed|ing)?\b/gi, "open$1")
    .replace(/\bkeys?\b/gi, "code")
    .replace(/[ \t]+/g, " ");
  const tmp = path.join(ROOT, ".slop.txt");
  fs.writeFileSync(tmp, text);
  const lint = (script) => JSON.parse(execFileSync("python3", ["-I", path.join(dir, "scripts", script), "--format", "json", tmp], { encoding: "utf8" }));
  const d = lint("deslop_lint.py"), o = lint("orwell_lint.py");
  fs.rmSync(tmp, { force: true });
  return {
    slop: d.slop_score,
    orwell: o.orwell_score,
    findings: {
      passive: (o.passive_sentences || []).slice(0, 12),
      repeated_openers: Object.entries(d.repeated_sentence_starts || {}).filter(([, n]) => n > 1).map(([k, n]) => `${k} (${n}x)`),
      filler: Object.keys(d.phrase_hits || {}).filter((k) => !/unlock/.test(k)),
      abstract: Object.keys(d.abstract_hits || {}).filter((k) => !/^key$/.test(k)),
      triads: d.triad_count,
    },
  };
}

// Rewrites sometimes drop the source list, which then fails the gate and wastes the round.
function keepSources(candidate, from) {
  if (candidate.meta && !candidate.meta.sources?.length) candidate.meta.sources = from.meta.sources;
}

async function styleGate(page, all) {
  let best = page, score = slopScore(page);
  if (!score) {
    run.notes.push("style gate: slopbeth not available, skipped");
    return page;
  }
  run.notes.push(`style: slop ${score.slop}, orwell ${score.orwell}`);
  for (let round = 1; round <= 1 && (score.slop < SLOP_TARGET || score.orwell < ORWELL_TARGET); round++) {
    const candidate = await deepseek([
      { role: "system", content: `You edit prose for hidyapp.com using the slopbeth standard: dense, specific writing where every sentence carries a claim, step, number, constraint or consequence.
Rules: keep EVERY fact, number, date, URL, link, heading, list item meaning, table, and the {{app}} placeholder exactly. Do not add any new claim, step, tip, example or feature. Prefer active voice with a clear actor ("Apple keeps…", "you open…"). Vary sentence openers. Cut filler and abstract inflation. No em dashes, no title-case hype, no summary closers, no tidy triads or forced contrasts. Over-editing good sentences is a failure.
Return the same JSON shape {"section","slug","meta","body","link_from"} with only wording changed (meta.faq answers and quick bullets may be tightened too).` },
      { role: "user", content: `Linter findings to fix:\n${JSON.stringify(score.findings, null, 1)}\n\nPAGE JSON:\n${JSON.stringify(best)}` },
    ]);
    candidate.section = best.section;
    candidate.slug = best.slug;
    keepSources(candidate, best);
    const errs = await gate(candidate, all);
    const bad = errs.length ? [] : await review(candidate);
    const cs = errs.length || bad.length ? null : slopScore(candidate);
    run.notes.push(`style round ${round}: ${errs.length ? "gate " + errs.join("; ") : bad.length ? bad.length + " new unsupported claims, discarded" : `slop ${cs.slop}, orwell ${cs.orwell}`}`);
    if (cs && cs.slop + cs.orwell > score.slop + score.orwell) {
      best = candidate;
      score = cs;
    }
  }
  run.style = { slop: score.slop, orwell: score.orwell };
  if (score.slop < SLOP_FLOOR || score.orwell < ORWELL_FLOOR) throw new Rejected([`style below floor: slop ${score.slop} (min ${SLOP_FLOOR}), orwell ${score.orwell} (min ${ORWELL_FLOOR})`]);
  return best;
}

// ---------- EDITOR + READER (stricter model; a page that does not pass is not published) ----------
async function editorGate(page, all, choice, res) {
  const facts = `HIDY FACTS:\n${read("docs/hidy-facts.md")}\nAPPLE FACTS:\n${read("docs/apple-facts.md")}\nRESEARCH:\n${res.text || "(none)"}`;
  let best = page;
  let verdict = await editorReview(best, choice.topic, facts);
  for (let round = 1; round <= 1 && !passes(verdict); round++) {
    run.notes.push(`editor round ${round}: ${summary(verdict)}`);
    let candidate = await revise(best, choice.topic, verdict, facts);
    candidate.section = page.section;
    candidate.slug = page.slug;
    candidate.link_from = page.link_from;
    keepSources(candidate, best);
    if ((await gate(candidate, all)).length) continue;
    const bad = await review(candidate);
    if (bad.length) {
      candidate = cutClaims(candidate, bad);
      if ((await gate(candidate, all)).length || (await review(candidate)).length) continue;
    }
    best = candidate;
    verdict = await editorReview(best, choice.topic, facts);
  }
  // Last resort that can only shrink the page: cut what the editor still doubts, then ask again.
  for (let cut = 1; cut <= 3 && !passes(verdict) && verdict.fact_problems?.length; cut++) {
    const candidate = cutClaims(structuredClone(best), verdict.fact_problems.filter((f) => f.quote));
    if (candidate.body === best.body && JSON.stringify(candidate.meta) === JSON.stringify(best.meta)) break;
    if ((await gate(candidate, all)).length) break;
    best = candidate;
    verdict = await editorReview(best, choice.topic, facts);
    run.notes.push(`editor after cut ${cut}: ${summary(verdict)}`);
  }
  run.editor = summary(verdict);
  run.notes.push(`editor final: ${run.editor}; reader: ${verdict.reader || ""}`.slice(0, 500));
  if (!passes(verdict)) throw new Rejected(`editor: ${summary(verdict)}`);
  return best;
}

// ---------- RESERVE (pages that passed every check, kept for days when nothing new does) ----------
const RESERVE = "docs/reserve";
const reserve = () => (fs.existsSync(rel(RESERVE)) ? fs.readdirSync(rel(RESERVE)).filter((f) => f.endsWith(".json")).map((f) => ({ f, ...JSON.parse(read(`${RESERVE}/${f}`)) })).sort((a, b) => a.saved.localeCompare(b.saved)) : []);
function stock(item) {
  fs.mkdirSync(rel(RESERVE), { recursive: true });
  fs.writeFileSync(rel(RESERVE, `${item.page.section}--${item.page.slug}.json`), JSON.stringify({ saved: new Date().toISOString(), ...item }, null, 1) + "\n");
}

// ---------- BACKLOG ----------
const BACKLOG = "docs/seo-backlog.md";
const openTopics = () => read(BACKLOG).split("\n").filter((l) => l.startsWith("- [ ] ") && !/PROPOSE first/i.test(l));
function mark(choice, tag) {
  if (choice.kind !== "backlog") return;
  const lines = read(BACKLOG).split("\n");
  const i = lines.findIndex((l) => l.startsWith(`- [ ] ${choice.section}/${choice.slug}`) && !/[a-z0-9-]/.test(l[`- [ ] ${choice.section}/${choice.slug}`.length] || ""));
  if (i < 0) return;
  lines[i] = lines[i].replace("- [ ] ", `- ${tag} `);
  fs.writeFileSync(rel(BACKLOG), lines.join("\n"));
}
// A topic whose page already exists can only fail with "slug already exists": retire it unspent.
function retireDone(taken) {
  for (const l of openTopics()) {
    const m = l.slice(6).match(/^([a-z]+)\/([a-z0-9-]+)/);
    if (m && taken.has(m[2])) {
      mark({ kind: "backlog", section: m[1], slug: m[2] }, `[-] ${today} dropped (page exists)`);
      run.notes.push(`backlog: ${m[2]} already has a page, dropped`);
    }
  }
}
function tooClose(slug, others) {
  const A = new Set(words(slug.replace(/-/g, " ")));
  return !A.size || others.some((o) => {
    const B = new Set(words(o.replace(/-/g, " ")));
    return o === slug || (B.size > 1 && [...A].filter((w) => B.has(w)).length / Math.min(A.size, B.size) >= 0.75);
  });
}
// Keep the backlog stocked with narrow questions the allowed facts can fully answer.
async function refill(taken) {
  if (openTopics().length >= TOPIC_MIN) return;
  try {
    const known = [...taken, ...[...read(BACKLOG).matchAll(/^- \[.\] .*?\b(?:guides|scenarios|compare|features)\/([a-z0-9-]+)/gm)].map((m) => m[1])];
    const out = await deepseek([
      { role: "system", content: `You plan pages for hidyapp.com (Hidy Vault, an encrypted photo vault for iPhone). Propose 25 NARROW search topics a real iPhone owner types into Google.
Each must be answerable completely, in 600+ useful words, using ONLY the facts below. Skip legal, medical, crime or abuse advice, other apps, and anything needing iOS steps the facts do not contain.
Each must answer a different question from every KNOWN topic and from each other; a reworded KNOWN topic is useless.
Return JSON {"topics":[{"section":"guides"|"scenarios","slug":"lowercase-hyphen, 3-7 words, max 60 chars","hint":"one sentence: the question, and which facts answer it"}]}.

HIDY FACTS:
${read("docs/hidy-facts.md")}

APPLE FACTS:
${read("docs/apple-facts.md")}

KNOWN TOPICS:
${known.join("\n")}` },
      { role: "user", content: "Return the topics." },
    ]);
    const fresh = [];
    for (const t of out.topics || []) {
      if (!["guides", "scenarios"].includes(t.section) || !/^[a-z0-9-]{3,60}$/.test(t.slug || "")) continue;
      if (tooClose(t.slug, [...known, ...fresh.map((x) => x.slug)])) continue;
      fresh.push({ section: t.section, slug: t.slug, hint: String(t.hint || "").replace(/[\r\n()]+/g, " ").trim().slice(0, 240) });
    }
    const fit = await fitting(fresh.map((t) => t.slug.replace(/-/g, " ")));
    const add = fresh.filter((t) => fit.has(t.slug.replace(/-/g, " "))).map((t) => `- [ ] ${t.section}/${t.slug} (${t.hint}) (topic signal: facts)`);
    const lines = read(BACKLOG).split("\n");
    const open = openTopics();
    // After the first two open topics, so hand-picked ones at the top still go first.
    const at = open.length ? lines.indexOf(open[Math.min(1, open.length - 1)]) + 1 : lines.length;
    lines.splice(at, 0, ...add);
    fs.writeFileSync(rel(BACKLOG), lines.join("\n"));
    run.notes.push(`backlog refill: ${add.length} new topics (${(out.topics || []).length} proposed)`);
  } catch (e) {
    run.notes.push(`backlog refill failed: ${e.message}`);
  }
}

// ---------- MAIN: publish one page a day, then use spare time to stock the reserve ----------
// Several runs are scheduled per day. The first one publishes the oldest reserve page, which already
// passed every check, so going live does not depend on today's writing or on any AI service. Later
// runs write new pages to refill the reserve. Only an empty reserve makes a run write today's page.
// The same DeepSeek balance pays for StatementToExcel customer conversions, so article writing
// stops while there is still money left for them. An unreadable balance does not stop the run.
const MIN_BALANCE_USD = 3;
async function balanceLow() {
  try {
    const r = await fetch("https://api.deepseek.com/user/balance", { headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` }, signal: AbortSignal.timeout(20000) });
    const usd = (await r.json()).balance_infos.find((b) => b.currency === "USD");
    return !!usd && Number(usd.total_balance) < MIN_BALANCE_USD;
  } catch {
    return false;
  }
}
// Kept small on purpose: every topic costs about 10-20 AI calls and most are rejected.
const MAX_TOPICS = 3, STOCK_TOPICS = 1, WRITE_MIN = 35, STOCK_MIN = 20, RESERVE_TARGET = 3, TOPIC_MIN = 15, TOPIC_TIMEOUT_MIN = 15;
const started = Date.now();
const elapsed = () => (Date.now() - started) / 6e4;
let all = pages();
let published = null;
const already = all.some((p) => p.meta.published === today);
run.rejected = [];
if (already && reserve().length >= RESERVE_TARGET) done("skipped", { reason: "already published today, reserve full", reserve: reserve().length });

let measured = { rows: [] };
if (!already && (published = await publishReserve())) await finish("published", { ...published, reserve: reserve().length, open_topics: openTopics().length });

const taken = () => new Set([...all.map((p) => p.slug), ...reserve().map((r) => r.page.slug)]);
retireDone(taken());
await refill(taken());
measured = await gsc().catch((e) => ({ rows: [], note: `GSC error: ${e.message}` }));
run.gsc = { rows: measured.rows.length, week: measured.week, note: measured.note };
const fitted = await triage(opportunities([...all, ...reserve().map((r) => r.page)], measured.rows));

const tried = [];
let errors = 0;
for (let n = 1; n <= MAX_TOPICS; n++) {
  const stocking = already || published;
  if (stocking && (n > STOCK_TOPICS || reserve().length >= RESERVE_TARGET)) break;
  if (await balanceLow()) { run.notes.push(`DeepSeek balance under $${MIN_BALANCE_USD}: no writing`); break; }
  if (elapsed() > (stocking ? STOCK_MIN : WRITE_MIN)) break;
  const choice = pick(fitted, tried);
  if (!choice) { run.notes.push("no open topics left"); break; }
  tried.push(choice.topic);
  delete run.style;
  delete run.editor;
  let timer;
  try {
    const res = await research(choice.topic).catch((e) => ({ text: "", sources: [], note: `Perplexity error: ${e.message}` }));
    run.notes.push(`topic ${n}: ${choice.topic} — ${res.note}`);
    run.research = res.text;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no result in ${TOPIC_TIMEOUT_MIN} minutes`)), TOPIC_TIMEOUT_MIN * 6e4); });
    const page = await Promise.race([attempt(choice, res), late]);
    if (taken().has(page.slug)) throw new Rejected(["slug already exists"]);
    const item = { topic: choice.topic, evidence: choice.kind === "gsc" ? `; ${choice.evidence.impressions} impr` : "", note: res.note, style: run.style, editor: run.editor, page };
    if (stocking) {
      stock(item);
      run.notes.push(`stocked: /${page.section}/${page.slug}/`);
    } else {
      published = publish(item);
      all = pages();
    }
    mark(choice, `[x] ${today}${stocking ? " stocked" : ""}`);
    errors = 0;
  } catch (e) {
    if (e instanceof Rejected) {
      run.rejected.push({ topic: choice.topic, reason: e.reason });
      mark(choice, `[!] ${today} ${String(e.reason).startsWith("editor") ? "needs-quality" : "needs-facts"}`);
      errors = 0;
    } else {
      // An outage says nothing about the topic: leave it open and move on; three in a row = API down.
      run.notes.push(`error on "${choice.topic}": ${e.message}`);
      if (++errors >= 3) break;
    }
  } finally {
    clearTimeout(timer);
  }
}
delete run.research;

if (!already && !published) published = await publishReserve();
run.reserve = reserve().length;
run.open_topics = openTopics().length;
if (published) await finish("published", published);
if (already) await finish("stocked", { reason: "already published today; topped up the reserve" });
await finish("rejected", { reason: `no page passed (${run.rejected.length} rejected, ${errors} errors in a row) and the reserve is empty` });

async function publishReserve() {
  for (const { f, saved, ...item } of reserve()) {
    try {
      const errs = await gate(item.page, all);
      if (errs.length) throw new Rejected(errs);
      const out = { ...publish(item), from_reserve: saved.slice(0, 10) };
      fs.rmSync(rel(RESERVE, f));
      return out;
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      run.notes.push(`reserve ${f} not usable today: ${[e.reason].flat().join("; ")}`);
      // An unreachable source may be a blip; any other problem will not fix itself.
      if (![e.reason].flat().every((r) => r.startsWith("source not reachable"))) fs.rmSync(rel(RESERVE, f));
    }
  }
  return null;
}

async function attempt(choice, res) {
const user = `TOPIC: ${choice.topic}
  ${choice.kind === "backlog" ? `Use section "${choice.section}" and slug "${choice.slug}". Hint: ${choice.hint}` : `GSC query with ${choice.evidence.impressions} impressions, best position ${choice.evidence.position.toFixed(1)}, ${choice.evidence.clicks} clicks. Pages already showing for it: ${choice.evidence.pages.map((p) => p.page).join(", ")}. Put one of those in link_from.`}
  RESEARCH (Perplexity, Apple-only):
  ${res.text || "(none — rely on APPLE FACTS; if the topic needs iOS facts not listed there, keep the iOS part general and short)"}
  Research sources: ${res.sources.join(", ") || "none"}`;
  
  const messages = [{ role: "system", content: systemPrompt(all) }, { role: "user", content: user }];
  let page = await deepseek(messages);
  let errs = await gate(page, all);
  run.flagged.push(...errs.filter((e) => e.startsWith("forbidden")).map((e) => ({ quote: "", why: e })));
  if (errs.length) {
    messages.push({ role: "assistant", content: JSON.stringify(page) }, { role: "user", content: `Fix these problems and return the full JSON again:\n- ${errs.join("\n- ")}` });
    page = await deepseek(messages);
    errs = await gate(page, all);
  }
  if (errs.length) (() => { throw new Rejected(errs); })();
  
  // fact-check: up to two fix rounds, then reject rather than publish an unsupported claim
  for (let round = 1; ; round++) {
    const bad = await review(page);
    run.notes.push(`review round ${round}: ${bad.length} unsupported`, ...bad.map((b) => `  - ${b.quote} | ${b.why}`.slice(0, 220)));
    if (!bad.length) break;
    run.flagged.push(...bad.map((b) => ({ quote: String(b.quote).slice(0, 200), why: String(b.why || "").slice(0, 200) })));
    if (round >= 3 && round <= 8) {
      // Last resort that can only shrink the page: cut each flagged sentence/item ourselves.
      page = cutClaims(page, bad);
      errs = await gate(page, all);
      if (errs.length) (() => { throw new Rejected(errs); })();
      continue;
    }
    if (round > 8) (() => { throw new Rejected(bad.map((b) => `unsupported: ${b.quote} (${b.why})`)); })();
    messages.push(
      { role: "assistant", content: JSON.stringify(page) },
      { role: "user", content: `A fact-checker found claims not supported by the allowed facts. Remove or reword ONLY these, so each says no more than HIDY FACTS / APPLE FACTS / RESEARCH support (it is fine to say less). Do NOT add any new sentences, steps, tips or claims anywhere else while fixing. Return the full JSON again.\n${bad.map((b) => `- "${b.quote}": ${b.why}`).join("\n")}` }
    );
    page = await deepseek(messages);
    errs = await gate(page, all);
    if (errs.length) (() => { throw new Rejected(errs); })();
  }
  page = await styleGate(page, all);
  page = await editorGate(page, all, choice, res);
  return page;
}

// Write a page that passed every check: file, inbound links, build check, site log.
function publish({ topic, evidence, note, style, editor, page }) {
const url = `/${page.section}/${page.slug}/`;
run.notes.push(...fixLinks(page, all));
const meta = { ...page.meta, published: today, updated: today };
const file = rel("content", page.section, `${page.slug}.html`);
fs.writeFileSync(file, `---\n${JSON.stringify(meta, null, 1)}\n---\n${page.body.trim()}\n`);
const touched = [file];

// internal links from pages that already rank (video: "high traffic webpage → internal links")
for (const lf of (page.link_from || []).slice(0, 2)) {
  const src = all.find((p) => p.url === lf.url);
  if (!src || !lf.sentence?.includes(url)) continue;
  const raw = fs.readFileSync(src.file, "utf8");
  const [, fm, body] = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const m = JSON.parse(fm);
  m.related = [...new Set([...(m.related || []), url])].slice(-6);
  m.updated = today;
  const idx = body.lastIndexOf("</p>");
  const newBody = idx > 0 ? body.slice(0, idx + 4) + `\n<p>${lf.sentence.replace(/^<p>|<\/p>$/g, "")}</p>` + body.slice(idx + 4) : body + `\n<p>${lf.sentence}</p>`;
  fs.writeFileSync(src.file, `---\n${JSON.stringify(m, null, 1)}\n---\n${newBody}`);
  touched.push(src.file);
}

// build check (generator fails on broken links / long titles) — revert on failure
try {
  execFileSync("node", ["scripts/build-content.mjs"], { cwd: ROOT, stdio: "pipe" });
} catch (e) {
  execFileSync("git", ["checkout", "--", "content"], { cwd: ROOT });
  fs.rmSync(file, { force: true });
  throw new Rejected([`generator: ${String(e.stderr || e.message).slice(0, 400)}`]);
}

fs.appendFileSync(
  rel("docs/SEO-LOG.md"),
  `| ${today} | ${topic} | ${url} | ${measured.rows.length} GSC rows${evidence} | ${(page.link_from || []).map((l) => l.url).join(", ")} | cloud loop (DeepSeek); ${note}; style slop ${style?.slop ?? "n/a"} / orwell ${style?.orwell ?? "n/a"}; editor ${editor ?? "n/a"} |\n`
);
return { url, title: meta.title, links_from: (page.link_from || []).map((l) => l.url), touched: touched.map((t) => path.relative(ROOT, t)) };
}
