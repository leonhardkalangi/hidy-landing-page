// Daily "did the article go up?" email, in Indonesian, from .seo-run.json. Says NAIK only when the
// workflow saw the page live. Env: VERIFIED (outcome of the "Verify live" step), JOB_STATUS,
// RUN_URL, MAIL_FROM, RESEND_API_KEY. DRY=1 prints instead of sending.
import fs from "node:fs";

const { VERIFIED, JOB_STATUS, RUN_URL, MAIL_FROM, RESEND_API_KEY, DRY } = process.env;
let r = { status: "failed" };
try { r = JSON.parse(fs.readFileSync(".seo-run.json", "utf8")); } catch { /* the loop crashed before writing a result */ }
const up = r.status === "published" && VERIFIED === "success";
const day = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

const why = (x) => {
  const t = [x].flat().join("; ");
  const m = t.match(/^editor: ai_feel (\d+), usefulness (\d+), accuracy (\d+), .*fact problems (\d+)/);
  if (!m) return /^unsupported|forbidden/.test(t) ? "ada klaim yang tidak didukung fakta" : /source/.test(t) ? "masalah sumber Apple" : /style below/.test(t) ? "gaya tulisan di bawah standar" : t.slice(0, 160);
  const [ai, useful, acc, facts] = m.slice(1).map(Number);
  return [facts && `${facts} masalah fakta`, ai > 8 && "terlalu terasa AI", useful < 7 && "kurang berguna", acc < 9 && "kurang akurat"].filter(Boolean).join(", ") || t;
};

const lines = [];
if (up) {
  lines.push(`Artikel Hidy hari ini SUDAH NAIK dan halamannya bisa dibuka.`, "", r.title || "", `https://hidyapp.com${r.url}`);
  if (r.from_reserve) lines.push("", `Artikel ini diambil dari cadangan (ditulis ${r.from_reserve}), karena tidak ada artikel baru yang lolos hari ini.`);
  if (JOB_STATUS !== "success") lines.push("", "Catatan: artikelnya sudah tayang, tapi ada langkah sesudahnya yang gagal. Cek detail di bawah.");
} else {
  lines.push("Artikel Hidy hari ini BELUM NAIK.", "");
  if (r.status === "published") lines.push(`Penyebab: artikel "${r.title}" sudah lolos, tapi gagal dipasang atau belum bisa dibuka di https://hidyapp.com${r.url}`);
  else if (r.rejected?.length) lines.push("Penyebab: semua topik gagal pemeriksaan dan cadangan kosong.", ...r.rejected.map((x) => `- ${x.topic}: ${why(x.reason)}`));
  else lines.push("Penyebab: mesin berhenti karena error (bukan soal kualitas artikel).");
  lines.push("", "Kamu tidak perlu melakukan apa-apa dulu: mesin akan mencoba lagi otomatis dan mengirim email baru.");
}
if (r.reserve !== undefined) lines.push("", `Cadangan siap terbit: ${r.reserve} artikel. Topik dalam antrean: ${r.open_topics}.`);
lines.push("", `Detail: ${RUN_URL}`);

const subject = `${up ? "✅ Artikel Hidy NAIK" : "❌ Artikel Hidy BELUM NAIK"} — ${day}`;
const text = lines.join("\n");
if (DRY) {
  console.log(`Subject: ${subject}\n\n${text}`);
} else {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: MAIL_FROM, to: ["leonhardkalangi@gmail.com"], subject, text }),
  });
  console.log(res.status, await res.text());
  if (!res.ok) process.exit(1);
}
