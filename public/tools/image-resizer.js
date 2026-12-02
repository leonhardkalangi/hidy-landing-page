// Image resizer. Runs entirely in the browser: the file is decoded to a canvas,
// scaled, and saved again. Nothing is uploaded.
(function () {
  const input = document.getElementById("ir-file");
  if (!input) return;
  const out = document.getElementById("ir-out");
  const status = document.getElementById("ir-status");
  const wEl = document.getElementById("ir-w"), hEl = document.getElementById("ir-h");
  const lock = document.getElementById("ir-lock");
  const preset = document.getElementById("ir-preset");
  const format = document.getElementById("ir-format");
  const info = document.getElementById("ir-info");
  const preview = document.getElementById("ir-preview");
  const save = document.getElementById("ir-save");
  let bitmap = null, file = null, url = null;

  async function render() {
    if (!bitmap) return;
    const w = Math.max(1, Math.min(8000, Math.round(Number(wEl.value)))), h = Math.max(1, Math.min(8000, Math.round(Number(hEl.value))));
    if (!w || !h) return;
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    if (format.value === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise((r) => canvas.toBlob(r, format.value, 0.92));
    if (!blob) { status.textContent = "This browser can't save that format. Try PNG or JPEG."; return; }
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    preview.src = url;
    info.textContent = `${bitmap.width}×${bitmap.height} → ${w}×${h} px, ${Math.max(1, Math.round(blob.size / 1024))} KB`;
    const ext = { "image/png": "png", "image/webp": "webp", "image/jpeg": "jpg" }[format.value];
    save.href = url; save.download = file.name.replace(/\.[^.]+$/, "") + `-${w}x${h}.` + ext; save.hidden = false;
    status.textContent = "Done. The photo stayed on your device.";
  }

  function fromWidth() { if (lock.checked && bitmap) hEl.value = Math.max(1, Math.round(wEl.value * bitmap.height / bitmap.width)); }
  function fromHeight() { if (lock.checked && bitmap) wEl.value = Math.max(1, Math.round(hEl.value * bitmap.width / bitmap.height)); }

  async function load(f) {
    if (!f) return;
    status.textContent = "Reading photo…";
    file = f;
    try { bitmap = await createImageBitmap(f); }
    catch (e) { status.textContent = "This browser can't open that file. Try a JPEG, PNG or WebP photo."; return; }
    wEl.value = bitmap.width; hEl.value = bitmap.height; out.hidden = false; render();
  }

  input.addEventListener("change", () => load(input.files[0]));
  wEl.addEventListener("input", () => { fromWidth(); render(); });
  hEl.addEventListener("input", () => { fromHeight(); render(); });
  format.addEventListener("input", render);
  preset.addEventListener("input", () => {
    const v = Number(preset.value); if (!v || !bitmap) return;
    wEl.value = v; lock.checked = true; fromWidth(); render();
  });
  const drop = document.getElementById("ir-drop");
  ["dragover", "dragenter"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => load(e.dataTransfer.files[0]));
})();
