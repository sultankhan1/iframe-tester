(function () {
  try {
    var t = localStorage.getItem("framelab:theme");
    if (t === "light") {
      document.documentElement.classList.remove("dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  } catch (e) {
    /* SSR-safe noop */
  }
})();
