"use strict";

(function initArtistPanel() {
  function qs(sel, ctx) {
    return (ctx || document).querySelector(sel);
  }
  function qsa(sel, ctx) {
    return Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  }
  function alertToast(type, msg) {
    try {
      console.log("[ArtistPanel]", type, msg);
    } catch (_) {}
    const container = qs("#artistPanelAlerts") || qs("#accountAlerts");
    if (!container) return;
    const level = type || "info";
    const text = (msg || "").trim();
    if (level === "danger") {
      const normalized = text.toLowerCase();
      if (!normalized || normalized === "network error") return;
    }
    container.innerHTML = "";
    if (level === "success") {
      const el = document.createElement("div");
      el.className = "artist-soft-toast artist-soft-toast-success";
      el.textContent = msg || "";
      container.appendChild(el);
      setTimeout(() => {
        if (el.parentNode === container) {
          container.removeChild(el);
        }
      }, 2500);
      return;
    }
    const el = document.createElement("div");
    el.className = "alert alert-" + level + " alert-dismissible fade show";
    el.setAttribute("role", "alert");
    el.textContent = msg || "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-close";
    btn.setAttribute("data-bs-dismiss", "alert");
    btn.setAttribute("aria-label", "Cerrar");
    el.appendChild(btn);
    container.appendChild(el);
  }

  // ---------- Acciones sobre obras ----------
  function errorMessage(err, fallback) {
    const d = err && err.response && err.response.data;
    return (
      (d && d.error && d.error.message) ||
      (d && d.message) ||
      (err && err.normalized && err.normalized.message) ||
      (err && err.message) ||
      fallback
    );
  }

  function errorCode(err) {
    const d = err && err.response && err.response.data;
    return (d && d.error && d.error.code) || "";
  }

  function patchAction(id, action) {
    const url = "/api/v1/artworks/" + encodeURIComponent(id) + "/" + action;
    if (window.api) return window.api.patch(url);
    return fetch(url, { method: "PATCH", credentials: "same-origin" }).then(
      (r) =>
        r.json().then((body) => {
          if (!r.ok) {
            const e = new Error((body && body.error && body.error.message) || body.message || "Error");
            e.response = { data: body };
            throw e;
          }
          return body;
        })
    );
  }

  function editUrl(id) {
    return "/artists/panel/artworks/new?artworkId=" + encodeURIComponent(id);
  }

  function runAction(id, action, okMsg, failMsg) {
    return patchAction(id, action)
      .then(() => {
        alertToast("success", okMsg);
        loadLists();
      })
      .catch((err) => {
        alertToast("warning", errorMessage(err, failMsg));
        // Si faltan datos para publicar, llevar al editor de la obra
        if (errorCode(err) === "MISSING_FIELDS") {
          setTimeout(() => { window.location.href = editUrl(id); }, 1200);
        }
      });
  }

  function makeButton(cls, text, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-sm " + cls;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }

  function makeBadge(cls, text) {
    const s = document.createElement("span");
    s.className = "badge " + cls;
    s.textContent = text;
    return s;
  }

  // ---------- Listas: No publicadas / Publicadas ----------
  function renderList(listEl, items, status) {
    if (!listEl) return;
    listEl.innerHTML = "";
    const countEl = qs(status === "published" ? "#countPublished" : "#countUnpublished");
    if (countEl) countEl.textContent = String((items || []).length);

    if (!Array.isArray(items) || items.length === 0) {
      const li = document.createElement("li");
      li.className = "list-group-item text-muted small";
      li.textContent =
        status === "published" ? "Aún no tienes obras publicadas." : "No tienes obras sin publicar.";
      listEl.appendChild(li);
      return;
    }

    items.forEach((a) => {
      const li = document.createElement("li");
      li.className = "list-group-item d-flex align-items-center justify-content-between gap-2 flex-wrap";

      const left = document.createElement("div");
      left.className = "d-flex align-items-center gap-2";
      if (a.imageUrl) {
        const img = document.createElement("img");
        img.src = a.imageUrl;
        img.alt = a.title || "obra";
        img.className = "rounded artist-panel-thumb";
        left.appendChild(img);
      }
      const title = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = a.title || "(Sin título)";
      title.appendChild(strong);
      if (a.technique) title.appendChild(document.createTextNode(" · " + a.technique));
      left.appendChild(title);

      const right = document.createElement("div");
      right.className = "d-flex align-items-center gap-2 flex-wrap";

      if (status === "unpublished") {
        right.appendChild(makeButton("btn-primary", "Publicar", () =>
          runAction(a._id, "publish", "Obra publicada.", "No se pudo publicar")));
        right.appendChild(makeButton("btn-outline-secondary", "Editar", () => {
          window.location.href = editUrl(a._id);
        }));
        right.appendChild(makeButton("btn-outline-danger", "Eliminar", () => trashArtwork(a._id, li)));
      } else {
        const cr = a.curationRequest || {};
        if (a.hiddenByAdmin) {
          right.appendChild(makeBadge("bg-secondary", "Oculta por la galería"));
        } else if (a.curated) {
          right.appendChild(makeBadge("bg-success", "Selección Ox"));
        } else if (cr.status === "pending") {
          right.appendChild(makeBadge("bg-warning text-dark", "Postulada a Selección Ox"));
        } else {
          right.appendChild(makeButton("btn-outline-primary", "Postular a Selección Ox", () =>
            runAction(a._id, "curation-request", "Tu obra fue postulada a Selección Ox.", "No se pudo postular")));
        }
        if (cr.status === "declined" && cr.note) {
          const note = document.createElement("div");
          note.className = "small text-muted mt-1";
          note.textContent = "Nota de la galería: " + cr.note;
          title.appendChild(note);
        }
        right.appendChild(makeButton("btn-outline-secondary", "Editar", () => {
          window.location.href = editUrl(a._id);
        }));
        right.appendChild(makeButton("btn-outline-secondary", "Despublicar", () =>
          runAction(a._id, "unpublish", "La obra ya no está publicada.", "No se pudo despublicar")));
      }

      li.appendChild(left);
      li.appendChild(right);
      listEl.appendChild(li);
    });
  }

  function fetchList(status) {
    const url = "/api/v1/artworks/status/" + encodeURIComponent(status);
    if (window.api) {
      return window.api
        .get(url, {
          headers: { Accept: "application/json" },
          withCredentials: true,
        })
        .then((res) => {
          const data = (res && res.data && res.data.data) || [];
          return Array.isArray(data) ? data : [];
        })
        .catch((err) => {
          console.error("[ArtistPanel] fetchList error (axios)", err);
          return [];
        });
    }
    return fetch(url, { credentials: "same-origin" })
      .then((r) => r.json())
      .then((res) => {
        const data = (res && res.data) || [];
        return Array.isArray(data) ? data : [];
      })
      .catch((err) => {
        console.error("[ArtistPanel] fetchList error (fetch)", err);
        return [];
      });
  }

  function trashArtwork(id, rowEl) {
    if (!confirm("¿Seguro que quieres eliminar esta obra?")) return;
    const url = "/api/v1/artworks/" + id + "/trash";
    const req = window.api
      ? window.api.patch(url)
      : fetch(url, { method: "PATCH", credentials: "same-origin" }).then((r) =>
          r.json()
        );
    req
      .then(() => {
        alertToast("success", "Obra enviada a la papelera.");
        if (rowEl && rowEl.parentNode) rowEl.parentNode.removeChild(rowEl);
      })
      .catch((err) => {
        const msg =
          (err &&
            err.response &&
            err.response.data &&
            err.response.data.message) ||
          err.message ||
          "No se pudo eliminar";
        alertToast("danger", msg);
      });
  }

  function loadLists() {
    Promise.all([fetchList("unpublished"), fetchList("published")]).then(
      ([unpublished, published]) => {
        renderList(qs("#artistUnpublishedList"), unpublished, "unpublished");
        renderList(qs("#artistPublishedList"), published, "published");
      }
    );
  }

  function hookReloadButtons() {
    qsa("[data-action='reload-lists']").forEach((btn) =>
      btn.addEventListener("click", loadLists)
    );
  }

  function hookCoverForm() {
    const form = qs("#artistPanelCoverForm");
    if (!form) return;
    const fileInput =
      qs("#artistCoverInput", form) ||
      qs("input[type=\"file\"][name=\"coverImage\"]", form);
    const submitBtn = document.querySelector(
      "button[form='artistPanelCoverForm'][type='submit']"
    );
    const errorEl = qs("#artistCoverError");
    const progressWrap = qs("#artistCoverProgressWrap");
    const progressBar = qs("#artistCoverProgressBar");
    const cropWrapper = qs("#artistCoverCropWrapper");
    const coverPreview = qs("#artistCoverPreview");
    const COVER_ASPECT_RATIO = 16 / 9;
    const TARGET_WIDTH = 1920;
    const TARGET_HEIGHT = Math.round(TARGET_WIDTH / COVER_ASPECT_RATIO);

    let cropper = null;
    let lastObjectUrl = null;

    function setError(msg) {
      if (!errorEl) return;
      errorEl.textContent = msg || "";
      errorEl.classList.toggle("d-none", !msg);
    }
    function setSubmitEnabled(enabled) {
      if (submitBtn) submitBtn.disabled = !enabled;
    }
    function resetProgress() {
      if (progressWrap) progressWrap.style.display = "none";
      if (progressBar) {
        progressBar.style.width = "0%";
        progressBar.setAttribute("aria-valuenow", "0");
      }
    }
    function showProgress(percent) {
      if (!progressWrap || !progressBar) return;
      progressWrap.style.display = "";
      const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
      progressBar.style.width = pct + "%";
      progressBar.setAttribute("aria-valuenow", String(pct));
    }
    function destroyCropper() {
      if (cropper) {
        try {
          cropper.destroy();
        } catch (_) {}
        cropper = null;
      }
      if (coverPreview) {
        coverPreview.removeAttribute("src");
        coverPreview.classList.add("d-none");
      }
      if (cropWrapper) cropWrapper.classList.add("d-none");
      if (lastObjectUrl) {
        try {
          URL.revokeObjectURL(lastObjectUrl);
        } catch (_) {}
        lastObjectUrl = null;
      }
    }

    function sendCover(fd) {
      const url = form.action || "/api/v1/users/me/cover-image";
      const http = window.api || window.axios;
      return http && http.post
        ? http.post(url, fd, {
            headers: { Accept: "application/json" },
            withCredentials: true,
            onUploadProgress: function (evt) {
              if (evt && evt.total) {
                const pct = Math.round((evt.loaded / evt.total) * 100);
                showProgress(pct);
              }
            },
          })
        : fetch(url, {
            method: "POST",
            body: fd,
            credentials: "same-origin",
          }).then((r) => r.json());
    }

    function generateCroppedBlob() {
      return new Promise((resolve, reject) => {
        if (!cropper) {
          reject(
            new Error("Selecciona una imagen y ajusta el recorte antes de continuar.")
          );
          return;
        }
        let canvas;
        try {
          canvas = cropper.getCroppedCanvas({
            width: TARGET_WIDTH,
            height: TARGET_HEIGHT,
            imageSmoothingEnabled: true,
            imageSmoothingQuality: "high",
            fillColor: "#ffffff",
          });
        } catch (err) {
          reject(err);
          return;
        }
        if (!canvas) {
          reject(new Error("No se pudo generar el recorte."));
          return;
        }
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("No se pudo exportar el recorte."));
              return;
            }
            resolve(blob);
          },
          "image/jpeg",
          0.92
        );
      });
    }

    if (fileInput) {
      fileInput.addEventListener("change", function () {
        setError("");
        resetProgress();
        setSubmitEnabled(false);
        destroyCropper();

        const file = fileInput.files && fileInput.files[0];
        if (!file) {
          setSubmitEnabled(true);
          return;
        }
        if (typeof Cropper !== "function") {
          setError("La herramienta de recorte no se cargó correctamente. Recarga la página.");
          setSubmitEnabled(true);
          return;
        }

        let objectUrl = null;
        try {
          objectUrl = URL.createObjectURL(file);
          lastObjectUrl = objectUrl;
        } catch (err) {
          setError("No se pudo previsualizar la imagen seleccionada.");
          setSubmitEnabled(true);
          return;
        }

        if (!coverPreview) {
          setError("No se pudo inicializar la vista previa del recorte.");
          setSubmitEnabled(true);
          return;
        }

        coverPreview.src = objectUrl;
        coverPreview.classList.remove("d-none");
        if (cropWrapper) cropWrapper.classList.remove("d-none");

        const initCropper = () => {
          try {
            cropper = new Cropper(coverPreview, {
              aspectRatio: COVER_ASPECT_RATIO,
              viewMode: 1,
              autoCropArea: 1,
              responsive: true,
              background: false,
              dragMode: "move",
              minContainerHeight: 260,
              zoomOnWheel: true,
              ready() {
                setSubmitEnabled(true);
              },
            });
          } catch (err) {
            setError("No se pudo inicializar la herramienta de recorte.");
            setSubmitEnabled(true);
          }
        };

        if (window.requestAnimationFrame) {
          requestAnimationFrame(initCropper);
        } else {
          setTimeout(initCropper, 0);
        }
      });
    }

    try {
      const modalEl = qs("#artistCoverModal");
      if (modalEl)
        modalEl.addEventListener("hidden.bs.modal", function () {
          setError("");
          resetProgress();
          setSubmitEnabled(true);
          if (form) form.reset();
          destroyCropper();
        });
    } catch (_) {}

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      setError("");
      if (!cropper) {
        setError("Selecciona una imagen y ajusta el recorte antes de continuar.");
        return;
      }

      setSubmitEnabled(false);
      showProgress(0);

      generateCroppedBlob()
        .then((blob) => {
          const fd = new FormData(form);
          fd.set("coverImage", blob, `cover-${Date.now()}.jpg`);
          return sendCover(fd);
        })
        .then((res) => {
          const successMsg =
            (res && res.data && res.data.message) ||
            (res && res.message) ||
            "Portada actualizada";
          alertToast("success", successMsg);
          try {
            const modalEl = qs("#artistCoverModal");
            if (modalEl && window.bootstrap) {
              const modal =
                bootstrap.Modal.getInstance(modalEl) ||
                new bootstrap.Modal(modalEl);
              modal.hide();
            }
          } catch (_) {}
          try {
            resetProgress();
          } catch (_) {}
          destroyCropper();
          if (form) form.reset();
          setTimeout(() => {
            window.location.reload();
          }, 400);
        })
        .catch((err) => {
          resetProgress();
          setSubmitEnabled(true);
          const msg =
            (err && err.response && err.response.data && err.response.data.message) ||
            (err && err.normalized && err.normalized.message) ||
            (err && err.message) ||
            "No se pudo actualizar la portada";
          setError(msg);
          alertToast("danger", msg);
        });
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      hookCoverForm();
      hookReloadButtons();
      loadLists();
    });
  } else {
    hookCoverForm();
    hookReloadButtons();
    loadLists();
  }
})();
