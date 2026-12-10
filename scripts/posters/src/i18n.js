// Fills a poster in the language named by ?lang= (zh-Hans, en, ja or de; Simplified Chinese when
// there is none): text from strings.js into every data-i18n element, and every data-shot image
// from that language's screenshots in ../shots/<lang>/.
(function () {
  var lang = new URLSearchParams(location.search).get("lang") || "zh-Hans";
  var strings = (window.POSTER_STRINGS || {})[lang] || window.POSTER_STRINGS["zh-Hans"];
  document.documentElement.lang = lang;
  document.documentElement.setAttribute("data-lang", lang);
  document.querySelectorAll("[data-i18n]").forEach(function (element) {
    var value = strings[element.getAttribute("data-i18n")];
    if (value !== undefined) element.innerHTML = value;
  });
  document.querySelectorAll("[data-shot]").forEach(function (image) {
    image.src = "../shots/" + lang + "/" + image.getAttribute("data-shot");
  });
})();
