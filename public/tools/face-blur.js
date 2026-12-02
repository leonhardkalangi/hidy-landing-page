// Face and detail blur. Runs entirely in the browser: the photo is drawn to a canvas,
// the boxes you drag are pixelated or filled, and a new JPEG is saved. Nothing is uploaded.
(function () {
  const input = document.getElementById("fb-file");
  if (!input) return;
  const $ = (id) => document.getElementById(id);
  const out = $("fb-out"), canvas = $("fb-canvas"), style = $("fb-style"), status = $("fb-status"), info = $("fb-info"), drop = $("fb-drop");
  const ctx = canvas.getContext("2d");
  let bitmap = null, name = "photo", boxes = [], drag = null;

  function cover(b) {
    const x = Math.floor(b.x), y = Math.floor(b.y), w = Math.ceil(b.w), h = Math.ceil(b.h);
    if (w < 2 || h < 2) return;
    if (style.value === "solid") { ctx.fillStyle = "#111"; ctx.fillRect(x, y, w, h); return; }
    // About 8 blocks across the longer side: coarse enough that features are gone.
    const block = Math.max(8, Math.ceil(Math.max(w, h) / 8));
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(w / block)); small.height = Math.max(1, Math.round(h / block));
    const s = small.getContext("2d");
    s.drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  }

  function render(outline) {
    if (!bitmap) return;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    boxes.forEach(cover);
    if (outline) {
      ctx.lineWidth = Math.max(2, canvas.width / 300); ctx.strokeStyle = "#3b82f6";
      ctx.strokeRect(outline.x, outline.y, outline.w, outline.h);
    }
    info.textContent = boxes.length ? boxes.length + (boxes.length === 1 ? " area covered." : " areas covered.") : "Drag across the photo to cover an area.";
  }

  async function load(file) {
    if (!file) return;
    status.textContent = "";
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      out.hidden = false; status.textContent = "This browser can't read that file. Try a JPEG or PNG."; return;
    }
    // Keep very large photos within what phone browsers can hold in one canvas.
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    name = file.name.replace(/\.[^.]+$/, "") || "photo";
    boxes = []; out.hidden = false; render();
  }

  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(canvas.width, (e.clientX - r.left) * canvas.width / r.width)), y: Math.max(0, Math.min(canvas.height, (e.clientY - r.top) * canvas.height / r.height)) };
  };
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

  canvas.addEventListener("pointerdown", (e) => { if (!bitmap) return; canvas.setPointerCapture(e.pointerId); drag = point(e); });
  canvas.addEventListener("pointermove", (e) => { if (drag) render(rect(drag, point(e))); });
  canvas.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const b = rect(drag, point(e)); drag = null;
    if (b.w > 4 && b.h > 4) boxes.push(b);
    render();
  });
  canvas.addEventListener("pointercancel", () => { drag = null; render(); });

  input.addEventListener("change", () => load(input.files[0]));
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => load(e.dataTransfer.files[0]));
  style.addEventListener("change", () => render());
  $("fb-undo").addEventListener("click", () => { boxes.pop(); render(); });
  $("fb-clear").addEventListener("click", () => { boxes = []; render(); });
  $("fb-save").addEventListener("click", () => {
    if (!bitmap) return;
    render();
    canvas.toBlob((blob) => {
      if (!blob) { status.textContent = "Couldn't save the copy."; return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name + "-blurred.jpg";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      status.textContent = boxes.length ? "Saved. Look over the copy before you share it." : "Saved, but no area was covered.";
    }, "image/jpeg", 0.92);
  });
})();
