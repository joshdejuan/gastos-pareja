// Aplica el tema guardado antes de pintar la página (evita un parpadeo de color)
(function () {
  try {
    var t = localStorage.getItem("tema");
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  } catch (e) {}
})();
