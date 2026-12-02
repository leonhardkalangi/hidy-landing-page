// Image compressor. Runs entirely in the browser: the file is decoded to a canvas
// and re-encoded as JPEG or WebP at the chosen quality. Nothing is uploaded.
(function () {
  const input = document.getElementById("ic-file");
  if (!input) return;
  const out = document.getElementById("ic-out");
  const status = document.getElementById("ic-status");
  const quality = document.getElementById("ic-quality");
  const qualityLabel = document.getElementById("ic-quality-label");
  const maxSide = document.getElementById("ic-max");
  const format = document.getElementById("ic-format");
  const sizes = document.getElementById("ic-sizes");
  const preview = document.getElementById("ic-preview");
  const save = document.getElementById("ic-save");
  let bitmap = null, original = null, url = null;

  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

  async function render() {
    if (!bitmap) return;
    qualityLabel.textContent = Math.round(quality.value * 100) + "%";
    const limit = Number(maxSide.value);
    const scale = limit > 0 ? Math.min(1, limit / Math.max(bitmap.width, bitmap.height)) : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (format.value === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise((r) => canvas.toBlob(r, format.value, Number(quality.value)));
    if (!blob) { status.textContent = "This browser can't save that format. Try JPEG."; return; }
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    preview.src = url;
    const saved = Math.round((1 - blob.size / original.size) * 100);
    sizes.textContent = `${kb(original.size)} → ${kb(blob.size)} (${w}×${h})` + (saved > 0 ? `, ${saved}% smaller` : ", not smaller: raise the compression or lower the size");
    const ext = format.value === "image/webp" ? "webp" : "jpg";
    save.href = url;
    save.download = original.name.replace(/\.[^.]+$/, "") + "-compressed." + ext;
    save.hidden = false;
    status.textContent = "Done. The photo stayed on your device.";
  }

  async function load(file) {
    if (!file) return;
    status.textContent = "Reading photo…";
    original = file;
    try { bitmap = await createImageBitmap(file); }
    catch (e) { status.textContent = "This browser can't open that file. Try a JPEG, PNG or WebP photo."; return; }
    out.hidden = false;
    render();
  }

  input.addEventListener("change", () => load(input.files[0]));
  [quality, maxSide, format].forEach((el) => el.addEventListener("input", render));
  const drop = document.getElementById("ic-drop");
  ["dragover", "dragenter"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => load(e.dataTransfer.files[0]));
})();
